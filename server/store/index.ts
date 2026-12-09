/* אחסון append-only: רשומות רק נוספות, אף פעם לא משתנות או נמחקות.
   Supabase אם מוגדר; אחרת קובץ JSONL מקומי (נמחק בפריסה מחדש ב-Railway — מוצג כאזהרה בממשק). */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config';

export type Table = 'forecasts' | 'forecast_outcomes' | 'demo_events' | 'research_events';
export interface Row { id: string; created_at: string; client_id?: string | null; payload: any }

export interface Store {
  kind: 'supabase' | 'file';
  persistent: boolean;
  /** שגיאת האחסון האחרונה (מוצגת במסך מערכת). null = תקין */
  error: string | null;
  load(table: Table): Promise<Row[]>;
  append(table: Table, row: Row): Promise<void>;
  /** האם הטבלה קיימת ונגישה (בלי לסמן שגיאה כללית) */
  probe(table: Table): Promise<boolean>;
  /** פעימות של מופעי השרת (נעילת מופע יחיד) מאז זמן נתון */
  leases(sinceIso: string): Promise<Row[]>;
}

/** מופע שרת פסיבי (יש מופע חדש יותר שרץ במקביל) לא כותב לאחסון — כדי שלא ייווצרו עסקאות כפולות */
export const writeGate = { ok: () => true };
const LEASE = 'lease';

function fileStore(): Store {
  const dir = config.dataDir;
  return {
    kind: 'file', persistent: false, error: null,
    async load(table) {
      try {
        const txt = await readFile(join(dir, `${table}.jsonl`), 'utf8');
        return txt.split('\n').filter(Boolean).map(l => JSON.parse(l));
      } catch { return []; }
    },
    async probe() { return true; },
    async leases() { return []; },
    async append(table, row) {
      if (row.client_id !== LEASE && !writeGate.ok()) return;
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, `${table}.jsonl`), JSON.stringify(row) + '\n');
    },
  };
}

/** הסבר קצר לשגיאות נפוצות בהגדרה */
function explain(status: number, body: string) {
  if (status === 401) return 'המפתח לא תקין — יש להשתמש ב-secret / service_role key (לא ב-anon / publishable)';
  if (status === 403 || /permission denied|42501/i.test(body)) return 'אין הרשאה לטבלה — יש להריץ ב-SQL Editor את שורות ה-grant מסוף supabase/schema.sql. ' + body.slice(0, 120);
  if (status === 404 || /relation .* does not exist|PGRST205|Could not find the table/i.test(body)) return 'הטבלאות לא קיימות — יש להריץ את supabase/schema.sql ב-SQL Editor';
  return body.slice(0, 200);
}

function supabaseStore(): Store {
  // מקבלים גם כתובת שהודבקה עם /rest/v1 בסוף
  const url = config.supabase.url.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
  const key = config.supabase.key;
  // מפתח JWT ישן (service_role) נשלח גם כ-Bearer; מפתח חדש (sb_secret_...) — רק ב-apikey
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const s: Store = {
    kind: 'supabase', persistent: true, error: null,
    async load(table) {
      const out: Row[] = [];
      try {
        for (let from = 0; ; from += 1000) {
          const r = await fetch(`${url}/rest/v1/${table}?select=*&order=created_at.asc${table === 'demo_events' ? `&or=(client_id.is.null,client_id.neq.${LEASE})` : ''}`, { headers: { ...headers, Range: `${from}-${from + 999}` } });
          if (!r.ok) throw new Error(`Supabase ${table}: HTTP ${r.status} — ${explain(r.status, await r.text())}`);
          const rows = await r.json();
          out.push(...rows);
          if (rows.length < 1000) return out;
        }
      } catch (e: any) {
        // לא מפילים את השרת: האתר ממשיך לעבוד והשגיאה מוצגת במסך מערכת
        s.error = e?.message || String(e);
        console.error(s.error);
        return out;
      }
    },
    async probe(table) {
      try { const r = await fetch(`${url}/rest/v1/${table}?select=id&limit=1`, { headers }); return r.ok; } catch { return false; }
    },
    async leases(sinceIso) {
      const r = await fetch(`${url}/rest/v1/demo_events?select=*&client_id=eq.${LEASE}&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.asc`, { headers });
      if (!r.ok) throw new Error(`lease: HTTP ${r.status}`);
      return r.json();
    },
    async append(table, row) {
      if (row.client_id !== LEASE && !writeGate.ok()) return;
      let r: Response;
      try { r = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(row) }); }
      catch (e: any) { s.error = `Supabase: ${e?.message || e}`; throw e; }
      if (!r.ok) { s.error = `Supabase ${table}: HTTP ${r.status} — ${explain(r.status, await r.text())}`; throw new Error(s.error); }
      s.error = null;
    },
  };
  return s;
}

export const store: Store = config.supabase.url && config.supabase.key ? supabaseStore() : fileStore();

export const newId = () => crypto.randomUUID();
