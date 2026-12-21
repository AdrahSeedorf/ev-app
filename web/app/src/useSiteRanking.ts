import { useCallback, useEffect, useRef, useState } from 'react';

import { EngineClient, type SitingDocument, type Station } from '../../engine/client.js';
import { fetchDataset } from './datasets.ts';
import type { Question } from './useSimulation.ts';

export type Ranking =
  | { state: 'none' }
  | { state: 'running' }
  | { state: 'done'; study: SitingDocument }
  | { state: 'failed'; error: string };

/**
 * Tries a station at every free place, on request. That is one whole run per place, up
 * to half a minute, so it gets an engine of its own: the map stays responsive, and
 * stopping the engine is the only way to stop a run.
 */
export function useSiteRanking({ dataset, planner, assumptions }: Question) {
  const [ranking, setRanking] = useState<Ranking>({ state: 'none' });
  const running = useRef<EngineClient | null>(null);

  const stop = useCallback(() => {
    running.current?.terminate();
    running.current = null;
    setRanking({ state: 'none' });
  }, []);

  // A ranking answers one question; under other assumptions it would mislead.
  useEffect(() => stop, [stop, dataset, planner, assumptions]);

  const start = async (station: Station) => {
    stop();
    const engine = (running.current = new EngineClient());
    const current = () => running.current === engine;
    setRanking({ state: 'running' });
    try {
      const files = await fetchDataset(dataset);
      if (!current()) return;
      await engine.load(files);
      await engine.configure(assumptions);
      const study = await engine.site({ planner, station });
      if (current()) setRanking({ state: 'done', study });
    } catch (error) {
      if (current()) setRanking({ state: 'failed', error: (error as Error).message });
    } finally {
      engine.terminate();
      if (current()) running.current = null;
    }
  };

  return { ranking, start, stop };
}
