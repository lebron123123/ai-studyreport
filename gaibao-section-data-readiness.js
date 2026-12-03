/* Read-only display projection. The published section standard and evidence rules remain authoritative. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./gaibao-section-data-use.js') : root.GaibaoSectionDataUse);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GaibaoSectionDataReadiness = api;
})(globalThis, function (use) {
  'use strict';
  const labels = Object.freeze({confirmed:'✅ 已确认有值',missing:'❌ 缺数据（已核对来源未找到）',candidate:'已找到 · 待确认',lead:'仅有线索',conflict:'有冲突',
    unknown:'尚未核对',not_applicable:'已确认不适用',method_not_selected:'本轮未选用',partial:'部分记录缺项',condition_pending:'待确认适用',supporting:'字段已齐，配套资料待核对'});
  const states = Object.keys(labels);
  function counts(items) {
    const result = Object.fromEntries(states.map(s => [s,0]));
    for (const item of items) result[item.status]++;
    return {...result,total:items.length};
  }
  function field(ctx,section,code,gaps=[]) {
    const current=use.fieldForSection(section,ctx.evidence,code);
    let status=use.statusAfterSourceRead(current.status,ctx,code), note='';
    const unresolved=ctx.evidence?.byCode?.[code]?.unresolved||[];
    if (status==='unknown' && unresolved.length) {
      const places=unresolved.slice(0,2).map(r=>r.source+' · '+r.location).join('、');
      note='原件中找到了对应位置，取值或口径仍需核对。'+places;
    }
    // Market evidence alone is not the frozen project rent used by finance/report generation.
    if (code==='T015.proposed_rent' && status==='confirmed' && !current.evidence.some(r=>r.kind==='finance' && r.status==='confirmed' && !r.conflict && !r.unitPending)) {
      status='candidate';note='已留存租金，但尚未与本轮财务测算确认对应。';
    }
    const missingRows=gaps.filter(g=>g.missing.includes(code));
    if (missingRows.length && ['confirmed','not_applicable'].includes(status)) status='partial';
    const financeFields=['T015.proposed_rent','T005.lettable_area','T005.planned_units','T025.investment'];
    const financeStatus=!financeFields.includes(code)?null:status==='unknown'?'unknown':current.evidence.some(r=>r.kind==='finance' && r.status==='confirmed' && !r.conflict && !r.unitPending)?'adopted':'not_adopted';
    const uploadMatches=current.evidence.filter(r=>r.status==='candidate' && !r.excerptIncomplete && !r.conflict &&
      !r.differsFromAdopted && !r.unitPending && r.sourceType==='project_upload').map(r=>r.uploadMatch);
    const uploadMatch=uploadMatches.includes('cell')?'cell':uploadMatches.includes('excerpt')?'excerpt':null;
    return {code,status,evidence:current.evidence,missingRows,note,financeStatus,review:current.review,
      uploadMatch,confirmationMethod:status==='confirmed'?current.confirmationMethod:null};
  }
  function build(standard,ctx) {
    ctx=use.reviewContext(standard,ctx);
    const conditionAssessments=ctx.conditionAssessments || {};
    const decision = item => typeof standard.conditionApplicable==='function' ? standard.conditionApplicable(item.conditionId,ctx.conditionDecisions || {}) : null;
    const sections=standard.sections.map(section=>{
      const conditions=section.conditional || [], conditionCodes=new Set(conditions.map(c=>c.code));
      const activeCodes=conditions.filter(c=>decision(c)===true).map(c=>c.code);
      const effective={...section,required:[...section.required,...activeCodes]};
      const gaps=use.verifiedRowGaps(effective,ctx,{allSections:true});
      const required=section.required.map(code=>field(ctx,section,code,gaps));
      const conditional=conditions.map(c=>{
        const value=field(ctx,section,c.code,gaps), applies=decision(c);
        const assessment=conditionAssessments[c.conditionId];
        const unselected=assessment?.confirmationMethod==='report_scope';
        return {...value,conditionId:c.conditionId,condition:c.condition,applicable:applies,dataStatus:value.status,
          conditionAssessment:assessment || null,...(unselected?{note:assessment.reason}:{}),
          status:unselected?'method_not_selected':value.status==='unknown'?'unknown':applies===false?'not_applicable':applies===true?value.status:'condition_pending'};
      });
      const optional=section.optional.filter(code=>!conditionCodes.has(code)).map(code=>field(ctx,section,code));
      const needed=[...required,...conditional];
      const status=['conflict','unknown','missing','partial','candidate','lead','condition_pending'].find(s=>needed.some(f=>f.status===s))
        || (section.supportingEvidence?.length?'supporting':needed.every(f=>f.status==='not_applicable')?'not_applicable'
          :needed.every(f=>['not_applicable','method_not_selected'].includes(f.status))?'method_not_selected':'confirmed');
      return {...section,requiredFields:required,conditionalFields:conditional,optionalFields:optional,counts:counts(needed),status,gaps};
    });
    const usage=new Map(), allGaps=new Map();
    for (const section of sections) {
      for (const [kind,values] of [['required',section.requiredFields],['conditional',section.conditionalFields],['optional',section.optionalFields]]) for (const item of values) {
        const code=item.code;
        if (!usage.has(code)) usage.set(code,[]);
        usage.get(code).push({id:section.id,title:section.title,chapter:section.chapter,kind,...(kind==='conditional'?{
          conditionId:item.conditionId,condition:item.condition,applicable:item.applicable,conditionAssessment:item.conditionAssessment}:{})});
      }
      for (const gap of section.gaps) for (const code of gap.missing) {
        if (!allGaps.has(code)) allGaps.set(code,new Map());
        allGaps.get(code).set(gap.recordKey,gap);
      }
    }
    const fields=(ctx.catalog?.fields || []).map(def=>{
      const links=usage.get(def.code)||[];
      const current=field(ctx,{},def.code,[...(allGaps.get(def.code)?.values() || [])]);
      const requirement=links.some(s=>s.kind==='required')?'required':links.some(s=>s.kind==='conditional')?'conditional':links.length?'optional':'supplementary';
      const conditional=links.filter(s=>s.kind==='conditional');
      const plan=conditional.find(s=>s.conditionAssessment?.confirmationMethod==='report_scope')?.conditionAssessment;
      if(requirement==='conditional' && plan && conditional.every(s=>s.applicable===false)) {
        return {...def,...current,sections:links,requirement,status:'method_not_selected',note:plan.reason};
      }
      if(requirement==='conditional' && current.status!=='unknown' && !conditional.some(s=>s.applicable===true)) {
        if (conditional.every(s=>s.applicable===false)) current.status='not_applicable';
        else if (current.status==='missing' || current.confirmationMethod==='automatic') current.status='condition_pending';
      }
      return {...def,...current,sections:links,requirement};
    });
    const chapters=[];
    for (const section of sections) {
      let chapter=chapters.find(c=>c.title===section.chapter);
      if (!chapter) {chapter={title:section.chapter,number:section.id.split('.')[0],sections:[]};chapters.push(chapter);}
      chapter.sections.push(section);
    }
    const totals=counts(fields);
    const automaticConfirmed=fields.filter(f=>f.status==='confirmed' && f.confirmationMethod==='automatic').length;
    const assessments=Object.values(conditionAssessments);
    const reviewCounts={previouslyConfirmed:totals.confirmed-automaticConfirmed,automaticConfirmed,pendingReview:totals.candidate,
      uploadLocated:fields.filter(f=>['candidate','lead'].includes(f.status) && f.uploadMatch).length,
      leadOnly:totals.lead,automaticApplicable:assessments.filter(a=>a.applicable===true).length,
      automaticNotApplicable:assessments.filter(a=>a.applicable===false && a.confirmationMethod!=='report_scope').length,
      methodsNotSelected:assessments.filter(a=>a.confirmationMethod==='report_scope').length,
      indicatorsNotSelected:totals.method_not_selected};
    return {fields,sections,chapters,counts:totals,requiredCount:fields.filter(f=>f.requirement==='required').length,
      conditionalCount:fields.filter(f=>f.requirement==='conditional').length,conditionAssessments,reviewCounts};
  }
  return Object.freeze({labels,counts,build});
});
