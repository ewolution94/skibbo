// Whose stream is whose. Every page gets everyone's public id, so an id must never open that player's view (their
// hand): only the seat's own key does, and no page is ever sent anyone's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRooms } from '../server/rooms.mjs';

const NAMES = ['Anna', 'Ben', 'Lea'];

/** A clock that stands still: no bot moves and no timer outlives the test. */
const STILL = { now: () => 1_000_000, setTimeout: () => ({}), clearTimeout: () => {} };

/** A page on the stream that `key` opens, with everything it was sent. */
function open(rooms, code, key) {
  const page = { sent: [], view: null };
  page.close = rooms.subscribe(code, key, (event, data) => {
    page.sent.push(data);
    if (event === 'view') page.view = JSON.parse(data);
  });
  return page;
}

test('a public id opens nobody’s view: only the seat’s own key does', (t) => {
  const rooms = createRooms({ clock: STILL });
  const seats = [rooms.create({ name: NAMES[0] })];
  const { code } = seats[0];
  for (const name of NAMES.slice(1)) seats.push(rooms.join(code, { name }));
  const pages = seats.map((s) => open(rooms, code, s.player));
  const screen = open(rooms, code, null);
  t.after(() => [...pages, screen].forEach((p) => p.close()));
  rooms.act(code, seats[0].token, 'start', {});

  const ids = pages.map((p) => p.view.me);
  assert.equal(new Set(ids).size, NAMES.length);
  assert.ok(pages.some((p) => JSON.stringify({ ...p.view, me: null }) !== JSON.stringify(screen.view)), 'nobody has a secret: this proves nothing');
  for (const key of [...ids, '', 'x', seats[0].token, {}, [], 0]) {
    const page = open(rooms, code, key);
    assert.equal(page.view.me, null);
    assert.deepEqual(page.view, open(rooms, code, null).view);
    page.close();
  }
  const sent = JSON.stringify([...pages, screen].map((p) => p.sent));
  for (const s of seats) assert.ok(!sent.includes(s.player) && !sent.includes(s.token), 'a key or a token was sent out');
});
