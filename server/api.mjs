// The rooms over HTTP, on Folio's shared room API (vendor/ewo/server/room-api.mjs): the routes, body
// limits, errors and the event stream are there; here is what's Skibbo's.
//
// The actions a page posts to /api/rooms/:code/<action>, with its token in `x-skibbo-token`: settings, sit,
// move, order, shuffle, start, stop, rematch, bot, avatar, kick, leave. In a game, `move` carries one move
// of the turn: {move: {type: 'play', card, pile, from, slot?, owner?}}, {move: {type: 'discard', card, slot}}
// or {move: {type: 'end'}}.
//
// The stream's one event: `view` (the room as this page may see it, on every change).

import { GameError, CLOCKS, DEFAULT_SETTINGS, LIMITS, MOVE_SECONDS } from './rooms.mjs';
import { PLAYERS, RULES, STOCKS } from './rules.mjs';
import { LEVELS } from './bots.mjs';
import { createRoomApi } from '../vendor/ewo/server/room-api.mjs';

/**
 * @param {{ games: ReturnType<typeof import('./rooms.mjs').createRooms> }} options
 */
export function createApi({ games }) {
  return createRoomApi({
    games,
    token: 'x-skibbo-token',
    errors: [GameError],
    config: () => ({
      clocks: CLOCKS,
      moveSeconds: MOVE_SECONDS,
      players: PLAYERS,
      seats: LIMITS.seats,
      stocks: STOCKS,
      levels: LEVELS,
      defaults: { ...DEFAULT_SETTINGS, rules: RULES },
    }),
  });
}
