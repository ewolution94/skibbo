// An app's production server, all but the app itself: the health check, the security headers, the
// Census and feedback forwarders, the built page with Dashboard's values in it, and the shutdown.
// Node's built-ins only, no dependencies.
//
// This is Folio's (packages/server). An app keeps a copy in vendor/ewo/server: change it in Folio and
// vendor again (npm run vendor -- --server <app>), never in the app. plans/shared-game-server.md in
// the workspace has the why.
//
//   await serve({
//     name: 'Stichle',
//     slug: 'stichle',
//     root: new URL('..', import.meta.url),
//     census: process.env.STICHLE_CENSUS,
//     handlers: [api.handle],
//     tick: () => games.tick(),
//     close: () => { api.close(); games.close(); },
//   });
//
// From the environment: PORT (or --port), HOST, and DASHBOARD_URL (Dashboard's internal port, for its
// values and the feedback button; without it the page ships its built-in values and has no button).

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCensus } from './census.mjs';
import { createFeedback } from './feedback.mjs';
import { securityHeaders } from './headers.mjs';
import { createStatic } from './static.mjs';
import { createConfig } from '../elements/config-server.js';

const TICK = 5000;

/** Whether an address can be read at all: "//" can't, and `new URL` throws on it. */
const parses = (url) => URL.canParse(url, 'http://localhost');

/**
 * @typedef {(req: http.IncomingMessage, res: http.ServerResponse) => Promise<boolean>} Handler
 *   true when the request was this handler's and has been answered
 *
 * @param {{
 *   name: string,
 *   slug: string,
 *   root: URL,
 *   census?: string,
 *   csp?: Record<string, string[]>,
 *   handlers?: Handler[],
 *   upgrade?: (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => boolean,
 *   tick?: () => void,
 *   close?: () => void,
 * }} options
 *   name      for the log
 *   slug      the app's name in Census and Dashboard
 *   root      the app's folder: dist/ in it is served, with its ewo.config.json as the manifest
 *   census    Census's ingest origin, e.g. http://census:4901; empty counts nothing
 *   csp       sources to add to the shared policy, by directive
 *   handlers  the app's own routes, asked in order after the forwarders and before the files
 *   upgrade   a WebSocket (or other) upgrade: true when the app took the socket; otherwise it's closed
 *   tick      called every five seconds
 *   close     on shutdown, before the server closes: ends open streams, stops timers
 */
export async function serve({ name, slug, root, census: censusTarget = '', csp, handlers = [], upgrade, tick, close }) {
  const portFlag = process.argv.indexOf('--port');
  const port = Number(portFlag > -1 ? process.argv[portFlag + 1] : (process.env.PORT ?? 8080));
  const host = process.env.HOST ?? '0.0.0.0';
  const dashboard = process.env.DASHBOARD_URL ?? '';
  const dist = path.resolve(fileURLToPath(new URL('dist', root)));

  const headers = Object.entries(securityHeaders(csp));
  const routes = [createCensus({ target: censusTarget, site: slug }), createFeedback({ target: dashboard, site: slug }), ...handlers];

  // Dashboard's values for the app (what a device that hasn't picked starts from), checked against the
  // manifest. Until Dashboard answers, and whenever it's down, the built-in ones: the page as it
  // ships. Never part of /healthz. The manifest is the built one, or public/'s before a build (an app's
  // tests may start its server without one).
  const manifest = await readFile(path.join(dist, 'ewo.config.json'), 'utf8').catch(() => readFile(fileURLToPath(new URL('public/ewo.config.json', root)), 'utf8'));
  const config = createConfig({ manifest: JSON.parse(manifest), url: dashboard });
  config.start();
  const serveStatic = createStatic({ dist, config });

  const ticker = tick && setInterval(tick, TICK);
  ticker?.unref();

  const server = http.createServer(async (req, res) => {
    if (req.url === '/healthz') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');

    for (const [header, value] of headers) res.setHeader(header, value);
    // The address is whatever the client typed: from here on it parses.
    if (!parses(req.url)) return res.writeHead(400, { 'content-type': 'text/plain' }).end('Bad request');

    try {
      for (const route of routes) if (await route(req, res)) return;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      await serveStatic(req, res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500).end('Internal error');
      else res.destroy();
    }
  });

  if (upgrade) {
    // Nothing above this listener catches, so a throw or an unheard socket error in it would stop the
    // server and everything running on it.
    server.on('upgrade', (req, socket, head) => {
      // Node takes its own error listener off an upgraded socket: a refused one that resets needs ours.
      socket.on('error', () => socket.destroy());
      if (!parses(req.url)) return void socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      try {
        if (!upgrade(req, socket, head)) socket.destroy();
      } catch (err) {
        console.error(err);
        socket.destroy();
      }
    });
  }

  // Docker stops containers with SIGTERM, which Node ignores as PID 1 unless handled; without
  // this, every Watchtower update waits out the 10 s grace period and then kills us.
  // Open event streams would hold server.close() open, so the app ends them first.
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      clearInterval(ticker);
      close?.();
      server.close(() => process.exit(0));
      server.closeAllConnections();
      setTimeout(() => process.exit(0), 2000).unref();
    });
  }

  server.listen(port, host, () => {
    console.log(`${name} listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}
