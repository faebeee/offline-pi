import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ProcessSupervisor, type SupervisorOptions } from './process-supervisor';

// a stand-in for kiwix-serve: "serve" runs until SIGTERM, "crash" exits 1,
// "stubborn" ignores SIGTERM
const FAKE = join(mkdtempSync(join(tmpdir(), 'sup-')), 'fake-serve.js');
writeFileSync(
  FAKE,
  `const mode = process.argv[2];
console.log('fake up ' + mode);
if (mode === 'crash') setTimeout(() => process.exit(1), 30);
else {
  if (mode === 'stubborn') process.on('SIGTERM', () => console.log('ignoring SIGTERM'));
  else process.on('SIGTERM', () => { console.log('bye'); process.exit(0); });
  setInterval(() => {}, 1000);
}
`,
);

function supervisor(mode: string, extra: Partial<SupervisorOptions> = {}) {
  const lines: string[] = [];
  const logger = { log: (l: string) => lines.push(l), warn: (l: string) => lines.push(`W ${l}`), error: (l: string) => lines.push(`E ${l}`) };
  const s = new ProcessSupervisor({
    name: 'fake',
    command: process.execPath,
    args: () => [FAKE, mode],
    logger,
    backoffMs: 20,
    backoffMaxMs: 50,
    stopTimeoutMs: 300,
    ...extra,
  });
  return { s, lines };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

test('supervisor: starts, logs the output, stops gracefully; start and stop are idempotent', async () => {
  const { s, lines } = supervisor('serve');
  await s.start();
  await s.start();
  assert.equal(s.state().state, 'running');
  await until(() => lines.includes('fake up serve'));
  const pid = s.pid;
  await s.stop();
  await s.stop();
  assert.equal(s.state().state, 'exited');
  assert.ok(lines.includes('bye'), lines.join('\n'));
  assert.equal(s.lastExit?.code, 0);
  assert.throws(() => process.kill(pid!, 0));
});

test('supervisor: a crash is restarted, and after too many it gives up', async () => {
  const { s, lines } = supervisor('crash', { maxRestarts: 3, restartWindowMs: 60_000 });
  await s.start();
  await until(() => s.state().state === 'exited' && !!s.lastError);
  assert.match(s.lastError!, /gave up after 3 restarts/);
  assert.equal(lines.filter((l) => l === 'fake up crash').length, 4);
  // a manual start tries again
  await s.start();
  assert.equal(s.state().state, 'running');
  await s.stop();
});

test('supervisor: stop during the restart delay cancels the restart', async () => {
  const { s, lines } = supervisor('crash', { backoffMs: 500, backoffMaxMs: 500 });
  await s.start();
  await until(() => s.state().state === 'restarting');
  await s.stop();
  assert.equal(s.state().state, 'exited');
  await wait(700);
  assert.equal(lines.filter((l) => l === 'fake up crash').length, 1);
});

test('supervisor: a process that ignores SIGTERM is killed after the timeout', async () => {
  const { s, lines } = supervisor('stubborn');
  await s.start();
  await until(() => lines.includes('fake up stubborn'));
  const t = Date.now();
  await s.stop();
  assert.ok(Date.now() - t >= 250);
  assert.equal(s.lastExit?.signal, 'SIGKILL');
  assert.ok(lines.some((l) => /killing it/.test(l)));
});

test('supervisor: a missing binary fails the start with a clear error', async () => {
  const { s } = supervisor('serve', { command: '/nonexistent/kiwix-serve' });
  await assert.rejects(s.start(), /not installed/);
  assert.equal(s.state().state, 'exited');
});

test('supervisor: health turns healthy once the URL answers', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((_q, r) => r.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const { s } = supervisor('serve', { healthUrl: () => `http://127.0.0.1:${port}/` });
  try {
    await s.start();
    assert.equal(s.state().health, 'starting');
    await until(() => s.state().health === 'healthy');
  } finally {
    await s.stop();
    server.close();
  }
});
