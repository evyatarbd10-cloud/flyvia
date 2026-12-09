/* מופע שרת יחיד.
   אם רצים שני מופעים במקביל (שני שירותים ב-Railway, Replicas > 1, או חפיפה בזמן פריסה) — כל אחד מייצר עסקאות
   ושולח הודעות משלו, וההודעות בטלגרם מגיעות כפולות. כל מופע רושם פעימה כל דקה; המופע שהתחיל אחרון הוא הפעיל,
   והשאר פסיביים: לא שולחים לטלגרם ולא כותבים לאחסון. */
import { EventEmitter } from 'node:events';
import { newId, store, writeGate } from './store';

const BEAT_MS = 60_000, FRESH_S = 180;

export class Lease extends EventEmitter {
  readonly id = newId();
  readonly startedAt = Date.now() / 1000;
  leader = true;
  others = 0;
  lastCheck: number | null = null;

  constructor() { super(); writeGate.ok = () => this.leader; }

  async start() {
    await this.beat();
    setInterval(() => this.beat().catch(() => {}), BEAT_MS).unref();
  }

  private async beat() {
    if (store.kind !== 'supabase') return;
    try {
      await store.append('demo_events', { id: newId(), created_at: new Date().toISOString(), client_id: 'lease', payload: { type: 'lease', instance: this.id, startedAt: this.startedAt } });
      const since = new Date(Date.now() - FRESH_S * 1000).toISOString();
      const seen = new Map<string, number>();
      for (const r of await store.leases(since)) if (r.payload?.instance) seen.set(r.payload.instance, r.payload.startedAt);
      seen.set(this.id, this.startedAt);
      const newest = [...seen].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0][0];
      const was = this.leader;
      this.leader = newest === this.id;
      this.others = seen.size - 1;
      this.lastCheck = Date.now() / 1000;
      if (was !== this.leader) { console.log(this.leader ? 'lease: active instance' : 'lease: newer instance running — this one is passive'); this.emit('change', this.leader); }
    } catch (e: any) { console.error('lease', e.message); } // תקלה בבדיקה — לא משנים מצב
  }

  status() { return { instance: this.id.slice(0, 8), active: this.leader, others: this.others, lastCheck: this.lastCheck }; }
}
