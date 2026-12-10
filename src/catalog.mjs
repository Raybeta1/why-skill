import { spawn } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';

const timeoutMs = 6_000;
const outputLimit = 2 * 1024 * 1024;

export function observeCodex(cwd, name) {
  return new Promise((resolve) => {
    const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
      cwd,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let finished = false;
    let size = 0;

    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.destroy();
      child.stdout.destroy();
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve(result);
    }

    function send(message) {
      child.stdin.write(JSON.stringify(message) + '\n');
    }

    const timer = setTimeout(() => finish({ state: 'unknown', reason: 'app-server-timeout' }), timeoutMs);
    child.once('error', () => finish({ state: 'unknown', reason: 'codex-could-not-start' }));
    child.once('exit', () => finish({ state: 'unknown', reason: 'app-server-exited' }));
    child.stdin.on('error', () => finish({ state: 'unknown', reason: 'app-server-pipe-closed' }));
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > outputLimit) finish({ state: 'unknown', reason: 'app-server-output-limit' });
    });

    lines.on('line', (line) => {
      let response;
      try {
        response = JSON.parse(line);
      } catch {
        return;
      }
      if (response?.id === 1) {
        if (!response.result) {
          finish({ state: 'unknown', reason: 'app-server-initialization-failed' });
          return;
        }
        send({ method: 'initialized' });
        send({ id: 2, method: 'skills/list', params: { cwds: [cwd], forceReload: true } });
      } else if (response?.id === 2) {
        const entries = response.result?.data;
        const result = Array.isArray(entries)
          ? entries.find((item) => typeof item?.cwd === 'string' && path.resolve(item.cwd) === cwd)
          : undefined;
        if (!Array.isArray(result?.skills)) {
          finish({ state: 'unknown', reason: 'catalog-unavailable-for-cwd' });
          return;
        }
        const matches = result.skills.filter((skill) => skill?.name === name);
        const state = matches.some((skill) => skill.enabled !== false) ? 'listed'
          : matches.length ? 'listed-disabled' : 'not-listed';
        finish({ state, copies: matches.length, catalogErrors: Array.isArray(result.errors) ? result.errors.length : 0 });
      }
    });

    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'why-skill', version: '0.1.0' } } });
  });
}
