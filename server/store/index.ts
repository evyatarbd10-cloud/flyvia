/* אחסון append-only: רשומות רק נוספות, אף פעם לא משתנות או נמחקות.
   Supabase אם מוגדר; אחרת קובץ JSONL מקומי (נמחק בפריסה מחדש ב-Railway — מוצג כאזהרה בממשק). */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config';

export type Table = 'forecasts' | 'forecast_outcomes' | 'demo_events';
export interface Row { id: string; created_at: string; client_id?: string | null; payload: any }

export interface Store {
  kind: 'supabase' | 'file';
  persistent: boolean;
  load(table: Table): Promise<Row[]>;
  append(table: Table, row: Row): Promise<void>;
}

function fileStore(): Store {
  const dir = config.dataDir;
  return {
    kind: 'file', persistent: false,
    async load(table) {
      try {
        const txt = await readFile(join(dir, `${table}.jsonl`), 'utf8');
        return txt.split('\n').filter(Boolean).map(l => JSON.parse(l));
      } catch { return []; }
    },
    async append(table, row) {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, `${table}.jsonl`), JSON.stringify(row) + '\n');
    },
  };
}

function supabaseStore(): Store {
  const { url, key } = config.supabase;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return {
    kind: 'supabase', persistent: true,
    async load(table) {
      const out: Row[] = [];
      for (let from = 0; ; from += 1000) {
        const r = await fetch(`${url}/rest/v1/${table}?select=*&order=created_at.asc`, { headers: { ...headers, Range: `${from}-${from + 999}` } });
        if (!r.ok) throw new Error(`Supabase ${table}: HTTP ${r.status} ${await r.text()}`);
        const rows = await r.json();
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    },
    async append(table, row) {
      const r = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(row) });
      if (!r.ok) throw new Error(`Supabase ${table}: HTTP ${r.status} ${await r.text()}`);
    },
  };
}

export const store: Store = config.supabase.url && config.supabase.key ? supabaseStore() : fileStore();

export const newId = () => crypto.randomUUID();
