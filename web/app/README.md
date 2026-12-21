# The map app

Pick a network and a planner, press play, and watch vehicles drive, queue and charge.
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
| `Setup.tsx`, `Playback.tsx`, `Panels.tsx` | the controls and results |
| `datasets.ts` | the networks on offer; add one here after adding it to `data/` |

The engine runs once per question. Playing and scrubbing only read its log, so moving
through time costs nothing.

## Worth knowing

- **Background map.** Tiles come from [OpenFreeMap](https://openfreemap.org), so that
  service sees which area is viewed. Without it the app draws on a plain background.
- **Roads are straight lines** between places. The datasets hold distances, not shapes.
- **Every place needs a position.** A dataset without coordinates will not load here.
