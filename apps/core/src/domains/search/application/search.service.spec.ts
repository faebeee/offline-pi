import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold, score, snippet, words } from './search.service';

test('a query is folded into words; one letter searches nothing', () => {
  assert.deepEqual(words('  Zürich  Water '), ['zurich', 'water']);
  assert.deepEqual(words('a'), []);
  assert.equal(fold('Ärztin'), 'arztin');
});

test('every word must match; a title that starts with the first word ranks first', () => {
  assert.equal(score(['wat'], 'Water filter'), 0);
  assert.equal(score(['filter'], 'Water filter'), 1);
  assert.equal(score(['north'], 'Water filter', 'north well'), 2);
  assert.equal(score(['water', 'north'], 'Water filter'), null);
  assert.equal(score(['water', 'north'], 'Water filter', 'at the north well'), 0);
});

test('a snippet shows the text around the first word found, on one line', () => {
  const text = `${'x '.repeat(60)}the\nwell is dry ${'y '.repeat(60)}`;
  const s = snippet(['well'], text)!;
  assert.ok(s.startsWith('…') && s.endsWith('…'));
  assert.ok(s.includes('the well is dry'));
  assert.equal(snippet(['a'], '   '), null);
});
