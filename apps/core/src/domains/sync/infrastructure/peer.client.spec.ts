import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLimited } from './peer.client';

function response(chunks: string[], headers: Record<string, string> = {}): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(enc.encode(s));
      c.close();
    },
  });
  return new Response(body, { headers });
}

test('readLimited: reads JSON up to the limit, refuses more', async () => {
  assert.deepEqual(await readLimited(response(['{"a":', '1}']), 100), { a: 1 });
  await assert.rejects(readLimited(response(['[', '1,'.repeat(100), '1]']), 100), /more than/);
  // a declared length over the limit is refused before reading
  await assert.rejects(readLimited(response(['{}'], { 'content-length': '5000' }), 100), /at once/);
});
