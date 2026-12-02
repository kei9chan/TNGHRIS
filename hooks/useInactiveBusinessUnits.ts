import {useCallback,useEffect,useState} from 'react';
import {supabase} from '../services/supabaseClient';

export function useInactiveBusinessUnits() {
  const [inactive,setInactive] = useState<string[]|null>(null);
  const [error,setError] = useState('');
  const refresh = useCallback(async()=>{
    const {data,error} = await supabase.rpc('inactive_business_unit_ids');
    setError(error?.message || '');
    if (!error) setInactive(data as string[]);
  },[]);
  useEffect(()=>{
    void refresh();
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[refresh]);
  return {inactive,error,refresh};
}
