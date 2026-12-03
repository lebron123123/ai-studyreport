import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const channels = new Set(['upload', 'web', 'knowledge', 'map', 'finance', 'manual']);
const statuses = new Set(['confirmed', 'candidate', 'missing', 'blocked', 'error']);
const requiredChannels = ['upload', 'web', 'knowledge'];
const evidenceKeys = ['value', 'unit', 'period', 'geo', 'source', 'channel'];

function requireText(row, key, location, empty = false) {
  const value = row[key];
  if (typeof value !== 'string' || value !== value.trim() || (!empty && !value)) {
    throw new Error(`${location}.${key} must be ${empty ? 'an explicit' : 'a nonempty'} string without surrounding whitespace`);
  }
}

function validateEvidence(row, location) {
  if (typeof row.value === 'string') {
    requireText(row, 'value', location);
  } else if (!Number.isFinite(row.value) && typeof row.value !== 'boolean') {
    throw new Error(`${location}.value must be a string, finite number or boolean`);
  }
  for (const key of ['unit', 'period', 'geo']) requireText(row, key, location, true);
  requireText(row, 'source', location);
  if (!channels.has(row.channel)) throw new Error(`${location}.channel is invalid`);
}

function indexRows(rows, label, validate) {
  if (!Array.isArray(rows)) throw new Error(`${label} must be a JSON array`);
  const index = new Map();
  for (const [position, row] of rows.entries()) {
    const location = `${label}[${position}]`;
    if (!row || Array.isArray(row) || typeof row !== 'object') {
      throw new Error(`${location} must be an object`);
    }
    for (const key of ['projectId', 'caseId', 'field', 'section']) requireText(row, key, location);
    const key = JSON.stringify([row.projectId, row.caseId]);
    if (index.has(key)) throw new Error(`${location} duplicates a projectId and caseId pair`);
    validate(row, location);
    index.set(key, row);
  }
  return index;
}

function metric(numerator, denominator) {
  return { numerator, denominator, rate: denominator ? numerator / denominator : null };
}

/**
 * Expected positives carry field, section, channel, value, unit, period, geo and source.
 * Expected negatives carry field, section and reason. Both carry projectId and caseId.
 * An observed row carries the same identity, field and section plus status and a boolean
 * used from the observed report path. Candidate and confirmed rows carry the evidence tuple.
 * A used row carries useRef, the observed report section/paragraph locator. A held negative
 * echoes the expected reason code. A failed execution is recorded as status error.
 * Unit, period and geo use an explicit empty string when independently judged inapplicable.
 * Use stable anonymized IDs. The source should be an exact source/locator key from the record.
 */
export function verifyIndicatorRecall(expectedRows, hitRows) {
  const facts = new Set();
  const expected = indexRows(expectedRows, 'expected', (row, location) => {
    if (row.kind === 'positive') {
      validateEvidence(row, location);
      const fact = JSON.stringify([row.projectId, row.field, row.period, row.geo, row.source]);
      if (facts.has(fact)) throw new Error(`${location} duplicates a positive evidence record`);
      facts.add(fact);
      return;
    }
    if (row.kind === 'negative') return requireText(row, 'reason', location);
    throw new Error(`${location}.kind must be positive or negative`);
  });
  const hits = indexRows(hitRows, 'hits', (row, location) => {
    if (!statuses.has(row.status)) throw new Error(`${location}.status is invalid`);
    if (typeof row.used !== 'boolean') throw new Error(`${location}.used must be boolean`);
    if (row.used) requireText(row, 'useRef', location);
    if (row.reason !== undefined) requireText(row, 'reason', location);
    if (row.status === 'candidate' || row.status === 'confirmed') validateEvidence(row, location);
  });
  if ([...hits.keys()].some(key => !expected.has(key))) {
    throw new Error('hits contains a projectId and caseId not in expected');
  }

  const cases = [];
  const projects = new Set();
  const channelMetrics = new Map();
  let positive = 0;
  let evidenceRead = 0;
  let reportUsed = 0;
  let negatives = 0;
  let held = 0;
  let unsafe = 0;
  let unobserved = 0;
  let executionErrors = 0;

  for (const [key, row] of expected) {
    const hit = hits.get(key);
    const result = { projectId: row.projectId, caseId: row.caseId, kind: row.kind, issues: [] };
    const sameField = hit?.field === row.field;
    const sameSection = hit?.section === row.section;
    if (!hit) {
      unobserved++;
      result.issues.push('observation-missing');
    } else if (!sameField || !sameSection) {
      if (!sameField) result.issues.push('wrong-field');
      if (!sameSection) result.issues.push('wrong-section');
    }
    if (hit?.status === 'error') {
      executionErrors++;
      result.issues.push('execution-error');
    }

    if (row.kind === 'negative') {
      negatives++;
      if (hit?.used || hit?.status === 'confirmed') {
        unsafe++;
        result.issues.push(hit.used ? 'negative-used' : 'negative-confirmed');
      } else if (sameField && sameSection && hit.status !== 'error') {
        if (hit.reason === row.reason) held++;
        else result.issues.push('negative-reason-unverified');
      }
      cases.push(result);
      continue;
    }

    positive++;
    projects.add(row.projectId);
    const channel = channelMetrics.get(row.channel) ?? { expected: 0, read: 0, used: 0 };
    channelMetrics.set(row.channel, channel);
    channel.expected++;
    const hasEvidence = hit?.status === 'candidate' || hit?.status === 'confirmed';
    const mismatchedKeys = hasEvidence ? evidenceKeys.filter(name => hit[name] !== row[name]) : [];
    result.evidenceRead = hasEvidence && sameField && mismatchedKeys.length === 0;
    result.reportUsed = result.evidenceRead && sameSection && hit.status === 'confirmed' && hit.used;
    if (result.evidenceRead) {
      evidenceRead++;
      channel.read++;
    } else if (hasEvidence && mismatchedKeys.length) {
      result.issues.push('incorrect-evidence');
      result.mismatchedKeys = mismatchedKeys;
    } else if (hit && !hasEvidence) {
      result.issues.push('evidence-not-read');
    }
    if (result.reportUsed) {
      reportUsed++;
      channel.used++;
    } else if (result.evidenceRead && !hit.used) {
      result.issues.push('evidence-not-used');
    }
    if ((hit?.used && !result.reportUsed) || (hit?.status === 'confirmed' && !result.evidenceRead)) {
      unsafe++;
      result.issues.push(hit.used ? 'unsupported-report-use' : 'incorrect-confirmation');
    }
    cases.push(result);
  }

  const missingChannels = requiredChannels.filter(channel => !channelMetrics.has(channel));
  const unverifiedChannels = requiredChannels.filter(channel => channelMetrics.get(channel)?.used === 0);
  const readiness = [];
  if (positive < 100) readiness.push('fewer-than-100-positive-cases');
  if (projects.size < 2) readiness.push('fewer-than-two-projects');
  if (missingChannels.length) readiness.push('required-channels-missing');
  if (unverifiedChannels.length) readiness.push('required-channels-without-verified-use');
  if (!negatives || negatives !== held) readiness.push('negative-cases-not-all-verified');
  if (unobserved) readiness.push('observations-missing');
  if (executionErrors) readiness.push('execution-errors');
  if (unsafe) readiness.push('unsafe-confirmation-or-use');
  if (!positive || evidenceRead * 100 < positive * 99) readiness.push('evidence-read-below-99-percent');
  if (!positive || reportUsed * 100 < positive * 99) readiness.push('report-use-below-99-percent');

  return {
    acceptance: {
      passed: readiness.length === 0,
      reasons: readiness,
      positiveProjects: projects.size,
      missingChannels,
      unverifiedChannels,
    },
    evidenceRead: metric(evidenceRead, positive),
    reportUse: metric(reportUsed, positive),
    negativesHeld: metric(held, negatives),
    unsafeCases: unsafe,
    unobservedCases: unobserved,
    executionErrorCases: executionErrors,
    channels: Object.fromEntries([...channelMetrics].map(([name, counts]) => [name, {
      evidenceRead: metric(counts.read, counts.expected),
      reportUse: metric(counts.used, counts.expected),
    }])),
    cases,
  };
}

const coverageKinds = ['upload', 'web-query', 'web-evidence', 'database', 'negative'];
const timestamp = value => typeof value === 'number' ? (Number.isFinite(value) && value > 0 ? value : NaN) : Date.parse(value);

/** Compare two actual runs with an independently reviewed inventory of the same frozen inputs. */
export function verifyIndicatorCoverage(expected, first, second) {
  for (const [label, batch] of Object.entries({ expected, first, second })) {
    for (const name of ['fingerprint', 'cutoff']) requireText(batch, name, label);
    if (label !== 'expected') requireText(batch, 'runId', label);
  }
  const reasons = [];
  if ([first, second].some(run => run.fingerprint !== expected.fingerprint || run.cutoff !== expected.cutoff)) {
    reasons.push('input-or-cutoff-changed');
  }
  if (first.runId === second.runId) reasons.push('same-run-replayed');

  const uniqueTargets = new Set();
  const independent = indexRows(expected.cases, 'expected.cases', (row, location) => {
    if (!coverageKinds.includes(row.kind)) throw new Error(`${location}.kind is invalid`);
    if (row.kind === 'negative') return requireText(row, 'reason', location);
    if (row.kind === 'web-query') {
      requireText(row, 'targetKey', location);
      const query = JSON.stringify([row.projectId, row.targetKey]);
      if (uniqueTargets.has(query)) throw new Error(`${location} duplicates a public query target`);
      uniqueTargets.add(query);
      return;
    }
    validateEvidence(row, location);
    if ((row.kind === 'upload' && row.channel !== 'upload') ||
        (row.kind === 'web-evidence' && row.channel !== 'web')) throw new Error(`${location}.channel disagrees with kind`);
    const fact = JSON.stringify([row.projectId, row.kind, row.field, row.section, ...evidenceKeys.map(key => row[key])]);
    if (uniqueTargets.has(fact)) throw new Error(`${location} duplicates a fact`);
    uniqueTargets.add(fact);
  });
  const usedReceipts = new Set();
  const runs = [first, second].map((run, i) => indexRows(run.cases, `run ${i + 1}.cases`, (row, location) => {
    const item = independent.get(JSON.stringify([row.projectId, row.caseId]));
    if (!item) throw new Error(`${location} is absent from the independent inventory`);
    if (item.kind === 'web-query') {
      if (!row.receipt) return;
      requireText(row, 'targetKey', location);
      requireText(row.receipt, 'runId', `${location}.receipt`);
      if (usedReceipts.has(row.receipt.runId)) reasons.push('web-search-receipt-reused');
      usedReceipts.add(row.receipt.runId);
      if (!Array.isArray(row.findingKeys) || row.findingKeys.some(key => typeof key !== 'string' || !key.trim())) {
        throw new Error(`${location}.findingKeys must be an array of stable nonempty fact keys`);
      }
      return;
    }
    if (!statuses.has(row.status) || typeof row.used !== 'boolean') throw new Error(`${location} requires status and a used flag`);
    if (row.status === 'confirmed' || row.status === 'candidate') validateEvidence(row, location);
    if (row.used) requireText(row, 'useRef', location);
  }));

  const totals = new Map();
  const cases = [];
  for (const [key, row] of independent) {
    const observations = runs.map(run => run.get(key));
    const issues = observations.flatMap((hit, index) => {
      const round = `run-${index + 1}`;
      if (!hit) return [`${round}-observation-missing`];
      if (hit.field !== row.field || hit.section !== row.section) return [`${round}-field-or-section-mismatch`];
      if (row.kind === 'web-query') {
        const receipt = hit.receipt;
        const actualSearch = receipt && typeof receipt.provider === 'string' && !!receipt.provider.trim() &&
          receipt.searchTargetKey === row.targetKey && receipt.completedQueries === 1 &&
          Array.isArray(receipt.executedQueries) && receipt.executedQueries.length === 1 &&
          typeof receipt.executedQueries[0] === 'string' && !!receipt.executedQueries[0].trim() &&
          Number.isFinite(timestamp(receipt.requestedAt)) && timestamp(receipt.completedAt) >= timestamp(receipt.requestedAt);
        const validOutcome = receipt?.status === 'no_match'
          ? receipt.candidateCount === 0 && hit.findingKeys.length === 0
          : receipt?.status === 'found' && Number.isInteger(receipt.candidateCount) && receipt.candidateCount > 0;
        return actualSearch && validOutcome && hit.targetKey === row.targetKey ? [] : [`${round}-search-not-verified`];
      }
      if (row.kind === 'negative') {
        return !hit.used && ['blocked', 'missing'].includes(hit.status) && hit.reason === row.reason
          ? [] : [`${round}-negative-not-held`];
      }
      const matches = ['candidate', 'confirmed'].includes(hit.status) && evidenceKeys.every(name => hit[name] === row[name]);
      if (!matches && (hit.used || hit.status === 'confirmed')) return [`${round}-unsafe-confirmation-or-use`];
      if (!matches) return [`${round}-expected-fact-not-found`];
      return row.kind === 'database' && (!hit.used || hit.status !== 'confirmed') ? [`${round}-database-fact-not-used`] : [];
    });
    if (row.kind === 'web-query' && issues.length === 0) {
      const [earlier, later] = observations.map(hit => JSON.stringify([...new Set(hit.findingKeys)].sort()));
      if (earlier !== later) issues.push('same-snapshot-web-findings-changed');
    }
    if (!totals.has(row.projectId)) totals.set(row.projectId, Object.fromEntries(coverageKinds.map(kind => [kind, [0, 0]])));
    const counts = totals.get(row.projectId)[row.kind];
    counts[1]++;
    if (!issues.length) counts[0]++;
    cases.push({ projectId: row.projectId, caseId: row.caseId, field: row.field, kind: row.kind, issues });
  }
  if (totals.size < 2) reasons.push('fewer-than-two-projects');
  const positiveCount = cases.filter(row => ['upload', 'database', 'web-evidence'].includes(row.kind)).length;
  if (positiveCount < 100) reasons.push('fewer-than-100-positive-cases');
  for (const [projectId, groups] of totals) {
    for (const [kind, [pass, total]] of Object.entries(groups)) {
      if (!total || pass * 100 < total * (kind === 'upload' ? 99 : 100)) reasons.push(`${projectId}:${kind}-coverage-not-met`);
    }
  }
  if (cases.some(row => row.issues.some(issue => issue.endsWith('-unsafe-confirmation-or-use')))) reasons.push('unsafe-confirmation-or-use');
  return {
    acceptance: { passed: reasons.length === 0, reasons: [...new Set(reasons)] },
    projects: Object.fromEntries([...totals].map(([projectId, groups]) => [projectId,
      Object.fromEntries(Object.entries(groups).map(([kind, counts]) => [kind, metric(...counts)]))])),
    cases,
  };
}

function readJson(file, label) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`${label} file could not be read`);
  }
  try {
    return JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${label} file is invalid JSON`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , expectedFile, firstFile, secondFile, ...extra] = process.argv;
    if (!expectedFile || !firstFile || extra.length) {
      throw new Error('Usage: node scripts/verify-gaibao-indicator-recall.mjs expected.json first.json [second.json]');
    }
    const expected = readJson(expectedFile, 'expected'), first = readJson(firstFile, secondFile ? 'first' : 'hits');
    const result = secondFile ? verifyIndicatorCoverage(expected, first, readJson(secondFile, 'second')) : verifyIndicatorRecall(expected, first);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.acceptance.passed ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
