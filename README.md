# PokéBattle Arena (private, friends only)

1v1 MVP: lobby → IPL-style auction → shop → turn-based battle → results.
Server-authoritative (Colyseus): the server owns timers, bids, purses and every damage roll.

## Run locally (Node 20+)

    npm install
    npm run dev          # game server on :2567, client on http://localhost:5173

Open http://localhost:5173, create a room, and send the room code or invite link to a friend
on the same network (use your computer's LAN IP instead of localhost).

## Other commands

    npm test             # Vitest: auction rules + battle engine
    npm run typecheck
    npm run import-data  # one-time PokeAPI import (already done; data is committed)

## Layout

- `shared/` card types, auction rules, battle engine, items (pure functions, tested), `data/` imported cards + type chart
- `server/` Colyseus `MatchRoom` (sends each player a filtered view; hidden info never leaves the server)
- `client/` React + Vite UI, artwork in `public/art/`
- `scripts/import-pokeapi.ts` one-time import of 71 Pokémon. Edit `IDS` to change the roster.

Tuning knobs: `shared/src/battle.ts` (HP scaling, DAMAGE_SCALE, energy), `scripts/import-pokeapi.ts` (base prices, move picks),
`server/src/MatchRoom.ts` (fast-skip, shop and turn timers).
