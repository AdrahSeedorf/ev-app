import { useEffect, useRef, useState } from 'react';

import {
  EngineClient, type ComparisonDocument, type Config, type FleetDocument, type NetworkDocument, type RouteDocument,
  type Station, type Vehicle,
} from '../../engine/client.js';
import { fetchDataset } from './datasets.ts';
import { Replay } from './replay.ts';
import type { Build } from './siting.ts';
import type { TripChoice } from './trip.ts';

/** The assumptions a person may change; the rest keep the engine's defaults. */
export type Assumptions = Pick<Config, 'valueOfTimePerHour' | 'speedKmh' | 'stopOverheadHours'>;

/** Everybody at once, or one vehicle with the road to itself. */
export type View = 'fleet' | 'trip';

export interface Question {
  dataset: string;
  planner: string;
  assumptions: Assumptions;
  build: Build | null;
  view: View;
  trip: TripChoice;
}

export interface Simulation {
  /** With the new station, if there is one; `original` is without. */
  network: NetworkDocument | null;
  original: NetworkDocument | null;
  built: Build | null;
  /** What the rest answers: a fleet has `fleet` and `before`, a trip has `route`. */
  view: View;
  fleet: FleetDocument | null;
  /** Null until both ends are chosen. */
  route: RouteDocument | null;
  /** The same fleet and planner with nothing built. */
  before: FleetDocument | null;
  replay: Replay | null;
  /** What a new station is like on this kind of network. */
  usualStation: Station | null;
  usualVehicle: Vehicle | null;
  /** Arrives after the run itself: it takes longer, and nothing else waits for it. */
  comparison: ComparisonDocument | null;
  busy: boolean;
  error: string | null;
}

/** What the engine has loaded, and the answers worth keeping while it does. */
interface Loaded {
  key: string;
  original: NetworkDocument;
  usualStation: Station;
  usualVehicle: Vehicle;
  before: Map<string, FleetDocument>;
  built: { key: string; network: NetworkDocument } | null;
}

let shared: EngineClient | null = null;

/**
 * Runs whatever is asked, keeping the last good answer on screen until the next is
 * ready. The engine holds one dataset at a time, so an overtaken question must stop
 * asking: after every step it checks that it is still the latest.
 */
export function useSimulation({ dataset, planner, assumptions, build, view, trip }: Question): Simulation {
  const [state, setState] = useState<Simulation>({
    network: null, original: null, built: null, view: 'fleet', fleet: null, route: null, before: null, replay: null,
    usualStation: null, usualVehicle: null, comparison: null, busy: true, error: null,
  });
  const latest = useRef(0);
  /** What the engine holds now, so that a change of planner need not load it again. */
  const loaded = useRef<Loaded | null>(null);
  const { valueOfTimePerHour, speedKmh, stopOverheadHours } = assumptions;

  useEffect(() => {
    const mine = ++latest.current;
    const stale = () => latest.current !== mine;
    const key = JSON.stringify([dataset, valueOfTimePerHour, speedKmh, stopOverheadHours]);

    const answer = async () => {
      const engine = (shared ??= new EngineClient());
      let holding = loaded.current?.key === key ? loaded.current : null;
      if (!holding) {
        const files = await fetchDataset(dataset);
        if (stale()) return;
        loaded.current = null;
        const { station, vehicle } = await engine.load(files);
        if (stale()) return;
        await engine.configure({ valueOfTimePerHour, speedKmh, stopOverheadHours });
        if (stale()) return;
        const original = await engine.describe();
        if (stale()) return;
        holding = loaded.current = { key, original, usualStation: station, usualVehicle: vehicle, before: new Map(), built: null };
      }
      const { original, usualStation, usualVehicle } = holding;

      let network = original;
      let before = holding.before.get(planner) ?? null;
      if (build) {
        if (!before && view === 'fleet') {
          await engine.unbuild();
          if (stale()) return;
          before = await engine.simulate({ planner });
          if (stale()) return;
          holding.before.set(planner, before);
        }
        await engine.build(build);
        if (stale()) return;
        // The same object for the same station: the panels take a new one for a new network.
        const buildKey = JSON.stringify(build);
        if (holding.built?.key !== buildKey) {
          const changed = await engine.describe();
          if (stale()) return;
          holding.built = { key: buildKey, network: changed };
        }
        network = holding.built.network;
      } else {
        await engine.unbuild();
        if (stale()) return;
      }
      if (view === 'trip') {
        const { from, to, vehicle } = trip;
        const route = from === null || to === null ? null : await engine.route({ from, to, planner, vehicle });
        if (stale()) return;
        const replay = new Replay(network, route?.events ?? []);
        setState((old) => ({
          network, original, built: build, view, fleet: null, route, before: null, replay, usualStation, usualVehicle,
          busy: false, error: null, comparison: old.network === network ? old.comparison : null,
        }));
        return;
      }
      const fleet = await engine.simulate({ planner, events: true });
      if (stale()) return;
      if (!build) holding.before.set(planner, (before = fleet));
      const replay = new Replay(network, fleet.events ?? []);
      setState((old) => ({
        network, original, built: build, view, fleet, route: null, before, replay, usualStation, usualVehicle,
        busy: false, error: null, comparison: old.network === network ? old.comparison : null,
      }));
      const comparison = await engine.compare();
      if (!stale()) setState((old) => ({ ...old, comparison }));
    };

    setState((old) => ({ ...old, busy: true, error: null }));
    answer().catch((error: Error) => {
      if (!stale()) setState((old) => ({ ...old, busy: false, error: error.message }));
    });
  }, [dataset, planner, valueOfTimePerHour, speedKmh, stopOverheadHours, build, view, trip]);

  return state;
}
