import { useCallback, useEffect, useRef, useState } from 'react';

import { BuildPanel } from './BuildPanel.tsx';
import { Clock } from './clock.ts';
import { DATASETS } from './datasets.ts';
import { wording } from './format.ts';
import { MapView } from './MapView.tsx';
import { FleetNow, PlannerTable, StationTable } from './Panels.tsx';
import { Playback } from './Playback.tsx';
import { DEFAULTS, Setup } from './Setup.tsx';
import type { Build } from './siting.ts';
import { useTheme } from './theme.ts';
import { useSimulation, type Question } from './useSimulation.ts';
import { useSiteRanking } from './useSiteRanking.ts';

export function App() {
  const [question, setQuestion] = useState<Question>({
    dataset: 'hume', planner: 'farthest', assumptions: DEFAULTS, build: null,
  });
  // Kept with its network: a place picked on one means nothing on another.
  const [picked, setPicked] = useState<{ network: string; node: number } | null>(null);
  const [clock] = useState(() => new Clock());
  const theme = useTheme();
  const { network, original, built, fleet, before, replay, usualStation, comparison, busy, error } = useSimulation(question);
  const { ranking, start, stop } = useSiteRanking(question);

  const name = network?.scenario.name;
  const selected = picked && picked.network === name ? picked.node : null;
  const setSelected = useCallback(
    (node: number | null) => setPicked(node === null || name === undefined ? null : { network: name, node }),
    [name],
  );

  // Another planner on the same roads keeps the clock where it is, so the two can be
  // seen at the same moment. Another network starts from the beginning.
  const shownName = useRef<string | null>(null);
  useEffect(() => {
    if (!network || !replay) return;
    if (shownName.current === network.scenario.name) clock.retime(replay.end);
    else clock.reset(replay.end);
    shownName.current = network.scenario.name;
  }, [network, replay, clock]);

  const choosePlanner = useCallback((planner: string) => setQuestion((old) => ({ ...old, planner })), []);
  const build = useCallback((next: Build | null) => setQuestion((old) => ({ ...old, build: next })), []);
  const words = wording(network?.scenario.domain ?? 'ev');
  const ready = network && original && fleet && before && replay && usualStation;

  return (
    <div className="app">
      <main>
        {ready ? (
          <>
            <MapView
              network={network}
              replay={replay}
              clock={clock}
              theme={theme}
              words={words}
              credit={DATASETS.find(({ id }) => id === network.scenario.name)?.credit}
              selected={selected}
              built={built}
              original={original}
              onSelect={setSelected}
            />
            <Playback clock={clock} replay={replay} words={words} />
          </>
        ) : (
          <p className="empty">{error ? 'There is nothing to show yet.' : 'Starting the engine…'}</p>
        )}
      </main>
      <aside aria-busy={busy}>
        <h1>EV Network Toolkit</h1>
        <p role="status" className="visually-hidden">{busy ? 'Running the simulation' : 'Simulation ready'}</p>
        {error && <p role="alert" className="error">The simulation could not run: {error}</p>}
        <Setup question={question} onChange={setQuestion} />
        {ready && (
          <div className={busy ? 'results stale' : 'results'}>
            <BuildPanel
              key={`build ${network.scenario.name}`}
              original={original}
              usual={usualStation}
              built={built}
              before={before}
              after={fleet}
              planner={fleet.planner}
              words={words}
              enabled={network.scenario.name === question.dataset}
              selected={selected}
              onSelect={setSelected}
              onBuild={build}
              ranking={ranking}
              onRank={start}
              onStopRanking={stop}
            />
            <FleetNow network={network} replay={replay} clock={clock} fleet={fleet} words={words} />
            <PlannerTable comparison={comparison} fleet={fleet} planner={question.planner} words={words} onChoose={choosePlanner} />
            <StationTable
              key={network.scenario.name}
              network={network}
              fleet={fleet}
              replay={replay}
              clock={clock}
              words={words}
              selected={selected}
              onSelect={setSelected}
            />
          </div>
        )}
      </aside>
    </div>
  );
}
