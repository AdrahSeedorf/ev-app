import type { Layer, PickingInfo } from '@deck.gl/core';
import { LineLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import {
  AttributionControl, LngLatBounds, Map as MapLibre, NavigationControl, setWorkerUrl, type StyleSpecification,
} from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';

import type { NetworkDocument, NetworkNode } from '../../engine/client.js';
import type { Clock } from './clock.ts';
import type { Wording } from './format.ts';
import type { FailedVehicle, LonLat, MovingVehicle, Replay, StationState } from './replay.ts';
import type { Build } from './siting.ts';
import type { Rgb, Theme } from './theme.ts';

// MapLibre looks for its worker next to itself, where a bundler does not leave it.
setWorkerUrl(mapWorkerUrl);

// OpenFreeMap: OpenStreetMap tiles, free and without a key. It draws the credit itself.
const BASEMAPS = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const plain = (colour: string): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': colour } }],
});

interface Place { node: NetworkNode; position: LonLat; state: StationState }

const NOBODY: StationState = { charging: 0, waiting: 0 };
/** Area in proportion to the number of chargers, within reason. */
const radius = (servers: number) => 4 + 2.5 * Math.sqrt(Math.min(servers, 40));

interface Props {
  network: NetworkDocument;
  replay: Replay;
  clock: Clock;
  theme: Theme;
  words: Wording;
  credit: string | undefined;
  selected: number | null;
  built: Build | null;
  original: NetworkDocument;
  /** Set when one vehicle is shown: its way, and what to call the places on it. */
  trip: { path: number[]; labels: { node: number; text: string }[] } | null;
  onSelect: (node: number | null) => void;
}

export function MapView({ network, replay, clock, theme, words, credit, selected, built, original, trip, onSelect }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ map: MapLibre; overlay: MapboxOverlay } | null>(null);
  const [noBasemap, setNoBasemap] = useState(false);

  // The map itself, once.
  useEffect(() => {
    const map = new MapLibre({
      container: holder.current!,
      style: plain(theme.name === 'dark' ? '#0c0c0c' : '#f2f3f0'),
      center: [150, -34.5],
      zoom: 6,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay);
    setView({ map, overlay });
    return () => map.remove();
    // The next effect keeps the style up to date.
  }, []);

  // The background map, or a plain one if the tile service cannot be reached: the
  // simulation does not depend on it.
  useEffect(() => {
    if (!view) return;
    let current = true;
    fetch(BASEMAPS[theme.name])
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(response.statusText))))
      .then((style: StyleSpecification) => {
        if (!current) return;
        setNoBasemap(false);
        view.map.setStyle(style);
      })
      .catch(() => {
        if (!current) return;
        setNoBasemap(true);
        view.map.setStyle(plain(theme.name === 'dark' ? '#0c0c0c' : '#f2f3f0'));
      });
    return () => {
      current = false;
    };
  }, [view, theme]);

  useEffect(() => {
    if (!view) return;
    const control = new AttributionControl({ compact: true, ...(credit ? { customAttribution: credit } : {}) });
    view.map.addControl(control, 'bottom-right');
    return () => {
      view.map.removeControl(control);
    };
  }, [view, credit]);

  // Fit each new network into view.
  useEffect(() => {
    if (!view) return;
    const bounds = new LngLatBounds();
    for (const node of network.nodes) bounds.extend([node.longitude!, node.latitude!]);
    view.map.fitBounds(bounds, { padding: 48, duration: 0 });
  }, [view, network.scenario.name]);

  useEffect(() => {
    if (!view || selected === null) return;
    const position = replay.position(selected);
    if (!view.map.getBounds().contains(position)) view.map.easeTo({ center: position });
  }, [view, selected]);

  // Everything that moves, on every frame the clock ticks.
  useEffect(() => {
    if (!view) return;
    const roads = network.edges.map((edge) => ({
      from: replay.position(edge.from),
      to: replay.position(edge.to),
    }));
    const stations = network.nodes.filter((node) => node.station);
    const free = network.nodes.filter((node) => !node.station);
    const added = built ? built.station.servers - (original.nodes[built.node]!.station?.servers ?? 0) : 0;

    const draw = () => {
      const now = replay.at(clock.hour);
      const places: Place[] = stations.map((node) => ({
        node,
        position: replay.position(node.id),
        state: now.stations.get(node.id) ?? NOBODY,
      }));
      const queues = places.filter((place) => place.state.waiting > 0);
      const colour = ({ state }: Place): Rgb =>
        state.waiting > 0 ? theme.waiting : state.charging > 0 ? theme.serving : theme.idle;

      const layers: Layer[] = [
        new LineLayer({
          id: 'roads',
          data: roads,
          getSourcePosition: (road) => road.from,
          getTargetPosition: (road) => road.to,
          getColor: [...theme.road, 90],
          getWidth: 1.5,
        }),
        new PathLayer<number[]>({
          id: 'way',
          data: trip && trip.path.length > 1 ? [trip.path] : [],
          getPath: (path) => path.map((node) => replay.position(node)),
          getColor: [...theme.driving, 150],
          getWidth: 5,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
        }),
        new ScatterplotLayer<NetworkNode>({
          id: 'free',
          data: free,
          getPosition: (node) => replay.position(node.id),
          getRadius: 6,
          radiusUnits: 'pixels',
          getFillColor: theme.surface, // filled, so that the middle can be clicked too
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (node) => (node.id === selected ? 4 : 2),
          getLineColor: (node) => (node.id === selected ? theme.ink : theme.road),
          pickable: true,
        }),
        new ScatterplotLayer<Place>({
          id: 'stations',
          data: places,
          getPosition: (place) => place.position,
          getRadius: (place) => radius(place.node.station!.servers) + (place.state.waiting > 0 ? 3 : 0),
          radiusUnits: 'pixels',
          getFillColor: (place) => [...colour(place), place.state.charging + place.state.waiting > 0 ? 255 : 130],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (place) => (place.node.id === selected ? 3 : 1.5),
          getLineColor: (place) => (place.node.id === selected ? theme.ink : theme.surface),
          pickable: true,
        }),
        new TextLayer<Place>({
          id: 'queues',
          data: queues,
          getPosition: (place) => place.position,
          getText: (place) => String(place.state.waiting),
          getSize: 13,
          fontWeight: 700,
          fontFamily: 'system-ui, sans-serif',
          getColor: theme.ink,
          getPixelOffset: (place) => [0, -radius(place.node.station!.servers) - 14],
          background: true,
          getBackgroundColor: theme.surface,
          backgroundPadding: [5, 2],
          getBorderColor: theme.waiting,
          getBorderWidth: 1.5,
        }),
        // Where a queue's number would be: a vehicle alone never meets one.
        new TextLayer<{ node: number; text: string }>({
          id: 'trip-labels',
          data: trip?.labels ?? [],
          getPosition: ({ node }) => replay.position(node),
          getText: ({ text }) => text,
          getSize: 13,
          fontWeight: 700,
          fontFamily: 'system-ui, sans-serif',
          getColor: theme.ink,
          getPixelOffset: ({ node }) => [0, -radius(network.nodes[node]!.station?.servers ?? 0) - 14],
          background: true,
          getBackgroundColor: theme.surface,
          backgroundPadding: [5, 2],
          getBorderColor: theme.driving,
          getBorderWidth: 1.5,
        }),
        // Below the station, where a queue's number cannot cover it.
        new TextLayer<Build>({
          id: 'built',
          data: built ? [built] : [],
          getPosition: ({ node }) => replay.position(node),
          getText: () => (original.nodes[built!.node]!.station ? `+${added} ${words.servers}` : 'New'),
          getSize: 13,
          fontWeight: 700,
          fontFamily: 'system-ui, sans-serif',
          getColor: theme.surface,
          getPixelOffset: ({ station }) => [0, radius(station.servers) + 15],
          background: true,
          getBackgroundColor: theme.ink,
          backgroundPadding: [5, 2],
        }),
        new ScatterplotLayer<MovingVehicle>({
          id: 'driving',
          data: now.driving,
          getPosition: (vehicle) => vehicle.position,
          getRadius: trip ? 7 : 4,
          radiusUnits: 'pixels',
          getFillColor: theme.driving,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1,
          getLineColor: theme.surface,
          pickable: true,
        }),
        // Hollow, so that it is told apart by more than its colour.
        new ScatterplotLayer<FailedVehicle>({
          id: 'failed',
          data: now.failed,
          getPosition: (vehicle) => vehicle.position,
          getRadius: 6,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 3,
          getLineColor: theme.failed,
          pickable: true,
        }),
      ];
      view.overlay.setProps({ layers });
    };
    draw();
    return clock.onFrame(draw);
  }, [view, network, replay, clock, theme, words, selected, built, original, trip]);

  useEffect(() => {
    if (!view) return;
    const describe = ({ layer, object }: PickingInfo): string | null => {
      if (!object) return null;
      if (layer?.id === 'stations') {
        const { node, state } = object as Place;
        const waiting = state.waiting > 0 ? `\n${state.waiting} waiting` : '';
        return `${node.name}\n${state.charging} of ${node.station!.servers} ${words.servers} in use${waiting}`;
      }
      if (layer?.id === 'free') return `${(object as NetworkNode).name}\nNo ${words.station.toLowerCase()} yet`;
      if (layer?.id === 'driving') {
        const { demandId, level, heading } = object as MovingVehicle;
        return `${trip ? `The ${words.vehicle}` : `Vehicle ${demandId}`}, heading for ${network.nodes[heading]!.name}\n${level.toFixed(1)} ${words.unit} ${words.level}`;
      }
      return `${trip ? `The ${words.vehicle}` : `Vehicle ${(object as FailedVehicle).demandId}`} could not go on`;
    };
    view.overlay.setProps({
      pickingRadius: 6,
      getTooltip: (info: PickingInfo) => {
        const text = describe(info);
        return text ? { text, className: 'tooltip', style: { backgroundColor: '', color: '' } } : null;
      },
      onClick: (info: PickingInfo) => {
        // Ask again for places alone: vehicles are drawn over them and would take the click.
        const place = view.overlay.pickObject({ x: info.x, y: info.y, radius: 6, layerIds: ['stations', 'free'] });
        if (!place?.object) onSelect(null);
        else onSelect(place.layer?.id === 'free' ? (place.object as NetworkNode).id : (place.object as Place).node.id);
      },
    });
  }, [view, network, words, trip, onSelect]);

  return (
    <div className="map">
      <div ref={holder} className="map-canvas" role="region" aria-label="Map of the network" />
      {noBasemap && <p className="map-note">The background map could not be loaded. The simulation still works.</p>}
    </div>
  );
}
