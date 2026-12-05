import React, { useEffect, useState } from 'react';
import { compressEvidencePhoto } from './evidence';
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
type Log = { units: Unit[]; entries: Entry[] };

const panel = 'space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800 sm:p-5';
const muted = 'text-sm text-slate-600 dark:text-slate-300';

async function photoBase64(file: File): Promise<string> {
  const jpeg = await compressEvidencePhoto(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the photo. Please choose it again.'));
    reader.readAsDataURL(jpeg);
  });
}

function BagForm({ unit, onSaved }: { unit: Unit; onSaved: () => void }) {
  const [id, setId] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState('');
  const [station, setStation] = useState('');
  const [item, setItem] = useState('');
  const [custody, setCustody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const found = result === 'found';
      const photo = found && file ? await photoBase64(file) : null;
      await operationsRpc('ops_disposal_record', {
        p_id: id, p_unit: unit.id, p_station: station.trim(), p_found: found,
        p_item: found ? item.trim() : null, p_secured_by: found ? custody.trim() : null, p_photo: photo,
      });
      setId(crypto.randomUUID()); setResult(''); setFile(null); setItem(''); setCustody('');
      setNotice('Bag recorded. Ask the person who checked it with you to confirm from their own HRIS account.');
      onSaved();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <form className={panel} onSubmit={submit}>
    <h3 className="text-lg font-bold">Log an outgoing bag</h3>
    <p className={muted}>Check each bag with a witness before it leaves {unit.name}. Record one bag per entry.</p>
    <fieldset disabled={busy} className="space-y-4">
      <Field label="Station or disposal point">
        <input className={inputClass} required maxLength={100} value={station} onChange={e => setStation(e.target.value)} />
      </Field>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-2 text-sm font-medium">Check result</legend>
        {[['clear','Clear'], ['found','Item found']].map(([value, label]) =>
          <label key={value} className={buttonClass + ' inline-flex items-center gap-2'}>
            <input type="radio" name="disposal-result" value={value} checked={result === value} required
              onChange={() => { setResult(value); setNotice(''); }} />{label}
          </label>)}
      </fieldset>
      {result === 'found' && <div className="space-y-3">
        <Field label="Item and condition">
          <input className={inputClass} required maxLength={500} value={item} onChange={e => setItem(e.target.value)} />
        </Field>
        <Field label="Who secured the item?">
          <input className={inputClass} required maxLength={150} value={custody} onChange={e => setCustody(e.target.value)} />
        </Field>
        <Field label="Photo of the item as found">
          <input className={inputClass} type="file" accept="image/*" required onChange={e => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </div>}
      <button className={primaryClass} disabled={busy || !station.trim() || !result || (result === 'found' && (!item.trim() || !custody.trim() || !file))}>
        {busy ? 'Saving…' : 'Record bag check'}
      </button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-800 dark:text-green-300">{notice}</p>}
  </form>;
}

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
  const today = manilaDay(new Date());
  const [chosenDay, setDay] = useState(initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) ? initialDay : null);
  const day = chosenDay || today;
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision(value => value + 1);

  useEffect(() => {
    let current = true;
    setError('');
    operationsRpc<Log>('ops_disposal_log', { p_unit: unit || null, p_day: day })
      .then(data => { if (current) setLog(data); })
      .catch(cause => { if (current) { setError(cause.message); setLog(null); } });
    return () => { current = false; };
  }, [unit, day, revision, refresh]);

  const selected = log?.units.find(u => u.id === unit);
  const highlighted = log?.entries.find(e => e.id === checkId);
  const entries = highlighted ? [highlighted, ...log!.entries.filter(e => e.id !== highlighted.id)] : log?.entries;
  return <div className="space-y-4">
    {error && <div role="alert">{error} <button className={buttonClass} onClick={reload}>Retry</button></div>}
    {!error && !log && <p role="status">Loading disposal checks…</p>}
    {log && <>
      {selected?.active && day === today && <BagForm unit={selected} onSaved={reload} />}
      {!unit && <p className={muted}>Select a business unit above to record an outgoing bag.</p>}
      {selected && !selected.active && <p className={muted}>This unit is inactive. Previous checks are available below.</p>}
    </>}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h3 className="text-lg font-bold">Bag check log</h3>
      <Field label="Date in Manila">
        <input type="date" value={day} max={today} className={inputClass} onChange={e => {
          if (e.target.value && e.target.value !== day) { setLog(null); setDay(e.target.value === today ? null : e.target.value); }
        }} />
      </Field>
    </div>
    {log && !unit && <ul className="grid gap-2 sm:grid-cols-2">{log.units.filter(u => u.operating_on_day).map(u => {
      const count = log.entries.filter(e => e.unit_id === u.id && !e.carried_over).length;
      return <li key={u.id} className="rounded-lg border p-3 text-sm"><strong>{u.name}</strong> · {count ? count + (count === 1 ? ' check' : ' checks') : 'No checks logged'}</li>;
    })}</ul>}
    {entries?.length === 0 && <p className={muted}>No bag checks recorded for this date.</p>}
    {entries?.map(entry => <BagEntry key={entry.id} entry={entry} highlighted={checkId === entry.id} onSaved={reload} />)}
  </div>;
}
