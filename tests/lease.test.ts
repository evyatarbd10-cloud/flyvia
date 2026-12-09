import { test } from 'node:test';
import assert from 'node:assert/strict';
import { store, writeGate, type Row } from '../server/store';
import { Lease } from '../server/lease';

test('two instances: the newer one is active, the older one goes passive and stops writing', async () => {
  const rows: Row[] = [];
  const s = store as any;
  const orig = { kind: s.kind, append: s.append, leases: s.leases };
  s.kind = 'supabase';
  s.append = async (_t: string, r: Row) => { if (r.client_id !== 'lease' && !writeGate.ok()) return; rows.push(r); };
  s.leases = async () => rows.filter(r => r.client_id === 'lease');
  try {
    const a = new Lease(); (a as any).startedAt = 100;
    await (a as any).beat();
    assert.equal(a.leader, true);
    const b = new Lease(); (b as any).startedAt = 200;   // נפרס מאוחר יותר
    await (b as any).beat();
    assert.equal(b.leader, true);
    writeGate.ok = () => a.leader;
    await (a as any).beat();
    assert.equal(a.leader, false); assert.equal(a.others, 1);
    const n = rows.length;
    await store.append('forecasts', { id: 'x', created_at: '', payload: {} });
    assert.equal(rows.length, n);                       // הפסיבי לא כותב
  } finally { Object.assign(s, orig); writeGate.ok = () => true; }
});
