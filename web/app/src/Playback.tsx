import { useMemo } from 'react';

import { useClock, type Clock } from './clock.ts';
import { duration, type Wording } from './format.ts';
import type { Replay } from './replay.ts';

const RATES = [
  { rate: 1 / 12, title: '5 min per second' },
  { rate: 0.25, title: '15 min per second' },
  { rate: 1, title: '1 hour per second' },
  { rate: 3, title: '3 hours per second' },
];
/** The slowest speed that shows a run of this length within twenty seconds. */
export const rateFor = (hours: number) => (RATES.find(({ rate }) => hours / rate <= 20) ?? RATES.at(-1)!).rate;
const BUCKETS = 240;

/** How many vehicles are waiting across the run: where to look for trouble. */
function QueueTimeline({ replay, words }: { replay: Replay; words: Wording }) {
  const { path, most } = useMemo(() => {
    const counts = replay.waitingOverTime(BUCKETS);
    const highest = Math.max(...counts, 1);
    const steps = counts.map((count, i) => `V${100 - (count / highest) * 100}H${i + 1}`).join('');
    return { path: `M0 100${steps}V100Z`, most: Math.max(...counts) };
  }, [replay]);
  if (!words.queues) return null;
  return (
    <figure className="timeline">
      <figcaption>{most > 0 ? `Vehicles waiting, up to ${most} at once` : 'Nobody waits in this run'}</figcaption>
      <svg viewBox={`0 0 ${BUCKETS} 100`} preserveAspectRatio="none" aria-hidden="true">
        <path d={path} />
      </svg>
    </figure>
  );
}

export function Playback({ clock, replay, words, alone }: { clock: Clock; replay: Replay; words: Wording; alone: boolean }) {
  const { hour, end, playing, rate } = useClock(clock);
  return (
    <section className="playback" aria-label="Playback">
      <div className="scrubber">
        {!alone && <QueueTimeline replay={replay} words={words} />}
        <input
          type="range"
          min={0}
          max={end}
          disabled={end === 0}
          step={end / 1000 || 1}
          value={hour}
          onChange={(event) => clock.seek(Number(event.target.value))}
          aria-label="Time in the simulation"
          aria-valuetext={`${duration(hour)} of ${duration(end)}`}
        />
      </div>
      <button type="button" className="primary" disabled={end === 0} onClick={() => clock.toggle()}>
        {playing ? 'Pause' : end > 0 && hour >= end ? 'Play again' : 'Play'}
      </button>
      <output className="now">
        <strong>{duration(hour)}</strong> of {duration(end)}
      </output>
      <label className="rate">
        Speed
        <select value={rate} onChange={(event) => clock.setRate(Number(event.target.value))}>
          {RATES.map((option) => (
            <option key={option.rate} value={option.rate}>{option.title}</option>
          ))}
        </select>
      </label>
    </section>
  );
}
