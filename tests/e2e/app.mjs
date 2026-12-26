// What Folio's browser-test runner needs to know about Skibbo (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs skibbo            [--grep words] [--browser webkit]
// Local only, never in CI. The rules, the rooms and the bots are tested in tests/*.mjs, a whole game with
// pictures in tools/qa.mjs; here is what only shows in a browser.
import assert from 'node:assert/strict';
import { createGame } from '../../server/rules.mjs';

const json = { 'content-type': 'application/json' };
const api = async (base, path, body, token) => {
  const r = await fetch(`${base}/api/rooms${path}`, { method: 'POST', headers: { ...json, ...(token ? { 'x-skibbo-token': token } : {}) }, body: JSON.stringify(body ?? {}) });
  const answer = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${answer?.error}`);
  return answer;
};

/** A table made on the server: `people` humans and `bots` bots, started if asked. */
async function table(base, { people = ['Anna'], bots = 0, start = false, settings } = {}) {
  const host = await api(base, '', { name: people[0], avatar: [1, 2, 3] });
  const seats = [host];
  const act = (action, body, seat = host) => api(base, `/${host.code}/${action}`, body, seat.token);
  for (const name of people.slice(1)) seats.push(await api(base, `/${host.code}/join`, { name, avatar: [4, 5, 6] }));
  for (let i = 0; i < bots; i++) await act('bot', { add: true });
  if (settings) await act('settings', settings);
  if (start) await act('start');
  return { code: host.code, seats, act };
}
/** Everyone's own view, kept open: a seat without a page would be played by the bot after 12 s. */
async function sit(base, tb) {
  const views = [];
  await Promise.all(
    tb.seats.map(async (seat, i) => {
      const r = await fetch(`${base}/api/rooms/${tb.code}/events?p=${encodeURIComponent(seat.player)}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      const read = async () => {
        const { done, value } = await reader.read();
        if (done) return false;
        text += value;
        for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
          const data = /^event: view\ndata: (.*)$/m.exec(text.slice(0, end));
          if (data) views[i] = JSON.parse(data[1]);
        }
        return true;
      };
      while (!views[i]) await read();
      void (async () => { while (await read()); })().catch(() => {});
    }),
  );
  return views;
}
/** Whoever's turn it is lays a hand card down, over the API, until `stop(view, seat in turn)`. */
async function playUntil(tb, views, stop) {
  for (const until = Date.now() + 25_000; Date.now() < until; await new Promise((r) => setTimeout(r, 15))) {
    if (views.some((v) => v.version !== views[0].version)) continue;
    const g = views[0].game;
    const i = views.findIndex((v) => v.game.seat === g.state.turn);
    if (stop(views[0], i)) return;
    if (i < 0) continue;
    const hand = views[i].game.state.hand;
    await tb.act('move', { move: hand.length ? { type: 'discard', card: hand[0], slot: g.state.turnNo % 4 } : { type: 'end' } }, tb.seats[i]).catch(() => {});
  }
  throw new Error('the table for the pages did not get there');
}
const isTurn = (n) => (_, i) => i === n;
/** What a page keeps to come back to its seat. */
const seatOf = (seat) => ({ [`skibbo:seat:${seat.code}`]: JSON.stringify({ player: seat.player, token: seat.token, at: Date.now() }) });
/** A started table of three where it's Anna's (the first seat's) turn. */
async function myMove(t, more = {}) {
  const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem'], start: true, ...more });
  const views = await sit(t.base, tb);
  await playUntil(tb, views, isTurn(0));
  return { tb, views };
}
const kept = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
/** A page of someone with a seat, at its table. */
async function at(t, tb, i = 0, options = {}) {
  const page = await t.page({ storage: seatOf(tb.seats[i]), ...options });
  await page.goto(`${options.base ?? t.base}/${tb.code}`);
  return page;
}

/** A game alone as the page keeps it, with you in turn and `mine` to change your seat. */
function soloGame({ bots = 2, mine = () => {}, target = 0 } = {}) {
  let seed = 7;
  const randomInt = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const state = createGame({ players: bots + 1, rules: { stock: 10, target, teams: false }, first: 0, randomInt });
  mine(state.seats[0], state);
  return {
    setup: { bots, level: 'apprentice', stock: 10, target, teams: false },
    people: [
      { name: 'Anna', avatar: [1, 2, 3], bot: false, online: true, gone: false },
      ...['Robo Rita', 'Bot Bernd', 'Joker Jule', 'Stapel Stefan', 'Nummer Nina'].slice(0, bots).map((name) => ({ name, avatar: [4, 5, 6], bot: true, level: 'apprentice', online: true, gone: false })),
    ],
    state, id: 'solo:e2e', events: [{ type: 'turn', seat: 0, turnNo: state.turnNo, n: 1 }], seq: 1,
  };
}
/** One move from winning: a single 1 left in the stock (card 0), and an empty pile for it. */
const oneLeft = () => soloGame({ mine: (seat, state) => { state.draw.push(...seat.stock); seat.stock = [0]; for (const pile of [state.draw, ...state.seats.map((s) => s.hand), ...state.seats.slice(1).map((s) => s.stock)]) for (let i; (i = pile.indexOf(0)) >= 0; ) pile.splice(i, 1); } });
const NAME = { 'skibbo:name': 'Anna' };
const solo = (game = soloGame()) => ({ ...NAME, 'skibbo:solo': JSON.stringify(game) });
const settings = (page) => page.locator('ewo-settings-button button').first();
/** Two taps on the same spot, as a finger does by accident on a phone. */
const tapTwice = async (page, locator) => { const b = await locator.boundingBox(); await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2, { delay: 30 }); };
const HAND = '.hand .plate-btn';
const middle = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

export default {
  // Every page has a game alone left open, too.
  seed: { 'skibbo:guide': '1', ...NAME, 'skibbo:solo': JSON.stringify(soloGame()) },
  async setup({ base }) {
    const people = ['Anna', 'Benedikt der Gro', 'Christiane-Marie', 'Wilhelmine Weiß'];
    const rules = { rules: { stock: 10, target: 500 } };
    const [lobby, empty, play, end] = await Promise.all([
      table(base, { people: people.slice(0, 2), bots: 4 }),
      table(base),
      table(base, { people, start: true, settings: rules }),
      table(base, { people, start: true, settings: rules }),
    ]);
    const views = await Promise.all([lobby, empty, play, end].map((tb) => sit(base, tb)));
    // Four turns each, so the discard piles are filled, and it's Anna's turn.
    await Promise.all([
      playUntil(play, views[2], (v, i) => v.game.state.turnNo > 16 && i === 0),
      playUntil(end, views[3], (v) => v.game.state.turnNo > 6).then(() => end.act('stop')),
    ]);
    for (const tb of [lobby, play, end]) for (const [k, v] of Object.entries(seatOf(tb.seats[0]))) this.seed[k] = v;
    return { lobby, empty, play, end };
  },
  align: ['.bar', 'main'],
  pages: [
    { name: 'home', path: '/', ready: '.home h1' },
    { name: 'alone', align: 'the table fills the screen', path: '/solo', ready: '.hand .plate-btn' },
    { name: 'join', path: (d) => `/${d.empty.code}`, ready: '.join h1', offline: false },
    { name: 'lobby', path: (d) => `/${d.lobby.code}`, ready: '.lobby .player', offline: false },
    { name: 'table', align: 'the table fills the screen', path: (d) => `/${d.play.code}`, ready: HAND, offline: false },
    { name: 'the end', path: (d) => `/${d.end.code}`, ready: '.final .standings tr', offline: false },
  ],
  storage: [
    { key: 'skibbo:solo', value: soloGame(), precious: true },
    { key: 'skibbo:record', value: { played: 12, won: 5 }, precious: true },
    { key: 'skibbo:solo-setup', value: { bots: 3, level: 'master', stock: 20, target: 500, teams: true } },
    { key: 'skibbo:avatar', value: [3, 4, 5], id: () => 'a seal' },
  ],
  sheets: [
    { name: 'settings', opener: settings },
    { name: 'how to play', opener: (page) => page.locator('.guide-row').first() },
    { name: 'your seal', page: 'lobby', opener: (page) => page.locator('.player.me') },
    { name: 'a player’s sheet', page: 'lobby', opener: (page) => page.locator('.player').nth(1) },
    { name: 'a bot’s sheet', page: 'lobby', opener: (page) => page.locator('.player').nth(2) },
    { name: 'settings at the table', page: 'table', opener: settings },
  ],
  sameWords: /^Benedikt der Gro$/,
  skip: { 'blocked storage': 'a seat lives in the storage, so tables ask for a name again; own test below' },
  tests: {
    'on a wide screen the lobby stands in two columns, Start in sight': async (t) => {
      const page = await t.page({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${t.base}/${t.data.lobby.code}`);
      const box = (selector) => page.locator(`.lobby ${selector}`).boundingBox();
      await page.locator('.lobby .go .btn').waitFor();
      const [seats, setup, start] = [await box('.seats'), await box('.setup'), await box('.go .btn')];
      assert.ok(setup.x >= seats.x + seats.width, 'the settings stand beside the table');
      assert.ok(start.y + start.height <= 900, `Start ends at ${start.y + start.height} px`);
      await page.setViewportSize({ width: 1099, height: 900 });
      assert.equal((await box('.setup')).x, (await box('.seats')).x, 'one column below 1100 px');
    },
    'nobody else’s stream shows a hand': async (t) => {
      const { tb } = await myMove(t);
      const page = await at(t, tb, 1);
      await page.locator('.hand').waitFor();
      const seen = await page.evaluate(async (code) => {
        const view = (q) => new Promise((done) => {
          const es = new EventSource(`/api/rooms/${code}/events${q}`);
          es.addEventListener('view', (e) => (es.close(), done(JSON.parse(e.data))));
        });
        const out = [];
        for (const { id } of (await view('')).players) out.push((await view(`?p=${encodeURIComponent(id)}`)).game.state.hand);
        return out;
      }, tb.code);
      assert.deepEqual(seen, [[], [], []]);
    },
    'alone: a new game, a turn by tapping, the bots answer': async (t) => {
      const page = await t.page(t.PHONE);
      await t.open(page, { path: '/', ready: '.home h1' });
      await page.locator('input[autocomplete=nickname]').fill('Anna');
      await page.locator('.home .btn.primary').first().click();
      await page.locator(HAND).first().waitFor({ timeout: 20_000 });
      const turnNo = async () => (await kept(page, 'skibbo:solo')).state.turnNo;
      await t.until(async () => (await kept(page, 'skibbo:solo')).state.turn === 0, 'my turn', 25_000);
      const before = await turnNo();
      await page.locator(HAND).first().click();
      await page.locator('[data-slot="2"]').click();
      await page.locator('.endb').click();
      await t.until(async () => (await turnNo()) > before, 'the next one’s turn');
      assert.equal((await kept(page, 'skibbo:solo')).state.seats[0].discards[2].length, 1);
      await page.reload();
      await page.locator('.hand').waitFor();
      assert.equal((await kept(page, 'skibbo:solo')).state.seats[0].discards[2].length, 1, 'the game is still there after a reload');
    },
    'alone, after a reload: win, and play again': async (t) => {
      const page = await t.page({ storage: solo(oneLeft()) });
      await page.goto(`${t.base}/solo`);
      await page.locator('[data-mystock]').first().click();
      await page.locator('[data-pile="0"]').click();
      await page.locator('.final').waitFor();
      assert.deepEqual(await kept(page, 'skibbo:record'), { played: 1, won: 1 });
      await page.locator('.final .btn.primary').click();
      await page.locator('.hand').waitFor({ timeout: 4000 });
    },
    'a damaged game alone opens the start page, not a broken table': async (t) => {
      const page = await t.page();
      const broken = [
        (g) => delete g.state.seats[1].discards,
        (g) => (g.state.draw = null),
        (g) => g.state.draw.pop(),
        (g) => (g.state.turn = 9),
        (g) => (g.people = []),
        (g) => (g.people[1].avatar = 'x'),
        (g) => (g.state.phase = 'roundEnd'),
        (g) => delete g.setup,
      ];
      for (const [i, harm] of broken.entries()) {
        const game = soloGame();
        harm(game);
        await t.store(page, { 'skibbo:solo': JSON.stringify(game) });
        await page.goto(`${t.base}/solo`);
        await page.locator('.home h1').waitFor({ timeout: 2500 }).catch(() => assert.fail(`damage ${i}: ${harm}`));
      }
      // Without its events the game is whole.
      await t.store(page, { 'skibbo:solo': JSON.stringify({ ...soloGame(), events: 'x', seq: null }) });
      await page.goto(`${t.base}/solo`);
      await page.locator(HAND).first().waitFor();
    },
    'two tabs keep one record': async (t) => {
      const page = await t.page({ storage: { ...solo(oneLeft()), 'skibbo:record': JSON.stringify({ played: 3, won: 1 }) } });
      await page.goto(`${t.base}/solo`);
      await page.locator('[data-mystock]').first().waitFor();
      const other = await page.context().newPage();
      await other.goto(t.base);
      await other.evaluate(() => localStorage.setItem('skibbo:record', JSON.stringify({ played: 7, won: 2 })));
      await page.locator('[data-mystock]').first().click();
      await page.locator('[data-pile="0"]').click();
      await page.locator('.final').waitFor();
      assert.deepEqual(await kept(page, 'skibbo:record'), { played: 8, won: 3 });
    },
    'a game finished in another tab: no button that does nothing': async (t) => {
      const page = await t.page({ storage: solo() });
      await page.goto(t.base);
      const resume = page.locator('.home .btn.navy').first();
      await resume.waitFor();
      const other = await page.context().newPage();
      await other.goto(t.base);
      await other.evaluate(() => localStorage.removeItem('skibbo:solo'));
      await page.waitForTimeout(300);
      if (await page.getByRole('button', { name: /Carry on|Continue|Resume/i }).count()) {
        await resume.click();
        await page.locator('.hand').waitFor({ timeout: 3000 });
      }
    },
    'keys belong to the open sheet, not to the table under it': async (t) => {
      const page = await t.page({ storage: solo() });
      await page.goto(`${t.base}/solo`);
      await page.locator(HAND).first().waitFor();
      await settings(page).click();
      const sw = page.locator('ewo-sheet[open] ewo-switch').first();
      await sw.waitFor();
      await page.waitForTimeout(400);
      const on = () => sw.evaluate((el) => el.checked);
      const was = await on();
      await sw.evaluate((el) => (el.shadowRoot?.querySelector('button, input, [role=switch]') ?? el).focus());
      await page.keyboard.press('Space');
      await t.until(async () => (await on()) !== was, 'Space turning the switch');
      await page.keyboard.press('1');
      assert.equal(await page.locator('.plate-btn.sel').count(), 0, 'a plate was lifted behind the sheet');
    },
    'keys: a plate from the hand, down, Enter': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb);
      await page.locator(HAND).first().waitFor();
      const no = views[0].game.state.turnNo;
      await page.keyboard.press('1');
      await page.keyboard.press('w');
      await page.locator('.endb').waitFor();
      await page.keyboard.press('Enter');
      await t.until(() => views[0].game.state.turnNo > no, 'the next turn');
      assert.equal(views[0].game.state.seats[views[0].game.seat].discards[1].length >= 1, true);
    },
    'dragging a plate down with the mouse': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb);
      await page.locator(HAND).first().waitFor();
      await t.still(page);
      await t.drag(page, await middle(page.locator(HAND).first()), await middle(page.locator('[data-slot="3"]')));
      const no = views[0].game.state.turnNo;
      await page.locator('.endb').click();
      await t.until(() => views[0].game.state.turnNo > no, 'the next turn');
    },
    'a second finger leaves no plate in the air': {
      only: 'chromium',
      run: async (t) => {
        const page = await t.page({ ...t.PHONE, storage: solo() });
        await page.goto(`${t.base}/solo`);
        await page.locator(HAND).nth(1).waitFor();
        await t.still(page);
        const [a, b] = [await middle(page.locator(HAND).nth(0)), await middle(page.locator(HAND).nth(2))];
        const touch = await t.touches(page);
        await touch('touchStart', [{ ...a, id: 0 }]);
        for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: a.x, y: a.y - i * 12, id: 0 }]);
        await page.locator('.dragged').waitFor();
        const first = { x: a.x, y: a.y - 60, id: 0 };
        await touch('touchStart', [first, { ...b, id: 1 }]);
        await touch('touchEnd', [first]);
        await touch('touchEnd', []);
        await page.waitForTimeout(500);
        assert.equal(await page.locator('.dragged').count(), 0, 'the plate still hangs in the air');
        assert.equal(await page.locator('.hand .away').count(), 0);
      },
    },
    'a drag the system takes away plays nothing': {
      only: 'chromium',
      run: async (t) => {
        const page = await t.page({ ...t.PHONE, storage: solo(oneLeft()) });
        await page.goto(`${t.base}/solo`);
        await page.locator('[data-mystock]').first().waitFor();
        await t.still(page);
        const [a, b] = [await middle(page.locator('[data-mystock]').first()), await middle(page.locator('[data-pile="0"]'))];
        const touch = await t.touches(page);
        await touch('touchStart', [a]);
        for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }]);
        await page.locator('.dragged').waitFor();
        await touch('touchCancel');
        await page.waitForTimeout(700);
        assert.equal(await page.locator('.final').count(), 0, 'the plate was played');
        assert.equal(await page.locator('.dragged').count(), 0);
      },
    },
    'a slow server doesn’t cost you your seat': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      let times = 0;
      await page.route('**/join', (route) => (++times <= 2 ? route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }) : route.continue()));
      t.quiet(/502/);
      await page.goto(`${t.base}/${tb.code}`);
      await page.locator(HAND).first().waitFor({ timeout: 12_000 });
    },
    'Back while a table opens stays on the page before': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.home h1').waitFor();
      await page.route('**/join', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); });
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.waitForTimeout(300);
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.waitForTimeout(2600);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.ok(await page.locator('.home h1').isVisible());
    },
    'Back, Forward and a reload at a table': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.locator(HAND).first().waitFor();
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.goForward();
      await page.locator(HAND).first().waitFor();
      await page.reload();
      await page.locator(HAND).first().waitFor();
    },
    'the connection drops and comes back': async (t) => {
      const { tb } = await myMove(t);
      const gate = await t.gate();
      t.quiet(/^console: Failed to load resource/); // the cut stream itself
      const page = await at(t, tb, 0, { base: gate.base });
      await page.locator(HAND).first().waitFor();
      const card = await page.locator(HAND).first().getAttribute('aria-label');
      gate.cut();
      await page.locator('ewo-connection[state=reconnecting]').waitFor({ state: 'attached', timeout: 8000 });
      gate.restore();
      await page.locator('ewo-connection[state=online]').waitFor({ state: 'attached', timeout: 20_000 });
      assert.equal(await page.locator(HAND).first().getAttribute('aria-label'), card);
    },
    'a move whose answer got lost in a long gap doesn’t lock the table': async (t) => {
      const { tb, views } = await myMove(t);
      const gate = await t.gate();
      t.quiet(/^console: Failed to load resource/);
      const page = await at(t, tb, 0, { base: gate.base });
      await page.locator(HAND).first().waitFor();
      // The server takes the move, the stream dies before its view arrives, and the table plays on for a while.
      await page.route('**/move', async (route) => {
        gate.cut();
        await tb.act('move', route.request().postDataJSON(), tb.seats[0]);
        const from = views[0].game.events.at(-1).n;
        await playUntil(tb, views, (v, i) => v.game.events.at(-1).n > from + 50 && i === 0);
        await route.fulfill({ status: 204 });
        gate.restore();
      });
      await page.keyboard.press('1');
      await page.keyboard.press('w');
      await page.keyboard.press('Enter');
      await t.until(async () => (await page.locator('ewo-connection[state=online]').count()) === 1 && views[0].game.state.turnNo > 15, 'the stream back', 30_000);
      await page.unroute('**/move');
      const no = views[0].game.state.turnNo;
      await page.waitForTimeout(600);
      await page.keyboard.press('1');
      await page.keyboard.press('q');
      await page.keyboard.press('Enter');
      await t.until(() => views[0].game.state.turnNo > no, 'my next move being possible');
    },
    'a refused move comes back into the hand': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb);
      await page.locator(HAND).nth(4).waitFor();
      t.quiet(/503/);
      let once = true;
      await page.route('**/move', (route) => (once ? ((once = false), route.fulfill({ status: 503, body: '' })) : route.continue()));
      const lay = async () => { for (const key of ['1', 'q', 'Enter']) await page.keyboard.press(key); };
      await lay();
      await page.locator('.status.error').waitFor();
      await page.waitForTimeout(500);
      assert.equal(await page.locator(HAND).count(), 5);
      const no = views[0].game.state.turnNo;
      await lay();
      await t.until(() => views[0].game.state.turnNo > no, 'the second try');
    },
    'a table with the storage blocked': async (t) => {
      const page = await t.page({ prefs: false });
      await page.addInitScript(() => {
        for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: () => { throw new DOMException('e2e', 'SecurityError'); } });
      });
      await page.goto(t.base);
      await page.locator('input[autocomplete=nickname]').fill('Anna');
      await page.locator('.home .btn.navy').last().click();
      await page.locator('.lobby').waitFor();
      await page.waitForTimeout(400); // src/lib/scrolling.ts: nothing to click while the page scrolls
      await page.getByRole('button', { name: /Bot/ }).last().click();
      await page.locator('.lobby .player').nth(1).waitFor();
      await page.locator('.go .btn.primary').click();
      await page.locator('.hand').waitFor();
    },
    'the host leaves, the table goes on': async (t) => {
      const { tb } = await myMove(t);
      const [anna, ben] = [await at(t, tb, 0, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), await at(t, tb, 1)];
      await ben.locator('.hand').waitFor();
      await anna.locator(HAND).first().waitFor();
      await settings(anna).click();
      // "Yes, end it" comes up where "End the game" was: a double tap only asks.
      await anna.waitForTimeout(600);
      await tapTwice(anna, anna.locator('ewo-sheet[open] .game .pair button').first());
      await anna.waitForTimeout(700);
      await anna.getByRole('button', { name: 'Keep playing' }).click();
      await anna.getByRole('button', { name: /Leave/ }).first().click();
      await anna.waitForTimeout(600);
      await anna.locator('.danger-fill').click();
      await anna.locator('.home h1').waitFor();
      assert.equal(await kept(anna, `skibbo:seat:${tb.code}`), null);
      await settings(ben).click();
      await ben.getByRole('button', { name: /End/ }).first().click();
      await ben.waitForTimeout(600);
      await ben.locator('.danger-fill').click();
      await ben.locator('.final').waitFor();
    },
    'a table that is gone says so': async (t) => {
      const page = await t.page({ storage: seatOf({ code: 'BCDF', player: 'x', token: 'y' }) });
      t.quiet(/404/);
      await page.goto(`${t.base}/BCDF`);
      await page.locator('.gone .btn').click();
      await page.locator('.home h1').waitFor();
    },
  },
};
