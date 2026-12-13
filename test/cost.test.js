const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { RULES, isSupportedCostFile, scanText } = require('../out/rules.js');

const sample = (name) => fs.readFileSync(path.join(__dirname, '..', 'samples', name), 'utf8');
const ids = (name, text = sample(name)) => scanText(name, text).map((f) => f.ruleId);

test('bonus checker is not SQL alone: 34 rules across languages', () => {
  assert.equal(Object.keys(RULES).length, 34);
  for (const f of ['a.sql', 'a.py', 'a.ipynb', 'a.tf', 'a.yml', 'a.yaml', 'a.json']) {
    assert.ok(isSupportedCostFile(f), f);
  }
  assert.equal(isSupportedCostFile('package-lock.json'), false);
  assert.equal(isSupportedCostFile('notes.md'), false);
});

test('Python/PySpark sample flags driver, partition, cache, read, loop and pandas patterns', () => {
  const found = ids('expensive.py');
  for (const id of ['C360101', 'C360102', 'C360103', 'C360104', 'C360105', 'C360106', 'C360107', 'C360108']) {
    assert.ok(found.includes(id), `${id} missing from ${found}`);
  }
  assert.deepEqual(ids('clean.py'), []);
});

test('Spark rules need Spark context and comments are ignored', () => {
  assert.deepEqual(ids('plain.py', 'rows = thing.collect()\n# spark.table("fact_events").collect()\n'), []);
  assert.deepEqual(
    ids('ok.py', 'from pyspark.sql import SparkSession\nspark = SparkSession.builder.getOrCreate()\ndf = spark.table("t")\ndf = df.filter("event_date >= 2026")\n'),
    []
  );
});

test('Airflow sample flags frequent schedule, high retries and catchup', () => {
  const found = ids('expensive_dag.py');
  for (const id of ['C360201', 'C360202', 'C360203']) assert.ok(found.includes(id), id);
  assert.deepEqual(ids('x.py', 'retries = 9\n'), []); // no Airflow context
});

test('notebook code cells are scanned, markdown is not', () => {
  const found = scanText('expensive.ipynb', sample('expensive.ipynb'));
  assert.ok(found.some((f) => f.ruleId === 'C360101'));
  assert.ok(found.some((f) => f.ruleId === 'C360105'));
  assert.equal(found.filter((f) => f.ruleId === 'C360101').length, 1);
  assert.deepEqual(scanText('bad.ipynb', 'not json'), []);
});

test('Terraform sample flags warehouse, cluster, instance and storage; clean file passes', () => {
  const found = ids('expensive.tf');
  for (const id of ['C360301', 'C360302', 'C360303', 'C360304', 'C360305', 'C360306']) {
    assert.ok(found.includes(id), `${id} missing from ${found}`);
  }
  assert.deepEqual(ids('clean.tf'), []);
});

test('dbt YAML and Snowflake/Databricks JSON config are scanned', () => {
  assert.deepEqual(ids('expensive_dbt.yml').sort(), ['C360204', 'C360205']);
  const found = ids('expensive_cluster.json');
  for (const id of ['C360401', 'C360402', 'C360403', 'C360404']) assert.ok(found.includes(id), id);
  assert.deepEqual(ids('clean.yml', 'models:\n  - name: fact_events\n    config:\n      materialized: incremental\n'), []);
});

test('SQL still works, dbt full_refresh in SQL is flagged, never dollar claims', () => {
  assert.ok(ids('model.sql', "{{ config(materialized='table', full_refresh=true) }}\nSELECT id FROM t WHERE id > 1;").includes('C360204'));
  const all = [
    ...scanText('expensive.py', sample('expensive.py')),
    ...scanText('expensive.tf', sample('expensive.tf')),
    ...scanText('expensive_cluster.json', sample('expensive_cluster.json')),
    ...scanText('expensive.sql', sample('expensive.sql')),
  ];
  assert.ok(all.length > 20);
  for (const f of all) {
    assert.ok(f.explanation.length > 20 && f.fix.length > 10);
    assert.ok(f.line >= 0 && f.end > f.start, `${f.ruleId} position`);
    assert.doesNotMatch(f.message, /\$\s?\d|save \d+%|savings of/i);
  }
});
