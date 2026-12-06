import React, { useEffect, useState } from 'react';
import {NewRun} from './disposal/RunForm';
import {RunCard,EventCard} from './disposal/Review';
import Setup from './disposal/Setup';
import RunExceptions from './disposal/RunExceptions';
import type {CameraEvent,Exit,Run} from './disposal/model';
import { formatDue, manilaDay } from './presentation';
import { operationsRpc } from './service';
import { buttonClass, Field, inputClass, primaryClass } from './ui';

type Unit = { id: string; name: string; active: boolean; operating_on_day: boolean };
type Entry = {
  id: string; unit_id: string; unit_name: string; station: string; checked_at: string;
  checker: string; found: boolean; item: string | null; secured_by: string | null;
  witness: string | null; witnessed_at: string | null; can_witness: boolean;
  can_view_photo: boolean; carried_over: boolean;
};
type Log = { units: Unit[]; entries: Entry[]; runs:Run[]; exits:Exit[]; exceptions:CameraEvent[]; manager:boolean };

const panel = 'space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800 sm:p-5';
const muted = 'text-sm text-slate-600 dark:text-slate-300';

function BagEntry({ entry, onSaved, highlighted }: { key?: React.Key; entry: Entry; onSaved: () => void; highlighted: boolean }) {
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState('');

  async function act(action: 'witness' | 'photo') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (action === 'photo') {
        const jpeg = await operationsRpc<string>('ops_disposal_photo', { p_id: entry.id });
        setPhoto('data:image/jpeg;base64,' + jpeg);
      } else {
        await operationsRpc('ops_disposal_witness', { p_id: entry.id });
        onSaved();
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <article className={panel + (highlighted ? ' ring-2 ring-violet-600' : '')}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h4 className="break-words font-bold">{entry.unit_name} · {entry.station}</h4>
      <time className={muted} dateTime={entry.checked_at}>{formatDue(entry.checked_at)}</time>
    </div>
    <p><strong className={entry.found ? 'text-amber-800 dark:text-amber-300' : ''}>{entry.found ? 'Item found' : 'Clear'}</strong> · {entry.witnessed_at ? 'Witness confirmed' : 'Awaiting witness'}</p>
    {entry.carried_over && <p className={muted}>Awaiting confirmation from an earlier date</p>}
    <p className={muted}>Checked by {entry.checker}{entry.witnessed_at && <> · Witnessed by {entry.witness} at {formatDue(entry.witnessed_at)}</>}</p>
    {entry.found && <p className="break-words text-sm">{entry.item} · Secured by {entry.secured_by}</p>}
    <div className="flex flex-wrap gap-2">
      {entry.can_witness && <button className={buttonClass} disabled={busy} onClick={() => void act('witness')}>I witnessed this check</button>}
      {entry.can_view_photo && <button className={buttonClass} disabled={busy} onClick={() => photo ? setPhoto('') : void act('photo')}>{photo ? 'Hide photo' : 'View item photo'}</button>}
    </div>
    {photo && <img className="max-h-72 max-w-full rounded-lg object-contain" src={photo} alt="Item recorded during this disposal check" />}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </article>;
}

export default function DisposalCheck({ unit, initialDay, checkId, refresh }: {
  key?: React.Key; unit: string; initialDay: string | null; checkId: string | null; refresh: number | undefined;
}) {
  const [view, setView] = useState(
    new URLSearchParams(location.search).get('panel') === 'cctv-setup' ? 'setup' : 'runs'
  );
  const [test, setTest] = useState(false),
    [formVersion, setFormVersion] = useState(0),
    [focus, setFocus] = useState(checkId);
  const today = manilaDay(new Date());
  const [chosenDay, setDay] = useState(
    initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) ? initialDay : null
  );
  const day = chosenDay || today;
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);

  useEffect(() => {
    let current = true;
    setError('');
    operationsRpc<Log>('ops_disposal_workspace', { p_unit: unit || null, p_day: day, p_test: test })
      .then((data) => {
        if (current) setLog(data);
      })
      .catch((cause) => {
        if (current) {
          setError(cause.message);
          setLog(null);
        }
      });
    return () => {
      current = false;
    };
  }, [unit, day, revision, refresh, test]);

  useEffect(() => {
    if (log && view !== 'runs' && (!unit || !log.manager)) setView('runs');
  }, [unit, log, view]);
  useEffect(() => {
    if (view === 'setup') return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setRevision((n) => n + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [view]);
  function updated(r: Run) {
    setFocus(r.id);
    setLog((v) => (v ? { ...v, runs: [r, ...v.runs.filter((row) => row.id !== r.id)] } : v));
    reload();
  }
  const selected = log?.units.find((u) => u.id === unit);
  const highlighted = log?.entries.find((e) => e.id === checkId);
  const entries = highlighted
    ? [highlighted, ...log!.entries.filter((e) => e.id !== highlighted.id)]
    : log?.entries;
  const runs = log?.runs || [];
  const ordered = [...runs].sort((a, b) => Number(b.id === focus) - Number(a.id === focus));
  return (
    <div className="space-y-4">
      {error && (
        <div role="alert">
          {error}{' '}
          <button className={buttonClass} onClick={reload}>
            Retry
          </button>
        </div>
      )}
      {!error && !log && <p role="status">Loading disposal checks…</p>}
      {log && unit && (
        <nav aria-label="Disposal Check views" className="flex flex-wrap gap-2">
          {[
            ['runs', 'Disposal runs'],
            ...(log.manager
              ? [
                  ['exceptions', 'Unlogged disposals'],
                  ['review', 'Run exceptions'],
                  ['setup', 'CCTV setup']
                ]
              : [])
          ].map(([v, title]) => (
            <button
              className={view === v ? primaryClass : buttonClass}
              key={v}
              onClick={() => setView(v)}
            >
              {title}
            </button>
          ))}
        </nav>
      )}
      {log && view === 'setup' && log.manager && (
        <Setup unit={unit} exits={log.exits} reload={reload} />
      )}
      {view !== 'setup' && unit && (
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={test}
            onChange={(e) => {
              setLog(null);
              setTest(e.target.checked);
              setFocus(null);
            }}
          />
          Test workspace · separate from operational records
        </label>
      )}
      {test && view !== 'setup' && (
        <p className="rounded-xl border border-amber-300 p-3 font-semibold">
          TEST EVENTS AND RUNS · excluded from live totals
        </p>
      )}
      {log && view === 'review' && log.manager && (
        <RunExceptions
          key={unit + '-' + test}
          unit={unit}
          test={test}
          exits={log.exits}
          revision={revision}
          reload={reload}
        />
      )}
      {log && view === 'exceptions' && log.manager && (
        <section className={panel}>
          <h3 className="text-lg font-bold">Unlogged disposals and ambiguous crossings</h3>
          {!log.exceptions.length && <p>No camera exceptions for this selection.</p>}
          {log.exceptions.map((e) => {
            const x = log.exits.find((x) => x.id === e.exit_id);
            return x ? <EventCard key={e.id} e={e} x={x} runs={runs} onSaved={reload} /> : null;
          })}
        </section>
      )}
      {log && view === 'runs' && (
        <>
          {selected?.active && day === today && (
            <NewRun
              key={unit + '-' + test + '-' + formVersion}
              unit={unit}
              exits={log.exits}
              test={test}
              onSaved={(r) => {
                updated(r);
                setFormVersion((n) => n + 1);
                setTimeout(
                  () => document.getElementById('run-' + r.id)?.scrollIntoView({ block: 'start' }),
                  80
                );
              }}
            />
          )}
          {!unit && (
            <p className={muted}>Select a business unit above to record an outgoing bag.</p>
          )}
          {selected && !selected.active && (
            <p className={muted}>This unit is inactive. Previous checks are available below.</p>
          )}
        </>
      )}
      {view !== 'setup' && view !== 'review' && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 className="text-lg font-bold">
            {view === 'exceptions' ? 'Review date' : 'Disposal run log'}
          </h3>
          <Field label="Date in Manila">
            <input
              type="date"
              value={day}
              max={today}
              className={inputClass}
              onChange={(e) => {
                if (e.target.value && e.target.value !== day) {
                  setLog(null);
                  setDay(e.target.value === today ? null : e.target.value);
                }
              }}
            />
          </Field>
        </div>
      )}
      {log && !unit && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {log.units
            .filter((u) => u.operating_on_day)
            .map((u) => {
              const count = log.entries.filter((e) => e.unit_id === u.id && !e.carried_over).length;
              return (
                <li key={u.id} className="rounded-lg border p-3 text-sm">
                  <strong>{u.name}</strong> ·{' '}
                  {count ? count + (count === 1 ? ' check' : ' checks') : 'No checks logged'}
                </li>
              );
            })}
        </ul>
      )}
      {view === 'runs' &&
        ordered.map((r) => (
          <RunCard
            key={r.id}
            run={r}
            exit={log?.exits.find((x) => x.id === r.exit_id)}
            runs={runs}
            manager={!!log?.manager}
            onUpdate={updated}
            reload={reload}
            highlight={r.id === focus}
          />
        ))}
      {view === 'runs' && !runs.length && entries?.length === 0 && (
        <p className={muted}>No bag checks recorded for this date.</p>
      )}
      {view === 'runs' &&
        entries
          ?.filter((e) => !runs.some((r) => r.id === e.id))
          .map((entry) => (
            <BagEntry
              key={entry.id}
              entry={entry}
              highlighted={checkId === entry.id}
              onSaved={reload}
            />
          ))}
    </div>
  );
}
