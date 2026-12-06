export type Sample = {
  shift: string;
  manual: number;
  automatic: number;
  multi: boolean;
  clear: boolean;
  model: string;
  from: string;
  to: string;
  reason: string;
};
export type Exit = {
  id: string;
  unit_id: string;
  name: string;
  camera: string;
  camera_name: string;
  mode: 'off' | 'pilot' | 'live';
  minutes: number;
  generation: number;
  revision: number;
  opens: string;
  closes: string;
  recorder: string;
  playback: string;
  paired: boolean;
  last_contact: string | null;
  models: string[];
  samples: Sample[];
};
export type Bag = {
  id: string;
  bag_no: number;
  kind: 'shown' | 'flagged';
  reason: string | null;
  time: string;
  received_at: string;
  active: boolean;
  review: string | null;
};
export type Audit = {
  action: string;
  reason: string;
  by: string;
  time: string;
  info: Record<string, unknown>;
};
export type CameraEvent = {
  id: string;
  exit_id: string;
  camera: string;
  generation: number;
  stream: string;
  time: string;
  original: number | null;
  quality: string;
  reviewed_count: number | null;
  review_quality: string | null;
  clip: string;
  run_id: string | null;
  status: string;
  revision: number;
  candidates: string[];
  history: Audit[];
};
export type Run = {
  id: string;
  unit_id: string;
  exit_id: string;
  exit_name: string;
  station: string;
  stage: string;
  stream: string;
  camera: string;
  generation: number;
  camera_enabled: boolean;
  declared: number;
  original: number;
  revision: number;
  shown: number;
  flagged: number;
  bags: Bag[];
  actual_at: string | null;
  prepared_at: string;
  finished_at: string | null;
  can_edit: boolean;
  checker: string;
  witness: string | null;
  witnessed_at: string | null;
  can_witness: boolean;
  can_view_photo: boolean;
  found: boolean | null;
  item: string | null;
  secured_by: string | null;
  events: CameraEvent[];
  review_history: Audit[];
  corrections: { before: number; after: number; reason: string; time: string; by: string }[];
  reconciliation: {
    status: string;
    observed: number | null;
    partial: number | null;
    difference: number | null;
    window_end: string | null;
    automatic_count: number | null;
    automatic_status: string;
    reviewed: boolean;
  };
};
export const label: Record<string, string> = {
  off: 'CCTV disabled',
  pending: 'Pending',
  matched: 'Matched',
  mismatch: 'Count mismatch',
  unverifiable: 'Unable to verify',
  unlogged: 'Unlogged disposal',
  reviewed_unlogged: 'Reviewed unlogged disposal',
  ambiguous: 'Overlapping runs',
  unclear: 'Unclear count',
  assigned: 'Assigned to run',
  verify_run_count: 'Run count verified from footage',
  run_inconclusive: 'Run footage inconclusive',
  opening_verified: 'Opening verified on CCTV',
  opening_inconclusive: 'Opening inconclusive',
  correct_count: 'Count reviewed',
  count_inconclusive: 'Count inconclusive',
  link: 'Event linked',
  keep_unlogged: 'Unlogged disposal reviewed',
  escalate: 'Referred for incident review'
};
export const exactTime = (t: string) =>
  new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(new Date(t));
export const panel =
  'space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800 sm:p-5';
export const muted = 'text-sm text-slate-600 dark:text-slate-300';
export const direction = (n: number) =>
  Math.abs(n) +
  ' ' +
  (n > 0 ? 'extra' : 'fewer') +
  ' bag' +
  (Math.abs(n) === 1 ? '' : 's') +
  ' observed';
export const instruction =
  'At the marked inspection spot, open one trash bag at a time. Turn the opening toward the CCTV camera so the contents are visible. Once you’ve shown the bag, tap the button and move to the next bag.';
