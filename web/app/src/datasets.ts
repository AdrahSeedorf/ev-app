import type { Dataset } from '../../engine/client.js';

export interface DatasetInfo {
  id: string;
  title: string;
  about: string;
  /** Credit the data's licence asks for, shown on the map. */
  credit?: string;
}

export const DATASETS: DatasetInfo[] = [
  { id: 'hume', title: 'Hume corridor', about: 'Sydney to Melbourne, 891 km. Prices are invented.' },
  { id: 'sydney', title: 'Sydney, estimated', about: 'Suburbs with estimated chargers, not measured ones.' },
  {
    id: 'sydney-real',
    title: 'Sydney, OpenStreetMap',
    about: 'Mapped charging stations. Road distances are estimates, and batteries are shrunk so that city trips need a charge.',
    credit: 'Charging stations © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  },
  {
    id: 'hume-trucks',
    title: 'Hume rest areas, trucks',
    about: 'Truck drivers looking for a place to rest. Real rest areas; the number of bays is assumed.',
  },
];

// Fetched only when chosen, and bundled as text so there is nothing to serve separately.
const files = import.meta.glob<string>(
  ['../../../data/*/{nodes,edges,demands}.csv', '../../../data/*/domain.txt'],
  { query: '?raw', import: 'default' },
);

export async function fetchDataset(id: string): Promise<Dataset> {
  const text = (file: string) => files[`../../../data/${id}/${file}`]?.() ?? Promise.resolve('');
  const [nodes, edges, demands, domain] = await Promise.all(
    ['nodes.csv', 'edges.csv', 'demands.csv', 'domain.txt'].map(text),
  );
  return { name: id, nodes: nodes!, edges: edges!, demands: demands!, domain: domain! };
}
