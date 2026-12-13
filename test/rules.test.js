const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scanSql } = require('../out/rules.js');

const ids = (sql) => scanSql(sql).map((f) => f.ruleId);

test('flags SELECT * and unbounded scans', () => {
  const found = ids('SELECT * FROM analytics.fact_events;');
  assert.ok(found.includes('C360001'));
  assert.ok(found.includes('C360002'));
  assert.ok(found.includes('C360006')); // fact table, no date filter
});

test('ignores comments and strings', () => {
  assert.deepEqual(ids("-- SELECT * FROM t;\n/* CROSS JOIN */\nSELECT id FROM users WHERE note = 'SELECT * CROSS JOIN' LIMIT 5;"), []);
});

test('flags cross join, distinct+order, function on column', () => {
  assert.ok(ids('SELECT a.id FROM a CROSS JOIN b WHERE a.id > 1;').includes('C360003'));
  const d = ids('SELECT DISTINCT id FROM users WHERE id > 1 ORDER BY id;');
  assert.ok(d.includes('C360004'));
  assert.ok(d.includes('C360008'));
  assert.ok(ids("SELECT id FROM users WHERE LOWER(email) = 'x@y.z';").includes('C360005'));
  assert.ok(ids("SELECT id FROM users WHERE DATE(created_at) = DATE '2026-01-01';").includes('C360005'));
});

test('flags LIKE wildcard, NOT IN, join without ON, repeated scans', () => {
  assert.ok(ids("SELECT id FROM users WHERE name LIKE '%smith';").includes('C360009'));
  assert.ok(ids('SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM churned);').includes('C360010'));
  assert.ok(ids('SELECT a.id FROM orders a JOIN customers c WHERE a.total > 1;').includes('C360011'));
  assert.ok(ids('SELECT (SELECT COUNT(*) FROM orders) a, (SELECT COUNT(*) FROM orders) b FROM orders WHERE id > 1;').includes('C360007'));
});

test('clean filtered query produces no findings', () => {
  assert.deepEqual(
    ids("SELECT event_id, user_id FROM analytics.fact_events WHERE event_date >= DATE '2026-01-01' LIMIT 100;"),
    []
  );
});

test('sample files behave as documented', () => {
  const expensive = fs.readFileSync(path.join(__dirname, '..', 'samples', 'expensive.sql'), 'utf8');
  const clean = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean.sql'), 'utf8');
  assert.ok(scanSql(expensive).length >= 10, `expected 10+ findings, got ${scanSql(expensive).length}`);
  assert.deepEqual(scanSql(clean), []);
});

test('findings carry plain explanations, fixes and positions, never dollar claims', () => {
  for (const f of scanSql('SELECT * FROM analytics.fact_events;')) {
    assert.ok(f.explanation.length > 20 && f.fix.length > 10);
    assert.ok(f.line >= 0 && f.end > f.start);
    assert.doesNotMatch(f.message, /\$\s?\d|save \d+%|savings of/i);
  }
});
