// What a new or larger station changes, in terms fit to show. Averages cover the trips
// that arrived, so they are compared only when both runs brought in the same number.

import type { FleetDocument, SitingDocument, Station } from '../../engine/client.js';

export interface Build { node: number; station: Station }

export const enlarged = (station: Station, extra: number): Station => ({ ...station, servers: station.servers + extra });

export type Effect =
  | { kind: 'arrivals'; more: number }
  | { kind: 'cost'; change: number }
  | { kind: 'none' };

/** To the cent, as both are shown: a difference must agree with the figures beside it. */
function cost(was: number | null, is: number | null): Effect {
  const cents = was === null || is === null ? 0 : Math.round(is * 100) - Math.round(was * 100);
  return cents === 0 ? { kind: 'none' } : { kind: 'cost', change: cents / 100 };
}

export function effect(before: FleetDocument, after: FleetDocument): Effect {
  const more = after.summary.completed - before.summary.completed;
  if (more !== 0) return { kind: 'arrivals', more };
  return cost(before.summary.meanGeneralisedCost, after.summary.meanGeneralisedCost);
}

export function siteEffect(study: SitingDocument, site: SitingDocument['sites'][number]): Effect {
  const more = site.completed - study.baseline.completed;
  return more !== 0 ? { kind: 'arrivals', more } : cost(study.baseline.meanGeneralisedCost, site.meanGeneralisedCost);
}

export const isBetter = (change: Effect) =>
  change.kind === 'arrivals' ? change.more > 0 : change.kind === 'cost' && change.change < 0;

/** How many trips stop at a place at least once. */
export const tripsStoppingAt = (fleet: FleetDocument, node: number) =>
  fleet.trips.filter((trip) => trip.stops.some((stop) => stop.node === node)).length;
