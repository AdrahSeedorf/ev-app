// Replays are checked against the engine that made them, on the real datasets.

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { createEngine, type Engine, type FleetDocument, type NetworkDocument } from '../../engine/engine.js';
import { lastAtOrBefore, Replay } from './replay.ts';

const read = (file: string) => {
  const url = new URL(`../../../data/${file}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, 'utf8') : '';
};

let engine: Engine;
beforeAll(async () => {
  engine = await createEngine();
});

function run(set: string, planner: string): { network: NetworkDocument; fleet: FleetDocument; replay: Replay } {
  engine.load({
    name: set,
    nodes: read(`${set}/nodes.csv`),
    edges: read(`${set}/edges.csv`),
    demands: read(`${set}/demands.csv`),
    domain: read(`${set}/domain.txt`),
  });
  const network = engine.describe();
  const fleet = engine.simulate({ planner, events: true });
  return { network, fleet, replay: new Replay(network, fleet.events!) };
}

describe.each([
  ['hume', 'farthest'],
  ['sydney', 'generalised'],
  ['sydney-real', 'cheapest'],
  ['hume-trucks', 'farthest'],
])('%s under %s', (set, planner) => {
  it('shows what the engine measured', () => {
    const { network, fleet, replay } = run(set, planner);
    const peaks = new Map<number, number>();
    let mostWaiting = 0;
    const hours = [...new Set(fleet.events!.map((event) => event.hour))];
    for (const hour of hours) {
      const now = replay.at(hour);
      const { length: moving } = now.driving;
      const total = moving + now.failed.length + now.charging + now.waiting + now.arrived + now.notStarted;
      expect(total).toBe(fleet.summary.demands);
      mostWaiting = Math.max(mostWaiting, now.waiting);
      for (const [node, station] of now.stations) {
        expect(station.charging).toBeLessThanOrEqual(network.nodes[node]!.station!.servers);
        peaks.set(node, Math.max(peaks.get(node) ?? 0, station.waiting));
      }
    }
    for (const load of fleet.stations) expect(peaks.get(load.node) ?? 0).toBe(load.peakWaiting);
    // The timeline's own tally agrees with the snapshots.
    expect(Math.max(...replay.waitingOverTime(100))).toBe(mostWaiting);

    const over = replay.at(replay.end);
    expect(over.arrived).toBe(fleet.summary.completed);
    expect(over.failed).toHaveLength(fleet.summary.incomplete);
    expect(over.turnedAway).toBe(fleet.summary.turnedAway);
    expect(over.driving).toHaveLength(0);
  });

  it('moves every vehicle from one end of each leg to the other', () => {
    const { fleet, replay } = run(set, planner);
    for (const event of fleet.events!) {
      if (event.type !== 'departed') continue;
      const seen = (hour: number) => replay.at(hour).driving.find((vehicle) => vehicle.demandId === event.demandId)!;
      if (event.demandId % 10 !== 0) continue; // a sample: each look rebuilds a whole snapshot
      const start = seen(event.hour);
      const nearlyThere = seen(event.arrivalHour - 1e-9);
      const [from, to] = [replay.position(event.path[0]!), replay.position(event.path.at(-1)!)];
      expect(start.position).toEqual(from);
      expect(start.level).toBe(event.level);
      expect(nearlyThere.position[0]).toBeCloseTo(to[0], 5);
      expect(nearlyThere.position[1]).toBeCloseTo(to[1], 5);
      expect(nearlyThere.level).toBeLessThan(event.level);
    }
  });
});

it('finds the last key at or before a time', () => {
  expect(lastAtOrBefore([], 1)).toBe(-1);
  expect(lastAtOrBefore([1, 2, 2, 3], 0.5)).toBe(-1);
  expect(lastAtOrBefore([1, 2, 2, 3], 2)).toBe(2);
  expect(lastAtOrBefore([1, 2, 2, 3], 9)).toBe(3);
});
