// A game's rooms over HTTP: JSON for moves, Server-Sent Events for the live room. The nine games with
// rooms had this file each, the same but for the options below. Handed to serve() as a handler:
//
//   const api = createRoomApi({ games, token: 'x-stichle-token', errors: [GameError], config: () => ({ … }) });
//   await serve({ …, handlers: [api.handle], close: () => { api.close(); games.close(); } });
//
//   GET  /api/config                      the choices the lobby offers
//   POST /api/rooms                       a new room; you're its host → {code, player, token}
//   GET  /api/rooms/:code                 does it exist, is it full → {code, phase, players, full}
//   POST /api/rooms/:code/join            a seat (the same one again with your token)
//   GET  /api/rooms/:code/events?p=<id>   the room for one page (SSE); without `p`, for the big screen
//   GET  /api/rooms/:code/<extra>         a game's own (`gets`)
//   POST /api/rooms/:code/<action>        everything else, with the player's token in the token header
//
// Errors are `{ "error": "<code>" }` with a status, plus the error's own detail; the client words them.
//
// Why SSE and not WebSockets: everything these servers push fits SSE, Node has no WebSocket server
// built in, and SSE runs through Cloudflare's tunnel. Node's built-ins only, no dependencies.
//
// This is Folio's (packages/server); an app's copy in vendor/ewo/server is never changed there.

/** What this file refuses by itself, before a game is asked. */
class ApiError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** Cloudflare drops a stream that's quiet for 100 s. */
const HEARTBEAT = 20_000;
const ROOM_PATH = /^\/api\/rooms\/([A-Za-z]{4})(?:\/([a-z]+))?$/;

/**
 * @typedef {{ code: string, status: number, detail?: Record<string, unknown> }} Refusal
 *
 * @typedef {{
 *   create: (body: any) => unknown,
 *   join: (code: string, body: any) => unknown,
 *   info: (code: string) => unknown,
 *   act: (code: string, token: any, action: string, body: any) => unknown,
 *   subscribe: (code: string, player: string | null, send: any) => () => void,
 * }} Rooms
 *
 * @param {{
 *   games: Rooms,
 *   token: string,
 *   errors: (new (...args: any[]) => Error & Refusal)[],
 *   config: () => unknown,
 *   gets?: Record<string, (code: string, token: string | undefined) => unknown>,
 *   limit?: number,
 *   limits?: Record<string, number>,
 *   named?: boolean,
 * }} options
 *   games   the rooms. create and join get the request's body as it was sent, so they take what they
 *           know out of it and check it; info answers nothing for a room that isn't there, and
 *           subscribe throws
 *   token   the header a player's token comes in, in small letters: x-<game>-token
 *   errors  the game's own error classes, answered with their code and status; any other error is a 500
 *   config  what /api/config answers
 *   gets    a game's further GETs under a room, by name
 *   limit   the largest body in bytes
 *   limits  the same for single actions
 *   named   whether the stream's events have names: send(event, data). Vollmond and Schätzle have one
 *           unnamed event and get send(data)
 */
export function createRoomApi({ games, token, errors, config, gets = {}, limit = 8 * 1024, limits = {}, named = true }) {
  /** @type {Set<import('node:http').ServerResponse>} */
  const streams = new Set();
  const refusals = [ApiError, ...errors];

  function json(res, status, body) {
    const text = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    });
    res.end(text);
  }

  async function readJson(req, most) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new ApiError('json', 415);
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > most) throw new ApiError('too-large', 413);
      chunks.push(chunk);
    }
    if (!size) return {};
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return body && typeof body === 'object' ? body : {};
    } catch {
      throw new ApiError('json', 400);
    }
  }

  function only(req, method) {
    if (req.method !== method) throw new ApiError('method', 405);
  }

  function events(req, res, code, player) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 4000\n\n');
    streams.add(res);
    let unsubscribe = () => {};
    const write = (text) => {
      if (!res.writableEnded) res.write(text);
    };
    const send = named ? (event, data) => write(`event: ${event}\ndata: ${data}\n\n`) : (data) => write(`data: ${data}\n\n`);
    try {
      unsubscribe = games.subscribe(code, player, send);
    } catch {
      const gone = JSON.stringify({ code: code.toUpperCase(), phase: 'gone' });
      if (named) send('view', gone);
      else send(gone);
      streams.delete(res);
      res.end();
      return;
    }
    // A named event, not a comment: the page sees it, and a stream that went quiet longer than two
    // beats is one it reopens (plans/live-connection.md). `data` mustn't be empty, or it's never sent on.
    const beat = setInterval(() => write('event: ping\ndata: 1\n\n'), HEARTBEAT);
    beat.unref?.();
    const done = () => {
      clearInterval(beat);
      streams.delete(res);
      unsubscribe();
    };
    req.on('close', done);
    res.on('error', done);
  }

  async function route(req, res, url) {
    const { pathname } = url;
    if (pathname === '/api/config') {
      only(req, 'GET');
      return json(res, 200, config());
    }
    if (pathname === '/api/rooms') {
      only(req, 'POST');
      return json(res, 201, games.create(await readJson(req, limit)));
    }

    const match = ROOM_PATH.exec(pathname);
    if (!match) throw new ApiError('not-found', 404);
    const [, code, action] = match;

    if (!action) {
      only(req, 'GET');
      const info = games.info(code);
      if (!info) throw new ApiError('no-room', 404);
      return json(res, 200, info);
    }
    if (action === 'events') {
      only(req, 'GET');
      return events(req, res, code, url.searchParams.get('p'));
    }
    if (Object.hasOwn(gets, action)) {
      only(req, 'GET');
      return json(res, 200, gets[action](code, req.headers[token]));
    }

    only(req, 'POST');
    const body = await readJson(req, Object.hasOwn(limits, action) ? limits[action] : limit);
    if (action === 'join') return json(res, 200, games.join(code, body));
    await games.act(code, req.headers[token], action, body);
    res.writeHead(204, { 'cache-control': 'no-store' }).end();
  }

  return {
    /**
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @returns {Promise<boolean>} true when the request was ours (anything under /api/)
     */
    async handle(req, res) {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return false;
      try {
        await route(req, res, url);
      } catch (error) {
        if (!refusals.some((known) => error instanceof known)) throw error;
        if (!res.headersSent) json(res, error.status, { error: error.code, ...(error.detail ?? {}) });
      }
      return true;
    },
    /** Ends every open stream, so shutdown doesn't wait for them (learnings/node-server.md). */
    close() {
      for (const res of streams) res.end();
      streams.clear();
    },
  };
}
