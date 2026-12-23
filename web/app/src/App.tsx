import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { BuildPanel } from './BuildPanel.tsx';
import { Clock } from './clock.ts';
import { DATASETS } from './datasets.ts';
import { wording } from './format.ts';
import { MapView } from './MapView.tsx';
import { FleetNow, PlannerTable, StationTable } from './Panels.tsx';
import { Playback, rateFor } from './Playback.tsx';
import { DEFAULTS, Setup } from './Setup.tsx';
import type { Build } from './siting.ts';
import { useTheme } from './theme.ts';
import { drivenPath, NO_TRIP, pickEnd, tripLabels, type TripChoice } from './trip.ts';
import { TripNow, TripPanel } from './TripPanel.tsx';
import { useSimulation, type Question } from './useSimulation.ts';
import { useSiteRanking } from './useSiteRanking.ts';

export function App() {
  const [question, setQuestion] = useState<Question>({
    dataset: 'hume', planner: 'farthest', assumptions: DEFAULTS, build: null, view: 'fleet', trip: NO_TRIP,
  });
  // Kept with its network: a place picked on one means nothing on another.
  const [picked, setPicked] = useState<{ network: string; node: number } | null>(null);
  const [clock] = useState(() => new Clock());
  const theme = useTheme();
  const {
    network, original, built, view, fleet, route, before, replay, usualStation, usualVehicle, comparison, busy, error,
  } = useSimulation(question);
  const { ranking, start, stop } = useSiteRanking(question);

  const name = network?.scenario.name;
  const selected = picked && picked.network === name ? picked.node : null;
  const setSelected = useCallback(
    (node: number | null) => setPicked(node === null || name === undefined ? null : { network: name, node }),
    [name],
  );

  // Another planner on the same roads keeps the clock where it is, so the two can be
  // seen at the same moment. Another network or trip starts from the beginning.
  const shownRun = useRef<string | null>(null);
  useEffect(() => {
    if (!network || !replay) return;
    const run = JSON.stringify([network.scenario.name, view, route?.demand.origin, route?.demand.destination]);
    if (shownRun.current === run) clock.retime(replay.end);
    else {
      clock.reset(replay.end);
      // City trips last minutes and the longest most of a day; a fleet's run is always long.
      if (route && replay.end > 0) clock.setRate(rateFor(replay.end));
      else if (view === 'fleet' && shownRun.current?.includes('"trip"')) clock.setRate(1);
    }
    shownRun.current = run;
  }, [network, view, route, replay, clock]);

  const choosePlanner = useCallback((planner: string) => setQuestion((old) => ({ ...old, planner })), []);
  const build = useCallback((next: Build | null) => setQuestion((old) => ({ ...old, build: next })), []);
  const words = wording(network?.scenario.domain ?? 'ev');
  const ready = network && original && replay && (view === 'trip' || (fleet && before));
  const current = name === question.dataset;

  const setTrip = useCallback((trip: TripChoice) => setQuestion((old) => ({ ...old, trip })), []);
  const pick = useCallback(
    (node: number | null) => {
      if (node !== null) setQuestion((old) => (old.dataset === name ? { ...old, trip: pickEnd(old.trip, node) } : old));
    },
    [name],
  );
  // The labels follow the choice at once; the way and the stops come with the answer.
  const { trip } = question;
  const marks = useMemo(
    () => (view === 'trip'
      ? { path: route ? drivenPath(route) : [], labels: current ? tripLabels(trip, route) : [] }
      : null),
    [view, route, trip, current],
  );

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
              selected={view === 'trip' ? null : selected}
              trip={marks}
              built={built}
              original={original}
              onSelect={view === 'trip' ? pick : setSelected}
            />
            <Playback clock={clock} replay={replay} words={words} alone={view === 'trip'} />
          </>
        ) : (
          <p className="empty">{error ? 'There is nothing to show yet.' : 'Starting the engine…'}</p>
        )}
      </main>
      <aside aria-busy={busy}>
        <h1>EV Network Toolkit</h1>
        <p role="status" className="visually-hidden">{busy ? 'Running the simulation' : 'Simulation ready'}</p>
        {error && <p role="alert" className="error">The simulation could not run: {error}</p>}
        <div className="views" role="group" aria-label="What to simulate">
          {(['fleet', 'trip'] as const).map((id) => (
            <button key={id} type="button" aria-pressed={question.view === id} onClick={() => setQuestion((old) => ({ ...old, view: id }))}>
              {id === 'fleet' ? 'Whole fleet' : `One ${words.vehicle}`}
            </button>
          ))}
        </div>
        <Setup question={question} onChange={setQuestion} />
        {ready && view === 'trip' && usualVehicle && (
          <div className={busy ? 'results stale' : 'results'}>
            <TripPanel
              key={network.scenario.name}
              network={network}
              usual={usualVehicle}
              trip={current ? trip : NO_TRIP}
              route={route}
              built={built}
              words={words}
              enabled={current}
              onChange={setTrip}
            />
            {route?.trip && <TripNow route={route} network={network} replay={replay} clock={clock} words={words} />}
          </div>
        )}
        {ready && fleet && before && usualStation && (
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
              enabled={current}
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
