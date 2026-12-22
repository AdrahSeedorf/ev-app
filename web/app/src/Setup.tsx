import { useState, type FormEvent } from 'react';

import { DATASETS } from './datasets.ts';
import { PLANNERS } from './format.ts';
import { NO_TRIP } from './trip.ts';
import type { Assumptions, Question } from './useSimulation.ts';

export const DEFAULTS: Assumptions = { valueOfTimePerHour: 20, speedKmh: 80, stopOverheadHours: 0.1 };

/** The form's numbers, in the units people think in. */
const toFields = (a: Assumptions) => ({
  time: String(a.valueOfTimePerHour),
  speed: String(a.speedKmh),
  overhead: String(Math.round(a.stopOverheadHours * 60)),
});

export function Setup({ question, onChange }: { question: Question; onChange: (question: Question) => void }) {
  const [fields, setFields] = useState(() => toFields(question.assumptions));
  const dataset = DATASETS.find(({ id }) => id === question.dataset)!;

  const apply = (event: FormEvent) => {
    event.preventDefault();
    onChange({
      ...question,
      assumptions: {
        valueOfTimePerHour: Number(fields.time),
        speedKmh: Number(fields.speed),
        stopOverheadHours: Number(fields.overhead) / 60,
      },
    });
  };
  const restore = () => {
    setFields(toFields(DEFAULTS));
    onChange({ ...question, assumptions: DEFAULTS });
  };
  const field = (name: keyof typeof fields, label: string, min: number, max: number) => (
    <label>
      {label}
      <input
        type="number"
        required
        min={min}
        max={max}
        step="any"
        value={fields[name]}
        onChange={(event) => setFields({ ...fields, [name]: event.target.value })}
      />
    </label>
  );

  return (
    <section className="setup">
      <label>
        Network
        <select value={question.dataset} onChange={(event) => onChange({ ...question, dataset: event.target.value, build: null, trip: NO_TRIP })}>
          {DATASETS.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      <p className="hint">{dataset.about}</p>
      <label>
        Planner
        <select value={question.planner} onChange={(event) => onChange({ ...question, planner: event.target.value })}>
          {Object.entries(PLANNERS).map(([id, { title }]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      <p className="hint">{PLANNERS[question.planner]?.about}.</p>
      <details>
        <summary>Assumptions</summary>
        <form onSubmit={apply}>
          {field('time', "Value of a driver's time, $ per hour", 0, 1000)}
          {field('speed', 'Average speed, km/h', 5, 200)}
          {field('overhead', 'Extra time per stop, minutes', 0, 240)}
          <div className="buttons">
            <button type="submit">Run again</button>
            <button type="button" onClick={restore}>Restore defaults</button>
          </div>
        </form>
      </details>
    </section>
  );
}
