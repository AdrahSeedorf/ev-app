import { useState } from 'react';

import type { ComparisonDocument, FleetDocument, NetworkDocument, StationLoad } from '../../engine/client.js';
import { useClock, type Clock } from './clock.ts';
import { dollars, duration, percent, plannerTitle, type Wording } from './format.ts';
import type { Replay } from './replay.ts';

/** The fleet at this moment. Doubles as the map's legend. */
export function FleetNow({ network, replay, clock, fleet, words }: {
  network: NetworkDocument; replay: Replay; clock: Clock; fleet: FleetDocument; words: Wording;
}) {
  const now = replay.at(useClock(clock).hour);
  const rows = [
    { key: 'driving', label: 'Driving', count: now.driving.length },
    { key: 'serving', label: words.serving, count: now.charging },
    ...(words.queues ? [{ key: 'waiting', label: 'Waiting', count: now.waiting }] : []),
    ...(fleet.summary.incomplete > 0 ? [{ key: 'failed', label: 'Could not go on', count: now.failed.length }] : []),
    { key: 'none', label: 'Arrived', count: now.arrived },
    { key: 'none', label: 'Not started', count: now.notStarted },
    ...(fleet.summary.turnedAway > 0
      ? [{ key: 'none', label: 'Times turned away, so far', count: now.turnedAway }]
      : []),
  ];
  return (
    <section>
      <h2>Right now</h2>
      <dl className="counts">
        {rows.map(({ key, label, count }) => (
          <div key={label}>
            <dt><span className={`dot ${key}`} aria-hidden="true" />{label}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        Small dots are vehicles on the road, drawn along straight lines between places. Large circles
        are {words.stations.toLowerCase()}, bigger with more{' '}
        {words.queues ? `${words.servers}; a number above one is its queue.` : `${words.servers}. A full one turns drivers away.`}
        {network.nodes.some((node) => !node.station) && ` Hollow rings are places with no ${words.station.toLowerCase()}.`}
      </p>
    </section>
  );
}

export function PlannerTable({ comparison, fleet, planner, words, onChoose }: {
  comparison: ComparisonDocument | null;
  fleet: FleetDocument;
  planner: string;
  words: Wording;
  onChoose: (planner: string) => void;
}) {
  const rows = comparison?.planners ?? [{ planner: fleet.planner, summary: fleet.summary }];
  const cheapest = Math.min(
    ...rows.filter((row) => comparison?.ranked.includes(row.planner)).map((row) => row.summary.meanGeneralisedCost ?? Infinity),
  );
  const excluded = comparison?.notRanked ?? [];
  return (
    <section>
      <h2>Ways to plan the trips</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label="Planner results">
        <table>
          <thead>
            <tr>
              <th scope="col">Planner</th>
              <th scope="col">Arrived</th>
              <th scope="col">Cost, with time</th>
              <th scope="col">{words.queues ? 'Wait' : 'Turned away'}</th>
              <th scope="col">Stops</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ planner: name, summary }) => (
              <tr key={name} className={name === planner ? 'chosen' : undefined}>
                <th scope="row">
                  <button type="button" className="link" aria-pressed={name === planner} onClick={() => onChoose(name)}>
                    {plannerTitle(name)}
                  </button>
                </th>
                <td>{summary.completed}</td>
                <td>
                  {dollars(summary.meanGeneralisedCost)}
                  {comparison && summary.meanGeneralisedCost === cheapest && <span className="tag">lowest</span>}
                </td>
                <td>{words.queues ? duration(summary.meanWaitHours) : summary.turnedAway}</td>
                <td>{summary.meanStops?.toFixed(2) ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        {comparison ? `${words.queues ? 'Cost, wait and stops' : 'Cost and stops'} are averages for trips that arrived. ` : 'Working out the other planners… '}
        {excluded.length > 0 &&
          `${excluded.map(plannerTitle).join(', ')} finished fewer trips, so their averages cover an easier set and are not compared.`}
      </p>
    </section>
  );
}

const FIRST_ROWS = 8;

export function StationTable({ network, fleet, replay, clock, words, selected, onSelect }: {
  network: NetworkDocument;
  fleet: FleetDocument;
  replay: Replay;
  clock: Clock;
  words: Wording;
  selected: number | null;
  onSelect: (node: number | null) => void;
}) {
  const [all, setAll] = useState(false);
  const now = replay.at(useClock(clock).hour);
  const busiest = (a: StationLoad, b: StationLoad) =>
    b.peakWaiting - a.peakWaiting || b.utilisation - a.utilisation || a.node - b.node;
  const sorted = [...fleet.stations].sort(busiest);
  const shown = all ? sorted : sorted.slice(0, FIRST_ROWS);
  // A station picked on the map belongs in the table even if it is not a busy one.
  const picked = sorted.find((load) => load.node === selected);
  if (picked && !shown.includes(picked)) shown.unshift(picked);

  return (
    <section>
      <h2>Busiest {words.stations.toLowerCase()}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${words.station} results`}>
        <table>
          <thead>
            <tr>
              <th scope="col">{words.station}</th>
              <th scope="col">In use now</th>
              {words.queues && <th scope="col">Waiting now</th>}
              {words.queues && <th scope="col">Longest queue</th>}
              <th scope="col">Use overall</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((load) => {
              const state = now.stations.get(load.node);
              const chosen = load.node === selected;
              return (
                <tr key={load.node} className={chosen ? 'chosen' : undefined}>
                  <th scope="row">
                    <button type="button" className="link" aria-pressed={chosen} onClick={() => onSelect(chosen ? null : load.node)}>
                      {network.nodes[load.node]!.name}
                    </button>
                  </th>
                  <td>{state?.charging ?? 0} of {load.servers}</td>
                  {words.queues && <td>{state?.waiting ?? 0}</td>}
                  {words.queues && <td>{load.peakWaiting}</td>}
                  <td>{percent(load.utilisation)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > FIRST_ROWS && (
        <button type="button" onClick={() => setAll(!all)}>
          {all ? 'Show only the busiest' : `Show all ${sorted.length}`}
        </button>
      )}
    </section>
  );
}
