import React, { useEffect, useRef, useState } from 'react';
import { operationsRpc } from '../service';
import { manilaDay } from '../presentation';
import { buttonClass, inputClass, primaryClass } from '../ui';
import { Audit, CameraEvent, Exit, Run, direction, exactTime, label, muted, panel } from './model';
import { InspectRun } from './RunForm';

function Playback({
  exit,
  camera,
  time,
  clip = ''
}: {
  exit?: Exit;
  camera: string;
  time: string;
  clip?: string;
}) {
  let href = '';
  if (exit?.playback && exit.camera === camera && (!exit.playback.includes('{ref}') || clip)) {
    const d = new Date(time);
    const stamp = new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 19);
    const vals: Record<string, string> = {
      utc: d.toISOString(),
      epoch: String(Math.floor(d.getTime() / 1000)),
      manila: stamp,
      ref: clip,
      camera
    };
    try {
      const u = new URL(
        exit.playback.replace(/\{(utc|epoch|manila|ref|camera)\}/g, (_, k) =>
          encodeURIComponent(vals[k])
        )
      );
      if (u.protocol === 'https:' && !u.username && !u.password) href = u.href;
    } catch {
      /* Keep the recorder timestamp. */
    }
  }
  return (
    <div className={muted}>
      <span>
        {exit?.camera === camera ? exit.camera_name : camera} · {exactTime(time)} Manila
        {clip ? ' · ' + clip : ''}
      </span>
      {href && (
        <>
          {' '}
          ·{' '}
          <a className="font-semibold underline" href={href} target="_blank" rel="noreferrer">
            Review clip
          </a>
        </>
      )}
    </div>
  );
}
function History({ history }: { history: Audit[] }) {
  if (!history.length) return null;
  return (
    <details>
      <summary className="cursor-pointer font-semibold">Review history</summary>
      <ul className="space-y-1 text-sm">
        {history.map((h, i) => (
          <li key={i}>
            {label[h.action] || h.action} · {h.by} · {exactTime(h.time)} · {h.reason}
            {typeof h.info.count === 'number' ? ' · Count ' + h.info.count : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}
function Decision({
  unit,
  exit,
  run,
  event,
  bag,
  runs,
  onSaved
}: {
  unit: string;
  exit: string;
  run?: Run;
  event?: CameraEvent;
  bag?: string;
  runs: Run[];
  onSaved: () => void;
}) {
  const actions = bag
    ? ['opening_verified', 'opening_inconclusive']
    : event
      ? [
          'correct_count',
          'count_inconclusive',
          'link',
          ...(['ambiguous', 'unclear', 'unlogged'].includes(event.status) ? ['keep_unlogged'] : []),
          'escalate'
        ]
      : ['verify_run_count', 'run_inconclusive', 'escalate'];
  const [open, setOpen] = useState(false),
    [act, setAct] = useState(actions[0]),
    [reason, setReason] = useState(''),
    [num, setNum] = useState(String(event?.reviewed_count ?? event?.original ?? '')),
    [chosen, setChosen] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [at, setAt] = useState(''),
    [checked, setChecked] = useState(false);
  const [runDay, setRunDay] = useState(event ? manilaDay(event.time) : ''),
    [dayRuns, setDayRuns] = useState<Run[]>([]);
  useEffect(() => {
    if (!open || act !== 'link' || !event || !runDay) return;
    let current = true;
    setDayRuns([]);
    setChosen('');
    setError('');
    operationsRpc<{ runs: Run[] }>('ops_disposal_workspace', {
      p_unit: unit,
      p_day: runDay,
      p_test: event.stream === 'test'
    })
      .then((data) => {
        if (current) setDayRuns(data.runs);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [open, act, runDay, event?.id, event?.stream, unit]);
  const choices = event
    ? new Map(
        [
          ...runs.filter((r) => event.candidates.includes(r.id)),
          ...dayRuns.filter((r) => r.actual_at && manilaDay(r.actual_at) === runDay)
        ]
          .filter(
            (r) =>
              r.exit_id === exit &&
              r.stream === event.stream &&
              r.camera === event.camera &&
              r.generation === event.generation &&
              r.actual_at
          )
          .map((r) => [r.id, r])
      )
    : new Map<string, Run>();
  const lock = useRef(false),
    attempt = useRef({ key: '', id: '' });
  const opts: Record<string, string> = {
    verify_run_count: 'Confirm or correct run total from footage',
    run_inconclusive: 'Mark run footage inconclusive',
    opening_verified: 'Confirm contents visible on CCTV',
    opening_inconclusive: 'Mark opening inconclusive',
    correct_count: 'Confirm or correct observed count',
    count_inconclusive: 'Mark count inconclusive',
    link: 'Link to a disposal run',
    keep_unlogged: 'Confirm unlogged disposal',
    escalate: 'Refer for incident review'
  };
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const p = {
      reason: reason.trim(),
      ...(bag ? { bag } : {}),
      ...(event ? { event: event.id, revision: event.revision } : {}),
      ...(act === 'link' ? { run: chosen } : run ? { run: run.id } : {}),
      ...(['correct_count', 'verify_run_count'].includes(act) ? { count: Number(num) } : {}),
      ...(act === 'verify_run_count' ? { playback_time: at + '+08:00', checked } : {})
    };
    const key = JSON.stringify([act, p]);
    if (key !== attempt.current.key) attempt.current = { key, id: crypto.randomUUID() };
    try {
      await operationsRpc('ops_disposal_review', {
        p_unit: unit,
        p_exit: exit,
        p_action: act,
        p_op: attempt.current.id,
        p
      });
      setOpen(false);
      setReason('');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <button className={buttonClass} onClick={() => setOpen((v) => !v)}>
        {open
          ? 'Close review'
          : bag
            ? 'Review bag opening'
            : event
              ? 'Review count or link'
              : 'Review discrepancy'}
      </button>
      {open && (
        <fieldset disabled={busy} className="space-y-2">
          <label className="block">
            Review decision
            <select
              aria-label="Review decision"
              className={inputClass}
              value={act}
              onChange={(e) => setAct(e.target.value)}
            >
              {actions.map((a) => (
                <option key={a} value={a}>
                  {opts[a]}
                </option>
              ))}
            </select>
          </label>
          {act === 'verify_run_count' && (
            <>
              <label className="block">
                Outward playback time (Manila)
                <input
                  className={inputClass}
                  type="datetime-local"
                  step="1"
                  value={at}
                  onChange={(e) => setAt(e.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />{' '}
                I checked the full matching window on the recorder.
              </label>
            </>
          )}
          {['correct_count', 'verify_run_count'].includes(act) && (
            <label className="block">
              Verified number leaving
              <input
                className={inputClass}
                type="number"
                min="0"
                step="1"
                value={num}
                onChange={(e) => setNum(e.target.value)}
              />
            </label>
          )}
          {act === 'link' && (
            <>
              <label className="block">
                Run date in Manila
                <input
                  className={inputClass}
                  type="date"
                  value={runDay}
                  onChange={(e) => {
                    setChosen('');
                    setRunDay(e.target.value);
                  }}
                />
              </label>
              <label className="block">
                Disposal run
                <select
                  className={inputClass}
                  value={chosen}
                  onChange={(e) => setChosen(e.target.value)}
                >
                  <option value="">Select run</option>
                  {[...choices.values()].map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.station} · {exactTime(r.actual_at!)} · {r.declared} bags
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="block">
            Reason and footage checked
            <textarea
              className={inputClass}
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button
            className={primaryClass}
            onClick={submit}
            disabled={
              !reason.trim() ||
              (act === 'link' && !chosen) ||
              (act === 'verify_run_count' && (!at || !checked)) ||
              (['correct_count', 'verify_run_count'].includes(act) &&
                (num === '' || Number(num) < 0 || !Number.isSafeInteger(Number(num))))
            }
          >
            Save review
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function EventCard({
  e,
  x,
  runs,
  onSaved
}: {
  key?: React.Key;
  e: CameraEvent;
  x: Exit;
  runs: Run[];
  onSaved: () => void;
}) {
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <strong>
        {label[e.status] || e.status} · {x.name}
      </strong>
      <p>
        Original camera result ·{' '}
        {e.original === null ? 'Count unknown' : e.original + (e.original === 1 ? ' bag' : ' bags')}{' '}
        · {e.quality}
      </p>
      {e.review_quality && (
        <p>
          Reviewer result ·{' '}
          {e.review_quality === 'clear'
            ? e.reviewed_count + (e.reviewed_count === 1 ? ' bag' : ' bags')
            : 'Inconclusive'}
        </p>
      )}
      <Playback exit={x} camera={e.camera} time={e.time} clip={e.clip} />
      <Decision unit={x.unit_id} exit={x.id} event={e} runs={runs} onSaved={onSaved} />
      <History history={e.history} />
      {e.history.some((v) => v.action === 'escalate') && (
        <a className="underline" href="/feedback/my-irs">
          Open incident reports
        </a>
      )}
    </div>
  );
}
export function RunCard({
  run: r,
  exit,
  runs,
  manager,
  onUpdate,
  reload,
  highlight,
  reviewCount = false
}: {
  key?: React.Key;
  run: Run;
  exit?: Exit;
  runs: Run[];
  manager: boolean;
  onUpdate: (r: Run) => void;
  reload: () => void;
  highlight: boolean;
  reviewCount?: boolean;
}) {
  const [photo, setPhoto] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function oldAction(which: string) {
    setBusy(true);
    setError('');
    try {
      if (which === 'photo') {
        setPhoto(photo ? '' : await operationsRpc<string>('ops_disposal_photo', { p_id: r.id }));
      } else {
        await operationsRpc('ops_disposal_witness', { p_id: r.id });
        reload();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const recon = r.reconciliation;
  return (
    <article id={'run-' + r.id} className={panel + (highlight ? ' ring-2 ring-violet-600' : '')}>
      <div>
        <h4 className="text-lg font-bold">
          {r.exit_name} ·{' '}
          {r.stage === 'prepared'
            ? 'Prepared run'
            : r.stage === 'out'
              ? 'Run in progress'
              : 'Submitted run'}
        </h4>
        <p className={muted}>
          {r.station !== r.exit_name ? r.station + ' · ' : ''}
          {r.checker} ·{' '}
          {r.actual_at
            ? exactTime(r.actual_at) + ' Manila'
            : 'Prepared ' + exactTime(r.prepared_at) + ' Manila · departure pending'}
        </p>
      </div>
      {r.stream !== 'live' && (
        <p className="text-sm font-semibold text-violet-700 dark:text-violet-300">
          {r.stream === 'test' ? 'TEST · excluded from operational totals' : 'Review-only pilot'}
        </p>
      )}
      <div className="grid grid-cols-3 gap-2 text-sm">
        {[
          [r.declared, 'Declared'],
          [r.shown, 'Shown by staff'],
          [
            recon.observed ??
              (recon.status === 'pending' && recon.partial !== null
                ? recon.partial + ' so far'
                : '—'),
            'Observed leaving'
          ]
        ].map(([n, l]) => (
          <div className="rounded-lg bg-slate-100 p-2 dark:bg-slate-900" key={l}>
            <strong className="block text-xl">{n}</strong>
            {l}
          </div>
        ))}
      </div>
      <p>
        <strong>{label[recon.status]}</strong>
        {recon.difference !== null && recon.difference !== 0
          ? ' · ' + direction(recon.difference)
          : ''}{' '}
        · {r.flagged} flagged
      </p>
      {recon.reviewed && (
        <p className={muted}>
          Reviewer decision · Original automatic result: {label[recon.automatic_status]} ·{' '}
          {recon.automatic_count ?? 'Unknown'} observed
        </p>
      )}
      {recon.status === 'unverifiable' && (
        <p className={muted}>
          Coverage or the count was inconclusive.
          {recon.partial !== null
            ? ' Clear sightings in the available footage: ' + recon.partial + '.'
            : ''}
        </p>
      )}
      {recon.status === 'pending' && recon.window_end && (
        <p className={muted}>Matching window ends {exactTime(recon.window_end)} Manila.</p>
      )}
      {!!r.bags.length && (
        <ul className="space-y-2">
          {r.bags.map((b) => (
            <li className="rounded-lg border p-3" key={b.id}>
              <strong>
                Bag {b.bag_no} · {b.kind === 'shown' ? 'Shown by staff' : 'Flagged'}
              </strong>
              {!b.active && ' · Removed from current count'}
              <p className={muted}>
                {exactTime(b.time)} Manila{b.reason ? ' · ' + b.reason : ''}
              </p>
              {b.review && <p>{label[b.review]}</p>}
              {manager && (
                <>
                  <Playback exit={exit} camera={r.camera} time={b.time} />
                  <Decision
                    unit={r.unit_id}
                    exit={r.exit_id}
                    run={r}
                    bag={b.id}
                    runs={runs}
                    onSaved={reload}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!r.corrections.length && (
        <details>
          <summary className="cursor-pointer">Count corrections · Originally {r.original}</summary>
          {r.corrections.map((v, i) => (
            <p key={i}>
              {v.before} → {v.after} · {v.reason} · {v.by} · {exactTime(v.time)}
            </p>
          ))}
        </details>
      )}
      <InspectRun run={r} onSaved={onUpdate} />
      {r.stage === 'submitted' && (
        <>
          <p>
            {r.found ? 'Item found · ' + r.item + ' · Secured by ' + r.secured_by : 'Clear'} ·{' '}
            {r.witness ? 'Witnessed by ' + r.witness : 'Awaiting witness'}
          </p>
          {r.can_witness && (
            <button className={buttonClass} disabled={busy} onClick={() => oldAction('witness')}>
              I witnessed this check
            </button>
          )}
          {r.can_view_photo && (
            <button className={buttonClass} disabled={busy} onClick={() => oldAction('photo')}>
              {photo ? 'Hide photo' : 'View item photo'}
            </button>
          )}
          {photo && (
            <img
              src={'data:image/jpeg;base64,' + photo}
              alt="Item found"
              className="max-h-72 max-w-full"
            />
          )}
        </>
      )}
      {manager && exit && r.events.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">
            Outward crossings ({r.events.length})
          </summary>
          {r.events.map((e) => (
            <EventCard key={e.id} e={e} x={exit} runs={runs} onSaved={reload} />
          ))}
        </details>
      )}
      {manager && (reviewCount || ['mismatch', 'unverifiable'].includes(recon.status)) && (
        <>
          {!r.events.length && r.actual_at && (
            <Playback exit={exit} camera={r.camera} time={r.actual_at} />
          )}
          <Decision unit={r.unit_id} exit={r.exit_id} run={r} runs={runs} onSaved={reload} />
        </>
      )}
      {manager && <History history={r.review_history} />}{' '}
      {r.review_history.some((h) => h.action === 'escalate') && (
        <a className="underline" href="/feedback/my-irs">
          Open incident reports
        </a>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
