// Production server: the tables (server/api.mjs) on Folio's shared server
// (vendor/ewo/server), which brings the built page from ../dist, the headers, the Census and feedback
// forwarders and Dashboard's defaults (the manifest is public/ewo.config.json). No dependencies.
//
//   PORT=8080 HOST=0.0.0.0 node server/server.mjs
//
// The environment variables are in the README.

import { createApi } from './api.mjs';
import { createRooms } from './rooms.mjs';
import { serve } from '../vendor/ewo/server/serve.mjs';

const games = createRooms();
const api = createApi({ games });

await serve({
  name: 'Skibbo',
  slug: 'skibbo',
  root: new URL('..', import.meta.url),
  census: process.env.SKIBBO_CENSUS,
  handlers: [api.handle],
  // Hands the host's seat on, runs out the clocks, clears out empty rooms (server/rooms.mjs → tick).
  tick: () => games.tick(),
  // The open event streams first: they'd hold the shutdown up.
  close: () => {
    api.close();
    games.close();
  },
});
