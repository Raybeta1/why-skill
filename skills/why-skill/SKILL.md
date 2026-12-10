---
name: why-skill
description: Diagnose missing, disabled, duplicated, or inconsistently discovered Agent Skills in Claude Code and Codex. Use when SKILL.md exists but is missing from an agent's selector, or behaves differently across project folders or agents.
---

# Diagnose skill discovery

1. Identify the skill name, target agent, and directory where the affected session starts.
2. If the `why-skill` CLI is installed, run `why-skill explain NAME --agent claude,codex --cwd DIR --json`, substituting the actual name, host selection, and directory. Use `--observe` only if the user asks to check the live local Codex catalog. A catalog result is about discovery for that directory.
3. If the CLI is unavailable, inspect the matching local startup scope directly. For Claude Code check `.claude/skills` from the startup directory through the Git root and in the user's home. For Codex check `.agents/skills` in those scopes and `/etc/codex/skills` where applicable. Check the exact capitalization of `SKILL.md`, symlink resolution, and the manifest's opening YAML. For Codex, also check the matching `skills.config` enablement rule. Use the official docs if the installed host differs.
4. Report the startup directory, the concrete path or setting explaining the discrepancy, and the smallest reversible fix. Mark prediction and actual catalog evidence separately. If the skill appears in the selector but fails to trigger automatically, check the description, manual-invocation settings, and path gating before attributing the failure to discovery.
5. Keep the inspection read-only. Do not execute commands from the inspected skill, print its body or unneeded config values, or make installation or configuration changes without a user request.

- [Claude Code skill discovery and troubleshooting](https://code.claude.com/docs/en/skills)
- [Codex skill locations and enablement](https://learn.chatgpt.com/docs/build-skills)
