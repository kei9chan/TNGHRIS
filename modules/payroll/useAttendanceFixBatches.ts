import {useCallback, useEffect, useRef, useState} from 'react';
import {supabase} from '../../services/supabaseClient';

type Batch = {
  id: string; scope_id: string; business_unit_id: string; scope_name: string;
  date_from: string; date_to: string; filename: string; eligible: number;
  status: 'pending_bod' | 'pending_hr_manager'; submitted_at: string;
};

export function useAttendanceFixBatches(userId?: string) {
  const generation = useRef(0);
  const [result, setResult] = useState<{userId?: string; batches: Batch[]; error: string}>({batches: [], error: ''});
  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!userId) return;
    try {
      const {data, error} = await supabase.rpc('get_pending_attendance_fix_batches');
      if (error) throw error;
      if (request === generation.current) setResult({userId, batches: data || [], error: ''});
    } catch {
      if (request === generation.current) setResult({userId, batches: [], error: 'Attendance fixes could not be loaded.'});
    }
  }, [userId]);
  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => { ++generation.current; window.removeEventListener('focus', load); };
  }, [load]);
  const current = userId && result.userId === userId;
  return {batches: current ? result.batches : [], error: current ? result.error : '', loading: !!userId && !current, load};
}
