import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { inlineScriptHashes, webCsp } from './web';

test('inline scripts are allowed by their hash, external ones need none', () => {
  const body = '\n  (function () { var t = 1; })();\n';
  const html = `<head><script>${body}</script><script type="module" crossorigin src="/assets/i.js"></script></head>`;
  const want = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
  assert.deepEqual(inlineScriptHashes(html), [want]);
  const csp = webCsp([want], '10.42.0.1:8080');
  assert.match(csp, new RegExp(`script-src 'self' ${want.replace(/[+/]/g, '\\\\$&')};`));
  assert.match(csp, /connect-src 'self' ws:\/\/10\.42\.0\.1:8080 wss:\/\/10\.42\.0\.1:8080;/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
});

test('a strange Host header adds nothing to the policy', () => {
  for (const host of ['evil.example; script-src *', 'a b', '', undefined]) {
    assert.match(webCsp([], host), /connect-src 'self';/);
  }
  assert.match(webCsp([], '[fe80::1]:8080'), /ws:\/\/\[fe80::1\]:8080/);
  assert.match(webCsp([], 'outpost.local'), /ws:\/\/outpost\.local /);
});
