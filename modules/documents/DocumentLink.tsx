import React, { useEffect, useState } from 'react';
import { signing, type Summary } from './Signing';
import { supabase } from '../../services/supabaseClient';

export default function DocumentLink() {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('my_private_documents', { action: 'list', args: {} });
        const requests = await signing<Summary[]>('inbox').catch(() => []);
        if (active && !error && Array.isArray(data)) setTotal(data.length + requests.length);
      } catch {
        /* Keep the rest of the dashboard independent of the private inbox. */
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  if (!total) return null;
  return (
    <a href="/my-documents" className="block rounded-xl p-4 bg-teal-50 text-teal-900 font-semibold my-3">
      My Documents ({total}) →
    </a>
  );
}
