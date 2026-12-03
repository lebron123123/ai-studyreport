'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const api = require('../scripts/ocr-report-pages.cjs');

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'report-ocr-test-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('report-ocr-test-'));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}
test('requires explicitly selected positive pages, never assumes full-document OCR', () => {
  assert.deepEqual(api.parsePages('30,12,12'), [12, 30]);
  for (const value of ['', 'all', '1-156', '0', '-1', '12,abc', '1.5']) assert.throws(() => api.parsePages(value));
});
test('output reuse requires same original, model and rendering identity; unrelated directory remains unchanged', t => {
  const directory = temporary(t);
  fs.writeFileSync(path.join(directory, 'keep.txt'), 'original');
  assert.throws(() => api.prepareOutput(directory, 'identity'), /no OCR manifest/);
  assert.equal(fs.readFileSync(path.join(directory, 'keep.txt'), 'utf8'), 'original');
  const output = path.join(directory, 'new');
  assert.equal(api.prepareOutput(output, 'id-a'), null);
  api.writeJson(path.join(output, 'manifest.json'), { schemaVersion: api.schemaVersion, identity: 'id-a' });
  assert.equal(api.prepareOutput(output, 'id-a').identity, 'id-a');
  assert.throws(() => api.prepareOutput(output, 'id-b'), /changed/);
  assert.equal(fs.readFileSync(path.join(output, '.gitignore'), 'utf8'), '*\n');
});
test('valid page checkpoints are reused; wrong page, identity and altered text cannot silently pass', async t => {
  const output = temporary(t);
  const files = api.pathsFor(output, 12);
  fs.writeFileSync(files.png, 'image fixture');
  fs.writeFileSync(files.text, '原样识别文字 47,100 元/m²');
  const row = { schemaVersion: api.schemaVersion, identity: 'one', page: 12, status: 'ocr_candidate', text: fs.readFileSync(files.text, 'utf8'), imageSha256: await api.hashFile(files.png), textSha256: await api.hashFile(files.text) };
  api.writeJson(files.json, row);
  assert.equal((await api.readCheckpoint(output, 12, 'one')).text, row.text);
  assert.equal(await api.readCheckpoint(output, 30, 'one'), null);
  await assert.rejects(api.readCheckpoint(output, 12, 'two'), /identity mismatch/);
  fs.writeFileSync(files.text, 'manually altered');
  await assert.rejects(api.readCheckpoint(output, 12, 'one'), /content mismatch/);
  assert.equal(fs.readFileSync(files.text, 'utf8'), 'manually altered');
});
