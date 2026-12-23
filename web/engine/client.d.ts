import type {
  BuildOptions, ComparisonDocument, Config, Dataset, Defaults, FleetDocument, NetworkDocument, RouteDocument,
  RouteOptions, SimulateOptions, SiteOptions, SitingDocument,
} from './types.d.ts';

export type * from './types.d.ts';

export class EngineClient {
  planners(): Promise<string[]>;
  load(dataset: Dataset): Promise<Defaults>;
  configure(config?: Partial<Config>): Promise<void>;
  build(options: BuildOptions): Promise<void>;
  unbuild(): Promise<void>;
  describe(): Promise<NetworkDocument>;
  simulate(options?: SimulateOptions): Promise<FleetDocument>;
  compare(): Promise<ComparisonDocument>;
  route(options: RouteOptions): Promise<RouteDocument>;
  site(options?: SiteOptions): Promise<SitingDocument>;
  terminate(): void;
}
export function fetchDataset(url: string | URL, name?: string): Promise<Dataset>;
