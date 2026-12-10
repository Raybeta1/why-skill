import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

const fileLimit = 256 * 1024;

export function readLocalFile(file) {
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > fileLimit) {
      throw new Error('Expected a regular file no larger than 256 KiB');
    }
    const buffer = Buffer.alloc(stat.size + 1);
    const size = readSync(descriptor, buffer, 0, buffer.length, 0);
    if (size > stat.size) throw new Error('File changed during inspection');
    return buffer.toString('utf8', 0, size);
  } finally {
    closeSync(descriptor);
  }
}

export function projectDirectories(cwd) {
  let root;
  try {
    root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    }).replace(/\r?\n$/, '');
  } catch {
    return [cwd];
  }

  if (!contains(root, cwd)) return [cwd];
  const directories = [cwd];
  while (directories.at(-1) !== root) directories.push(path.dirname(directories.at(-1)));
  return directories;
}

function contains(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function safePath(file, { project, home, codexHome }) {
  for (const [root, label] of [[project, '.'], [codexHome, '$CODEX_HOME'], [home, '$HOME'], ['/etc/codex', '/etc/codex']]) {
    if (contains(root, file)) {
      const relative = path.relative(root, file).split(path.sep).join('/');
      return relative ? label + '/' + relative : label;
    }
  }
  return '<outside scanned workspace>/' + path.basename(file);
}
