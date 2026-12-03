import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyIndicatorCoverage, verifyIndicatorRecall } from '../scripts/verify-gaibao-indicator-recall.mjs';

function positive(index, overrides = {}) {
  return {
    projectId: `project-${index % 2}`,
    caseId: `case-${index}`,
    kind: 'positive',
    field: 'T099.example',
    section: '3.2',
    value: index,
    unit: 'units',
    period: '2025',
    geo: 'area-a',
    source: `source-${index}#row-2`,
    channel: ['upload', 'web', 'knowledge'][index % 3],
    ...overrides,
  };
}

const negative = {
  projectId: 'project-0', caseId: 'negative', kind: 'negative',
  field: 'T099.unavailable', section: '8.1', reason: 'total-cannot-imply-components',
};

function used(row, overrides = {}) {
  return { ...row, status: 'confirmed', used: true, useRef: `report#${row.section}-paragraph-2`, ...overrides };
}

function held(row = negative, overrides = {}) {
  return { ...row, status: 'blocked', used: false, ...overrides };
}

test('a valid candidate counts as read and only verified report use counts as used', () => {
  const result = verifyIndicatorRecall([positive(0), positive(1), negative], [
    used(positive(1)), used(positive(0), { status: 'candidate', used: false }), held(),
  ]);
  assert.deepEqual(result.evidenceRead, { numerator: 2, denominator: 2, rate: 1 });
  assert.deepEqual(result.reportUse, { numerator: 1, denominator: 2, rate: 0.5 });
  assert.equal(result.negativesHeld.rate, 1);
  assert.equal(result.acceptance.passed, false);
  assert.deepEqual(result.acceptance.missingChannels, ['knowledge']);
  assert.deepEqual(result.acceptance.unverifiedChannels, ['upload']);
  assert.ok(result.acceptance.reasons.includes('fewer-than-100-positive-cases'));
});

test('field, value, unit, date, geography, source, channel and report section are checked', () => {
  const cases = [
    { field: 'T098.other' }, { value: '1' }, { unit: 'other units' },
    { period: '2024' }, { geo: 'area-b' }, { source: 'other#row-2' },
    { channel: 'knowledge' }, { section: '3.3' }, { status: 'candidate' },
  ];
  const positives = cases.map((_, index) => positive(index));
  const observations = positives.map((row, index) => used(row, cases[index]));
  const result = verifyIndicatorRecall(positives, observations);
  assert.equal(result.evidenceRead.numerator, 2);
  assert.equal(result.reportUse.numerator, 0);
  assert.equal(result.unsafeCases, cases.length);
  assert.deepEqual(result.cases[1].mismatchedKeys, ['value']);
  assert.ok(result.cases[7].issues.includes('wrong-section'));
  assert.ok(result.cases[8].issues.includes('unsupported-report-use'));
});

test('an unsafe confirmation, a missing observation and an execution error do not hold negatives', () => {
  const notObserved = { ...negative, caseId: 'absent' };
  const errored = { ...negative, caseId: 'errored' };
  const unverified = { ...negative, caseId: 'other-reason' };
  const result = verifyIndicatorRecall([negative, notObserved, errored, unverified], [
    used({ ...positive(0), ...negative }, { used: false }),
    held(errored, { status: 'error' }),
    held(unverified, { reason: 'unexpected-result' }),
  ]);
  assert.deepEqual(result.negativesHeld, { numerator: 0, denominator: 4, rate: 0 });
  assert.equal(result.unsafeCases, 1);
  assert.equal(result.unobservedCases, 1);
  assert.equal(result.executionErrorCases, 1);
  assert.deepEqual(result.cases.map(row => row.issues), [
    ['negative-confirmed'], ['observation-missing'], ['execution-error'], ['negative-reason-unverified'],
  ]);
});

test('acceptance requires sample size, both rates, project coverage and successful use in each required channel', () => {
  const positives = Array.from({ length: 100 }, (_, index) => positive(index));
  const observations = positives.map(row => used(row));
  const miss = index => used(positives[index], { status: 'candidate', used: false });
  const verify = (positiveRows, hitRows) => verifyIndicatorRecall([...positiveRows, negative], [...hitRows, held()]);
  const atThreshold = verify(positives, [miss(0), ...observations.slice(1)]);
  assert.equal(atThreshold.reportUse.rate, 0.99);
  assert.equal(atThreshold.acceptance.passed, true);
  assert.equal(verify(positives, [miss(0), miss(1), ...observations.slice(2)]).acceptance.passed, false);
  assert.equal(verify(positives.slice(1), observations.slice(1)).acceptance.passed, false);

  const singleProject = positives.map(row => ({ ...row, projectId: 'project-0' }));
  assert.ok(verify(singleProject, singleProject.map(row => used(row))).acceptance.reasons.includes('fewer-than-two-projects'));
  const limitedChannels = positives.map((row, index) => ({ ...row, channel: index === 0 ? 'knowledge' : index % 2 ? 'upload' : 'web' }));
  const oneChannelUnused = verify(limitedChannels, limitedChannels.map((row, index) =>
    used(row, index === 0 ? { status: 'candidate', used: false } : {})));
  assert.equal(oneChannelUnused.reportUse.rate, 0.99);
  assert.deepEqual(oneChannelUnused.acceptance.unverifiedChannels, ['knowledge']);
  assert.equal(oneChannelUnused.acceptance.passed, false);
});

test('input requires unique known identity pairs, explicit evidence dimensions and a report-use locator', () => {
  const row = positive(0);
  assert.throws(() => verifyIndicatorRecall([row, row], []), /duplicates a projectId and caseId pair/);
  assert.throws(() => verifyIndicatorRecall([row, { ...row, caseId: 'repeated', section: '3.3', channel: 'web' }], []),
    /duplicates a positive evidence record/);
  assert.equal(verifyIndicatorRecall([row, { ...row, caseId: 'new-period', period: '2024' }], []).evidenceRead.denominator, 2);
  assert.throws(() => verifyIndicatorRecall([row], [used(positive(1))]), /not in expected/);
  assert.throws(() => verifyIndicatorRecall([row], [used(row, { useRef: '' })]), /useRef must be/);
  assert.throws(() => verifyIndicatorRecall([{ ...row, geo: undefined }], []), /geo must be/);
  assert.equal(verifyIndicatorRecall([row, { ...row, projectId: 'other' }], []).unobservedCases, 2);
});

test('three-route verification separates confirmed search from two identical failures and catches missing database use', () => {
  const cases = Array.from({ length: 108 }, (_, index) => {
    const channel = ['upload','web','knowledge'][Math.floor(index / 2) % 3];
    return positive(index, { channel, kind: { upload: 'upload', web: 'web-evidence', knowledge: 'database' }[channel] });
  });
  for (const projectId of ['project-0', 'project-1']) {
    cases.push({ ...negative, projectId });
    cases.push({ ...negative, projectId, kind: 'web-query', caseId: 'query', targetKey: 'field:district:2024' });
  }
  const expected = { fingerprint: 'fixture', cutoff: '2026-12-02', cases };
  const run = runId => ({ ...expected, runId, cases: cases.map(row => {
    if (row.kind === 'negative') return held(row);
    if (row.kind === 'web-query') return { ...row, findingKeys: ['A', 'B'], receipt: {
      runId: `${runId}-${row.projectId}`, provider: 'fixture', status: 'found', completedQueries: 1,
      searchTargetKey: row.targetKey, executedQueries: ['查询该区 2024 年指标'],
      requestedAt: '2026-12-02T08:00:00Z', completedAt: '2026-12-02T08:00:01Z', candidateCount: 2,
    } };
    return used(row);
  }) });
  const first = run('first'), second = run('second');
  const target = value => value.cases.find(row => row.kind === 'web-query');
  target(second).findingKeys.reverse();
  assert.equal(verifyIndicatorCoverage(expected, first, second).acceptance.passed, true);
  const completedAt = target(second).receipt.completedAt;
  target(second).receipt.completedAt = Infinity;
  assert.ok(verifyIndicatorCoverage(expected, first, second).cases.some(row => row.issues.includes('run-2-search-not-verified')));
  target(second).receipt.completedAt = completedAt;
  target(second).receipt.searchTargetKey = 'different:target';
  assert.ok(verifyIndicatorCoverage(expected, first, second).cases.some(row => row.issues.includes('run-2-search-not-verified')));
  target(second).receipt.searchTargetKey = target(second).targetKey;
  target(second).receipt.runId = target(first).receipt.runId;
  assert.ok(verifyIndicatorCoverage(expected, first, second).acceptance.reasons.includes('web-search-receipt-reused'));
  target(second).receipt.runId = 'unique';
  target(second).findingKeys = ['A', 'C'];
  second.cases.find(row => row.kind === 'database').used = false;
  const changed = verifyIndicatorCoverage(expected, first, second);
  assert.equal(changed.acceptance.passed, false);
  assert.ok(changed.cases.some(row => row.issues.includes('same-snapshot-web-findings-changed')));
  assert.ok(changed.cases.some(row => row.issues.includes('run-2-database-fact-not-used')));
  target(first).receipt.status = target(second).receipt.status = 'failed';
  assert.equal(verifyIndicatorCoverage(expected, first, second).projects['project-0']['web-query'].rate, 0);
});

test('CLI reads the two JSON files and separates failed acceptance from malformed input', t => {
  const directory = mkdtempSync(join(tmpdir(), 'gaibao-indicator-recall-'));
  const expectedFile = join(directory, 'expected.json');
  const hitsFile = join(directory, 'hits.json');
  t.after(() => {
    rmSync(expectedFile, { force: true });
    rmSync(hitsFile, { force: true });
    rmdirSync(directory);
  });
  const cli = fileURLToPath(new URL('../scripts/verify-gaibao-indicator-recall.mjs', import.meta.url));
  const row = positive(0);
  writeFileSync(expectedFile, JSON.stringify([row]));
  writeFileSync(hitsFile, JSON.stringify([used(row)]));
  const run = () => spawnSync(process.execPath, [cli, expectedFile, hitsFile], { encoding: 'utf8' });
  const scored = run();
  assert.equal(scored.status, 1, scored.stderr);
  assert.deepEqual(JSON.parse(scored.stdout).reportUse, { numerator: 1, denominator: 1, rate: 1 });
  assert.ok(!scored.stdout.includes(row.source));
  writeFileSync(hitsFile, '{ malformed evidence value');
  const invalid = run();
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stderr.trim(), 'hits file is invalid JSON');
});
