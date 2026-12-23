// What a page uses: the methods of engine.js, each returning a promise, with the work
// done in a worker. Calls are answered in the order they were made.
//
//   const engine = new EngineClient();
//   await engine.load(await fetchDataset('/data/hume'));
//   const run = await engine.simulate({ planner: 'optimal', events: true });

export class EngineClient {
  #worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  #waiting = new Map();
  #lastId = 0;
  #dead = null;

  constructor() {
    this.#worker.onmessage = ({ data: { id, result, error } }) => {
      const { resolve, reject } = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error === undefined) resolve(result);
      else reject(new Error(error));
    };
    // The worker itself failed, for example because its script could not be fetched.
    this.#worker.onerror = (event) => this.#stop(event.message || 'the engine could not be started');
  }

  planners() { return this.#call('planners'); }
  load(dataset) { return this.#call('load', dataset); }
  configure(config) { return this.#call('configure', config); }
  build(options) { return this.#call('build', options); }
  unbuild() { return this.#call('unbuild'); }
  describe() { return this.#call('describe'); }
  simulate(options) { return this.#call('simulate', options); }
  compare() { return this.#call('compare'); }
  route(options) { return this.#call('route', options); }
  site(options) { return this.#call('site', options); }

  /**
   * Stop now, abandoning any calls in progress. A run cannot be interrupted any other
   * way; to carry on, make a new client and load the dataset again.
   */
  terminate() { this.#stop('the engine was stopped'); }

  #call(method, ...args) {
    if (this.#dead) return Promise.reject(new Error(this.#dead));
    return new Promise((resolve, reject) => {
      const id = ++this.#lastId;
      this.#waiting.set(id, { resolve, reject });
      this.#worker.postMessage({ id, method, args });
    });
  }

  #stop(why) {
    this.#dead = why;
    this.#worker.terminate();
    for (const { reject } of this.#waiting.values()) reject(new Error(why));
    this.#waiting.clear();
  }
}

/** Fetch a dataset directory, ready for `load`. `demands.csv` and `domain.txt` may be absent. */
export async function fetchDataset(url, name = url) {
  const text = async (file, optional) => {
    const response = await fetch(`${url}/${file}`);
    // Development servers often answer a missing file with the app's own page.
    const missing = !response.ok || (response.headers.get('content-type') ?? '').includes('text/html');
    if (!missing) return response.text();
    if (optional && (response.ok || response.status === 404)) return '';
    throw new Error(`could not fetch ${url}/${file}`);
  };
  const [nodes, edges, demands, domain] = await Promise.all([
    text('nodes.csv'), text('edges.csv'), text('demands.csv', true), text('domain.txt', true),
  ]);
  return { name, nodes, edges, demands, domain };
}
