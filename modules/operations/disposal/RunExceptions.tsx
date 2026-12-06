import React, { useEffect, useState } from 'react';
import { operationsRpc } from '../service';
import { buttonClass } from '../ui';
import { Exit, Run, exactTime, label, panel } from './model';
import { RunCard } from './Review';

type Item = {
  run: Run;
  open_count: boolean;
  opened_at: string | null;
  initial_status: string | null;
  initial_observed: number | null;
};
type Cursor = { time: string; id: string };

export default function RunExceptions({
  unit,
  test,
  exits,
  revision,
  reload
}: {
  key?: React.Key;
  unit: string;
  test: boolean;
  exits: Exit[];
  revision: number;
  reload: () => void;
}) {
  const [cursors, setCursors] = useState<Cursor[]>([]);
  const [page, setPage] = useState<{ items: Item[]; more: boolean } | null>(null);
  const [error, setError] = useState('');
  const cursor = cursors[cursors.length - 1];
  useEffect(() => {
    let current = true;
    setError('');
    operationsRpc<{ items: Item[]; more: boolean }>('ops_disposal_review_queue', {
      p_unit: unit,
      p_test: test,
      p_before: cursor?.time ?? null,
      p_id: cursor?.id ?? null
    })
      .then((value) => {
        if (current) setPage(value);
      })
      .catch((e) => {
        if (current) {
          setPage(null);
          setError(e.message);
        }
      });
    return () => {
      current = false;
    };
  }, [unit, test, cursor?.time, cursor?.id, revision]);
  const rows = page?.items.map((i) => i.run) || [];
  return (
    <section className="space-y-3">
      <header className={panel}>
        <h3 className="text-lg font-bold">Run exceptions</h3>
        <p>Open count discrepancies and individually flagged bags across all disposal dates.</p>
      </header>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className={buttonClass} onClick={reload}>
            Retry
          </button>
        </p>
      )}
      {!error && !page && <p role="status">Loading run exceptions…</p>}
      {page && !rows.length && <p>No open run exceptions on this page.</p>}
      {page?.items.map((i) => (
        <div key={i.run.id} className="space-y-1">
          {i.open_count && i.opened_at && i.initial_status && (
            <p className="text-sm font-semibold">
              Count awaiting review · {label[i.initial_status]} when flagged ·{' '}
              {i.initial_observed ?? 'Unknown'} observed · {exactTime(i.opened_at)} Manila
            </p>
          )}
          <RunCard
            run={i.run}
            exit={exits.find((e) => e.id === i.run.exit_id)}
            runs={rows}
            manager
            reviewCount={i.open_count}
            onUpdate={reload}
            reload={reload}
            highlight={false}
          />
        </div>
      ))}
      <div className="flex gap-2">
        {!!cursors.length && (
          <button
            className={buttonClass}
            onClick={() => {
              setPage(null);
              setCursors((c) => c.slice(0, -1));
            }}
          >
            Newer exceptions
          </button>
        )}
        {page?.more && rows.length > 0 && (
          <button
            className={buttonClass}
            onClick={() => {
              const last = rows[rows.length - 1];
              if (last.finished_at) {
                setPage(null);
                setCursors((c) => [...c, { time: last.finished_at!, id: last.id }]);
              }
            }}
          >
            Older exceptions
          </button>
        )}
      </div>
    </section>
  );
}
