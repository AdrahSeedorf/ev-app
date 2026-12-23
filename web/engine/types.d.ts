// The documents described in docs/json-output.md, as TypeScript.

export interface Config {
  travelCostPerKm: number;
  valueOfTimePerHour: number;
  reserveFraction: number;
  speedKmh: number;
  stopOverheadHours: number;
  maxStepsPerVehicle: number;
}
export interface Vehicle { capacity: number; level: number; consumption: number }
export interface Station { pricePerUnit: number; servers: number; ratePerHour: number }
export interface Defaults { config: Config; vehicle: Vehicle; station: Station }

export interface Dataset { name?: string; nodes: string; edges: string; demands?: string; domain?: string }

export interface ScenarioInfo { name: string; domain: 'ev' | 'truck'; vehicles: number; config: Config }
interface Document<Kind extends string> { schemaVersion: 1; kind: Kind; scenario: ScenarioInfo }

export interface NetworkNode {
  id: number;
  name: string;
  latitude: number | null;
  longitude: number | null;
  station: Station | null;
}
export interface NetworkDocument extends Document<'network'> {
  nodes: NetworkNode[];
  edges: { from: number; to: number; distanceKm: number }[];
  warnings: string[];
}

/** Averages cover completed trips only, and are null when there were none. */
export interface Summary {
  demands: number;
  completed: number;
  incomplete: number;
  turnedAway: number;
  underfilled: number;
  meanMoneyCost: number | null;
  meanGeneralisedCost: number | null;
  meanWaitHours: number | null;
  p95WaitHours: number | null;
  maxWaitHours: number | null;
  meanStops: number | null;
  meanElapsedHours: number | null;
  makespanHours: number;
  peakWaiting: number;
  peakUtilisation: number;
}
export interface StationLoad {
  node: number;
  servers: number;
  served: number;
  peakWaiting: number;
  meanWaitHours: number;
  maxWaitHours: number;
  utilisation: number;
}
export interface Stop {
  node: number;
  arrivalHour: number;
  waitHours: number;
  serviceHours: number;
  amount: number;
  levelAfter: number;
  cost: number;
}
export interface Trip {
  demandId: number;
  completed: boolean;
  failure: string | null;
  releaseHour: number;
  finishHour: number | null;
  levelAtFinish: number | null;
  distanceKm: number;
  drivingHours: number;
  waitHours: number;
  serviceHours: number;
  travelCost: number;
  energyCost: number;
  generalisedCost: number;
  turnedAway: number;
  shortfall: number;
  stops: Stop[];
}

interface EventBase { hour: number; demandId: number; node: number | null; level: number }
export interface DepartedEvent extends EventBase {
  type: 'departed';
  arrivalHour: number;
  path: number[];
  pathKm: number[];
}
export type TripEvent =
  | DepartedEvent
  | (EventBase & {
      type: 'released' | 'arrived' | 'turnedAway' | 'queued' | 'serviceStarted' | 'serviceEnded' | 'completed' | 'failed';
    });

export interface FleetDocument extends Document<'fleet'> {
  planner: string;
  horizonHours: number;
  summary: Summary;
  stations: StationLoad[];
  trips: Trip[];
  events?: TripEvent[];
}
export interface ComparisonDocument extends Document<'comparison'> {
  planners: { planner: string; summary: Summary }[];
  ranked: string[];
  notRanked: string[];
}
export interface RouteDocument extends Document<'route'> {
  planner: string;
  demand: Vehicle & { origin: number; destination: number };
  reachable: boolean;
  path: number[];
  shortestKm: number | null;
  trip: Trip | null;
  events: TripEvent[];
}
export interface SitingDocument extends Document<'siting'> {
  planner: string;
  prototype: Station;
  baseline: Summary;
  sites: {
    node: number;
    completed: number;
    generalisedCostChange: number | null;
    meanGeneralisedCost: number;
    meanMoneyCost: number;
    meanWaitHours: number;
    peakWaiting: number;
    adoptionShare: number;
  }[];
}

export interface SimulateOptions { planner?: string; events?: boolean }
export interface RouteOptions { from: number; to: number; planner?: string; vehicle?: Partial<Vehicle> }
export interface BuildOptions { node: number; station?: Partial<Station> }
export interface SiteOptions { planner?: string; station?: Partial<Station>; top?: number }
