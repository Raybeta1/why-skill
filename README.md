# why-skill

Installed the skill. Where did it go?

`why-skill` explains why Claude Code or Codex can’t see a local `SKILL.md`. Run it from the directory where the agent starts to compare startup paths, manifest names, symlinks, and enablement. The default scan is local and read-only.

```text
$ why-skill explain release-notes

CLAUDE | predicted: candidate-found | observed: not-supported
  ./.claude/skills/release-notes/SKILL.md [project] expected-claude-candidate

CODEX | predicted: no-candidate-in-scanned-roots | observed: not-requested
  ./.claude/skills/release-notes/SKILL.md [project] other-agent-directory
```

In this example, put the Codex copy in `.agents/skills/release-notes/` or link its directory there.

## Run it

Requires Node.js 22 or later. Git is used to identify the repository boundary.

```sh
npx --yes --package=github:Raybeta1/why-skill why-skill explain release-notes
```

For a Git checkout, run `npm ci --ignore-scripts` and then `node bin/why-skill.mjs explain release-notes`.

```sh
why-skill explain release-notes --agent codex --cwd packages/api --json
why-skill explain release-notes --agent codex --observe
```

`--observe` starts an installed Codex App Server and requests its catalog for the chosen directory. The result is independent of the static scan. If the executable or catalog is unavailable, the CLI reports `unknown`. Plain scans work without either coding agent installed.

## Install the companion skill

```sh
npx skills add Raybeta1/why-skill --skill why-skill
```

Ask your agent “Why isn’t my release-notes skill showing up when I start Codex from packages/api?” The companion can inspect the documented paths even when the CLI is unavailable.

## What it checks

| Evidence | What you get |
|---|---|
| Local startup paths | Project and user directories for each agent, plus Codex’s documented administrator directory |
| Files and links | Missing manifests, wrong filename capitalization, and broken symlinks |
| Host interpretation | Codex’s required metadata, Claude’s visibility flags, and matching Codex user config entries |
| Multiple copies | Distinct candidate files, with aliases to the same file counted once |
| Optional Codex catalog | A fresh catalog listing for one working directory. Activation remains a separate model decision. |

The static scan reports local candidates. Plugin namespaces, managed policies, linked worktree fallback, project config overrides, and remote sessions can change what an agent actually lists. Claude’s native troubleshooting can confirm its live listing. Without Git, the project scan uses the requested directory. JSON redacts home and external path prefixes and omits skill bodies and raw host responses.

- [Claude Code skill discovery](https://code.claude.com/docs/en/skills)
- [Codex skill discovery and enablement](https://learn.chatgpt.com/docs/build-skills)
- [Codex App Server catalog](https://learn.chatgpt.com/docs/app-server)

## Development

```sh
npm ci --ignore-scripts
npm test
```
