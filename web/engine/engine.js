// The engine, in this thread. Pages should use client.js instead, which runs it in a
// worker: comparing planners on a large network takes long enough to freeze a page.
// This is what the worker runs, and what the parity check runs under Node.
//
// Results are the documents described in docs/json-output.md, already parsed.

import createModule from './dist/evnet.mjs';

/** Lay `given` over `defaults`, refusing names that mean nothing rather than ignoring them. */
function merge(defaults, given, what) {
  for (const key of Object.keys(given)) {
    if (!(key in defaults)) throw new Error(`unknown ${what} option '${key}'`);
    if (typeof given[key] !== 'number') throw new Error(`${what} option '${key}' must be a number`);
  }
  return { ...defaults, ...given };
}

function unwrap(envelope) {
  const { ok, result, error } = JSON.parse(envelope);
  if (!ok) throw new Error(error);
  return result;
}

export class Engine {
  #core;
  #defaults = null;

  constructor(module) {
    this.#core = new module.Engine();
    /** Planner names, in the order `compare` reports them. */
    this.planners = JSON.parse(module.planners());
  }

  /**
   * Load a dataset from the text of its files; `demands` and `domain` are optional.
   * Resets the config. Returns the domain's defaults: `{config, vehicle, station}`.
   */
  load({ name = '', nodes, edges, demands = '', domain = '' }) {
    this.#defaults = unwrap(this.#core.load(name, nodes, edges, demands, domain));
    return this.#defaults;
  }

  /** Set the assumptions for later calls. Anything not given goes back to its default. */
  configure(config = {}) {
    unwrap(this.#core.configure(merge(this.#need().config, config, 'config')));
  }

  /**
   * Build a station at a node, or replace the one there, for every later call until
   * `unbuild` or `load`. Only one at a time: building again undoes the last.
   */
  build({ node, station = {} }) {
    unwrap(this.#core.build(node, merge(this.#need().station, station, 'station')));
  }

  /** Go back to the stations that were loaded. */
  unbuild() {
    unwrap(this.#core.unbuild());
  }

  /** Places, stations and roads. */
  describe() {
    return unwrap(this.#core.describe());
  }

  /** Run the fleet under one planner; `events` adds the log needed to animate it. */
  simulate({ planner = 'generalised', events = false } = {}) {
    return unwrap(this.#core.simulate(planner, events));
  }

  /** Run the fleet under every planner. */
  compare() {
    return unwrap(this.#core.compare());
  }

  /** Plan one trip. `from` and `to` are node ids; `vehicle` may override the defaults. */
  route({ from, to, planner = 'generalised', vehicle = {} }) {
    const chosen = merge(this.#need().vehicle, vehicle, 'vehicle');
    return unwrap(this.#core.route(planner, { ...chosen, origin: from, destination: to }));
  }

  /** Rank places to build a station. `top: 0` returns them all. */
  site({ planner = 'generalised', station = {}, top = 0 } = {}) {
    return unwrap(this.#core.site(planner, merge(this.#need().station, station, 'station'), top));
  }

  #need() {
    if (!this.#defaults) throw new Error('no dataset is loaded');
    return this.#defaults;
  }
}

/** `moduleOptions` go to Emscripten, e.g. `locateFile` if the .wasm is served elsewhere. */
export async function createEngine(moduleOptions = {}) {
  return new Engine(await createModule(moduleOptions));
}
