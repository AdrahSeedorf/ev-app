// One vehicle's trip, checked against the engine that planned it.

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { createEngine, type Engine } from '../../engine/engine.js';
import { Replay } from './replay.ts';
import { drivenPath, NO_TRIP, pickEnd, tripLabels } from './trip.ts';

const read = (file: string) => {
  const url = new URL(`../../../data/${file}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, 'utf8') : '';
};
let engine: Engine;
beforeAll(async () => {
  engine = await createEngine();
});
const load = (set: string) => {
  engine.load({ name: set, nodes: read(`${set}/nodes.csv`), edges: read(`${set}/edges.csv`), domain: read(`${set}/domain.txt`) });
  const network = engine.describe();
  const id = (name: string) => network.nodes.find((node) => node.name === name)!.id;
  return { network, id };
};

describe('choosing the ends on the map', () => {
  it('takes the start, then the destination, then starts again', () => {
    const one = pickEnd(NO_TRIP, 3);
    const two = pickEnd(one, 7);
    expect([one.from, one.to]).toEqual([3, null]);
    expect([two.from, two.to]).toEqual([3, 7]);
    const three = pickEnd({ ...two, vehicle: { level: 5 } }, 9);
    expect(three).toEqual({ from: 9, to: null, vehicle: { level: 5 } });
  });
  it('never makes both ends the same place', () => {
    expect(pickEnd({ ...NO_TRIP, from: 3 }, 3).to).toBeNull();
    expect(pickEnd({ ...NO_TRIP, to: 3 }, 3).from).toBeNull();
  });
});

it('follows the car through every stop', () => {
  const { network, id } = load('hume');
  const [from, to] = [id('Goulburn'), id('Albury')];
  const route = engine.route({ from, to, planner: 'farthest', vehicle: { capacity: 75, level: 40 } });
  const replay = new Replay(network, route.events);
  const trip = route.trip!;
  expect(trip.stops.map((stop) => stop.node)).toEqual([id('Gundagai')]);
  expect(drivenPath(route)).toEqual(route.path);
  expect(tripLabels({ from, to, vehicle: {} }, route)).toEqual([
    { node: from, text: 'Start' }, { node: id('Gundagai'), text: 'Stop 1' }, { node: to, text: 'End' },
  ]);

  const [stop] = trip.stops;
  const at = (hour: number) => replay.vehicle(trip.demandId, hour)!;
  expect(at(0)).toEqual({ activity: 'driving', node: stop!.node, level: 40 });
  expect(at(stop!.arrivalHour)).toMatchObject({ activity: 'charging', node: stop!.node });
  const leaves = stop!.arrivalHour + stop!.serviceHours;
  expect(at(leaves - 1e-9).level).toBeCloseTo(stop!.levelAfter, 5);
  expect(at(leaves + 1e-9)).toMatchObject({ activity: 'driving', node: to });
  expect(at(trip.finishHour!)).toEqual({ activity: 'arrived', node: to, level: trip.levelAtFinish });
});

it('names a place once when it is both the start and a stop', () => {
  const { id } = load('hume');
  const [from, to] = [id('Sydney'), id('Melbourne')];
  const labels = tripLabels({ from, to, vehicle: {} }, engine.route({ from, to, planner: 'optimal' }));
  expect(labels[0]).toEqual({ node: from, text: 'Start, Stop 1' });
  expect(new Set(labels.map(({ node }) => node)).size).toBe(labels.length);
});

it('draws a failed trip as far as it got', () => {
  const { network, id } = load('hume');
  const from = id('Sydney');
  const ask = (planner: string) =>
    engine.route({ from, to: id('Melbourne'), planner, vehicle: { capacity: 20, level: 2 } });
  // Looking ahead shows at once that it is hopeless; looking one stop ahead does not.
  for (const [planner, reached] of [['optimal', from], ['generalised', id('Yass')]] as const) {
    const route = ask(planner);
    expect(route.trip!.completed).toBe(false);
    expect(drivenPath(route).at(-1) ?? from).toBe(reached);
    const replay = new Replay(network, route.events);
    expect(replay.vehicle(route.trip!.demandId, replay.end)).toMatchObject({ activity: 'failed', node: reached });
  }
});
