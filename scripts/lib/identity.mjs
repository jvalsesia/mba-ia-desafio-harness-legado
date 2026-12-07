#!/usr/bin/env node
// Identidade por cópia (worktree) do Balcão: slug, portas, banco e uploads.
// Uso: node scripts/lib/identity.mjs  (de qualquer pasta)
// Imprime KEY=VALUE e persiste em <worktree>/.run/env. Só módulos nativos do Node.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RESERVED_PORTS = new Set([3000, 4000, 5173, 5432]);
export const MAX_ATTEMPTS = 50;
const API_BASE = 4100;
const WEB_BASE = 5200;
const OFFSET_RANGE = 200;

const KNOWN_KEYS = [
  'SLUG',
  'WORKTREE',
  'API_PORT',
  'WEB_PORT',
  'API_URL',
  'WEB_URL',
  'DB_NAME',
  'UPLOAD_DIR',
];

class IdentityError extends Error {}

/** Raiz canônica do worktree a que o script pertence (git + realpath). */
export function resolveRoot(scriptDir) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[key];
  let top;
  try {
    top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: scriptDir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    throw new IdentityError('ERRO: identity precisa rodar dentro de um clone ou worktree do Balcão.');
  }
  if (!top) {
    throw new IdentityError('ERRO: identity precisa rodar dentro de um clone ou worktree do Balcão.');
  }
  return fs.realpathSync(top);
}

/** { slug, hex6, offset } a partir da raiz canônica. */
export function deriveSlug(root) {
  let base = path
    .basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  if (!base) base = 'copia';
  const hex6 = createHash('sha1').update(root).digest('hex').slice(0, 6);
  const offset = parseInt(hex6, 16) % OFFSET_RANGE;
  return { slug: `${base}_${hex6}`, hex6, offset };
}

function tryListen(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      // Pilha IPv6 ausente não conta como porta ocupada; qualquer outro erro conta.
      resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT');
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** Porta livre = bind em 127.0.0.1 e (se houver IPv6) em :: funcionam. */
export async function isPortFree(port) {
  if (!(await tryListen(port, '127.0.0.1'))) return false;
  return tryListen(port, '::');
}

/** Processo vivo no PID do arquivo cuja linha de comando contém a raiz. */
export function isOwnedPid(pidFile, root) {
  let pid;
  try {
    const text = fs.readFileSync(pidFile, 'utf8').trim();
    if (!/^\d+$/.test(text)) return false;
    pid = Number(text);
  } catch {
    return false;
  }
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err.code !== 'EPERM') return false;
  }
  try {
    const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return command.includes(root);
  } catch {
    return false;
  }
}

function isValidPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535 && !RESERVED_PORTS.has(value);
}

async function probe(start, label) {
  let port = start;
  let attempts = 0;
  let last = start;
  while (attempts < MAX_ATTEMPTS && port <= 65535) {
    if (!RESERVED_PORTS.has(port)) {
      attempts += 1;
      last = port;
      if (await isPortFree(port)) return port;
    }
    port += 1;
  }
  throw new IdentityError(`ERRO: nenhuma porta livre para ${label} entre ${start} e ${last}.`);
}

/**
 * Escolhe a porta: guardada livre ou nossa é mantida; guardada de terceiros
 * sonda a partir de stored+1; sem valor guardado sonda a partir do candidato.
 * `onReassign(de, para)` é chamado quando a porta muda.
 */
export async function allocatePort({ stored, candidate, pidFile, root, label = 'api', onReassign }) {
  if (isValidPort(stored)) {
    if (await isPortFree(stored)) return stored;
    if (isOwnedPid(pidFile, root)) return stored;
    const port = await probe(stored + 1, label);
    if (onReassign) onReassign(stored, port);
    return port;
  }
  const port = await probe(candidate, label);
  if (port !== candidate && onReassign) onReassign(candidate, port);
  return port;
}

/** Lê KEY=VALUE preservando a ordem; ignora linhas vazias, comentários e sem '='. */
export function readEnvFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const entries = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1);
    const existing = entries.find(([k]) => k === key);
    if (existing) existing[1] = value;
    else entries.push([key, value]);
  }
  return entries;
}

/** Escrita atômica (.tmp + rename) de pares [chave, valor]. */
export function writeEnvFile(file, entries) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, entries.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function parsePort(value) {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}

export async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  try {
    const root = resolveRoot(scriptDir);
    const runDir = path.join(root, '.run');
    const envFile = path.join(runDir, 'env');
    const { slug, offset } = deriveSlug(root);

    const existing = readEnvFile(envFile);
    const stored = new Map(existing);
    const log = (from, to) =>
      process.stderr.write(`[identity] porta ${from} ocupada por outro processo, usando ${to}\n`);

    const apiPort = await allocatePort({
      stored: parsePort(stored.get('API_PORT')),
      candidate: API_BASE + offset,
      pidFile: path.join(runDir, 'api.pid'),
      root,
      label: 'api',
      onReassign: log,
    });
    const webPort = await allocatePort({
      stored: parsePort(stored.get('WEB_PORT')),
      candidate: WEB_BASE + offset,
      pidFile: path.join(runDir, 'web.pid'),
      root,
      label: 'front',
      onReassign: log,
    });

    const uploadDir = path.join(runDir, 'uploads');
    const identity = [
      ['SLUG', slug],
      ['WORKTREE', root],
      ['API_PORT', String(apiPort)],
      ['WEB_PORT', String(webPort)],
      ['API_URL', `http://localhost:${apiPort}`],
      ['WEB_URL', `http://localhost:${webPort}`],
      ['DB_NAME', `balcao_${slug}`],
      ['UPLOAD_DIR', uploadDir],
    ];

    try {
      fs.mkdirSync(uploadDir, { recursive: true });
      const foreign = existing.filter(([key]) => !KNOWN_KEYS.includes(key));
      writeEnvFile(envFile, [...identity, ...foreign]);
    } catch (err) {
      throw new IdentityError(`ERRO: não foi possível gravar ${envFile}: ${err.message}`);
    }

    process.stdout.write(identity.map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    return 0;
  } catch (err) {
    if (err instanceof IdentityError) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    throw err;
  }
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = await main();
}
