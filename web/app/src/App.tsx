import { useCallback, useEffect, useRef, useState } from 'react';

import { Clock } from './clock.ts';
import { DATASETS } from './datasets.ts';
import { wording } from './format.ts';
import { MapView } from './MapView.tsx';
import { FleetNow, PlannerTable, StationTable } from './Panels.tsx';
import { Playback } from './Playback.tsx';
import { DEFAULTS, Setup } from './Setup.tsx';
import { useTheme } from './theme.ts';
import { useSimulation, type Question } from './useSimulation.ts';

export function App() {
  const [question, setQuestion] = useState<Question>({ dataset: 'hume', planner: 'farthest', assumptions: DEFAULTS });
  const [selected, setSelected] = useState<number | null>(null);
  const [clock] = useState(() => new Clock());
  const theme = useTheme();
  const { network, fleet, replay, comparison, busy, error } = useSimulation(question);

  // Another planner on the same roads keeps the clock where it is, so the two can be
  // seen at the same moment. Another network starts from the beginning.
  const shownName = useRef<string | null>(null);
  useEffect(() => {
    if (!network || !replay) return;
    if (shownName.current === network.scenario.name) clock.retime(replay.end);
    else {
      clock.reset(replay.end);
      setSelected(null);
    }
    shownName.current = network.scenario.name;
  }, [network, replay, clock]);

  const choosePlanner = useCallback((planner: string) => setQuestion((old) => ({ ...old, planner })), []);
  const words = wording(network?.scenario.domain ?? 'ev');
  const ready = network && fleet && replay;
  // Until a new network is ready, a station picked on the old one means nothing.
  const station = selected !== null && network?.nodes[selected]?.station ? selected : null;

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
              selected={station}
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
            <FleetNow replay={replay} clock={clock} fleet={fleet} words={words} />
            <PlannerTable comparison={comparison} fleet={fleet} planner={question.planner} words={words} onChoose={choosePlanner} />
            <StationTable
              key={network.scenario.name}
              network={network}
              fleet={fleet}
              replay={replay}
              clock={clock}
              words={words}
              selected={station}
              onSelect={setSelected}
            />
          </div>
        )}
      </aside>
    </div>
  );
}
