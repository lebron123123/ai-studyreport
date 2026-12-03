/* Evidence-only lookup through the existing authenticated knowledge libraries. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoSectionDataKnowledge = api;
})(globalThis, function () {
  'use strict';

  const PERSONAL = 'personal_knowledge';
  const COMPANY = 'company_knowledge';
  const scopeKeys = ['userId', 'researchId', 'runId', 'epoch', 'projectId', 'legacyEpoch', 'selection'];
  const sourceSpecs = {
    [PERSONAL]: {path:'/api/personalnotes', key:'notes', coverage:'从本人最近 500 份有效笔记找相关内容，接口最多返回 8 份摘录。'},
    [COMPANY]: {path:'/api/wiki', key:'pages', coverage:'已发布、全员可见且本人有权阅读的公司 Wiki，最多查最近 200 篇。'}
  };
  const present = value => value !== undefined && value !== null && value !== '';
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const normalize = value => clean(value).normalize('NFKC').toLowerCase();
  const stripBold = value => clean(value).replace(/^(\*\*|__)(.+)\1$/, '$2').trim();
  const fieldCode = /^T\d{3}\.[a-z][a-z0-9_]*$/;
  const noValue = /^(?:[-—–/\\]+|待[补定核查询]|不详|未知|未[填提供]|尚未|略\b|暂无|无数据|\[待|【待)/u;

  function validScope(scope) {
    if (!present(scope?.userId)) return false;
    if (scope.legacy === true) {
      return present(scope.projectId) && Number.isSafeInteger(scope.legacyEpoch) && scope.legacyEpoch >= 0 &&
        !['researchId', 'runId', 'epoch'].some(key => present(scope[key]));
    }
    return present(scope.researchId) && present(scope.runId) && Number.isSafeInteger(scope.epoch) && scope.epoch > 0;
  }

  function fieldsFrom(requirements) {
    const byCode = new Map();
    for (const item of Array.isArray(requirements) ? requirements : []) {
      const requirement = item?.dataRequirement || item;
      const code = item?.code || requirement?.fixedFieldCode;
      if (!fieldCode.test(code || '') || byCode.has(code)) continue;
      const field = Array.isArray(requirement.fields) ? requirement.fields.find(field => field?.key === code) : undefined;
      const label = clean(item.label || item.title || field?.label);
      if (!label || label.length > 80) continue;
      const aliases = (Array.isArray(item.aliases) ? item.aliases : []).map(clean).filter(value => value && value.length <= 80);
      byCode.set(code, {code, label, aliases});
    }
    return [...byCode.values()];
  }

  function lookupFor(fields) {
    const codes = new Map(), labels = new Map();
    for (const field of fields) {
      codes.set(normalize(field.code), field);
      for (const label of [field.label, ...field.aliases]) {
        const key = normalize(label);
        labels.set(key, labels.has(key) && labels.get(key) !== field ? null : field);
      }
    }
    return raw => {
      const key = normalize(stripBold(clean(raw).replace(/^(?:[-*+]\s+|\d+\.\s+)/, '')));
      const direct = codes.get(key) || labels.get(key);
      if (direct) return {field:direct, unit:''};
      const parts = key.match(/^(.+?)\s*\(([^()]{1,32})\)$/);
      if (!parts) return null;
      const field = codes.get(parts[1].trim()) || labels.get(parts[1].trim());
      return field ? {field, unit:parts[2].trim()} : null;
    };
  }

  function splitFieldLine(line) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 500) return null;
    if (/^[|｜]/.test(trimmed)) {
      const cells = trimmed.replace(/^[|｜]|[|｜]$/g, '').split(/[|｜]/);
      return cells.length === 2 ? cells : null;
    }
    const colon = trimmed.search(/[:：]/);
    return colon > 0 ? [trimmed.slice(0, colon), trimmed.slice(colon + 1)] : null;
  }

  function candidatesFrom(documents, fields, sourceType) {
    const lookup = lookupFor(fields), candidates = [];
    const seen = new Set(), perField = new Map();
    let usedNoteCharacters = 0;
    for (const document of documents) {
      const id = clean(document?.id), sourceName = clean(document?.title);
      const revision = document?.revision ?? document?.version;
      if (!id || !sourceName || !Number.isSafeInteger(revision) || revision < 1 || typeof document.content !== 'string') continue;
      if (sourceType === COMPANY && document.status !== 'published') continue;
      const lines = document.content.split(/\r\n|\n|\r/);
      if (sourceType === PERSONAL) {
        const available = Math.min(6000, 24000 - usedNoteCharacters);
        if (available <= 0) break;
        usedNoteCharacters += document.content.length;
        // The API slices at character limits, possibly in the middle of a value.
        if (document.content.length >= available) lines.pop();
      }
      for (const [index, line] of lines.entries()) {
        const parts = splitFieldLine(line);
        const label = parts && lookup(parts[0]);
        if (!label) continue;
        const value = stripBold(parts[1]);
        const code = label.field.code;
        if (!value || value.length > 250 || noValue.test(value) || (perField.get(code) || 0) >= 3) continue;
        const key = JSON.stringify([id, revision, code, value, label.unit]);
        if (seen.has(key)) continue;
        seen.add(key);
        perField.set(code, (perField.get(code) || 0) + 1);
        candidates.push({fieldCode:code, status:'candidate', candidateOnly:true, sourceType,
          reviewReason:'已定位知识库原文，仍需核对是否适用于本项目及当前口径。',
          documentId:id, sourceName, revision, line:index+1, location:'第 '+(index+1)+' 行',
          excerpt:line, value, unit:label.unit, sourceRef:clean(document.source_ref),
          effectiveDate:clean(document.effective_date), expiryDate:clean(document.expiry_date)});
      }
    }
    return candidates;
  }

  async function query({requirements, scope, currentScope, headers, request = globalThis.fetch, signal, sources} = {}) {
    const fields = fieldsFrom(requirements);
    const selected = [...new Set(Array.isArray(sources) ? sources : [PERSONAL, COMPANY])]
      .filter(source => Object.hasOwn(sourceSpecs, source));
    const captured = scope && {...scope};
    const current = () => {
      if (signal?.aborted || !validScope(captured) || typeof currentScope !== 'function') return false;
      try {
        const now = currentScope();
        return validScope(now) && now.legacy === captured.legacy && scopeKeys.every(key => now[key] === captured[key]);
      } catch { return false; }
    };
    const empty = status => ({candidates:[], outcomes:selected.map(source => ({source, status}))});
    if (!fields.length || !selected.length) return {candidates:[], outcomes:[]};
    if (!current()) return empty('stale');
    const authorization = new Headers(headers).get('authorization');
    if (!/^Bearer\s+\S+$/i.test(authorization || '')) return empty('unauthorized');

    // Keep the request within the existing note endpoint's 30-token and 1000-character caps.
    const personalTerms = [...new Set(fields.flatMap(field => [field.label, ...field.aliases]))].slice(0, 24);
    const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined;
    const requestSignal = signal && timeout && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal || timeout;
    async function lookup(source) {
      const spec = sourceSpecs[source];
      const body = source === PERSONAL ? {action:'context', scope:'all', question:personalTerms.join(' ').slice(0, 1000)} : {action:'publicList'};
      const response = await request(spec.path, {method:'POST', redirect:'error', credentials:'same-origin', cache:'no-store',
        headers:{'Content-Type':'application/json', Authorization:authorization}, body:JSON.stringify(body), signal:requestSignal});
      if (response.status === 401 || response.status === 403) return {outcome:{source, status:'unauthorized'}, candidates:[]};
      if (!response.ok) throw new Error('知识库读取失败');
      const data = await response.json();
      if (data?.ok !== true || !Array.isArray(data[spec.key]) || (source === PERSONAL && data.scope !== 'all')) throw new Error('知识库响应格式有误');
      const candidates = candidatesFrom(data[spec.key], fields, source);
      return {outcome:{source, status:'searched', coverageLimited:true, coverage:spec.coverage,
        documentsRead:data[spec.key].length, matches:candidates.length}, candidates};
    }

    const responses = await Promise.allSettled(selected.map(lookup));
    if (!current()) return empty('stale');
    // A late reply belongs to the initiating account, project and round only.
    return {candidates:responses.flatMap(result => result.status === 'fulfilled' ? result.value.candidates : []),
      outcomes:responses.map((result, index) => result.status === 'fulfilled' ? result.value.outcome :
        {source:selected[index], status:requestSignal?.aborted ? 'timeout' : 'failed'})};
  }

  return {query};
});
