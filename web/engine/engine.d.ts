import type {
  ComparisonDocument, Config, Dataset, Defaults, FleetDocument, NetworkDocument, RouteDocument, RouteOptions,
  SimulateOptions, SiteOptions, SitingDocument,
} from './types.d.ts';

export type * from './types.d.ts';

export class Engine {
  readonly planners: string[];
  load(dataset: Dataset): Defaults;
  configure(config?: Partial<Config>): void;
  describe(): NetworkDocument;
  simulate(options?: SimulateOptions): FleetDocument;
  compare(): ComparisonDocument;
  route(options: RouteOptions): RouteDocument;
  site(options?: SiteOptions): SitingDocument;
}
export function createEngine(moduleOptions?: Record<string, unknown>): Promise<Engine>;
