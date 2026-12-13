const test = require('node:test');
const assert = require('node:assert');
const { previewData, suggestedQuestions, buildQuestionHandoff, parseDelimited } = require('../out/data');

test('CSV preview: quoted commas, types, rows', () => {
  const p = previewData('sales.csv', 'region,sales,date\n"North, West",1200,2026-01-05\nSouth,900,2026-01-06\n');
  assert.equal(p.rowCount, 2);
  assert.equal(p.columns[0].name, 'region');
  assert.equal(p.columns[1].type, 'number');
  assert.equal(p.columns[2].type, 'date');
  assert.equal(p.sampleRows[0][0], 'North, West');
});

test('JSON array and wrapped array preview', () => {
  assert.equal(previewData('a.json', '[{"x":1},{"x":2,"y":"a"}]').columns.length, 2);
  const p = previewData('b.json', '{"rows":[{"x":1}]}');
  assert.equal(p.rowCount, 1);
  assert.match(p.note, /rows/);
});

test('suggestions tell AI what report/dashboard to build, not generic Q&A', () => {
  const p = previewData('sales.csv', 'region,sales,date\nNorth,1,2026-01-01\n');
  const s = suggestedQuestions(p);
  assert.ok(s.every((q) => /report|dashboard/i.test(q)), s.join(' | '));
});

test('handoff has request and shape, no data rows', () => {
  const p = previewData('sales.csv', 'region,sales\nSecretRegion,999\n');
  const h = buildQuestionHandoff(p, 'Build me a dashboard by region.');
  assert.match(h, /Build me a dashboard/);
  assert.doesNotMatch(h, /SecretRegion|999/);
});

test('delimited parser handles escaped quotes', () => {
  assert.deepEqual(parseDelimited('a,b\n"say ""hi""",2\n', ',')[1], ['say "hi"', '2']);
});
