import { useEffect, useRef, useState } from 'react';

import {
  EngineClient, type ComparisonDocument, type Config, type FleetDocument, type NetworkDocument,
} from '../../engine/client.js';
import { fetchDataset } from './datasets.ts';
import { Replay } from './replay.ts';

/** The assumptions a person may change; the rest keep the engine's defaults. */
export type Assumptions = Pick<Config, 'valueOfTimePerHour' | 'speedKmh' | 'stopOverheadHours'>;

export interface Question { dataset: string; planner: string; assumptions: Assumptions }

export interface Simulation {
  network: NetworkDocument | null;
  fleet: FleetDocument | null;
  replay: Replay | null;
  /** Arrives after the run itself: it takes longer, and nothing else waits for it. */
  comparison: ComparisonDocument | null;
  busy: boolean;
  error: string | null;
}

let shared: EngineClient | null = null;

/**
 * Runs whatever is asked, keeping the last good answer on screen until the next is
 * ready. The engine holds one dataset at a time, so an overtaken question must stop
 * asking: after every step it checks that it is still the latest.
 */
export function useSimulation({ dataset, planner, assumptions }: Question): Simulation {
  const [state, setState] = useState<Simulation>({
    network: null, fleet: null, replay: null, comparison: null, busy: true, error: null,
  });
  const latest = useRef(0);
  /** What the engine holds now, so that a change of planner need not load it again. */
  const loaded = useRef<{ key: string; network: NetworkDocument } | null>(null);
  const { valueOfTimePerHour, speedKmh, stopOverheadHours } = assumptions;

  useEffect(() => {
    const mine = ++latest.current;
    const stale = () => latest.current !== mine;
    const key = JSON.stringify([dataset, valueOfTimePerHour, speedKmh, stopOverheadHours]);

    const answer = async () => {
      const engine = (shared ??= new EngineClient());
      let network = loaded.current?.key === key ? loaded.current.network : null;
      if (!network) {
        const files = await fetchDataset(dataset);
        if (stale()) return;
        loaded.current = null;
        await engine.load(files);
        if (stale()) return;
        await engine.configure({ valueOfTimePerHour, speedKmh, stopOverheadHours });
        if (stale()) return;
        network = await engine.describe();
        if (stale()) return;
        loaded.current = { key, network };
      }
      const fleet = await engine.simulate({ planner, events: true });
      if (stale()) return;
      const replay = new Replay(network, fleet.events ?? []);
      setState((old) => ({
        network, fleet, replay, busy: false, error: null,
        comparison: old.network === network ? old.comparison : null,
      }));
      const comparison = await engine.compare();
      if (!stale()) setState((old) => ({ ...old, comparison }));
    };

    setState((old) => ({ ...old, busy: true, error: null }));
    answer().catch((error: Error) => {
      if (!stale()) setState((old) => ({ ...old, busy: false, error: error.message }));
    });
  }, [dataset, planner, valueOfTimePerHour, speedKmh, stopOverheadHours]);

  return state;
}
