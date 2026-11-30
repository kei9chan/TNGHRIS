import { supabase } from './supabaseClient';

export type TelegramConnection = {
  connected: boolean;
  username?: string | null;
  connected_at?: string;
  last_test?: { id: string; state: string; sent_at: string | null; created_at: string } | null;
};
export const TELEGRAM_CONNECTION_CHANGED = 'tng:telegram-connection-changed';
export type TelegramAction = 'status' | 'link' | 'disconnect' | 'test';

export async function telegramPreferences(dailySummary?: boolean,mode?:'all'|'approvals') {
  const {data,error}=mode?await supabase.rpc('telegram_alert_mode',{p_mode:mode}):await supabase.rpc('telegram_preferences',{p_daily_summary:dailySummary ?? null});
  if(error) throw new Error(error.message || 'Could not save Telegram preferences.');
  return data as {daily_summary:boolean; summary_time:string; timezone:string;mode:'all'|'approvals'};
}

// Account operations are authorized by the signed-in HRIS identity in Postgres.
// They must not depend on bot secrets in whichever host serves the frontend.
export async function telegramAccount(action: TelegramAction) {
  const { data, error } = await supabase.rpc('telegram_account', { p_action: action });
  if (error) throw new Error(error.message || 'Could not update Telegram. Please try again.');
  if (!data || typeof data !== 'object') throw new Error('Telegram returned an invalid response. Please try again.');
  if (action !== 'status' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TELEGRAM_CONNECTION_CHANGED, { detail: action }));
  }
  return data;
}
