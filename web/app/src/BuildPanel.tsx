import { useState, type FormEvent } from 'react';

import type { FleetDocument, NetworkDocument, SitingDocument, Station } from '../../engine/client.js';
import { dollars, duration, signedDollars, type Wording } from './format.ts';
import { effect, enlarged, isBetter, siteEffect, tripsStoppingAt, type Build, type Effect } from './siting.ts';
import type { Ranking } from './useSiteRanking.ts';

const TOP = 5;

interface Props {
  /** The network as loaded, with nothing built. */
  original: NetworkDocument;
  /** What a new station is like unless someone says otherwise. */
  usual: Station;
  /** The station in the answer on screen, and the two runs either side of it. */
  built: Build | null;
  before: FleetDocument;
  after: FleetDocument;
  planner: string;
  words: Wording;
  /** False while another network is on its way: its places are not these. */
  enabled: boolean;
  selected: number | null;
  onSelect: (node: number | null) => void;
  onBuild: (build: Build | null) => void;
  ranking: Ranking;
  onRank: (station: Station) => void;
  onStopRanking: () => void;
}

export function BuildPanel(props: Props) {
  const { original, usual, built, before, after, planner, words, enabled, selected, onSelect, onBuild, ranking, onRank, onStopRanking } = props;
  const [fields, setFields] = useState({
    servers: String(usual.servers),
    price: String(usual.pricePerUnit),
    power: String(usual.ratePerHour),
    extra: String(usual.servers),
  });
  const byName = [...original.nodes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const free = byName.filter((node) => !node.station);
  const taken = byName.filter((node) => node.station);
  const place = selected === null ? null : original.nodes[selected]!;
  const station = words.station.toLowerCase();

  const wanted = (): Station => ({
    servers: Number(fields.servers), pricePerUnit: Number(fields.price), ratePerHour: Number(fields.power),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!place) return;
    onBuild({ node: place.id, station: place.station ? enlarged(place.station, Number(fields.extra)) : wanted() });
  };
  const field = (name: keyof typeof fields, label: string, min: number, max: number, step: number | 'any') => (
    <label>
      {label}
      <input
        type="number"
        required
        min={min}
        max={max}
        step={step}
        value={fields[name]}
        onChange={(event) => setFields({ ...fields, [name]: event.target.value })}
      />
    </label>
  );
  const newStationFields = (
    <div className="row">
      {field('servers', capital(words.servers), 1, 500, 1)}
      {words.queues && field('price', '$ per kWh', 0, 100, 'any')}
      {words.queues && field('power', 'kW each', 1, 2000, 'any')}
    </div>
  );

  return (
    <section className="setup">
      <h2>Build a {station}</h2>
      <p className="hint">
        {free.length > 0
          ? `Pick a place, here or on the map. Hollow rings have no ${station} yet; elsewhere you can add ${words.servers}.`
          : `Every place on this network has a ${station}. Pick one, here or on the map, to give it more ${words.servers}.`}
      </p>
      <form onSubmit={submit}>
        <label>
          Place
          <select value={selected ?? ''} onChange={(event) => onSelect(event.target.value === '' ? null : Number(event.target.value))}>
            <option value="">Choose a place</option>
            {free.length > 0 && (
              <optgroup label={`No ${station} yet`}>
                {free.map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}
              </optgroup>
            )}
            <optgroup label={`Has a ${station}`}>
              {taken.map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}
            </optgroup>
          </select>
        </label>
        {place?.station
          ? field('extra', `More ${words.servers}, on top of ${place.station.servers}`, 1, 500, 1)
          : free.length > 0 && newStationFields}
        <div className="buttons">
          <button type="submit" className="primary" disabled={!place || !enabled}>
            {place?.station ? `Add ${words.servers}` : 'Build here'}
          </button>
          {free.length > 0 && !place?.station && ranking.state !== 'running' && (
            <button
              type="button"
              disabled={!enabled}
              onClick={(event) => event.currentTarget.form!.reportValidity() && onRank(wanted())}
            >
              Find the best places
            </button>
          )}
          {ranking.state === 'running' && <button type="button" onClick={onStopRanking}>Stop looking</button>}
        </div>
      </form>
      <div role="status">
        {ranking.state === 'running' && (
          <p className="hint after">Trying all {free.length} places. On a large network this can take half a minute.</p>
        )}
      </div>
      {ranking.state === 'failed' && <p role="alert" className="error after">The places could not be ranked: {ranking.error}</p>}
      {ranking.state === 'done' && (
        <Best study={ranking.study} network={original} words={words} built={built} enabled={enabled} onBuild={(build) => {
          onSelect(build.node);
          onBuild(build);
        }} />
      )}
      {built && (
        <Result
          name={original.nodes[built.node]!.name}
          had={original.nodes[built.node]!.station}
          built={built}
          before={before}
          after={after}
          planner={planner}
          words={words}
          onUndo={() => onBuild(null)}
        />
      )}
    </section>
  );
}

function Best({ study, network, words, built, enabled, onBuild }: {
  study: SitingDocument;
  network: NetworkDocument;
  words: Wording;
  built: Build | null;
  enabled: boolean;
  onBuild: (build: Build) => void;
}) {
  const useful = study.sites.filter((site) => isBetter(siteEffect(study, site)));
  const about = describe(study.prototype, words);
  return (
    <div className="after">
      <h3>Best places for {about}</h3>
      {useful.length === 0 ? (
        <p className="hint">None of the {study.sites.length} free places would improve things with this planner.</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th scope="col">Build at</th>
                <th scope="col">Effect</th>
                <th scope="col">Trips using it</th>
              </tr>
            </thead>
            <tbody>
              {useful.slice(0, TOP).map((site) => {
                const chosen = built?.node === site.node;
                return (
                  <tr key={site.node} className={chosen ? 'chosen' : undefined}>
                    <th scope="row">
                      <button
                        type="button"
                        className="link"
                        aria-pressed={chosen}
                        disabled={!enabled}
                        onClick={() => onBuild({ node: site.node, station: study.prototype })}
                      >
                        {network.nodes[site.node]!.name}
                      </button>
                    </th>
                    <td>{short(siteEffect(study, site))}</td>
                    <td>{Math.round(site.adoptionShare * study.baseline.demands)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint after">
            {useful.length} of {study.sites.length} free places would improve things. More arrivals rank first, then lower cost.
          </p>
        </>
      )}
    </div>
  );
}

function Result({ name, had, built, before, after, planner, words, onUndo }: {
  name: string;
  had: Station | null;
  built: Build;
  before: FleetDocument;
  after: FleetDocument;
  planner: string;
  words: Wording;
  onUndo: () => void;
}) {
  const change = effect(before, after);
  const [was, is] = [before.summary, after.summary];
  const comparable = was.completed === is.completed;
  const rows: [string, string | number, string | number][] = [
    ['Trips that arrived', was.completed, is.completed],
    ['Cost, with time', dollars(was.meanGeneralisedCost), dollars(is.meanGeneralisedCost)],
    ...(words.queues
      ? [
          ['Average wait', duration(was.meanWaitHours), duration(is.meanWaitHours)],
          ['Longest queue', was.peakWaiting, is.peakWaiting],
        ] satisfies [string, string | number, string | number][]
      : [['Times turned away', was.turnedAway, is.turnedAway]] satisfies [string, number, number][]),
    ['Trips stopping there', tripsStoppingAt(before, built.node), tripsStoppingAt(after, built.node)],
  ];
  return (
    <div className="after">
      <h3>
        {had
          ? `${built.station.servers - had.servers} more ${words.servers} at ${name}`
          : `${name}, with ${describe(built.station, words)}`}
      </h3>
      <p role="status"><strong>{sentence(change)}</strong></p>
      <table>
        <thead>
          <tr><th scope="col"><span className="visually-hidden">Measure</span></th><th scope="col">Before</th><th scope="col">After</th></tr>
        </thead>
        <tbody>
          {rows.map(([label, old, now]) => (
            <tr key={label}><th scope="row">{label}</th><td>{old}</td><td>{now}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="hint after">
        {!comparable && 'A different number of trips arrived, so the averages cover different trips. '}
        {comparable && change.kind === 'cost' && change.change > 0 && planner !== 'optimal' &&
          'This planner looks only one stop ahead, so an extra choice can lead it astray. '}
        The cost of building is not included.
      </p>
      <button type="button" className="after" onClick={onUndo}>Undo</button>
    </div>
  );
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function describe({ servers, pricePerUnit, ratePerHour }: Station, words: Wording) {
  const count = `${servers} ${servers === 1 ? words.server : words.servers}`;
  return words.queues ? `${count}, ${ratePerHour} kW, ${dollars(pricePerUnit)}/kWh` : count;
}

function short(change: Effect) {
  if (change.kind === 'arrivals') return `${Math.abs(change.more)} ${change.more > 0 ? 'more' : 'fewer'} arrive`;
  return change.kind === 'cost' ? `${signedDollars(change.change)} a trip` : 'No change';
}

function sentence(change: Effect) {
  if (change.kind === 'arrivals') {
    const count = Math.abs(change.more);
    return `${count} ${change.more > 0 ? 'more' : 'fewer'} ${count === 1 ? 'trip arrives' : 'trips arrive'}.`;
  }
  if (change.kind === 'none') return 'No difference to the average trip.';
  return `The average trip costs ${dollars(Math.abs(change.change))} ${change.change < 0 ? 'less' : 'more'}, counting time.`;
}
