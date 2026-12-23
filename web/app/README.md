# The map app

Pick a network and a planner, press play, and watch vehicles drive, queue and charge.
Follow the whole fleet, or one car between two places you choose.
Then build a station, or enlarge one, and see what it changes.
Everything runs in the browser: there is no server, and no data leaves the device.

## Run it

Build the [browser engine](../engine/README.md) first, then:

```bash
cd web/app
npm install
npm run dev
```

`npm run build` writes a static site to `web/app/dist/`, which any web host can serve
from any folder. `npm test` checks the replay against the engine on every dataset.

## How it fits together

| file | |
|---|---|
| `useSimulation.ts` | asks the engine, and drops answers to questions since changed |
| `replay.ts` | turns the [event log](../../docs/json-output.md#event-log) into "where is everything at hour *t*" |
| `clock.ts` | playback time; the map follows every frame, the panels a few times a second |
| `MapView.tsx` | MapLibre for the map, deck.gl for everything that moves |
| `BuildPanel.tsx`, `siting.ts` | building a station, and what it changed |
| `useSiteRanking.ts` | tries every free place, in an engine of its own so it can be stopped |
| `TripPanel.tsx`, `trip.ts` | one vehicle's trip: choosing it, its stops, and its marks on the map |
| `Setup.tsx`, `Playback.tsx`, `Panels.tsx` | the controls and results |
| `datasets.ts` | the networks on offer; add one here after adding it to `data/` |

The engine runs once per question. Playing and scrubbing only read its log, so moving
through time costs nothing.

## Worth knowing

- **Background map.** Tiles come from [OpenFreeMap](https://openfreemap.org), so that
  service sees which area is viewed. Without it the app draws on a plain background.
- **Roads are straight lines** between places. The datasets hold distances, not shapes.
- **One car travels alone.** It never meets a queue; the whole fleet does.
- **One station at a time.** Building a second undoes the first, and only places in the
  dataset can be built on, not any point along a road. The cost of building is not counted.
- **Finding the best places** ignores a station already built, and only tries places with none.
- **Every place needs a position.** A dataset without coordinates will not load here.
