// Checked against the real engine: what the panel says must follow from the runs.

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';

import { createEngine, type Defaults, type Engine } from '../../engine/engine.js';
import { effect, enlarged, isBetter, siteEffect, tripsStoppingAt } from './siting.ts';

const read = (file: string) => {
  const url = new URL(`../../../data/${file}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, 'utf8') : '';
};
let engine: Engine;
beforeAll(async () => {
  engine = await createEngine();
});
const load = (set: string): Defaults =>
  engine.load({
    name: set,
    nodes: read(`${set}/nodes.csv`),
    edges: read(`${set}/edges.csv`),
    demands: read(`${set}/demands.csv`),
    domain: read(`${set}/domain.txt`),
  });

it.each([['sydney', 'farthest'], ['sydney-real', 'farthest'], ['hume-trucks', 'farthest']])(
  'on %s, building at a ranked place has the effect the ranking gave', (set, planner) => {
    const { station } = load(set);
    const before = engine.simulate({ planner });
    const study = engine.site({ planner });
    expect(study.sites.some((site) => isBetter(siteEffect(study, site)))).toBe(true);
    for (const site of study.sites) {
      engine.build({ node: site.node, station });
      const after = engine.simulate({ planner });
      expect(effect(before, after)).toEqual(siteEffect(study, site));
      expect(tripsStoppingAt(before, site.node)).toBe(0);
      expect(tripsStoppingAt(after, site.node) / after.summary.demands).toBeCloseTo(site.adoptionShare, 12);
    }
  },
);

it('compares arrivals first, and costs only when they match', () => {
  load('hume-trucks');
  const before = engine.simulate({ planner: 'farthest' });
  const study = engine.site({ planner: 'farthest' });
  expect(siteEffect(study, study.sites[0]!)).toEqual({ kind: 'arrivals', more: 8 });
  expect(effect(before, before)).toEqual({ kind: 'none' });
});

it('enlarges a station without changing its price or power', () => {
  load('hume');
  const yass = engine.describe().nodes.find((node) => node.name === 'Yass')!;
  const before = engine.simulate({ planner: 'farthest' });
  const station = enlarged(yass.station!, 4);
  expect(station).toEqual({ ...yass.station, servers: yass.station!.servers + 4 });
  engine.build({ node: yass.id, station });
  const after = engine.simulate({ planner: 'farthest' });
  expect(isBetter(effect(before, after))).toBe(true);
  expect(after.summary.meanWaitHours!).toBeLessThan(before.summary.meanWaitHours!);
});
