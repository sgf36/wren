/**
 * The retention purge, run against a real SQLite with the live schema.
 *
 * A fake database would only check that the SQL text looks right. node:sqlite
 * executes the exact statements production runs, against schema.sql, so a
 * wrong comparison or a LIKE that matches too much fails here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  purgeStatements, purgeExpired, quotaState, RETENTION_SECONDS, THIRTY_DAYS,
} from '../src/index.js';

const DAY = 24 * 60 * 60;
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

/** The slice of D1 the purge and quotaState use, over node:sqlite. */
function d1(sqlite) {
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let args = [];
      const bound = {
        bind(...a) { args = a; return bound; },
        async first() { return stmt.get(...args) ?? null; },
        async run() { const r = stmt.run(...args); return { meta: { changes: Number(r.changes) } }; },
      };
      return bound;
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

function fresh() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  return sqlite;
}

const keys = (sqlite) => sqlite.prepare('SELECT auth_key, ts FROM usage ORDER BY auth_key, ts').all()
  .map((r) => `${r.auth_key}@${r.ts}`);

test('the retention window is the paid quota window, not shorter', () => {
  assert.equal(RETENTION_SECONDS, THIRTY_DAYS);
});

test('deletes old paid and comp usage, keeps recent rows and every free row', async () => {
  const sqlite = fresh();
  const now = Date.now();
  const s = Math.floor(now / 1000);
  const old = s - 31 * DAY;
  const recent = s - 29 * DAY;
  const ins = sqlite.prepare('INSERT INTO usage (auth_key, ts) VALUES (?, ?)');
  for (const k of ['appstore:1', 'play:tok', 'comp:abc']) { ins.run(k, old); ins.run(k, recent); }
  ins.run('free:app1', old);
  ins.run('free:android:deadbeef', old);
  ins.run('free:app1', 0);
  // Case matters: isFree is a case-sensitive startsWith, so this is NOT free.
  ins.run('FREE:x', old);

  const n = await purgeExpired(d1(sqlite), now);
  assert.equal(n.usage, 4);
  assert.deepEqual(keys(sqlite), [
    `appstore:1@${recent}`, `comp:abc@${recent}`,
    'free:android:deadbeef@' + old, 'free:app1@0', `free:app1@${old}`,
    `play:tok@${recent}`,
  ]);
});

test('the boundary row the quota still counts is kept', async () => {
  const sqlite = fresh();
  const now = Date.now();
  const edge = Math.floor(now / 1000) - THIRTY_DAYS;   // quotaState uses ts >= edge
  sqlite.prepare('INSERT INTO usage (auth_key, ts) VALUES (?, ?)').run('play:t', edge);
  sqlite.prepare('INSERT INTO usage (auth_key, ts) VALUES (?, ?)').run('play:t', edge - 1);
  const db = d1(sqlite);
  const before = await quotaState({}, db, 'play:t', now);
  await purgeExpired(db, now);
  const after = await quotaState({}, db, 'play:t', now);
  assert.equal(before.used, 1);
  assert.deepEqual(after, before);
});

test('purging never changes a paid or free quota answer', async () => {
  const sqlite = fresh();
  const now = Date.now();
  const s = Math.floor(now / 1000);
  const ins = sqlite.prepare('INSERT INTO usage (auth_key, ts) VALUES (?, ?)');
  for (let d = 0; d < 90; d += 3) { ins.run('appstore:9', s - d * DAY); ins.run('free:z', s - d * DAY); }
  const db = d1(sqlite);
  const env = { FREE_REELS: '3' };
  const before = [await quotaState(env, db, 'appstore:9', now), await quotaState(env, db, 'free:z', now)];
  await purgeExpired(db, now);
  const after = [await quotaState(env, db, 'appstore:9', now), await quotaState(env, db, 'free:z', now)];
  assert.deepEqual(after, before);
  assert.equal(after[1].used, 30);   // the lifetime free count survives in full
});

test('deletes verifications not refreshed in thirty days', async () => {
  const sqlite = fresh();
  const now = Date.now();
  const s = Math.floor(now / 1000);
  const ins = sqlite.prepare('INSERT INTO verifications (auth_key, store, product_id, verified_at) VALUES (?, ?, ?, ?)');
  ins.run('play:old', 'play', 'p', s - 31 * DAY);
  ins.run('play:new', 'play', 'p', s - DAY);
  ins.run('comp:old', 'comp', null, s - 40 * DAY);
  const n = await purgeExpired(d1(sqlite), now);
  assert.equal(n.verifications, 2);
  assert.deepEqual(sqlite.prepare('SELECT auth_key FROM verifications').all().map((r) => r.auth_key), ['play:new']);
});

test('the statements bind one cutoff, thirty days before now', () => {
  const now = 1_800_000_000_000;
  const st = purgeStatements(now);
  assert.equal(st.length, 2);
  for (const { args } of st) assert.deepEqual(args, [1_800_000_000 - THIRTY_DAYS]);
  assert.match(st[0].sql, /substr\(auth_key, 1, 5\) <> 'free:'/);
});
