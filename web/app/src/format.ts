export const dollars = (value: number | null) => (value === null ? '–' : `$${value.toFixed(2)}`);

/** A change: −$1.76 or +$0.30. */
export const signedDollars = (value: number) => `${value < 0 ? '−' : '+'}${dollars(Math.abs(value))}`;

export const percent = (value: number) => `${Math.round(value * 100)}%`;

/** 0.02 → "1 min", 5.5 → "5 h 30 min". */
export function duration(hours: number | null): string {
  if (hours === null) return '–';
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return hours > 0 && minutes === 0 ? '< 1 min' : `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export const PLANNERS: Record<string, { title: string; about: string }> = {
  farthest: { title: 'Farthest', about: 'Drive as far as the charge allows, then stop' },
  cheapest: { title: 'Cheapest', about: 'Pick the cheapest next stop' },
  'min-wait': { title: 'Shortest wait', about: 'Pick the next stop with the shortest queue' },
  generalised: { title: 'Balanced', about: 'Weigh money against time for the next stop' },
  optimal: { title: 'Look ahead', about: 'Plan the whole trip, not just the next stop' },
};
export const plannerTitle = (name: string) => PLANNERS[name]?.title ?? name;

/**
 * What things are called: trucks rest in bays, cars charge at chargers. And whether a
 * full station has a queue: a full rest area turns drivers away instead.
 */
export function wording(domain: 'ev' | 'truck') {
  return domain === 'truck'
    ? { vehicle: 'truck', battery: false, queues: false, serving: 'Resting', servers: 'bays', server: 'bay', station: 'Rest area', stations: 'Rest areas', level: 'legal hours left', unit: 'h' }
    : { vehicle: 'car', battery: true, queues: true, serving: 'Charging', servers: 'chargers', server: 'charger', station: 'Station', stations: 'Stations', level: 'in the battery', unit: 'kWh' };
}
export type Wording = ReturnType<typeof wording>;
