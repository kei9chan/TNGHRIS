import { supabase } from './supabaseClient';
import { fetchKBArticles } from './helpdeskService';

export const rosterQuestion = 'Who hasn’t connected to Telegram?';

function words(text: string) {
  return text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function telegramIntent(question: string): 'roster' | 'personal' | undefined {
  const q = words(question);
  if (!/\btelegram\b/.test(q)) return;
  const missing = /\b(unlinked|unconnected|disconnected|without|missing|not|hasnt|havent|isnt|arent|never|hindi|wala|now yet|still need|still needs|yet to)\b/.test(q);
  const people = /\b(who|whos|which|people|staff|employees?|teammates?|members?|users?|accounts?|personnel|list|everyone|sino|sinu|mga)\b/.test(q);
  if (missing && people) return 'roster';
  if (!people && /\b(connect\w*|link\w*|setup|set up|status|alerts?|notifications?|bot)\b/.test(q)) return 'personal';
}

export type TelegramRoster = { total: number; checkedAt: string; units: { unit: string; names: string[] }[] };

export async function fetchTelegramRoster(): Promise<TelegramRoster> {
  const { data, error } = await supabase.rpc('faq_unlinked_telegram_roster');
  if (error) throw error;
  if (!data || !Number.isInteger(data.total) || !Array.isArray(data.units) || !data.checkedAt) {
    throw new Error('Could not read the staff list.');
  }
  return data;
}

export type FaqResult = { type: 'Article' | 'Memo' | 'Policy'; title: string; link: string; text: string };

const filler = new Set('a all am an and are as at be can could do does find for from give company how i in is it me my of on our please policy policies show tell that the there to us we what whats where which with would your'.split(' '));

async function articles(): Promise<FaqResult[]> {
  return (await fetchKBArticles()).map(a => ({
    type: 'Article', title: a.title, text: [a.content, ...a.tags].join(' '),
    link: '/helpdesk/knowledge-base?article=' + encodeURIComponent(a.slug),
  }));
}

async function memos(): Promise<FaqResult[]> {
  const { data, error } = await supabase.rpc('faq_published_memos');
  if (error) throw error;
  return (data || []).map(m => ({
    type: 'Memo', title: m.title, text: [m.body, ...(m.tags || [])].join(' '),
    link: '/feedback/memos?memo=' + encodeURIComponent(m.id),
  }));
}

async function policies(): Promise<FaqResult[]> {
  const [entries, categories] = await Promise.all([
    supabase.from('discipline_entries').select('code,category,description').or('is_active.eq.true,is_active.is.null').is('archived_at', null),
    supabase.from('discipline_categories').select('name').or('is_active.eq.false,archived_at.not.is.null'),
  ]);
  if (entries.error || categories.error) throw entries.error || categories.error;
  const archived = new Set((categories.data || []).map(c => c.name));
  return (entries.data || []).filter(entry => !archived.has(entry.category)).map(entry => ({
    type: 'Policy', title: entry.description, text: entry.code + ' ' + entry.category,
    link: '/feedback/discipline?code=' + encodeURIComponent(entry.code),
  }));
}

export async function searchFaq(question: string, access: { articles: boolean; policies: boolean }) {
  const terms = [...new Set(words(question).split(' ').filter(t => t && !filler.has(t)))];
  if (!terms.length) return { results: [], unavailable: [], needsTopic: true };
  const sources = [
    ...(access.articles ? [{ name: 'articles', load: articles }] : []),
    { name: 'memos', load: memos },
    ...(access.policies ? [{ name: 'policies', load: policies }] : []),
  ];
  const responses = await Promise.allSettled(sources.map(s => s.load()));
  const unavailable: string[] = [];
  const matches: { entry: FaqResult; score: number }[] = [];
  responses.forEach((response, index) => {
    if (response.status === 'rejected') {
      unavailable.push(sources[index].name);
      return;
    }
    for (const entry of response.value) {
      const title = words(entry.title);
      const searchable = title + ' ' + words(entry.text.replace(/<[^>]*>/g, ' '));
      if (terms.every(t => searchable.includes(t))) {
        matches.push({ entry, score: terms.filter(t => title.includes(t)).length });
      }
    }
  });
  matches.sort((a,b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return { results: matches.map(m => m.entry), unavailable, needsTopic: false };
}
