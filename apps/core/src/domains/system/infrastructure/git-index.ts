import { readFile } from 'node:fs/promises';

/**
 * The files git tracks in a checkout, read from `.git/index` (no git
 * binary: core's image has none, a device without internet may lack it).
 * Index versions 2 to 4; a split index (`git update-index --split-index`)
 * is refused, its entries live in another file.
 */

export type GitEntry = {
  path: string;
  /** git's mode: 0o100644, 0o100755, 0o120000 (symlink), 0o160000 (submodule) */
  mode: number;
};

/** The tracked paths of a `.git/index`, in index order. */
export async function readGitIndex(file: string): Promise<GitEntry[]> {
  return parseGitIndex(await readFile(file));
}

function varint(buf: Buffer, at: number): [number, number] {
  // git's offset varint (index v4): 7 bits per byte, +1 per continuation
  let b = buf[at++];
  let value = b & 0x7f;
  while (b & 0x80) {
    b = buf[at++];
    value = ((value + 1) << 7) | (b & 0x7f);
  }
  return [value, at];
}

export function parseGitIndex(buf: Buffer): GitEntry[] {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'DIRC') throw new Error('not a git index');
  const version = buf.readUInt32BE(4);
  if (version < 2 || version > 4) throw new Error(`git index version ${version} is not supported`);
  const count = buf.readUInt32BE(8);
  if (count > 1_000_000) throw new Error('git index too large');
  const entries: GitEntry[] = [];
  let at = 12;
  let previous = '';
  for (let i = 0; i < count; i++) {
    const start = at;
    if (at + 62 > buf.length) throw new Error('git index is cut off');
    const mode = buf.readUInt32BE(at + 24);
    const flags = buf.readUInt16BE(at + 60);
    at += 62;
    if (version >= 3 && flags & 0x4000) at += 2; // extended flags
    let path: string;
    if (version === 4) {
      // prefix-compressed: drop N bytes of the previous path, then a NUL-terminated suffix
      const [drop, next] = varint(buf, at);
      const end = buf.indexOf(0, next);
      if (end < 0 || drop > previous.length) throw new Error('git index is broken');
      path = previous.slice(0, previous.length - drop) + buf.toString('utf8', next, end);
      at = end + 1;
    } else {
      const end = buf.indexOf(0, at);
      if (end < 0) throw new Error('git index is broken');
      path = buf.toString('utf8', at, end);
      // entries are NUL-padded to a multiple of 8 bytes (1 to 8 NULs)
      at = start + Math.floor((end - start + 8) / 8) * 8;
    }
    previous = path;
    // a conflicted path appears once per stage: keep stage 0 or the first
    const stage = (flags >> 12) & 0x3;
    if (stage > 1) continue;
    entries.push({ path, mode });
  }
  // extensions follow; a split index keeps its entries in another file
  while (at + 8 <= buf.length - 20) {
    const sig = buf.toString('latin1', at, at + 4);
    if (sig === 'link') throw new Error('a split git index is not supported (git update-index --no-split-index)');
    at += 8 + buf.readUInt32BE(at + 4);
  }
  return entries;
}
