// Runs the engine off the page's thread. Speaks only to client.js: `{id, method, args}`
// in, `{id, result}` or `{id, error}` out, one reply per request.

import { createEngine } from './engine.js';

const METHODS = ['load', 'configure', 'describe', 'simulate', 'compare', 'route', 'site'];
const ready = createEngine();
// Each request reports a failed start for itself; this stops it being reported twice.
ready.catch(() => {});

self.onmessage = async ({ data: { id, method, args } }) => {
  try {
    const engine = await ready;
    if (method === 'planners') self.postMessage({ id, result: engine.planners });
    else if (METHODS.includes(method)) self.postMessage({ id, result: engine[method](...args) });
    else throw new Error(`unknown method '${method}'`);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
