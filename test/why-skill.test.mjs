import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/why-skill.mjs', import.meta.url));
const good = '---\nname: release-notes\ndescription: Draft release notes\n---\nPRIVATE_BODY\n';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'why-skill-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  const home = path.join(root, 'home');
  const codexHome = path.join(root, 'codex-home');
  for (const dir of [project, home, codexHome]) mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', project]);
  return { root, project, home, codexHome };
}

function put(dir, name, contents) {
  const file = path.join(dir, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, contents);
  return file;
}

function run(f, cwd = f.project, flags = [], environment = {}) {
  const output = execFileSync(process.execPath, [
    cli, 'explain', 'release-notes', '--cwd', cwd, '--json', ...flags,
  ], {
    encoding: 'utf8',
    env: { ...process.env, HOME: f.home, USERPROFILE: f.home, CODEX_HOME: f.codexHome, ...environment },
  });
  assert.doesNotMatch(output, /PRIVATE_BODY/);
  return JSON.parse(output);
}

const codes = (agent) => agent.matches.map(({ reason }) => reason.code);

test('compares host scopes from a nested directory', (t) => {
  const f = fixture(t);
  put(f.project, '.claude/skills/release-notes/SKILL.md', good);
  const nested = path.join(f.project, 'packages', 'api');
  mkdirSync(nested, { recursive: true });
  const result = run(f, nested);
  assert.equal(result.cwd, './packages/api');
  assert.equal(result.agents[0].prediction, 'candidate-found');
  assert.equal(result.agents[1].prediction, 'no-candidate-in-scanned-roots');
  assert.deepEqual(codes(result.agents[1]), ['other-agent-directory']);
  assert.equal(result.agents[0].matches[0].file, './.claude/skills/release-notes/SKILL.md');
});

test('finds filename case problems and missing frontmatter without exposing the skill body', (t) => {
  const f = fixture(t);
  put(f.project, '.agents/skills/release-notes/SKILL.MD', good);
  assert.deepEqual(codes(run(f).agents[1]), ['wrong-filename-case']);
  put(f.project, '.agents/skills/release-notes/SKILL.md', 'PRIVATE_BODY\n');
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    assert.deepEqual(codes(run(f).agents[1]), ['codex-metadata-required']);
  }
});

test('treats malformed Claude metadata differently from Codex requirements', (t) => {
  const f = fixture(t);
  const malformed = '---\nname: [\n---\nPRIVATE_BODY\n';
  put(f.project, '.claude/skills/release-notes/SKILL.md', malformed);
  put(f.project, '.agents/skills/release-notes/SKILL.md', malformed);
  const [claude, codex] = run(f).agents;
  assert.ok(codes(claude).includes('claude-metadata-ignored'));
  assert.ok(codes(codex).includes('codex-metadata-required'));
});

test('uses the last matching Codex user rule and redacts private paths', (t) => {
  const f = fixture(t);
  const file = put(f.home, '.agents/skills/release-notes/SKILL.md', good);
  put(f.codexHome, 'config.toml',
    '[[skills.config]]\nname = "release-notes"\nenabled = true\n'
      + '[[skills.config]]\npath = ' + JSON.stringify(file) + '\nenabled = false\n');
  const { agents } = run(f, f.project, ['--agent', 'codex']);
  assert.equal(agents[0].matches[0].reason.rule, 2);
  assert.equal(agents[0].matches[0].file, '$HOME/.agents/skills/release-notes/SKILL.md');
  assert.equal(agents[0].matches[0].reason.configFile, '$CODEX_HOME/config.toml');
  assert.ok(codes(agents[0]).includes('disabled-in-codex-user-config'));
});

test('reports duplicate names but counts symlinks to one manifest once', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const local = put(f.project, '.agents/skills/release-notes/SKILL.md', good);
  const userRoot = path.join(f.home, '.agents', 'skills');
  mkdirSync(userRoot, { recursive: true });
  symlinkSync(path.dirname(local), path.join(userRoot, 'release-notes'), 'dir');
  assert.equal(run(f).agents[1].multipleCopies, false);
  put(f.home, '.agents/skills/notes-copy/SKILL.md', good);
  assert.equal(run(f).agents[1].multipleCopies, true);
});

test('reports a broken directory link', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const skillRoot = path.join(f.project, '.agents', 'skills');
  mkdirSync(skillRoot, { recursive: true });
  symlinkSync(path.join(f.project, 'missing'), path.join(skillRoot, 'release-notes'), 'dir');
  assert.ok(codes(run(f).agents[1]).includes('broken-skill-link'));
});

test('uses the Codex catalog protocol without printing catalog payloads', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const fake = put(f.root, 'bin/codex', [
    '#!/usr/bin/env node',
    'const read = require("node:readline").createInterface({ input: process.stdin });',
    'read.on("line", (line) => {',
    '  const request = JSON.parse(line);',
    '  if (request.id === 1) console.log(JSON.stringify({ id: 1, result: {} }));',
    '  if (request.method === "skills/list" && request.params.forceReload) {',
    '    const data = [{ cwd: request.params.cwds[0], skills: [{ name: "release-notes", enabled: true, description: "PRIVATE_BODY" }] }];',
    '    console.log(JSON.stringify({ id: 2, result: { data } }));',
    '  }',
    '});',
  ].join('\n'));
  execFileSync('chmod', ['+x', fake]);
  const report = run(f, f.project, ['--observe', '--agent', 'codex'],
    { PATH: path.dirname(fake) + path.delimiter + process.env.PATH });
  assert.equal(report.agents[0].prediction, 'no-candidate-in-scanned-roots');
  assert.deepEqual(report.agents[0].observed, { state: 'listed', copies: 1, catalogErrors: 0 });
});

test('rejects unknown agents', () => {
  const result = spawnSync(process.execPath, [cli, 'explain', 'release-notes', '--agent', 'unknown']);
  assert.equal(result.status, 2);
});
