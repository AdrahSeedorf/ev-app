#!/usr/bin/env node
// The browser engine must give the answers the command line gives, to the last digit.
// Runs both on every dataset and compares whole documents, then checks that the
// browser side refuses what it should.
//
//   node web/engine/check.mjs [path/to/evnet]

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createEngine } from './engine.js';

process.chdir(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const native = process.argv[2] ?? ['build/evnet', 'build/release/evnet', 'build/release-werror/evnet'].find(existsSync);
assert(native && existsSync(native), 'build the command line first: cmake --preset release && cmake --build --preset release');

const cli = (...args) =>
  JSON.parse(execFileSync(native, [...args.map(String), '--format', 'json'], { maxBuffer: 1 << 28 }));
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

const engine = await createEngine();
let compared = 0;
/** Where two documents first differ, or null. */
const difference = (a, b, path = '') => {
  if (Object.is(a, b)) return null;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return `${path}: ${a} against ${b}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const found = difference(a[key], b[key], `${path}/${key}`);
    if (found) return found;
  }
  return null;
};
const same = (label, ours, theirs) => {
  const found = difference(ours, theirs);
  if (found) {
    console.error(`${label}: the browser engine and the command line disagree at ${found}`);
    process.exit(1);
  }
  compared += 1;
};

const OTHER_CONFIG = { valueOfTimePerHour: 37.5, speedKmh: 95, stopOverheadHours: 0.25, travelCostPerKm: 0.19 };
const OTHER_FLAGS = ['--vot', 37.5, '--speed', 95, '--stop-overhead', 0.25, '--travel-cost', 0.19];

for (const [set, from, to] of [['hume', 0, 11], ['sydney', 0, 9], ['sydney-real', 3, 120], ['hume-trucks', 0, 20]]) {
  const dir = `data/${set}`;
  const started = performance.now();
  const roads = {
    name: dir,
    nodes: read(`${dir}/nodes.csv`),
    edges: read(`${dir}/edges.csv`),
    domain: read(`${dir}/domain.txt`),
  };
  const net = ['--network', dir];
  const fleet = [...net, '--demands', `${dir}/demands.csv`];

  engine.load(roads);  // without a fleet, as these two commands do
  same(`${set} inspect`, engine.describe(), cli('inspect', ...net));
  for (const planner of engine.planners) {
    same(`${set} route ${planner}`, engine.route({ from, to, planner }),
      cli('route', ...net, '--from', from, '--to', to, '--planner', planner));
  }

  engine.load({ ...roads, demands: read(`${dir}/demands.csv`) });
  for (const planner of engine.planners) {
    same(`${set} ${planner}`, engine.simulate({ planner, events: true }),
      cli('simulate', ...fleet, '--planner', planner, '--events'));
  }
  same(`${set} compare`, engine.compare(), cli('compare', ...fleet));
  same(`${set} site`, engine.site(), cli('site', ...fleet, '--planner', 'generalised', '--top', 0));

  // Ranking a site and building there are two routes to one answer. The ranking has
  // just been checked against the command line, so this checks building.
  const asLoaded = engine.describe();
  const study = engine.site();
  for (const site of study.sites.length > 3 ? [study.sites[0], study.sites.at(-1)] : study.sites) {
    engine.build({ node: site.node });
    const { summary, trips } = engine.simulate();
    const users = trips.filter((trip) => trip.stops.some((stop) => stop.node === site.node)).length;
    same(`${set} build at ${site.node}`, {
      completed: summary.completed,
      meanGeneralisedCost: summary.meanGeneralisedCost,
      meanMoneyCost: summary.meanMoneyCost,
      meanWaitHours: summary.meanWaitHours,
      peakWaiting: summary.peakWaiting,
      adoptionShare: users / summary.demands,
    }, Object.fromEntries(['completed', 'meanGeneralisedCost', 'meanMoneyCost', 'meanWaitHours', 'peakWaiting', 'adoptionShare']
      .map((key) => [key, site[key]])));
  }
  // Enlarging a station replaces it; building elsewhere puts the first one back.
  const [first, second] = asLoaded.nodes.filter((node) => node.station);
  engine.build({ node: first.id, station: { ...first.station, servers: first.station.servers + 2 } });
  engine.build({ node: second.id, station: { ...second.station, servers: 9 } });
  assert.deepStrictEqual(engine.describe().nodes[first.id], first);
  assert.equal(engine.describe().nodes[second.id].station.servers, 9);
  engine.unbuild();
  same(`${set} unbuilt`, engine.describe(), asLoaded);
  same(`${set} unbuilt fleet`, engine.simulate().summary, study.baseline);

  engine.build({ node: second.id });
  engine.configure(OTHER_CONFIG);
  engine.unbuild();
  same(`${set} compare, other assumptions`, engine.compare(), cli('compare', ...fleet, ...OTHER_FLAGS));
  engine.configure();
  same(`${set} compare, defaults restored`, engine.compare(), cli('compare', ...fleet));
  console.log(`${set}: identical (${Math.round(performance.now() - started)} ms)`);
}

// Mistakes come back as errors that say what was wrong, and leave the engine usable.
const before = engine.describe();
const nodes = 'id,name,has_station,price_per_kwh,chargers,power_kw\n0,A,0,,,\n1,B,0,,,\n';
const empty = await createEngine();
assert.throws(() => empty.compare(), /no dataset is loaded/);
assert.throws(() => empty.configure(), /no dataset is loaded/);
assert.throws(() => engine.load({ nodes, edges: 'from_id,to_id,distance_km\n0,1,abc\n' }), /line 2.*distance_km.*not a number/);
assert.throws(() => engine.load({ nodes, edges: '', domain: 'boat' }), /boat/);
assert.throws(() => engine.configure({ speedKmh: 0 }), /speed/);
assert.throws(() => engine.configure({ speedKmh: NaN }), /speed/);
assert.throws(() => engine.configure({ speed: 80 }), /unknown config option 'speed'/);
assert.throws(() => engine.configure({ maxStepsPerVehicle: 1.5 }), /whole number/);
assert.throws(() => engine.simulate({ planner: 'fastest' }), /fastest/);
assert.throws(() => engine.route({ from: 0, to: 99999 }), /not a node/);
assert.throws(() => engine.route({ from: 0.5, to: 1 }), /whole number/);
assert.throws(() => engine.route({ from: 0, to: 1, vehicle: { level: 1e9 } }), /more than its capacity/);
assert.throws(() => engine.site({ station: { servers: 0 } }), /at least one charger/);
assert.throws(() => empty.build({ node: 0 }), /no dataset is loaded/);
assert.throws(() => engine.build({ node: 99999 }), /not a node/);
assert.throws(() => engine.build({ node: 0, station: { servers: 0 } }), /at least one charger/);
assert.deepStrictEqual(engine.describe(), before, 'a refused request must change nothing');

console.log(`${compared} documents identical to ${native}; bad requests refused`);
