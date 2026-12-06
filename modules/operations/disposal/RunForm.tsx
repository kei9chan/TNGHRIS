import React, { useEffect, useId, useRef, useState } from 'react';
import { buttonClass, inputClass, primaryClass } from '../ui';
import { operationsRpc } from '../service';
import { compressEvidencePhoto } from '../evidence';
import { Exit, Run, instruction, muted, panel } from './model';

export function CountPicker({
  value,
  onChange
}: {
  value: number | null;
  onChange: (n: number | null) => void;
}) {
  const [other, setOther] = useState(false);
  const keypad = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (other) keypad.current?.focus();
  }, [other]);
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">How many trash bags are going out?</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={value === n && !other}
            className={value === n && !other ? primaryClass : buttonClass}
            onClick={() => {
              setOther(false);
              onChange(n);
            }}
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={other}
          className={other ? primaryClass : buttonClass}
          onClick={() => setOther(true)}
        >
          Other
        </button>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Decrease bag count"
          className={buttonClass}
          disabled={!value || value <= 1}
          onClick={() => onChange(value! - 1)}
        >
          −
        </button>
        {other ? (
          <input
            ref={keypad}
            aria-label="Custom bag count"
            className={inputClass + ' max-w-36'}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={value ?? ''}
            onChange={(e) => {
              const s = e.target.value;
              if (!s) onChange(null);
              else if (/^\d+$/.test(s) && Number(s) > 0 && Number(s) <= 2147483647)
                onChange(Number(s));
            }}
          />
        ) : (
          <output className="min-w-14 text-center font-semibold">{value ?? 'Select'}</output>
        )}
        <button
          type="button"
          aria-label="Increase bag count"
          className={buttonClass}
          disabled={value === 2147483647}
          onClick={() => onChange((value || 0) + 1)}
        >
          +
        </button>
      </div>
    </fieldset>
  );
}
type Finding = {
  found: boolean;
  item: string | null;
  custody: string | null;
  photo: string | null;
};
function Findings({
  save,
  busy,
  title
}: {
  save: (v: Finding) => Promise<void>;
  busy: boolean;
  title: string;
}) {
  const [result, setResult] = useState(''),
    [item, setItem] = useState(''),
    [custody, setCustody] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [encoding, setEncoding] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    resultGroup = useId();
  async function send() {
    if (lock.current || busy) return;
    lock.current = true;
    setEncoding(true);
    setError('');
    try {
      const found = result === 'found';
      let photo: string | null = null;
      if (found && file) {
        const jpg = await compressEvidencePhoto(file);
        photo = await new Promise<string>((ok, bad) => {
          const reader = new FileReader();
          reader.onload = () => ok(String(reader.result).split(',')[1]);
          reader.onerror = bad;
          reader.readAsDataURL(jpg);
        });
      }
      await save({
        found,
        item: found ? item.trim() : null,
        custody: found ? custody.trim() : null,
        photo
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setEncoding(false);
    }
  }
  return (
    <fieldset disabled={busy || encoding} className="space-y-3">
      <legend className="font-semibold">Check result</legend>
      <div className="flex flex-wrap gap-2">
        {['clear', 'found'].map((v) => (
          <label className={buttonClass + ' flex items-center gap-2'} key={v}>
            <input
              type="radio"
              name={resultGroup}
              checked={result === v}
              value={v}
              onChange={() => setResult(v)}
            />
            {v === 'clear' ? 'Clear' : 'Item found'}
          </label>
        ))}
      </div>
      {result === 'found' && (
        <>
          <label className="block">
            Item and condition
            <input
              className={inputClass}
              value={item}
              maxLength={500}
              onChange={(e) => setItem(e.target.value)}
            />
          </label>
          <label className="block">
            Who secured the item?
            <input
              className={inputClass}
              value={custody}
              maxLength={150}
              onChange={(e) => setCustody(e.target.value)}
            />
          </label>
          <label className="block">
            Photo of the item as found
            <input
              className={inputClass}
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
        </>
      )}
      <button
        className={primaryClass}
        disabled={!result || (result === 'found' && (!item.trim() || !custody.trim() || !file))}
        onClick={send}
      >
        {encoding ? 'Saving…' : title}
      </button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
function useRunSave(id: string, unit: string, onSaved: (r: Run) => void) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    retry = useRef({ key: '', id: '', at: '' });
  async function save(action: string, p: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const key = JSON.stringify([id, action, p]);
    if (retry.current.key !== key)
      retry.current = { key, id: crypto.randomUUID(), at: new Date().toISOString() };
    try {
      const run = await operationsRpc<Run>('ops_disposal_run', {
        p_id: id,
        p_unit: unit,
        p_action: action,
        p_op: retry.current.id,
        p: ['depart', 'start', 'quick', 'shown', 'flagged'].includes(action)
          ? { ...p, tapped_at: retry.current.at }
          : p
      });
      onSaved(run);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return { busy, error, save };
}
export function NewRun({
  unit,
  exits,
  test,
  onSaved
}: {
  key?: React.Key;
  unit: string;
  exits: Exit[];
  test: boolean;
  onSaved: (r: Run) => void;
}) {
  const [id] = useState(() => crypto.randomUUID()),
    [count, setCount] = useState<number | null>(null),
    [exit, setExit] = useState(exits.length === 1 ? exits[0].id : ''),
    [station, setStation] = useState('');
  const x = exits.find((v) => v.id === exit),
    { busy, error, save } = useRunSave(id, unit, onSaved);
  const send = (act: string, extra: Record<string, unknown> = {}) =>
    save(act, { exit_id: exit, count, station: station.trim(), test, ...extra });
  return (
    <section className={panel}>
      <h3 className="text-lg font-bold">Log a disposal run</h3>
      <fieldset disabled={busy} className="space-y-4">
        {exits.length === 1 ? (
          <p>
            Exit · <strong>{x?.name}</strong>
          </p>
        ) : (
          <label className="block">
            Exit
            <select className={inputClass} value={exit} onChange={(e) => setExit(e.target.value)}>
              <option value="">Choose an exit</option>
              {exits.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          Station or disposal point (optional)
          <input
            className={inputClass}
            value={station}
            maxLength={100}
            onChange={(e) => setStation(e.target.value)}
          />
        </label>
        <CountPicker value={count} onChange={setCount} />
        {x && x.mode !== 'off' && <p className={muted}>{instruction}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} disabled={!x || !count} onClick={() => send('prepare')}>
            Prepare run for later
          </button>
          {x && x.mode !== 'off' && (
            <button className={primaryClass} disabled={!count} onClick={() => send('depart')}>
              Taking bags out now
            </button>
          )}
        </div>
        {x?.mode === 'off' && (
          <fieldset disabled={!count}>
            <Findings title="Record bag check" busy={busy} save={(v) => send('quick', v)} />
          </fieldset>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export function InspectRun({ run, onSaved }: { run: Run; onSaved: (r: Run) => void }) {
  const [flag, setFlag] = useState(false),
    [reason, setReason] = useState(''),
    [correct, setCorrect] = useState(false),
    [n, setN] = useState<number | null>(run.declared),
    [why, setWhy] = useState('');
  const [until, setUntil] = useState(0),
    guard = useRef(0);
  const cool = until > 0;
  const { busy, error, save } = useRunSave(run.id, run.unit_id, onSaved);
  useEffect(() => {
    setFlag(false);
    setReason('');
    setCorrect(false);
    setN(run.declared);
    setWhy('');
  }, [run.id, run.revision]);
  useEffect(() => {
    if (until) {
      const timer = setTimeout(() => setUntil(0), Math.max(0, until - Date.now()) + 20);
      return () => clearTimeout(timer);
    }
  }, [until]);
  useEffect(() => {
    const last = run.bags.reduce(
      (t, b) => (b.active ? Math.max(t, Date.parse(b.received_at) || 0) : t),
      0
    );
    if (last + 950 > Math.max(Date.now(), guard.current)) {
      guard.current = last + 950;
      setUntil(guard.current);
    }
  }, [run.id, run.revision]);
  const next = run.shown + run.flagged + 1;
  const action = (name: string, p: Record<string, unknown> = {}) =>
    save(name, { revision: run.revision, ...p });
  function mark(kind: string) {
    if (guard.current > Date.now()) return;
    guard.current = Date.now() + 950;
    setUntil(guard.current);
    void action(kind, { bag: next, ...(kind === 'flagged' ? { reason: reason.trim() } : {}) });
  }
  if (!run.can_edit || run.stage === 'submitted') return null;
  return (
    <fieldset disabled={busy} className="space-y-3 border-t pt-3">
      {run.camera_enabled && (
        <>
          <p>{instruction}</p>
          <p aria-live="polite">
            <strong>
              {run.shown} of {run.declared} bags shown
            </strong>{' '}
            · {run.flagged} flagged
          </p>
          {next <= run.declared && (
            <>
              <div className="flex flex-wrap gap-2">
                <button className={primaryClass} disabled={cool} onClick={() => mark('shown')}>
                  Bag {next} of {run.declared} shown to CCTV
                </button>
                <button className={buttonClass} onClick={() => setFlag((v) => !v)}>
                  Flag this bag
                </button>
              </div>
              {flag && (
                <label className="block">
                  Reason for flagging bag {next}
                  <input
                    className={inputClass}
                    maxLength={500}
                    placeholder="Unsafe to open, camera unavailable, or unclear contents"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button
                    className={buttonClass}
                    disabled={cool || !reason.trim()}
                    onClick={() => mark('flagged')}
                  >
                    Save bag flag
                  </button>
                </label>
              )}
            </>
          )}
        </>
      )}
      <button className={buttonClass} onClick={() => setCorrect((v) => !v)}>
        Correct declared count
      </button>
      {correct && (
        <div className="space-y-2">
          <CountPicker value={n} onChange={setN} />
          <label className="block">
            Reason for count correction
            <input
              className={inputClass}
              maxLength={500}
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </label>
          <button
            className={buttonClass}
            disabled={!n || n === run.declared || !why.trim()}
            onClick={() => action('correct', { count: n, reason: why })}
          >
            Save corrected count
          </button>
        </div>
      )}
      {run.stage === 'prepared' && (
        <button className={primaryClass} onClick={() => action('start')}>
          Taking bags out now
        </button>
      )}
      {run.stage === 'out' && (!run.camera_enabled || next > run.declared) && (
        <Findings title="Submit disposal run" busy={busy} save={(v) => action('finish', v)} />
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
