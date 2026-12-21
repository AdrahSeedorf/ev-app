# The engine in a browser

The C++ engine compiled to WebAssembly, running in a Web Worker. It gives the same
answers as the command line, to the last digit; `check.mjs` proves it.

## Build

Needs [Emscripten](https://emscripten.org/docs/getting_started/downloads.html) (CI uses
7.0.5). With the SDK in `~/emsdk`:

```bash
source ~/emsdk/emsdk_env.sh
emcmake cmake --preset web
cmake --build --preset web
```

That writes `web/engine/dist/`, which is not committed.

## Check and try

```bash
node web/engine/check.mjs      # needs the command line built too, to compare with
python3 -m http.server 8000    # then open http://localhost:8000/web/engine/demo.html
```

## Use

```js
import { EngineClient, fetchDataset } from './client.js';

const engine = new EngineClient();
const { config, vehicle, station } = await engine.load(await fetchDataset('/data/sydney'));
await engine.configure({ valueOfTimePerHour: 30 });

const comparison = await engine.compare();
const run = await engine.simulate({ planner: 'optimal', events: true });
const plan = await engine.route({ from: 0, to: 11, vehicle: { capacity: 75, level: 40 } });
const sites = await engine.site({ station: { servers: 6 }, top: 5 });

await engine.build({ node: sites.sites[0].node, station: { servers: 6 } });
const after = await engine.simulate({ planner: 'optimal' });
await engine.unbuild();
```

- Results are the documents in [json-output.md](../../docs/json-output.md), as objects.
- `load` returns the domain's defaults and resets the config. `configure` replaces the
  config: anything you leave out goes back to its default.
- `build` adds a station, or replaces the one at that node, for every later call. Only one
  at a time: building again undoes the last. `unbuild` or `load` removes it.
- Mistakes reject the promise with a message fit to show.
- `terminate()` is the only way to stop a run early. Make a new client afterwards.

| file | |
|---|---|
| `client.js` | what a page imports; talks to the worker |
| `worker.js` | runs the engine off the page's thread |
| `engine.js` | the engine itself, in the current thread |
| `../../src/wasm.cpp` | the C++ side |
