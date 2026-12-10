#!/usr/bin/env node
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { observeCodex } from '../src/catalog.mjs';
import { inspectSkills } from '../src/discovery.mjs';
import { projectDirectories, safePath } from '../src/files.mjs';

const usage = `Usage: why-skill explain NAME [--agent claude,codex] [--cwd DIR] [--json] [--observe]

  --agent    Select claude, codex, or both (default: both).
  --cwd      Diagnose startup from this directory (default: current directory).
  --json     Print a versioned result with workspace-relative paths.
  --observe  Start the local Codex App Server and check its skills list.
  --help     Show this help.
`;

const advice = {
  'broken-skill-link': 'Repair the directory symlink or reinstall the skill in the intended scope.',
  'broken-manifest-link': 'Repair the link to SKILL.md or reinstall the skill.',
  'unreadable-skill-directory': 'Check that the directory is readable and the link resolves to a directory.',
  'unreadable-manifest': 'Check file permissions and that SKILL.md is a regular file under 256 KiB.',
  'wrong-filename-case': 'Rename the manifest to SKILL.md using that exact capitalization.',
  'manifest-missing': 'Add a SKILL.md manifest to this skill directory.',
  'codex-metadata-required': 'Give SKILL.md valid opening YAML with a name and a nonempty description.',
  'different-declared-name': 'Use the declared name or adjust the manifest.',
  'disabled-in-codex-user-config': 'Review the matching skills.config entry if this copy should be enabled.',
  'reserved-claude-folder': 'Rename the skill folder. Claude reserves synced for downloaded skills.',
  'claude-metadata-ignored': 'Claude can use the folder name with empty metadata. Fix the YAML to restore the description and options.',
  'expected-claude-candidate': 'This copy is in a documented startup scope.',
  'expected-codex-candidate': 'This copy is in a documented startup scope.',
  'other-agent-directory': 'This copy is in the other agent’s skill directory. Check the roots listed below.',
};

const escapeTerminal = (text) => stripVTControlCharacters(text)
  .replace(/[\x00-\x1f\x7f-\x9f]/g, (character) => JSON.stringify(character).slice(1, -1));

function render(report) {
  console.log(`Skill ${report.name} from ${escapeTerminal(report.cwd)}`);
  for (const host of report.agents) {
    console.log(`\n${host.agent.toUpperCase()} | predicted: ${host.prediction} | observed: ${host.observed.state}`);
    if (host.observed.reason) console.log(`  Observation detail: ${host.observed.reason}`);
    if (host.observed.catalogErrors) console.log(`  Agent reported ${host.observed.catalogErrors} catalog error(s).`);
    if (host.multipleCopies) console.log('  Multiple distinct local copies. Compare their scopes and native listings.');
    for (const { file, scope, reason } of host.matches) {
      console.log(`  ${escapeTerminal(file)} [${scope}] ${reason.code}`);
      console.log(`    ${advice[reason.code]}`);
      if (reason.declaredName) console.log(`    Declared name: ${escapeTerminal(reason.declaredName)}`);
      if (reason.configFile) console.log(`    ${escapeTerminal(reason.configFile)}, skills.config entry ${reason.rule}`);
      if (reason.manual === false) console.log('    Frontmatter hides this copy from manual invocation.');
      if (reason.automatic === false) console.log('    Frontmatter opts out of automatic invocation.');
      if (reason.pathGated) console.log('    Frontmatter restricts activation by path.');
    }
    console.log('  Roots: ' + host.scannedRoots.map(escapeTerminal).join(', '));
    console.log('  Reference: ' + host.docs);
  }
  if (report.unreadable.length) {
    console.log('\nCould not inspect: ' + report.unreadable.map(escapeTerminal).join(', '));
  }
  console.log('\nPrediction covers local startup roots. Catalog visibility and model activation are separate.');
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      agent: { type: 'string', default: 'claude,codex' },
      cwd: { type: 'string', default: process.cwd() },
      json: { type: 'boolean' },
      observe: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  if (values.help || !positionals.length) {
    console.log(usage);
    return;
  }
  const [command, name] = positionals;
  if (command !== 'explain' || positionals.length !== 2 || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(name)) {
    throw new Error('Use explain followed by one skill name. Run why-skill --help for examples.');
  }
  const agents = [...new Set(values.agent.split(',').map((agent) => agent.trim().toLowerCase()))];
  if (!agents.every((agent) => agent === 'claude' || agent === 'codex')) {
    throw new Error('--agent expects claude, codex, or claude,codex.');
  }

  const cwd = realpathSync(values.cwd);
  if (!statSync(cwd).isDirectory()) throw new Error('--cwd must be a directory.');
  const home = homedir();
  const codexHome = path.resolve(process.env.CODEX_HOME || path.join(home, '.codex'));
  const projects = projectDirectories(cwd);
  const display = (file) => safePath(file, { project: projects.at(-1), home, codexHome });

  const inspection = inspectSkills({ name, agents, home, codexHome, projects });
  const observation = values.observe && agents.includes('codex')
    ? await observeCodex(cwd, name) : { state: 'not-requested' };

  const report = {
    schemaVersion: 1,
    name,
    cwd: display(cwd),
    unreadable: [...new Set(inspection.unreadable.map(display))],
    agents: inspection.agents.map((host) => ({
      ...host,
      scannedRoots: host.scannedRoots.map(display),
      observed: host.agent === 'codex' ? observation : { state: 'not-supported' },
      matches: host.matches.map(({ file, reason, ...match }) => ({
        ...match,
        file: display(file),
        reason: reason.configFile ? { ...reason, configFile: display(reason.configFile) } : reason,
      })),
    })),
  };

  if (values.json) console.log(JSON.stringify(report, null, 2));
  else render(report);
}

main().catch((error) => {
  console.error('why-skill: ' + escapeTerminal(error.message));
  process.exitCode = 2;
});
