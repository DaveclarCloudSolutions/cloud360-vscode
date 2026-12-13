const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('Marketplace manifest stays inside the documented limits', () => {
  assert.strictEqual(pkg.version, '0.5.0');
  assert.strictEqual(pkg.publisher, 'daveclar');
  assert.strictEqual(pkg.keywords.length, 30);
  assert.strictEqual(new Set(pkg.keywords).size, 30);
  const allowed = ['Programming Languages','Snippets','Linters','Themes','Debuggers','Formatters','Keymaps','SCM Providers','Other','Extension Packs','Language Packs','Data Science','Machine Learning','Visualization','Notebooks','Education','Testing'];
  for (const c of pkg.categories) assert.ok(allowed.includes(c), c);
  // vsce turns onLanguage:* into tags; anything outside the keywords breaks the 30-tag cap.
  for (const e of pkg.activationEvents.filter((x) => x.startsWith('onLanguage:'))) {
    assert.ok(pkg.keywords.includes(e.slice('onLanguage:'.length)), e);
  }
  assert.ok(pkg.displayName.includes('Snowflake') && pkg.displayName.includes('CSV'));
});

test('rating ask is once-ever and only after findings; scan stays ungated', () => {
  const src = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.ok(src.includes('if (findingCount <= 0)'));
  assert.ok(src.includes('globalState.update(RATING_ASKED_KEY, true)'));
  assert.ok(src.includes("'Build my dashboard'"));
  assert.ok(!/fetch\(|https\.request|axios/i.test(src)); // checker/extension entry stays offline; API fetch lives only in api.ts
  const cmds = pkg.contributes.commands.map((c) => c.command);
  for (const c of ['cloud360.setToken','cloud360.clearToken','cloud360.openTokenSettings','cloud360.checkConnection']) assert.ok(cmds.includes(c), c);
});
