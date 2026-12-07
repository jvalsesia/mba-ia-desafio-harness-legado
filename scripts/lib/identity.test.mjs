import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allocatePort, deriveSlug, resolveRoot } from './identity.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const KEYS = ['SLUG', 'WORKTREE', 'API_PORT', 'WEB_PORT', 'API_URL', 'WEB_URL', 'DB_NAME', 'UPLOAD_DIR'];

const tempDirs = [];
const servers = [];
const children = [];

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  return env;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function mkTemp(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`)));
  tempDirs.push(dir);
  return dir;
}

/** Cria um repositório git temporário com cópia do script e do .gitignore. */
function mkRepo(name = 'repo-a') {
  const parent = mkTemp('identity');
  const root = path.join(parent, name);
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(root, 'api', 'src'), { recursive: true });
  for (const file of ['identity.mjs', 'identity.sh']) {
    fs.copyFileSync(path.join(HERE, file), path.join(root, 'scripts', 'lib', file));
  }
  fs.copyFileSync(path.join(REPO_ROOT, '.gitignore'), path.join(root, '.gitignore'));
  fs.writeFileSync(path.join(root, 'api', 'src', 'main.ts'), '// placeholder\n');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return { root, parent };
}

function run(root, cwd = root) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'lib', 'identity.mjs')], {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function parseLines(text) {
  const map = {};
  for (const line of text.split('\n')) {
    if (!line) continue;
    const idx = line.indexOf('=');
    map[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return map;
}

function candidates(root) {
  const { offset } = deriveSlug(root);
  return { api: 4100 + offset, web: 5200 + offset };
}

/** Ocupa a porta com um listener em 127.0.0.1; tolera porta já ocupada na máquina. */
function occupy(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => {
      servers.push(server);
      resolve(server);
    });
  });
}

function release(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  });
}

/** Processo filho cuja linha de comando contém `marker` e que escuta em `port`. */
function spawnListener(port, marker) {
  return new Promise((resolve, reject) => {
    const code = `require('net').createServer().listen(${port}, '127.0.0.1', () => console.log('ready'))`;
    const child = spawn(process.execPath, ['-e', code, marker], { stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(child);
    child.once('error', reject);
    child.stdout.once('data', () => resolve(child));
  });
}

after(async () => {
  for (const child of children) child.kill('SIGKILL');
  await Promise.all(servers.map(release));
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('deriveSlug', () => {
  test('deriveSlug is deterministic and sanitized', () => {
    const first = deriveSlug('/tmp/Minha Cópia Ñandú');
    assert.deepEqual(first, deriveSlug('/tmp/Minha Cópia Ñandú'));
    assert.match(first.slug, /^[a-z0-9_]{1,39}$/);

    const long = deriveSlug(`/tmp/${'a'.repeat(60)}`);
    assert.match(long.slug, /^[a-z0-9_]{1,39}$/);
    assert.equal(long.slug.length, 32 + 1 + 6);

    assert.match(deriveSlug('/tmp/***').slug, /^copia_[0-9a-f]{6}$/);
    assert.ok(first.offset >= 0 && first.offset < 200);
  });

  test('deriveSlug uses canonical path', () => {
    const { root, parent } = mkRepo('real-copy');
    const link = path.join(parent, 'link-copy');
    fs.symlinkSync(root, link);
    const viaLink = resolveRoot(path.join(link, 'scripts', 'lib'));
    assert.equal(viaLink, root);
    assert.deepEqual(deriveSlug(viaLink), deriveSlug(root));
  });
});

describe('CLI', () => {
  test('first run prints and writes all keys', () => {
    const { root } = mkRepo();
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split('\n');
    assert.deepEqual(lines.map((l) => l.split('=')[0]), KEYS);
    const out = parseLines(result.stdout);
    assert.match(out.SLUG, /^[a-z0-9_]{1,39}$/);
    assert.equal(out.WORKTREE, root);
    assert.equal(out.DB_NAME, `balcao_${out.SLUG}`);
    assert.equal(out.UPLOAD_DIR, path.join(root, '.run', 'uploads'));
    assert.equal(out.API_URL, `http://localhost:${out.API_PORT}`);
    assert.equal(out.WEB_URL, `http://localhost:${out.WEB_PORT}`);
    for (const port of [out.API_PORT, out.WEB_PORT]) {
      assert.match(port, /^\d+$/);
      assert.ok(![3000, 4000, 5173, 5432].includes(Number(port)));
    }
    const stored = parseLines(fs.readFileSync(path.join(root, '.run', 'env'), 'utf8'));
    assert.deepEqual(stored, out);
    assert.ok(fs.statSync(out.UPLOAD_DIR).isDirectory());
  });

  test('rerun is stable', () => {
    const { root } = mkRepo();
    const a = run(root);
    const envA = fs.readFileSync(path.join(root, '.run', 'env'), 'utf8');
    const b = run(root);
    assert.equal(b.status, 0, b.stderr);
    assert.equal(b.stdout, a.stdout);
    assert.equal(fs.readFileSync(path.join(root, '.run', 'env'), 'utf8'), envA);
  });

  test('stored port wins over the hash candidate when free', () => {
    const { root } = mkRepo();
    run(root);
    const file = path.join(root, '.run', 'env');
    const out = parseLines(fs.readFileSync(file, 'utf8'));
    const other = Number(out.API_PORT) === 4777 ? 4778 : 4777;
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`API_PORT=${out.API_PORT}`, `API_PORT=${other}`));
    const result = run(root);
    const after = parseLines(result.stdout);
    assert.equal(after.API_PORT, String(other));
    assert.equal(after.API_URL, `http://localhost:${other}`);
    assert.equal(parseLines(fs.readFileSync(file, 'utf8')).API_PORT, String(other));
  });

  test('run from subfolder resolves same root', () => {
    const { root } = mkRepo();
    const fromRoot = run(root);
    const nested = path.join(root, 'api', 'src');
    const fromNested = run(root, nested);
    assert.equal(fromNested.status, 0, fromNested.stderr);
    assert.equal(fromNested.stdout, fromRoot.stdout);
    assert.equal(fs.existsSync(path.join(nested, '.run')), false);
  });

  test('two worktrees get distinct identities', () => {
    const { root: a, parent } = mkRepo('repo-a');
    // Offsets iguais produziriam o mesmo candidato (1/200); troca o nome até diferirem.
    let b;
    for (let i = 0; i < 50; i += 1) {
      b = path.join(parent, `repo-b${i}`);
      if (deriveSlug(b).offset !== deriveSlug(a).offset) break;
    }
    git(a, 'worktree', 'add', '-q', b, '-b', 'copy-b');
    const ra = parseLines(run(a).stdout);
    const rb = parseLines(run(b).stdout);
    assert.notEqual(ra.SLUG, rb.SLUG);
    assert.notEqual(ra.DB_NAME, rb.DB_NAME);
    assert.notEqual(ra.UPLOAD_DIR, rb.UPLOAD_DIR);
    assert.ok(ra.UPLOAD_DIR.startsWith(a) && rb.UPLOAD_DIR.startsWith(b));
    assert.notEqual(ra.API_PORT, rb.API_PORT);
    assert.notEqual(ra.WEB_PORT, rb.WEB_PORT);
  });

  test('busy candidate port is skipped', async () => {
    const { root } = mkRepo();
    const { api } = candidates(root);
    await occupy(api);
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    const out = parseLines(result.stdout);
    assert.notEqual(Number(out.API_PORT), api);
    assert.ok(![3000, 4000, 5173, 5432].includes(Number(out.API_PORT)));
    const probe = await occupy(Number(out.API_PORT));
    assert.ok(probe, 'a porta escolhida deveria estar livre');
    assert.match(result.stderr, new RegExp(`^\\[identity\\] .*${api}`, 'm'));
  });

  test('busy stored port not owned is reassigned', async () => {
    const { root } = mkRepo();
    const first = parseLines(run(root).stdout);
    const stored = Number(first.API_PORT);
    const server = await occupy(stored);
    assert.ok(server, 'porta guardada deveria poder ser ocupada');
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    const out = parseLines(result.stdout);
    assert.notEqual(Number(out.API_PORT), stored);
    assert.equal(parseLines(fs.readFileSync(path.join(root, '.run', 'env'), 'utf8')).API_PORT, out.API_PORT);
    assert.match(result.stderr, /\[identity\]/);
  });

  test('busy stored port owned is kept', async () => {
    const { root } = mkRepo();
    const first = parseLines(run(root).stdout);
    const stored = Number(first.API_PORT);
    const child = await spawnListener(stored, root);
    fs.writeFileSync(path.join(root, '.run', 'api.pid'), `${child.pid}\n`);
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(parseLines(result.stdout).API_PORT, String(stored));
    assert.doesNotMatch(result.stderr, /\[identity\]/);
  });

  test('stale pid file does not grant ownership', async () => {
    const { root } = mkRepo();
    const first = parseLines(run(root).stdout);
    const stored = Number(first.API_PORT);
    // PID de um processo que acabou de sair (reciclagem imediata é improvável).
    const deadChild = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
    await new Promise((resolve) => deadChild.once('exit', resolve));
    fs.writeFileSync(path.join(root, '.run', 'api.pid'), `${deadChild.pid}\n`);
    const server = await occupy(stored);
    assert.ok(server);
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(parseLines(result.stdout).API_PORT, String(stored));
  });

  test('live pid of an unrelated process does not grant ownership', async () => {
    const { root } = mkRepo();
    const first = parseLines(run(root).stdout);
    const stored = Number(first.API_PORT);
    const child = await spawnListener(stored, 'outro-processo');
    fs.writeFileSync(path.join(root, '.run', 'api.pid'), `${child.pid}\n`);
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.notEqual(parseLines(result.stdout).API_PORT, String(stored));
  });

  test('reserved ports are never chosen', async () => {
    await occupy(5430);
    await occupy(5431);
    const port = await allocatePort({
      stored: undefined,
      candidate: 5430,
      pidFile: path.join(os.tmpdir(), 'nao-existe.pid'),
      root: '/nao/existe',
      label: 'front',
    });
    assert.notEqual(port, 5432);
    assert.ok(port > 5431);
  });

  test('stored reserved port is ignored', async () => {
    const port = await allocatePort({
      stored: 4000,
      candidate: 4150,
      pidFile: path.join(os.tmpdir(), 'nao-existe.pid'),
      root: '/nao/existe',
      label: 'api',
    });
    assert.notEqual(port, 4000);
    assert.ok(port >= 4150);
  });

  test('unknown keys are preserved', () => {
    const { root } = mkRepo();
    run(root);
    const file = path.join(root, '.run', 'env');
    fs.appendFileSync(file, 'PG_PORT=55432\nFOO=bar baz\n');
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /PG_PORT|FOO/);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    assert.deepEqual(lines.slice(0, 8).map((l) => l.split('=')[0]), KEYS);
    assert.deepEqual(lines.slice(8), ['PG_PORT=55432', 'FOO=bar baz']);
  });

  test('no free port fails', async () => {
    const { root } = mkRepo();
    const { api } = candidates(root);
    for (let port = api; port < api + 50; port += 1) await occupy(port);
    const result = run(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ERRO: nenhuma porta livre para api entre \d+ e \d+\./);
    assert.equal(fs.existsSync(path.join(root, '.run', 'env')), false);
  });

  test('outside git fails', () => {
    const dir = mkTemp('plain');
    fs.copyFileSync(path.join(HERE, 'identity.mjs'), path.join(dir, 'identity.mjs'));
    const result = spawnSync(process.execPath, [path.join(dir, 'identity.mjs')], {
      cwd: dir,
      env: cleanEnv(),
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ERRO: identity precisa rodar dentro de um clone ou worktree do Balcão\./);
    assert.equal(fs.existsSync(path.join(dir, '.run')), false);
  });

  test('.run is gitignored', () => {
    const { root } = mkRepo();
    assert.equal(git(root, 'status', '--porcelain').trim(), '');
    run(root);
    assert.ok(fs.existsSync(path.join(root, '.run', 'env')));
    assert.equal(git(root, 'status', '--porcelain').trim(), '');
  });
});

describe('wrapper', () => {
  test('wrapper exports BALCAO_ vars', () => {
    const { root } = mkRepo();
    const result = spawnSync(
      'bash',
      ['-c', 'set -euo pipefail; source scripts/lib/identity.sh; balcao_identity; env'],
      { cwd: root, env: cleanEnv(), encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    const exported = parseLines(result.stdout);
    const stored = parseLines(fs.readFileSync(path.join(root, '.run', 'env'), 'utf8'));
    for (const key of KEYS) {
      assert.equal(exported[`BALCAO_${key}`], stored[key], key);
    }
  });

  test('wrapper fails with 127 when node is missing', () => {
    const { root } = mkRepo();
    const result = spawnSync(
      '/bin/bash',
      ['-c', 'PATH=/nonexistent; source scripts/lib/identity.sh; balcao_identity'],
      { cwd: root, env: cleanEnv(), encoding: 'utf8' },
    );
    assert.equal(result.status, 127);
    assert.match(result.stderr, /ERRO: node não encontrado\./);
  });
});
