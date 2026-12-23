// Turns a run's event log into "where is everything at hour t". No drawing and no
// engine here: the log alone is enough, which is what makes scrubbing instant.

import type { DepartedEvent, NetworkDocument, TripEvent } from '../../engine/client.js';

export type LonLat = [number, number];
export type Activity = 'driving' | 'waiting' | 'charging' | 'failed';

/** One stretch of a vehicle's trip during which it does a single thing. */
interface Span {
  activity: Activity;
  start: number;
  end: number;
  node: number;
  level: number;
  /** Charge when the span ends; it changes in a straight line. */
  levelAfter: number;
  leg: DepartedEvent | null;
}

export interface MovingVehicle { demandId: number; position: LonLat; level: number; heading: number }
/** `node` is where it is, or while driving, where it is going. */
export interface VehicleState { activity: Activity | 'arrived'; node: number; level: number }
export interface FailedVehicle { demandId: number; position: LonLat }
export interface StationState { charging: number; waiting: number }

/** Everything at one instant. */
export interface Snapshot {
  driving: MovingVehicle[];
  failed: FailedVehicle[];
  /** Only stations with somebody at them. */
  stations: Map<number, StationState>;
  charging: number;
  waiting: number;
  arrived: number;
  notStarted: number;
  turnedAway: number;
}

const ACTIVITY_AFTER: Partial<Record<TripEvent['type'], Activity>> = {
  departed: 'driving',
  queued: 'waiting',
  serviceStarted: 'charging',
  failed: 'failed',
};

/** Index of the last entry whose key is <= t, or -1. `keys` ascends. */
export function lastAtOrBefore(keys: ArrayLike<number>, t: number): number {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (keys[middle]! <= t) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export class Replay {
  /** When the last thing happens. */
  readonly end: number;

  readonly #positions: LonLat[];
  readonly #vehicles: { id: number; released: number; over: number; failed: boolean; last: TripEvent; starts: number[]; spans: Span[] }[] = [];
  readonly #refusals: number[] = [];
  /** How many vehicles are waiting from each of these hours on. */
  readonly #waiting: { hours: number[]; counts: number[] } = { hours: [], counts: [] };

  constructor(network: NetworkDocument, events: TripEvent[]) {
    this.#positions = network.nodes.map((node) => {
      if (node.longitude === null || node.latitude === null) throw new Error(`${node.name} has no position to draw`);
      return [node.longitude, node.latitude];
    });
    this.end = events.at(-1)?.hour ?? 0;

    const byVehicle = new Map<number, TripEvent[]>();
    let waitingNow = 0;
    const queued = new Set<number>();
    for (const event of events) {
      const own = byVehicle.get(event.demandId);
      if (own) own.push(event);
      else byVehicle.set(event.demandId, [event]);

      if (event.type === 'turnedAway') this.#refusals.push(event.hour);
      if (event.type === 'queued') queued.add(event.demandId);
      else if (!queued.delete(event.demandId)) continue;
      waitingNow = queued.size;
      const { hours, counts } = this.#waiting;
      if (hours.at(-1) === event.hour) counts[counts.length - 1] = waitingNow;
      else {
        hours.push(event.hour);
        counts.push(waitingNow);
      }
    }

    for (const [id, own] of byVehicle) {
      const spans: Span[] = [];
      own.forEach((event, i) => {
        const activity = ACTIVITY_AFTER[event.type];
        if (!activity || event.node === null) return;
        const next = own[i + 1];
        const end = next?.hour ?? Infinity;
        if (end === event.hour) return;
        spans.push({
          activity,
          start: event.hour,
          end,
          node: event.node,
          level: event.level,
          levelAfter: next?.level ?? event.level,
          leg: event.type === 'departed' ? event : null,
        });
      });
      const last = own.at(-1)!;
      this.#vehicles.push({
        id,
        released: own[0]!.hour,
        over: last.hour,
        failed: last.type === 'failed',
        last,
        starts: spans.map((span) => span.start),
        spans,
      });
    }
  }

  position(node: number): LonLat {
    return this.#positions[node]!;
  }

  at(hour: number): Snapshot {
    const snapshot: Snapshot = {
      driving: [],
      failed: [],
      stations: new Map(),
      charging: 0,
      waiting: 0,
      arrived: 0,
      notStarted: 0,
      turnedAway: lastAtOrBefore(this.#refusals, hour) + 1,
    };
    for (const vehicle of this.#vehicles) {
      if (hour < vehicle.released) {
        snapshot.notStarted += 1;
        continue;
      }
      if (hour >= vehicle.over && !vehicle.failed) {
        snapshot.arrived += 1;
        continue;
      }
      const span = vehicle.spans[lastAtOrBefore(vehicle.starts, hour)];
      if (!span) continue;
      if (span.activity === 'failed') {
        snapshot.failed.push({ demandId: vehicle.id, position: this.position(span.node) });
      } else if (span.leg) {
        snapshot.driving.push({ demandId: vehicle.id, ...this.#along(span, span.leg, hour) });
      } else {
        const activity = span.activity === 'charging' ? 'charging' : 'waiting';
        let station = snapshot.stations.get(span.node);
        if (!station) snapshot.stations.set(span.node, (station = { charging: 0, waiting: 0 }));
        station[activity] += 1;
        snapshot[activity] += 1;
      }
    }
    return snapshot;
  }

  /** One vehicle, or null before it sets out. */
  vehicle(id: number, hour: number): VehicleState | null {
    const vehicle = this.#vehicles.find((one) => one.id === id);
    if (!vehicle || hour < vehicle.released) return null;
    const { last } = vehicle;
    if (hour >= vehicle.over) {
      return { activity: vehicle.failed ? 'failed' : 'arrived', node: last.node!, level: last.level };
    }
    const span = vehicle.spans[lastAtOrBefore(vehicle.starts, hour)];
    if (!span) return null;
    const done = (hour - span.start) / (span.end - span.start);
    return {
      activity: span.activity,
      node: span.leg ? span.leg.path.at(-1)! : span.node,
      level: span.level + (span.levelAfter - span.level) * done,
    };
  }

  /** The most vehicles waiting at once in each of `buckets` equal stretches of the run. */
  waitingOverTime(buckets: number): number[] {
    const { hours, counts } = this.#waiting;
    const width = this.end / buckets;
    return Array.from({ length: buckets }, (_, i) => {
      let index = lastAtOrBefore(hours, i * width);
      let most = index < 0 ? 0 : counts[index]!;
      while (++index < hours.length && hours[index]! < (i + 1) * width) most = Math.max(most, counts[index]!);
      return most;
    });
  }

  #along(span: Span, leg: DepartedEvent, hour: number) {
    const done = (hour - span.start) / (span.end - span.start);
    const km = done * leg.pathKm.at(-1)!;
    const i = Math.max(0, Math.min(lastAtOrBefore(leg.pathKm, km), leg.path.length - 2));
    const [x0, y0] = this.position(leg.path[i]!);
    const [x1, y1] = this.position(leg.path[i + 1]!);
    const part = (km - leg.pathKm[i]!) / (leg.pathKm[i + 1]! - leg.pathKm[i]!);
    return {
      position: [x0 + (x1 - x0) * part, y0 + (y1 - y0) * part] as LonLat,
      level: span.level + (span.levelAfter - span.level) * done,
      heading: leg.path.at(-1)!,
    };
  }
}
