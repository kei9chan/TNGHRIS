import { useEffect, useState } from 'react';
import { useAuth } from './useAuth';
import { fetchPersonalNTEPage } from '../services/nteService';
import type { NTE } from '../types';

import { supabase } from '../services/supabaseClient';
import { NTEStatus } from '../types';

type Notice = NTE & { dashboardAction?: string };

async function employeeActions(employeeId: string) {
  const items: Notice[] = [];
  let incomplete = false;
  // Filter before showing results so newer review-only cases cannot hide an action.
  for (let page = 0; ; page++) {
    const result = await fetchPersonalNTEPage(employeeId, { pendingOnly: true, page, pageSize: 100 });
    if (!result.items.length) break;
    const { data, error } = await supabase.from('resolutions').select('nte_id')
      .eq('employee_id', employeeId).eq('status', 'Pending Acknowledgement')
      .is('employee_acknowledged_at', null).in('nte_id', result.items.map(n => n.id));
    if (error) incomplete = true;
    const decisions = new Set(data?.map(row => row.nte_id));
    for (const n of result.items) {
      if (items.some(item => item.id === n.id)) continue;
      const actions: string[] = [];
      if (decisions.has(n.id)) actions.push('Acknowledge the Notice of Decision');
      else if (n.status === NTEStatus.Issued && !n.responseStage?.startsWith('For Management Review')) {
        const { data: workflow, error: issue } = await supabase.rpc('get_nte_response_workflow', { p_nte_id: n.id });
        if (issue) { incomplete = true; continue; }
        if (workflow?.published && workflow.isRecipient) {
          if (!workflow.employeeConfirmed && !workflow.receipt) actions.push('Acknowledge receipt of the NTE');
          if (workflow.canRespond) actions.push('Submit your written explanation');
        }
      }
      if (n.status === NTEStatus.HearingScheduled && n.hearingDetails &&
          !n.hearingDetails.acknowledgments?.some(a => a.userId === employeeId)) {
        actions.push('Acknowledge the hearing schedule');
      }
      if (actions.length) items.push({ ...n, dashboardAction: actions.join(' · ') });
    }
    if ((page + 1) * 100 >= result.total) break;
  }
  if (incomplete && !items.length) throw new Error('Unable to confirm employee actions.');
  return { items, total: items.length, error: incomplete ? 'Some actions could not be checked.' : '' };
}

type State = { key: string; items: Notice[]; total: number; loading: boolean; error: string };
export function usePersonalNTEs({ actionsOnly = false, pendingOnly = false, page = 0, pageSize = 20 } = {}) {
  const { user } = useAuth();
  const employeeId = user?.id;
  const key = JSON.stringify([employeeId, actionsOnly, pendingOnly, page, pageSize]);
  const [state, setState] = useState<State>({ key: '', items: [], total: 0, loading: true, error: '' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true, sequence = 0;
    if (!employeeId) {
      setState({ key, items: [], total: 0, loading: false, error: '' });
      return;
    }
    const load = async () => {
      const request = ++sequence;
      setState(previous => previous.key === key
        ? { ...previous, loading: true, error: '' }
        : { key, items: [], total: 0, loading: true, error: '' });
      try {
        const result = actionsOnly ? await employeeActions(employeeId) : await fetchPersonalNTEPage(employeeId, { pendingOnly, page, pageSize });
        if (active && request === sequence) setState({ key, loading: false, error: '', ...result });
      } catch (error) {
        if (active && request === sequence) setState(previous => ({
          ...previous, key, loading: false,
          error: error instanceof Error ? error.message : 'Unable to load your NTEs.'
        }));
      }
    };
    const refreshVisible = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    const timer = window.setInterval(refreshVisible, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [employeeId, actionsOnly, pendingOnly, page, pageSize, key, revision]);
  // Never show the previous employee's notices while a new account is loading.
  const current = state.key === key ? state : { key, items: [], total: 0, loading: !!employeeId, error: '' };
  return { ...current, refresh: () => setRevision(value => value + 1) };
}
