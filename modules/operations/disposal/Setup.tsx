import React, { useEffect, useState } from 'react';
import { operationsRpc } from '../service';
import { buttonClass, inputClass, primaryClass } from '../ui';
import { Exit, exactTime, muted, panel } from './model';
const endpoint = location.origin + '/api/disposal-camera';
function download(x: Exit) {
  const config = {
    endpoint,
    unit_id: x.unit_id,
    exit_id: x.id,
    camera: x.camera,
    line: null,
    outward_side: 1,
    bag_class: 0,
    model_size: 640,
    confidence: 0.55,
    maximum_step: 0.12,
    camera_clock_offset_seconds: 0,
    stream_environment: 'DISPOSAL_CAMERA_URL',
    key_environment: 'DISPOSAL_CONNECTOR_KEY',
    model_file: 'bag-detector.onnx',
    queue_file: 'disposal-events.sqlite3'
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'exit-config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export default function Setup({
  unit,
  exits,
  reload
}: {
  unit: string;
  exits: Exit[];
  reload: () => void;
}) {
  const [id, setId] = useState(exits[0]?.id || '');
  const x = exits.find((e) => e.id === id) || exits[0];
  const [form, setForm] = useState(x),
    [name, setName] = useState(''),
    [secret, setSecret] = useState(''),
    [rotate, setRotate] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState('');
  const [model, setModel] = useState(''),
    [shift, setShift] = useState('daytime'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [manual, setManual] = useState(''),
    [multi, setMulti] = useState(false),
    [reason, setReason] = useState(''),
    [verified, setVerified] = useState(false);
  useEffect(() => {
    setForm(x);
    setModel((v) => (x?.models?.includes(v) ? v : x?.models?.[0] || ''));
    setVerified(false);
  }, [x?.id, x?.revision, x?.models?.join(',')]);
  useEffect(() => {
    setSecret('');
    setRotate(false);
    setNote('');
    setError('');
  }, [id]);
  async function action(kind: string, p: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      const v = await operationsRpc<Exit & { key?: string }>('ops_disposal_setup', {
        p_unit: unit,
        p_exit: x?.id || null,
        p_action: kind,
        p: { revision: x?.revision, ...p }
      });
      if (kind === 'add') {
        setName('');
        setId(v.id);
      }
      if (v.key) {
        setSecret(v.key);
        setRotate(false);
      }
      setNote(
        kind === 'sample'
          ? 'Footage comparison recorded.'
          : kind === 'key'
            ? 'Branch key issued.'
            : 'Exit settings saved.'
      );
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const eligible = x?.samples?.filter((s) => s.model === model) || [];
  const latest = ['daytime', 'closing'].map((shift) => eligible.find((s) => s.shift === shift));
  const canActivate =
    latest.every((s) => s && s.clear && s.automatic === s.manual && s.manual > 0) &&
    latest.some((s) => s?.multi);
  return (
    <section className={panel} id="cctv-setup">
      <h3 className="text-xl font-bold">CCTV setup</h3>
      <p>
        Connect the recorder from a device at the branch. Its video feed and camera password stay
        there.
      </p>
      <label className="block">
        Exit to configure
        <select className={inputClass} value={x?.id || ''} onChange={(e) => setId(e.target.value)}>
          {exits.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary className="cursor-pointer">Add another exit</summary>
        <label className="block">
          New exit name
          <input
            className={inputClass}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          className={buttonClass}
          disabled={busy || !name.trim()}
          onClick={() => action('add', { name: name.trim() })}
        >
          Add exit
        </button>
      </details>
      {x && form && (
        <>
          <p>
            <strong>
              {x.mode === 'off'
                ? 'CCTV disabled'
                : x.mode === 'pilot'
                  ? 'Review-only pilot · Live counting off'
                  : 'Validated live counting · Exceptions go to review'}
            </strong>{' '}
            ·{' '}
            {x.last_contact
              ? 'Connector last seen ' + exactTime(x.last_contact) + ' Manila'
              : 'Awaiting branch connection'}
          </p>
          <details>
            <summary className="cursor-pointer font-semibold">
              Camera, hours and matching window
            </summary>
            <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['name', 'Exit name'],
                  ['camera', 'Designated counting camera ID'],
                  ['camera_name', 'Camera display name'],
                  ['recorder', 'Recorder make and model (when known)'],
                  ['playback', 'Recorder HTTPS playback template (optional)']
                ] as const
              ).map(([field, title]) => (
                <label className="block" key={field}>
                  {title}
                  <input
                    autoComplete="off"
                    className={inputClass}
                    value={form[field] || ''}
                    maxLength={field === 'playback' ? 500 : 100}
                    onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                  />
                </label>
              ))}
              <label>
                Camera mode
                <select
                  className={inputClass}
                  value={form.mode}
                  onChange={(e) => setForm({ ...form, mode: e.target.value as Exit['mode'] })}
                >
                  <option value="off">Disabled</option>
                  <option value="pilot">Review-only pilot</option>
                  {x.mode === 'live' && <option value="live">Validated live</option>}
                </select>
              </label>
              <label>
                Monitor from (Manila)
                <input
                  type="time"
                  className={inputClass}
                  value={form.opens?.slice(0, 5)}
                  onChange={(e) => setForm({ ...form, opens: e.target.value })}
                />
              </label>
              <label>
                Monitor until (Manila)
                <input
                  type="time"
                  className={inputClass}
                  value={form.closes?.slice(0, 5)}
                  onChange={(e) => setForm({ ...form, closes: e.target.value })}
                />
              </label>
              <p className={muted}>
                Equal start and end times cover 24 hours. An end time before the start includes the
                overnight closing shift.
              </p>
              <label>
                Minutes before and after a run
                <input
                  type="number"
                  min="1"
                  max="60"
                  className={inputClass}
                  value={form.minutes}
                  onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })}
                />
              </label>
              <button
                className={primaryClass}
                onClick={() =>
                  action('save', {
                    name: form.name,
                    camera: form.camera,
                    camera_name: form.camera_name,
                    recorder: form.recorder,
                    playback: form.playback,
                    opens: form.opens,
                    closes: form.closes,
                    minutes: form.minutes,
                    mode: form.mode
                  })
                }
              >
                Save exit settings
              </button>
            </fieldset>
          </details>
          {x.mode !== 'off' && (
            <div className="space-y-3 rounded-xl border p-4">
              <h4 className="font-bold">Connect a branch device</h4>
              <label className="block">
                Outbound event address
                <input className={inputClass} readOnly value={endpoint} />
              </label>
              <div className="flex flex-wrap gap-2">
                <a className={buttonClass} href="/disposal-connector/connector.py" download>
                  Download connector
                </a>
                <button className={buttonClass} onClick={() => download(x)}>
                  Download exit configuration
                </button>
                <a
                  className={buttonClass}
                  href="/disposal-connector/install.html"
                  target="_blank"
                  rel="noreferrer"
                >
                  Installation guide
                </a>
              </div>
              <p className={muted}>
                The installer sets the camera feed URL on the branch device. Issue a branch key when
                the device is ready.
              </p>
              {!rotate ? (
                <button
                  className={buttonClass}
                  disabled={busy}
                  onClick={() => (x.paired ? setRotate(true) : action('key', {}))}
                >
                  {x.paired ? 'Replace branch key' : 'Issue branch key'}
                </button>
              ) : (
                <>
                  <p>
                    Replacing the key disconnects the existing branch device until it receives the
                    new key.
                  </p>
                  <button className={buttonClass} disabled={busy} onClick={() => action('key', {})}>
                    Replace key now
                  </button>{' '}
                  <button className={buttonClass} onClick={() => setRotate(false)}>
                    Cancel
                  </button>
                </>
              )}
              {secret && (
                <label className="block">
                  Branch key · copy once
                  <input
                    className={inputClass}
                    autoComplete="off"
                    readOnly
                    value={secret}
                    onFocus={(e) => e.target.select()}
                  />
                  <button className={buttonClass} onClick={() => setSecret('')}>
                    Hide key
                  </button>
                </label>
              )}
            </div>
          )}
          {x.mode === 'pilot' && (
            <details>
              <summary className="cursor-pointer font-semibold">
                Validate daytime and closing-shift footage
              </summary>
              <div className="space-y-3 pt-2">
                <p>
                  Review the original local footage. Compare the automatic total with your manual
                  count for each shift. Include a person carrying multiple bags.
                </p>
                <label className="block">
                  Detector and counting-line fingerprint
                  <select
                    className={inputClass}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {!x.models?.length && <option value="">Awaiting real pilot events</option>}
                    {x.models?.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  Footage sample
                  <select
                    className={inputClass}
                    value={shift}
                    onChange={(e) => setShift(e.target.value)}
                  >
                    <option value="daytime">Daytime</option>
                    <option value="closing">Closing shift</option>
                  </select>
                </label>
                <label className="block">
                  From (Manila)
                  <input
                    className={inputClass}
                    type="datetime-local"
                    step="1"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label className="block">
                  Until (Manila)
                  <input
                    className={inputClass}
                    type="datetime-local"
                    step="1"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
                <label className="block">
                  Manual bag count
                  <input
                    className={inputClass}
                    type="number"
                    min="0"
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                  />
                </label>
                <label className="block">
                  <input
                    type="checkbox"
                    checked={multi}
                    onChange={(e) => setMulti(e.target.checked)}
                  />{' '}
                  One person carried multiple clearly visible bags.
                </label>
                <label className="block">
                  Footage and camera-angle notes
                  <textarea
                    className={inputClass}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button
                  className={buttonClass}
                  disabled={busy || !model || !from || !to || manual === '' || !reason.trim()}
                  onClick={() =>
                    action('sample', {
                      model,
                      shift,
                      from: from + '+08:00',
                      to: to + '+08:00',
                      manual: Number(manual),
                      multi,
                      reason: reason.trim()
                    })
                  }
                >
                  Compare with original camera count
                </button>
                {x.samples?.map((s, i) => (
                  <p key={i}>
                    {s.shift} · {exactTime(s.from)} · {s.automatic} automatic / {s.manual} manual ·{' '}
                    {s.clear ? 'Complete coverage' : 'Incomplete or unclear'}
                    {s.multi ? ' · Multi-bag carry' : ''}
                  </p>
                ))}
                <label className="block">
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                  />{' '}
                  I verified this recorder, the inspection spot, outward line, time synchronization
                  and bag detector at this exit.
                </label>
                <button
                  className={primaryClass}
                  disabled={busy || !verified || !canActivate || !x.recorder || !x.paired}
                  onClick={() => action('activate', { model, verified })}
                >
                  Enable validated live counting
                </button>
              </div>
            </details>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
    </section>
  );
}
