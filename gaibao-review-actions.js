/* Group the indicator checklist by the next review action. This projection does not adopt evidence. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoReviewActions = api;
})(globalThis, function () {
  'use strict';

  const pendingStates = new Set(['candidate', 'lead', 'conflict', 'partial']);
  const contractCode = /^T02[0-4]\./;
  const draftTitle = /(?:合作|实施|框架).*协议.*(?:草案|征求意见稿|送审稿)/;
  const frameworkRef = row => String(row.scopeLabel || '').startsWith('实施协议所引框架协议');
  const proposalRef = row => String(row.scopeLabel || '').startsWith('项目立项请示');
  const pendingRow = row => row.conflict || row.unitPending || row.status === 'conflict' ||
    row.status === 'candidate' && !row.reviewed && !row.corroborated;
  const stages = Object.freeze({
    source: '先找资料',
    owner: '请业务或财务补口径',
    compare: '按现有出处核对'
  });

  function materialId(recordKey) {
    if (typeof recordKey !== 'string' || !recordKey.startsWith('["material",')) return '';
    try {
      const key = JSON.parse(recordKey);
      return typeof key[1] === 'string' ? key[1] : '';
    } catch {
      return '';
    }
  }

  function buildActions(fields, materialReview = []) {
    const byId = new Map();
    const byTitle = new Map();
    for (const material of materialReview || []) {
      if (!material?.title) continue;
      if (material.id) byId.set(material.id, material);
      const namesakes = byTitle.get(material.title) || [];
      namesakes.push(material);
      byTitle.set(material.title, namesakes);
    }
    const groups = new Map();
    const assigned = new Set();
    for (const field of fields || []) {
      if (!field?.code || !pendingStates.has(field.status) || assigned.has(field.code)) continue;
      const rows = (field.evidence || []).filter(pendingRow);
      const refs = rows.map(row => {
        const isMaterial = row.kind === 'material' && row.sourceType !== 'web_research' && !row.url;
        const id = isMaterial && materialId(row.recordKey);
        const namesakes = byTitle.get(row.source);
        const material = isMaterial && (byId.get(id) || (!id && namesakes?.length === 1 ? namesakes[0] : null));
        const title = material?.title || row.source || '';
        const sourceKey = material?.id || id || (namesakes?.length > 1 ? '' : title);
        const key = isMaterial && sourceKey ? JSON.stringify(['material', sourceKey]) :
          row.url ? JSON.stringify(['web', row.url]) : '';
        return {row, isMaterial, key, title, material};
      });
      const action = reviewAction(field, refs);
      if (!groups.has(action.key)) groups.set(action.key, {...action, codes:[], requiredCount:0});
      const group = groups.get(action.key);
      group.sourceTitles = [...new Set([...group.sourceTitles, ...action.sourceTitles])];
      group.codes.push(field.code);
      if (field.requirement === 'required' || field.sections?.some(section => section.kind === 'conditional' && section.applicable === true)) {
        group.requiredCount++;
      }
      assigned.add(field.code);
    }
    return [...groups.values()].sort((a, b) =>
      b.requiredCount - a.requiredCount || b.codes.length - a.codes.length || a.key.localeCompare(b.key));
  }

  function reviewAction(field, refs) {
    const sourceTitles = [...new Set(refs.map(ref => ref.title).filter(Boolean))];
    const action = (key, kind, label, instruction, stage = 'compare') => ({key, kind, label, instruction, stage, sourceTitles});

    if (field.status === 'partial') return action('partial', 'partial', '补齐尚缺的明细记录',
      '展开指标查看具体缺在哪一处房源、样本或费用行，按缺项补齐。', 'source');

    if (contractCode.test(field.code) && refs.length && refs.every(ref => ref.isMaterial)) {
      if (refs.every(ref => frameworkRef(ref.row))) return action('contract-framework', 'framework', '找签署的合作框架协议',
        '现有摘录来自其他材料对框架协议的引用。请项目负责人补签署版，核对签署日期和主体。', 'source');
      if (refs.every(ref => frameworkRef(ref.row) || proposalRef(ref.row) ||
        String(ref.row.scopeLabel || '').startsWith('合作协议草案') || draftTitle.test(ref.title))) {
        return action('contract-forthcoming', 'agreement', '找已签署的实施合作协议',
          '请项目负责人补签署版。按签署版集中核对条款、版本及生效条件。', 'source');
      }
    }

    if (field.status === 'lead') return action('lead', 'lead', '补齐线索的原文和调查口径',
      '取得网页原文或调查记录后，核对时间、范围和单位。', 'source');

    const keys = [...new Set(refs.map(ref => ref.key).filter(Boolean))].sort();
    if (keys.length && refs.every(ref => ref.key)) {
      if (keys.length > 1) return action(JSON.stringify(['comparison', ...keys]), 'multiple_documents', '对照这些出处和版本',
        '把同一房源、日期和口径的值放在一起比较，逐项处理真实差异，已有确认保留。');
      if (refs[0].material?.readStatus === 'limited' || refs[0].material?.readStatus === 'unreadable') {
        return action(JSON.stringify(['unread', keys[0]]), 'document', '补读并核对这份原件',
          '先补读未识别或被截断的部分，再按指标查看原文位置、项目范围和口径。', 'source');
      }
      if (refs[0].isMaterial) return action(keys[0], 'document', '按同一份原件集中核对',
        '核对材料版本后，按指标查看原文位置、适用范围和单位，逐项确认实际取值。');
      return action(keys[0], 'web', '按同一网页集中核对',
        '打开原文核对数据所属时间、区域和统计口径，再采用各指标的对应值。');
    }

    if (field.status === 'conflict') return action('different_values', 'review', '核对存在差异的取值',
      '查看指标中的各条证据，区分不同房源、日期和口径，再处理仍无法解释的差异。');
    if (refs.length && refs.every(ref => ref.row.kind === 'legacy' && ref.title === '项目保存的高德地图记录')) {
      return action('legacy_map', 'map', '补齐项目地图的核对记录',
        '请调查人员按房源集中补调查日期和测距口径。', 'owner');
    }
    if (refs.length && refs.every(ref => ref.row.kind === 'legacy' && ref.title === '项目已确认财务测算')) {
      return action('legacy_finance', 'finance', '核对当前财务测算的使用口径',
        '请财务一次核对投资支出范围、现金流类型和融资影响。', 'owner');
    }
    if (field.financeStatus === 'not_adopted' && !refs.length) return action('finance', 'finance', '与本轮财务测算对应',
      '核对项目采用的本轮测算和相应参数，参考资料中的数值仍可对照。', 'owner');
    return action('other_review', 'review', '核对其余数据依据',
      '展开指标查看各自的来源、单位和适用范围；按需要补正式原件、调查记录或测算明细。');
  }

  return Object.freeze({buildActions,stages});
});
