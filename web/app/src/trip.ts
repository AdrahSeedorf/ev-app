// One vehicle's trip: what was asked, and what the map marks along the way.

import type { RouteDocument, Vehicle } from '../../engine/client.js';

/** Either end is null until chosen. Anything left out of `vehicle` is the usual one's. */
export interface TripChoice { from: number | null; to: number | null; vehicle: Partial<Vehicle> }

export const NO_TRIP: TripChoice = { from: null, to: null, vehicle: {} };

/** Clicking places on the map: the start, then the destination, then a new trip. */
export function pickEnd(trip: TripChoice, node: number): TripChoice {
  if (trip.from === null) return node === trip.to ? trip : { ...trip, from: node };
  if (trip.to === null) return node === trip.from ? trip : { ...trip, to: node };
  return { ...trip, from: node, to: null };
}

/** Every place the vehicle passes, in order: the way it goes, detours included. */
export function drivenPath(route: RouteDocument): number[] {
  const path: number[] = [];
  for (const event of route.events) {
    if (event.type !== 'departed') continue;
    path.push(...(path.length > 0 ? event.path.slice(1) : event.path));
  }
  return path;
}

/** Labels for the map. One place can be several things: a trip often starts with a charge. */
export function tripLabels(trip: TripChoice, route: RouteDocument | null): { node: number; text: string }[] {
  const labels = new Map<number, string[]>();
  const add = (node: number, text: string) => labels.set(node, [...(labels.get(node) ?? []), text]);
  if (trip.from !== null) add(trip.from, 'Start');
  route?.trip?.stops.forEach((stop, i) => add(stop.node, `Stop ${i + 1}`));
  if (trip.to !== null) add(trip.to, 'End');
  return [...labels].map(([node, texts]) => ({ node, text: texts.join(', ') }));
}
