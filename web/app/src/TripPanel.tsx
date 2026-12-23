import { useState } from 'react';

import type { NetworkDocument, RouteDocument, Vehicle } from '../../engine/client.js';
import { useClock, type Clock } from './clock.ts';
import { dollars, duration, percent, type Wording } from './format.ts';
import type { Replay } from './replay.ts';
import type { Build } from './siting.ts';
import type { TripChoice } from './trip.ts';

export function TripPanel({ network, usual, trip, route, built, words, enabled, onChange }: {
  network: NetworkDocument;
  usual: Vehicle;
  trip: TripChoice;
  route: RouteDocument | null;
  built: Build | null;
  words: Wording;
  /** False while another network is on its way: its places are not these. */
  enabled: boolean;
  onChange: (trip: TripChoice) => void;
}) {
  const places = [...network.nodes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const end = (which: 'from' | 'to', label: string) => {
    const other = which === 'from' ? trip.to : trip.from;
    return (
      <label>
        {label}
        <select
          value={trip[which] ?? ''}
          disabled={!enabled}
          onChange={(event) => onChange({ ...trip, [which]: event.target.value === '' ? null : Number(event.target.value) })}
        >
          <option value="">Choose a place</option>
          {places.map((node) => <option key={node.id} value={node.id} disabled={node.id === other}>{node.name}</option>)}
        </select>
      </label>
    );
  };
  return (
    <section className="setup">
      <h2>Plan one trip</h2>
      <p className="hint">Click a start and then a destination on the map, or choose them here.</p>
      <form onSubmit={(event) => event.preventDefault()}>
        {end('from', 'From')}
        {end('to', 'To')}
        <VehicleFields usual={usual} given={{ ...usual, ...trip.vehicle }} words={words} enabled={enabled} onChange={(vehicle) => onChange({ ...trip, vehicle })} />
      </form>
      {built && <p className="hint after">Includes what you built at {network.nodes[built.node]!.name}.</p>}
      <div role="status">{route && <Outcome route={route} network={network} words={words} />}</div>
    </section>
  );
}

/** Passes on whatever is valid as it is typed; the trip is planned again at once. */
function VehicleFields({ usual, given, words, enabled, onChange }: {
  usual: Vehicle; given: Vehicle; words: Wording; enabled: boolean; onChange: (vehicle: Partial<Vehicle>) => void;
}) {
  const [capacity, setCapacity] = useState(String(given.capacity));
  const [start, setStart] = useState(String(words.battery ? Math.round((given.level / given.capacity) * 1000) / 10 : given.level));

  const change = (newCapacity: string, newStart: string) => {
    setCapacity(newCapacity);
    setStart(newStart);
    const [size, amount] = [Number(newCapacity), Number(newStart)];
    const most = words.battery ? 100 : usual.capacity;
    if (newCapacity === '' || newStart === '' || !(size >= 1 && size <= 2000) || !(amount >= 0 && amount <= most)) return;
    onChange(words.battery ? { capacity: size, level: (size * amount) / 100 } : { level: amount });
  };
  const input = (value: string, min: number, max: number, set: (value: string) => void) => (
    <input type="number" required step="any" min={min} max={max} value={value} disabled={!enabled} onChange={(event) => set(event.target.value)} />
  );
  return words.battery ? (
    <div className="row">
      <label>Battery, kWh{input(capacity, 1, 2000, (value) => change(value, start))}</label>
      <label>Charge at start, %{input(start, 0, 100, (value) => change(capacity, value))}</label>
    </div>
  ) : (
    <label>
      Legal hours left at start, of {usual.capacity}
      {input(start, 0, usual.capacity, (value) => change(capacity, value))}
    </label>
  );
}

function Outcome({ route, network, words }: { route: RouteDocument; network: NetworkDocument; words: Wording }) {
  const { trip, shortestKm } = route;
  if (!trip) return <p className="error after">No road joins these two places.</p>;
  if (!trip.completed) {
    return <p className="error after">The {words.vehicle} cannot finish this trip: {trip.failure}.</p>;
  }
  const detour = trip.distanceKm - (shortestKm ?? trip.distanceKm);
  const rows: [string, string][] = [
    ['Distance', `${trip.distanceKm.toFixed(0)} km${detour >= 0.5 ? `, ${detour.toFixed(0)} more than the shortest way` : ''}`],
    ['Driving', duration(trip.drivingHours)],
    [words.serving, duration(trip.serviceHours)],
    ...(words.battery
      ? [
          ['Left on arrival', `${trip.levelAtFinish!.toFixed(1)} kWh, ${percent(trip.levelAtFinish! / route.demand.capacity)}`],
          ['Charging cost', dollars(trip.energyCost)],
        ] satisfies [string, string][]
      : [['Legal hours left on arrival', duration(trip.levelAtFinish)]] satisfies [string, string][]),
    ['Running costs on the road', dollars(trip.travelCost)],
    ['Total cost, with time', dollars(trip.generalisedCost)],
  ];
  return (
    <div className="after">
      <p><strong>
        {`Arrives after ${duration(trip.finishHour)}, with ${trip.stops.length === 0 ? 'no stops' : trip.stops.length === 1 ? '1 stop' : `${trip.stops.length} stops`}.`}
      </strong></p>
      {trip.stops.length > 0 && (
        <div className="scroll" tabIndex={0} role="region" aria-label="Stops">
          <table className="stops">
            <thead>
              <tr>
                <th scope="col">Stop</th>
                <th scope="col">Arrives at</th>
                <th scope="col">Stays</th>
                {words.battery && <th scope="col">Adds kWh</th>}
                {words.battery && <th scope="col">Cost</th>}
              </tr>
            </thead>
            <tbody>
              {trip.stops.map((stop, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}. {network.nodes[stop.node]!.name}</th>
                  <td>{duration(stop.arrivalHour)}</td>
                  <td>{duration(stop.waitHours + stop.serviceHours)}</td>
                  {words.battery && <td>{stop.amount.toFixed(1)}</td>}
                  {words.battery && <td>{dollars(stop.cost)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="counts after">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="hint">
        The {words.vehicle} has the road to itself, so it never {words.queues ? 'waits' : 'finds a rest area full'}. Switch
        to the whole fleet to see {words.queues ? 'queues' : 'drivers turned away'}.
      </p>
    </div>
  );
}

/** What the vehicle is doing at this moment. */
export function TripNow({ route, network, replay, clock, words }: {
  route: RouteDocument; network: NetworkDocument; replay: Replay; clock: Clock; words: Wording;
}) {
  const now = replay.vehicle(route.trip!.demandId, useClock(clock).hour);
  if (!now) return null;
  const place = network.nodes[now.node]!.name;
  const doing = {
    driving: `Driving to ${place}`,
    waiting: `Waiting at ${place}`,
    charging: `${words.serving} at ${place}`,
    failed: `Stuck at ${place}`,
    arrived: `Arrived at ${place}`,
  }[now.activity];
  return (
    <section>
      <h2>Right now</h2>
      <p>
        <span className={`dot ${now.activity === 'charging' ? 'serving' : now.activity}`} aria-hidden="true" />
        <strong>{doing}</strong>
      </p>
      <p className="hint">
        {words.battery
          ? `${now.level.toFixed(1)} kWh in the battery, ${percent(now.level / route.demand.capacity)}`
          : `${duration(now.level)} of legal hours left`}
      </p>
    </section>
  );
}
