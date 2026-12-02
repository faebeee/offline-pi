import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { extractTarGz } from './tar';

/** One tar entry: a ustar header (with its checksum) and the padded data. */
function entry(name: string, type: string, data = Buffer.alloc(0), link = ''): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100);
  h.write('0000644\0', 100);
  h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write(type, 156);
  h.write(link, 157, 100);
  h.write('ustar\0', 257);
  h.write('00', 263);
  h.fill(' ', 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
  return Buffer.concat([h, data, pad]);
}

function pax(records: Record<string, string>): Buffer {
  const body = Object.entries(records)
    .map(([k, v]) => {
      const rest = ` ${k}=${v}\n`;
      let len = rest.length + 1;
      while (String(len).length + Buffer.byteLength(rest) !== len) len = String(len).length + Buffer.byteLength(rest);
      return `${len}${rest}`;
    })
    .join('');
  return entry('PaxHeader', 'x', Buffer.from(body));
}

const longStack = `${'Noto Sans Very Long Name '.repeat(5).trim()}`;

function archive(): Buffer {
  return gzipSync(
    Buffer.concat([
      entry('assets-main/', '5'),
      entry('assets-main/fonts/Noto Sans Regular/0-255.pbf', '0', Buffer.from('glyphs')),
      pax({ path: `assets-main/fonts/${longStack}/0-255.pbf` }),
      entry('ignored-short-name', '0', Buffer.from('long one')),
      entry('assets-main/fonts/Alias', '2', Buffer.alloc(0), 'Noto Sans Regular'),
      entry('assets-main/sprites/v4/light.json', '0', Buffer.from('{"a":1}')),
      entry('assets-main/README.md', '0', Buffer.from('skip me')),
      entry('assets-main/../evil', '0', Buffer.from('no')),
      Buffer.alloc(1024),
    ]),
  );
}

test('extracts a .tar.gz in JavaScript: strip, filter, long names, links as copies, nothing outside', async () => {
  const dest = mkdtempSync(join(tmpdir(), 'tar-'));
  const r = await extractTarGz(Readable.from([archive()]), dest, { strip: 1, filter: (p) => p.startsWith('fonts/') || p.startsWith('sprites/v4/') });
  assert.equal(readFileSync(join(dest, 'fonts', 'Noto Sans Regular', '0-255.pbf'), 'utf8'), 'glyphs');
  assert.equal(readFileSync(join(dest, 'fonts', longStack, '0-255.pbf'), 'utf8'), 'long one');
  assert.equal(readFileSync(join(dest, 'sprites', 'v4', 'light.json'), 'utf8'), '{"a":1}');
  // the symlink is a real folder, a copy of its target
  assert.ok(lstatSync(join(dest, 'fonts', 'Alias')).isDirectory());
  assert.equal(readFileSync(join(dest, 'fonts', 'Alias', '0-255.pbf'), 'utf8'), 'glyphs');
  assert.ok(!existsSync(join(dest, 'README.md')));
  assert.ok(!existsSync(join(dest, '..', 'evil')));
  assert.ok(r.files >= 3);
});

test('a cut-off or broken archive fails', async () => {
  const dest = mkdtempSync(join(tmpdir(), 'tar-'));
  const whole = gzipSync(entry('a/b.txt', '0', Buffer.alloc(2000, 1)));
  const cut = gzipSync(entry('a/b.txt', '0', Buffer.alloc(2000, 1)).subarray(0, 1000));
  await assert.rejects(extractTarGz(Readable.from([cut]), dest, { strip: 1 }), /cut off/);
  await assert.rejects(extractTarGz(Readable.from([gzipSync(Buffer.alloc(512, 7))]), dest), /checksum/);
  assert.ok((await extractTarGz(Readable.from([whole]), dest, { strip: 1 })).bytes === 2000);
});
