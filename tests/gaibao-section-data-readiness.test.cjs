'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const standard=require('../gaibao-section-data-standard.js');
const readiness=require('../gaibao-section-data-readiness.js');
const use=require('../gaibao-section-data-use.js');
const evidence=require('../gaibao-section-data-evidence.js');
const applicability=require('../gaibao-auto-applicability.js');
let catalog;
test.before(async()=>{catalog=(await import('../functions/api/_feasibility-field-catalog.js')).FIELD_CATALOG;});
function context(byCode={},databaseStatus='loaded'){return {catalog,evidence:{byCode},databaseStatus};}
function scopedContext(byCode={}) {
  return { ...context(byCode), standardVersion:standard.version,
    scope:{userId:8,projectId:'project-a',formalProjectId:'project-a',researchId:'study',runId:'round',epoch:1},
    evidence:{byCode,databaseRead:{status:'loaded'}} };
}
function record(value,row='a',extra={}){return {value,rowKey:row,recordKey:row,kind:'database',status:'confirmed',source:'[系统测试]原件第1页',...extra};}
function cell(...evidence){return {evidence};}

test('337个完整目录和43小节使用同一标准；必需、补充、未单列和不适用分开',()=>{
  const model=readiness.build(standard,context({'T002.remaining_years':cell(record(null,'a',{status:'not_applicable'}))}));
  assert.equal(model.fields.length,337);assert.equal(model.sections.length,43);assert.equal(model.chapters.length,12);
  assert.equal(model.counts.total,337);assert.equal(Object.values(model.counts).slice(0,-1).reduce((a,b)=>a+b,0),337);
  assert.ok(model.requiredCount>0 && model.requiredCount<337);
  assert.ok(model.fields.some(f=>f.requirement==='optional'));
  assert.ok(model.fields.some(f=>f.requirement==='conditional'));
  assert.ok(model.fields.every(f=>f.sections.length>0));
  assert.equal(model.fields.find(f=>f.code==='T002.remaining_years').status,'not_applicable');
  for(const section of model.sections)assert.deepEqual(section.requiredFields.map(f=>f.code),standard.sections.find(s=>s.id===section.id).required);
});
test('没有研究轮次或数据库读取失败时仍显示完整目录，未读取不能冒充缺失或完成',()=>{
  for(const status of ['no_round','unavailable']){
    const model=readiness.build(standard,context({'T002.existing_gfa':cell(record(100))},status));
    assert.equal(model.counts.unknown,337);assert.equal(model.counts.confirmed,0);assert.equal(model.counts.missing,0);
  }
});

test('字段库属于别的项目或分页未完成，整份清单标未知而非337项缺失',()=>{
  const scope={userId:8,projectId:'project-a',formalProjectId:'project-a',researchId:'study',runId:'round',epoch:1};
  const db={...scope,values:[{code:'T002.existing_gfa',rowKey:'a',value:120,status:'confirmed',source:'[系统测试]原件',version:1}]};
  for(const patch of [{formalProjectId:'project-b'},{userId:9},{hasMore:true},{values:null}]){
    const found=evidence.collect({scope,catalog,database:{...db,...patch}});
    assert.equal(found.databaseRead.status,'rejected');assert.match(found.databaseRead.reason,/不一致|完整数据/);
    const model=readiness.build(standard,{catalog,evidence:found,databaseStatus:'loaded'});
    assert.equal(model.counts.unknown,337);assert.equal(model.counts.missing,0);assert.equal(model.counts.confirmed,0);
  }
});
test('零值可用，候选、冲突、单位待核对和未进入财务的定价不会变绿',()=>{
  const model=readiness.build(standard,context({
    'T002.existing_units':cell(record(0)),
    'T002.existing_gfa':cell(record(100),record(110,'a',{status:'candidate'})),
    'T002.asset_name':cell(record('房源甲','a',{conflict:true})),
    'T005.planned_units':cell(record(12,'b',{unitPending:true})),
    'T015.proposed_rent':cell(record(80))
  }));
  const state=code=>model.fields.find(f=>f.code===code).status;
  assert.equal(state('T002.existing_units'),'confirmed');assert.equal(state('T002.existing_gfa'),'candidate');
  assert.equal(state('T002.asset_name'),'conflict');assert.equal(state('T005.planned_units'),'candidate');
  assert.equal(state('T015.proposed_rent'),'candidate');
});
test('多个房源不能用甲的面积填乙的缺项；其他章节复合记录也逐条检查，生成原门禁不扩大',()=>{
  const policy=standard.sections.find(s=>s.required.filter(c=>c.startsWith('T003.')).length>1);
  assert.ok(policy);
  const codes=policy.required.filter(c=>c.startsWith('T003.'));
  const byCode=Object.fromEntries(codes.map(c=>[c,cell(record(c,'policy-a'))]));
  byCode[codes[0]].evidence.push(record('第二份政策','policy-b'));
  const model=readiness.build(standard,context(byCode)),section=model.sections.find(s=>s.id===policy.id);
  assert.equal(section.gaps.length,1);assert.equal(section.gaps[0].recordKey,'policy-b');
  assert.ok(section.requiredFields.some(f=>f.status==='partial'));
  assert.equal(model.fields.find(f=>f.code===codes[1]).status,'partial');
  if(!['1.3','3.6','8.1'].includes(policy.id))assert.deepEqual(use.incompleteRows(policy,{byCode}),[]);
});
test('小节行过滤不串用别的风险类别，固定总价豁免仍服从原标准',()=>{
  const section=standard.sections.find(s=>s.rowFilters?.length),filter=section.rowFilters[0];
  const code=section.required.find(c=>c.startsWith(filter.code.split('.')[0]+'.') && c!==filter.code);
  assert.ok(code);
  const data={[filter.code]:cell(record('不属于本节的类别','risk')),[code]:cell(record('其他类别的措施','risk'))};
  const model=readiness.build(standard,context(data));
  assert.equal(model.sections.find(s=>s.id===section.id).requiredFields.find(f=>f.code===code).status,'missing');
});

test('条件必需不按空值猜适用，未确认、明确适用和不适用三种分别展示',()=>{
  const spec={sections:[{id:'1.1',title:'贷款测算',chapter:'资金',required:[],optional:['T027.loan_amount'],
    conditional:[{code:'T027.loan_amount',conditionId:'loan',condition:'本项目有借款'}]}],conditionApplicable:(_id,decisions)=>typeof decisions.loan==='boolean'?decisions.loan:null};
  const make=(decisions,byCode={},databaseStatus='loaded')=>readiness.build(spec,{...context(byCode,databaseStatus),conditionDecisions:decisions});
  const unresolved=make({});assert.equal(unresolved.sections[0].status,'condition_pending');
  assert.equal(unresolved.sections[0].counts.condition_pending,1);assert.equal(unresolved.sections[0].counts.missing,0);
  const yes=make({loan:true});assert.equal(yes.sections[0].conditionalFields[0].status,'missing');
  const no=make({loan:false});assert.equal(no.sections[0].conditionalFields[0].status,'not_applicable');
  const hasValue=make({}, {'T027.loan_amount':cell(record(100))});
  assert.equal(hasValue.sections[0].conditionalFields[0].dataStatus,'confirmed');
  assert.equal(hasValue.sections[0].status,'condition_pending');
  assert.equal(make({loan:false},{},'unavailable').sections[0].status,'unknown');
});

test('本轮不选择一种方法有独立状态，与小节生成共用范围，有项目资料后恢复核对',()=>{
  const method='commute_time',code='T007.travel_minutes';
  const sec=standard.sections.find(section=>section.conditional.some(item=>item.conditionId===method && item.code===code));
  const reportMethodPlan={version:applicability.reportMethodPlanVersion,omitted:[method]};
  const ctx={...scopedContext(),reportMethodPlan};
  const make=context=>readiness.build(standard,context);
  const selected=make(ctx);
  const before=make(scopedContext());
  assert.equal(selected.reviewCounts.methodsNotSelected,1);
  assert.ok(selected.counts.method_not_selected>0);
  assert.equal(selected.counts.not_applicable,before.counts.not_applicable);
  assert.equal(selected.fields.find(field=>field.code===code).status,'method_not_selected');
  const packet=use.buildPacket(sec,ctx);
  assert.ok(packet.conditions.some(c=>c.code===code && c.applicable===false && c.confirmationMethod==='report_scope'));
  assert.ok(![...packet.required,...packet.optional].some(field=>field.code===code));
  assert.equal(make({...scopedContext({[code]:cell(record(23,'a',{status:'candidate',unit:'分钟'}))}),reportMethodPlan})
    .fields.find(field=>field.code===code).status,'candidate');
});

test('面积等已核实值与是否进入财务是两回事，未采用不把已有数据抹掉',()=>{
  const model=readiness.build(standard,context({'T005.lettable_area':cell(record(100))}));
  const field=model.fields.find(f=>f.code==='T005.lettable_area');assert.equal(field.status,'confirmed');assert.equal(field.financeStatus,'not_adopted');
  const adopted=readiness.build(standard,context({'T005.lettable_area':cell(record(100,'a',{kind:'finance'}))}));
  assert.equal(adopted.fields.find(f=>f.code==='T005.lettable_area').financeStatus,'adopted');
});

test('自动判断引用同轮已核资料，人工决定优先，不使用未确认值或不同版本资料',()=>{
  const row=(value,unit,extra={})=>record(value,'confirmed-calculation',{kind:'legacy',unit,location:'测算快照 V2',...extra});
  const byCode={
    'T027.loan_amount':cell(row(120,'万元')),
    'T029.rentRate':cell(row(2,'%')),
    'T029.rentSpan':cell(row(3,'年')),
    'T020.signed_date':cell(row('2026-04-30','',{status:'candidate',source:'协议草案'}))
  };
  const ctx=scopedContext(byCode),model=readiness.build(standard,ctx);
  assert.deepEqual(Object.keys(model.conditionAssessments),['loans','rent_escalation']);
  assert.deepEqual(model.conditionAssessments.loans.evidence,[{source:'[系统测试]原件第1页',location:'测算快照 V2'}]);
  assert.equal(model.sections.flatMap(s=>s.conditionalFields).find(f=>f.conditionId==='loans').applicable,true);
  const explicit=readiness.build(standard,{...ctx,conditionDecisions:{loans:false,rent_escalation:true}});
  assert.deepEqual(explicit.conditionAssessments,{});
  assert.equal(explicit.sections.flatMap(s=>s.conditionalFields).find(f=>f.conditionId==='loans').applicable,false);
  assert.deepEqual(readiness.build(standard,{...ctx,databaseStatus:'unavailable'}).conditionAssessments,{});
  assert.deepEqual(readiness.build(standard,scopedContext({...byCode,
    'T027.loan_amount':cell(row(0,'万元'),row(150,'万元',{status:'candidate'})),
    'T029.rentSpan':cell(row(3,'年',{location:'测算快照 V1'}))
  })).conditionAssessments,{});
});

test('不同类别的已核实证据直接判适用并引用各自原件',()=>{
  const row=(value,unit,rowKey,source)=>record(value,rowKey,{unit,source,location:`字段库 ${rowKey} · V1`});
  const byCode={
    'T036.equity_received':cell(row(200,'万元','funding','资金到位明细')),
    'T018.unitCost':cell(row(86,'元/套/月','expense','运营方案')),
    'T018.management_fee_rate':cell(row(2,'%','expense','运营方案')),
    'T009.sample_count':cell(row(42,'份或人','survey','核实后的调查台账')),
    'T020.agreement_status':cell(row('双方已签署','','agreement','合作协议签署页')),
    'T022.fixed_price':cell(row(35,'元/m2/月','payment','合作协议付款条款')),
    'T022.share_rate':cell(row(20,'%','payment','合作协议付款条款')),
    'T024.renewal_term':cell(row(5,'年','renewal','合作协议续期条款')),
    'T004.report_title':cell(row('房屋结构鉴定报告','','inspection','房屋结构鉴定原件')),
    'T004.report_date':cell(row('2026-04-30','','inspection','房屋结构鉴定原件')),
    'T025.amort_years':cell(row(10,'年','investment','投资估算审批稿')),
    'T033.loss_offset':cell(row(12,'万元','tax','本轮核定税费明细'))
  };
  const model=readiness.build(standard,scopedContext(byCode));
  assert.deepEqual(Object.keys(model.conditionAssessments).sort(),[
    'agreement_signed','amortization','contract_payments','customer_sample','equity_funding','loss_carryforward',
    'operation_per_unit','operation_revenue_rate','owner_fixed_rent','profit_share','renewal','technical_report']);
  assert.deepEqual(model.conditionAssessments.contract_payments.evidence,[{source:'合作协议付款条款',location:'字段库 payment · V1'}]);
  assert.deepEqual(model.conditionAssessments.technical_report.evidence,[{source:'房屋结构鉴定原件',location:'字段库 inspection · V1'}]);
  assert.equal(model.sections.flatMap(s=>s.conditionalFields).find(f=>f.conditionId==='agreement_signed').applicable,true);
  const decided=readiness.build(standard,{...scopedContext(byCode),conditionDecisions:{agreement_signed:false}});
  assert.equal(decided.conditionAssessments.agreement_signed,undefined);
});

test('排除草案、公开网页、未定位证据、不相关的检测报告记录和不合规数值',()=>{
  const row=(value,unit,extra={})=>record(value,'a',{unit,location:'字段库 a · V1',...extra});
  const byCode={
    'T020.agreement_status':cell(row('已签署','',{source:'合同草案'}),row('已生效','',{rowKey:'b',recordKey:'b'})),
    'T022.fixed_price':cell(row(10,'元/m2/月',{source:'合同草案'})),
    'T022.share_rate':cell(row(102,'%')),
    'T018.unitCost':cell(row(25,'元/套/月',{sourceType:'web_research'})),
    'T018.management_fee_rate':cell(row(5,'%',{location:'   '})),
    'T009.sample_count':cell(row(3.5,'份或人')),
    'T024.renewal_term':cell(row(0,'年')),
    'T004.report_title':cell(row('房屋结构鉴定报告','')),
    'T004.report_date':cell(row('2026-04-30','',{rowKey:'b',recordKey:'b'}))
  };
  assert.deepEqual(readiness.build(standard,scopedContext(byCode)).conditionAssessments,{});
});

test('清单和写作资料使用同一证据分级，只引用本项目通过规则的原文', () => {
  const code = 'T008.residents';
  const original = 'https://tjj.sz.gov.cn/gkmlpt/content/12/12803/post_12803919.html';
  const confirmedSource = record(18248500, 'city-2025', {
    code, unit:'人', status:'candidate', kind:'web', sourceType:'web_research', sourceChecked:true,
    source:'深圳市2025年国民经济和社会发展统计公报', publisher:'深圳市统计局',
    location:'深圳市统计局 · 2026-05-25', url:original, publishedAt:'2026-05-25',
    period:'2025年', scopeText:'深圳市', scopeLabel:'区域公开资料 · 深圳市', granularity:'regional',
    excerpt:'2025年末常住人口1824.85万人。'
  });
  const section = standard.sections.find(item => item.required.includes(code) || item.optional.includes(code));
  assert.ok(section);
  const compare = (row, region) => {
    const ctx = {...scopedContext({[code]:cell(row)}), region};
    const model = readiness.build(standard,ctx);
    const packet = use.buildPacket(section,ctx,standard);
    const field = model.fields.find(item => item.code === code);
    const facts = [...packet.required,...packet.optional].find(item => item.code === code)?.values || [];
    return {field,facts};
  };
  const accepted = compare(confirmedSource,['广东省深圳市罗湖区']);
  assert.equal(accepted.field.status,'confirmed');
  assert.equal(accepted.field.confirmationMethod,'automatic');
  assert.ok(accepted.field.review.score >= 90);
  assert.equal(accepted.facts.length,1);
  assert.equal(accepted.facts[0].value,18248500);
  assert.equal(accepted.facts[0].url,original);
  assert.equal(accepted.facts[0].confirmationMethod,'automatic');

  const incorrectRegion = compare(confirmedSource,['广东省广州市天河区']);
  assert.equal(incorrectRegion.field.status,'candidate');
  assert.ok(incorrectRegion.field.review.score >= 60 && incorrectRegion.field.review.score < 90);
  assert.deepEqual(incorrectRegion.facts,[]);

  const lead = compare({code,value:18248500,status:'candidate',kind:'web'},['广东省深圳市罗湖区']);
  assert.equal(lead.field.status,'lead');
  assert.ok(lead.field.review.score < 60);
  assert.deepEqual(lead.facts,[]);
  assert.equal(confirmedSource.status,'candidate');
});

test('批量核对直接采用同项目精确基础数据，历史材料和草案只标出可定位原文', () => {
  const scope=scopedContext().scope;
  const projectName='测试城区存量房屋改造建设项目';
  const title=projectName+'项目基本信息.docx';
  const complete={status:'complete',reasonCodes:[]};
  const material={fileName:title,sourceType:'project_upload',readCoverage:complete,
    content:'项目简称：城区改造。\n本项目合计：改造前总建筑面积：1,530.5平方米。'};
  const draft={...material,fileName:projectName+'实施协议（草案）.docx',content:'首期合作期限：12年。'};
  const build=(materials)=>{
    const found=evidence.collect({scope,catalog,database:{...scope,values:[]},materials,standardVersion:standard.version});
    const ctx={...scopedContext(),evidence:found,projectName};
    const model=readiness.build(standard,ctx);
    return {model,ctx,fields:new Map(model.fields.map(field=>[field.code,field]))};
  };
  const run=build([material,draft]);
  for (const [code,value] of [['T001.short_name','城区改造'],['T002.existing_gfa',1530.5]]) {
    const field=run.fields.get(code);
    assert.equal(field.status,'confirmed',code);
    assert.equal(field.confirmationMethod,'automatic',code);
    const packet=use.buildPacket(standard.sections.find(s=>s.id==='1.3'),run.ctx,standard);
    const facts=[...packet.required,...packet.optional].find(f=>f.code===code).values;
    assert.equal(facts[0].value,value);
    assert.equal(facts[0].confirmationMethod,'automatic');
  }
  assert.equal(run.model.reviewCounts.automaticConfirmed,2);
  assert.equal(run.model.reviewCounts.uploadLocated,1);
  assert.equal(run.fields.get('T020.first_term').status,'candidate');
  assert.equal(run.fields.get('T020.first_term').uploadMatch,'excerpt');
  for (const variant of [{readCoverage:undefined},{readCoverage:{status:'partial',reasonCodes:['file_read_failed']}},
    {fileName:projectName+'另一个项目基本信息.docx'},{fileName:projectName+'拟纳入房源台账.docx'},{sourceType:undefined}]) {
    assert.equal(build([{...material,...variant}]).fields.get('T001.short_name').status,'candidate',JSON.stringify(variant));
  }
  const conflict=build([material,{...material,content:'项目简称：另一名称。'}]);
  assert.equal(conflict.fields.get('T001.short_name').status,'conflict');
  assert.equal(conflict.model.reviewCounts.automaticConfirmed,1);
});
