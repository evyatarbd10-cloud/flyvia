/* GOLD AI — תקשורת עם השרת: REST + WebSocket עם התחברות מחדש אוטומטית */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Analysis, Candle, Forecast, Horizon, ProviderStatus, TF, Tick } from '../shared/types';
import { TF_SEC } from '../shared/types';

export const clientId = (() => {
  let id = localStorage.getItem('goldai.client');
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('goldai.client', id); }
  return id;
})();

export class ApiError extends Error { constructor(public code: string, public p: Record<string, number | string> = {}) { super(code); } }

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', 'x-client-id': clientId, ...(init.headers || {}) } });
  } catch { throw new ApiError('e.network'); }
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(body?.error || 'e.network', body?.p || {});
  return body as T;
}

/* ───── WebSocket + אוטובוס אירועים ───── */
type Handler = (m: any) => void;
const handlers = new Map<string, Set<Handler>>();
export const bus = {
  on(type: string, fn: Handler) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type)!.add(fn); return () => { handlers.get(type)!.delete(fn); }; },
  emit(type: string, m: any) { handlers.get(type)?.forEach(fn => fn(m)); },
};

let socketUp = false;
function connect(retry = 0) {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { socketUp = true; bus.emit('socket', true); ws.send(JSON.stringify({ type: 'hello', clientId })); retry = 0; };
  ws.onmessage = ev => { const m = JSON.parse(ev.data); bus.emit(m.type, m); };
  ws.onclose = () => { socketUp = false; bus.emit('socket', false); setTimeout(() => connect(retry + 1), Math.min(15000, 1000 * 2 ** retry)); };
}
connect();

/* ───── hooks ───── */
export interface StatusPayload { market: ProviderStatus; tick: Tick | null; storage: { kind: string; persistent: boolean; error: string | null }; services: { id: string; configured: boolean; required: string | null; paid: boolean; phase: number }[]; telegram?: TelegramStatus; research?: { mode: 'active' | 'no_trade'; active: { id: string; version: number; key: string; tf: string } | null; running: boolean }; serverTime: number }
export interface TelegramStatus { configured: boolean; username: string | null; chats: number; horizons: string[]; lastError: string | null; lastErrorAt?: number | null; lastSent: number | null; others?: number; passive?: boolean }

export function useStatus() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [market, setMarket] = useState<ProviderStatus | null>(null);
  const [socket, setSocket] = useState(socketUp);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const load = () => api<StatusPayload>('/api/status').then(s => { setStatus(s); setMarket(s.market); }).catch(() => {});
    load();
    const offs = [
      bus.on('status', m => setMarket(m.market)),
      bus.on('socket', up => { setSocket(up); if (up) load(); }),
    ];
    setSocket(socketUp); // ייתכן שהחיבור נפתח לפני ההרשמה
    return () => offs.forEach(f => f());
  }, [nonce]);
  return { status, market, socket, reload: () => setTimeout(() => setNonce(n => n + 1), 2500) };
}

export function useTick() {
  const [tick, setTick] = useState<Tick | null>(null);
  useEffect(() => {
    api<StatusPayload>('/api/status').then(s => s.tick && setTick(s.tick)).catch(() => {});
    return bus.on('tick', m => setTick(m.tick));
  }, []);
  return tick;
}

/** נרות של טווח זמן, כולל עדכון חי של הנר הפתוח מהמחיר */
export function useCandles(tf: TF) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const ref = useRef<Candle[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    ref.current = []; setCandles([]);
    const load = () => api<Candle[]>(`/api/candles?tf=${tf}`).then(c => { if (alive) { ref.current = c; setCandles(c); } }).catch(() => {});
    load();
    const bump = () => setVersion(v => v + 1);
    const offs = [
      bus.on('candle', m => {
        if (m.tf !== tf) return;
        const arr = ref.current, k: Candle = m.candle;
        if (!arr.length) return;
        const lastC = arr[arr.length - 1];
        if (k.time === lastC.time) arr[arr.length - 1] = k;
        else if (k.time > lastC.time) { if (!lastC.complete) lastC.complete = true; arr.push(k); }
        bump();
      }),
      bus.on('tick', m => {
        const arr = ref.current, t: Tick = m.tick;
        const lastC = arr[arr.length - 1];
        if (!lastC || lastC.complete || t.time >= lastC.time + TF_SEC[tf]) return;
        arr[arr.length - 1] = { ...lastC, close: t.mid, high: Math.max(lastC.high, t.mid), low: Math.min(lastC.low, t.mid) };
        bump();
      }),
      bus.on('socket', up => { if (up) load(); }),
    ];
    return () => { alive = false; offs.forEach(f => f()); };
  }, [tf]);
  useEffect(() => { if (version) setCandles([...ref.current]); }, [version]);
  return candles;
}

export function useAnalysis(tf: TF) {
  const [a, setA] = useState<Analysis | null>(null);
  useEffect(() => {
    let alive = true;
    setA(null);
    const load = () => api<Analysis | null>(`/api/analysis?tf=${tf}`).then(x => alive && setA(x)).catch(() => {});
    load();
    const off = bus.on('analysis', m => m.tf === tf && load());
    return () => { alive = false; off(); };
  }, [tf]);
  return a;
}

export function useForecasts() {
  const [f, setF] = useState<Partial<Record<Horizon, Forecast>>>({});
  useEffect(() => {
    const load = () => api<Partial<Record<Horizon, Forecast>>>('/api/forecasts').then(setF).catch(() => {});
    load();
    return bus.on('forecasts', load);
  }, []);
  return f;
}

/** טעינה חוזרת של משאב כשמגיע אירוע מהשרת */
export function useResource<T>(path: string, events: string[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const reload = useCallback(() => api<T>(path).then(d => { setData(d); setError(null); }).catch(e => setError(e)), [path]);
  useEffect(() => {
    reload();
    const offs = events.map(e => bus.on(e, reload));
    return () => offs.forEach(f => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  return { data, error, reload };
}

export const fmt = (v: number | null | undefined, d = 2) => v == null || !isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtTime = (t: number | null | undefined, lang: string, withDate = false) => t == null ? '—' :
  new Date(t * 1000).toLocaleString(lang === 'he' ? 'he-IL' : 'en-GB', withDate ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', second: '2-digit' });
