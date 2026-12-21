// Playback time, kept outside React: the map redraws from it on every frame, while
// the panels read it a few times a second.

import { useSyncExternalStore } from 'react';

const PANEL_INTERVAL_MS = 150;

export class Clock {
  hour = 0;
  end = 0;
  playing = false;
  /** Simulated hours per real second. */
  rate = 1;

  #frame = 0;
  #last = 0;
  #everyFrame = new Set<() => void>();
  #panels = new Set<() => void>();
  #panelsAt = 0;
  /** Changes whenever the panels should look again. */
  #version = 0;

  /** Called on every change; returns how to stop. */
  onFrame(listener: () => void): () => void {
    this.#everyFrame.add(listener);
    return () => this.#everyFrame.delete(listener);
  }

  readonly subscribePanels = (listener: () => void) => {
    this.#panels.add(listener);
    return () => this.#panels.delete(listener);
  };
  readonly version = () => this.#version;

  /** Start over with a run of this length. */
  reset(end: number) {
    this.#stop();
    this.hour = 0;
    this.end = end;
    this.#changed(true);
  }

  /** Swap in another run of the same fleet, staying at the same moment. */
  retime(end: number) {
    this.end = end;
    this.hour = Math.min(this.hour, end);
    this.#changed(true);
  }

  seek(hour: number) {
    this.hour = Math.min(this.end, Math.max(0, hour));
    this.#changed(true);
  }

  setRate(rate: number) {
    this.rate = rate;
    this.#changed(true);
  }

  toggle() {
    if (this.playing) this.#stop();
    else if (this.end > 0) {
      if (this.hour >= this.end) this.hour = 0;
      this.playing = true;
      this.#last = performance.now();
      this.#frame = requestAnimationFrame(this.#tick);
    }
    this.#changed(true);
  }

  #stop() {
    this.playing = false;
    cancelAnimationFrame(this.#frame);
  }

  #tick = (now: number) => {
    // A tab in the background gets no frames; do not leap ahead when it returns.
    const seconds = Math.min(Math.max(0, now - this.#last), 250) / 1000;
    this.#last = now;
    this.hour = Math.min(this.end, this.hour + seconds * this.rate);
    const finished = this.hour >= this.end;
    if (finished) this.#stop();
    else this.#frame = requestAnimationFrame(this.#tick);
    this.#changed(finished);
  };

  #changed(tellPanels: boolean) {
    for (const listener of this.#everyFrame) listener();
    const now = performance.now();
    if (!tellPanels && now - this.#panelsAt < PANEL_INTERVAL_MS) return;
    this.#panelsAt = now;
    this.#version += 1;
    for (const listener of this.#panels) listener();
  }
}

/** Re-render as the clock moves, at a rate a person can read. */
export function useClock(clock: Clock): Clock {
  useSyncExternalStore(clock.subscribePanels, clock.version);
  return clock;
}
