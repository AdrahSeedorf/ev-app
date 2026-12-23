// Colours by role, for the map; styles.css holds the same ones for the page. Driving,
// waiting and in-use are the three hues that stay distinct in every pairing for
// colour-blind readers, in both modes.

import { useSyncExternalStore } from 'react';

export type Rgb = [number, number, number];

export interface Theme {
  name: 'light' | 'dark';
  driving: Rgb;
  waiting: Rgb;
  serving: Rgb;
  failed: Rgb;
  idle: Rgb;
  road: Rgb;
  surface: Rgb;
  ink: Rgb;
}

const LIGHT: Theme = {
  name: 'light',
  driving: [37, 125, 224],
  waiting: [244, 114, 48],
  serving: [0, 184, 148],
  failed: [220, 60, 61],
  idle: [150, 150, 150],
  road: [90, 90, 90],
  surface: [255, 255, 255],
  ink: [25, 25, 25],
};
const DARK: Theme = {
  name: 'dark',
  driving: [51, 140, 237],
  waiting: [231, 102, 36],
  serving: [0, 168, 136],
  failed: [220, 60, 61],
  idle: [120, 120, 120],
  road: [170, 170, 170],
  surface: [25, 25, 25],
  ink: [239, 239, 239],
};

const query = window.matchMedia('(prefers-color-scheme: dark)');

export function useTheme(): Theme {
  return useSyncExternalStore(
    (changed) => {
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => (query.matches ? DARK : LIGHT),
  );
}
