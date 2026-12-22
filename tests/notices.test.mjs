import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The words for an update notice, written with the commit that has the Release-note trailer, newest
// first: { note, title: { en, de }, body: { de }, href }, `note` being that sentence letter for letter.
// Dashboard fills its form with them (plans/update-notices.md in the workspace). A draft it can't use
// would only be missing there, without a word, so its limits are checked here.
const { notices } = JSON.parse(readFileSync(new URL('../public/ewo.config.json', import.meta.url), 'utf8'));

test('every notice draft names its note, a short title and the text in both languages, and a page', () => {
  assert.ok(notices.length <= 20, 'drop the oldest');
  for (const { note, title, body, href } of notices) {
    assert.ok(note.length <= 240 && note.endsWith('.'), note);
    for (const words of [title.en, title.de]) assert.ok(words.length > 0 && words.length <= 40, words);
    assert.ok(body.de.length > 0 && body.de.length <= 240, body.de);
    assert.match(href, /^\/(?![/\\])[^\s\\]*$/);
  }
  assert.equal(new Set(notices.map(({ note }) => note)).size, notices.length);
});
