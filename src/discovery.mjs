import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { parse as parseToml } from 'smol-toml';
import { readLocalFile } from './files.mjs';

export const docs = {
  claude: 'https://code.claude.com/docs/en/skills',
  codex: 'https://learn.chatgpt.com/docs/build-skills',
};

function parseManifest(file) {
  const body = readLocalFile(file);
  const fence = body.match(/^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m);
  if (!fence || fence.index !== 0) return { fields: {}, hasFrontmatter: false };
  const document = parseDocument(fence[1], { uniqueKeys: true });
  if (document.errors.length) return { fields: {}, hasFrontmatter: true, invalid: true };
  try {
    const value = document.toJS({ maxAliasCount: 20 });
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { fields: value, hasFrontmatter: true };
    }
  } catch {
    // Treat invalid aliases and unsupported YAML as unreadable metadata.
  }
  return { fields: {}, hasFrontmatter: true, invalid: true };
}

function scanRoot(root, requested, unreadable) {
  let entries;
  try {
    entries = readdirSync(root.directory, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') unreadable.push(root.directory);
    return [];
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const directory = path.join(root.directory, entry.name);
    const folderMatches = entry.name.toLowerCase() === requested.toLowerCase();
    const candidate = { root, folder: entry.name, file: path.join(directory, 'SKILL.md') };
    let names;
    try {
      names = readdirSync(directory);
    } catch (error) {
      if (folderMatches) {
        candidate.problem = entry.isSymbolicLink() && error.code === 'ENOENT'
          ? 'broken-skill-link' : 'unreadable-skill-directory';
        candidates.push(candidate);
      }
      continue;
    }

    if (!names.includes('SKILL.md')) {
      if (folderMatches) {
        const wrongCase = names.find((name) => name.toLowerCase() === 'skill.md');
        candidate.problem = wrongCase ? 'wrong-filename-case' : 'manifest-missing';
        if (wrongCase) candidate.file = path.join(directory, wrongCase);
        candidates.push(candidate);
      }
      continue;
    }

    try {
      candidate.realFile = realpathSync(candidate.file);
      candidate.manifest = parseManifest(candidate.file);
    } catch (error) {
      candidate.problem = error.code === 'ENOENT' ? 'broken-manifest-link' : 'unreadable-manifest';
    }
    if (folderMatches || candidate.manifest?.fields.name === requested) candidates.push(candidate);
  }
  return candidates;
}

function configRules(codexHome, unreadable) {
  const file = path.join(codexHome, 'config.toml');
  try {
    const items = parseToml(readLocalFile(file)).skills?.config;
    return { file, items: Array.isArray(items) ? items : [] };
  } catch (error) {
    if (error.code !== 'ENOENT') unreadable.push(file);
    return { file, items: [] };
  }
}

function rootsFor(home, projects) {
  const projectRoots = projects.flatMap((directory) => [
    { agent: 'claude', scope: 'project', directory: path.join(directory, '.claude', 'skills') },
    { agent: 'codex', scope: 'project', directory: path.join(directory, '.agents', 'skills') },
  ]);
  return [
    ...projectRoots,
    { agent: 'claude', scope: 'user', directory: path.join(home, '.claude', 'skills') },
    { agent: 'codex', scope: 'user', directory: path.join(home, '.agents', 'skills') },
    { agent: 'codex', scope: 'admin', directory: '/etc/codex/skills' },
  ];
}

function reasonFor(candidate, requested, agent, config) {
  if (candidate.problem) return { code: candidate.problem };
  const { invalid, fields, hasFrontmatter } = candidate.manifest;
  const name = typeof fields.name === 'string' && fields.name.trim() ? fields.name : candidate.folder;
  const hasDescription = typeof fields.description === 'string' && Boolean(fields.description.trim());

  if (agent === 'codex') {
    if (invalid || !hasFrontmatter || typeof fields.name !== 'string' || !fields.name.trim() || !hasDescription) {
      return { code: 'codex-metadata-required' };
    }
    if (name !== requested) return { code: 'different-declared-name', declaredName: name };

    const match = config.items.findLastIndex((rule) => {
      if (typeof rule?.enabled !== 'boolean') return false;
      if (typeof rule.name === 'string' && rule.path === undefined) return rule.name === name;
      if (rule.name !== undefined || typeof rule.path !== 'string' || !path.isAbsolute(rule.path)) return false;
      return [candidate.file, candidate.realFile].includes(path.normalize(rule.path));
    });
    if (match >= 0 && !config.items[match].enabled) {
      return { code: 'disabled-in-codex-user-config', configFile: config.file, rule: match + 1 };
    }
    return { code: 'expected-codex-candidate' };
  }

  if (candidate.folder.toLowerCase() === 'synced') return { code: 'reserved-claude-folder' };
  if (name !== requested) return { code: 'different-declared-name', declaredName: name };
  if (invalid) return { code: 'claude-metadata-ignored' };
  return {
    code: 'expected-claude-candidate',
    manual: fields['user-invocable'] !== false,
    automatic: fields['disable-model-invocation'] !== true,
    pathGated: Boolean(fields.paths),
  };
}

const expectedCodes = new Set(['expected-claude-candidate', 'expected-codex-candidate', 'claude-metadata-ignored']);

export function inspectSkills({ name, agents, home, codexHome, projects }) {
  const unreadable = [];
  const roots = rootsFor(home, projects);
  const candidates = roots.flatMap((root) => scanRoot(root, name, unreadable));
  const config = agents.includes('codex') ? configRules(codexHome, unreadable) : undefined;

  return {
    unreadable,
    agents: agents.map((agent) => {
      const matches = candidates.map((candidate) => ({
        file: candidate.file,
        scope: candidate.root.scope,
        rootAgent: candidate.root.agent,
        reason: candidate.root.agent === agent
          ? reasonFor(candidate, name, agent, config)
          : { code: 'other-agent-directory' },
        identity: candidate.realFile ?? candidate.file,
      }));
      const distinctCandidates = new Set(
        matches.filter((candidate) => expectedCodes.has(candidate.reason.code)).map((candidate) => candidate.identity),
      );
      return {
        agent,
        docs: docs[agent],
        scannedRoots: roots.filter((root) => root.agent === agent).map((root) => root.directory),
        prediction: distinctCandidates.size ? 'candidate-found' : 'no-candidate-in-scanned-roots',
        multipleCopies: distinctCandidates.size > 1,
        matches: matches.map(({ identity, ...candidate }) => candidate),
      };
    }),
  };
}
