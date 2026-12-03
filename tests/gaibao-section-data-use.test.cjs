const test = require('node:test');
const assert = require('node:assert/strict');
const {estimateLines,buildPacket,formatPrompt,fieldForSection} = require('../gaibao-section-data-use.js');
const standard = require('../gaibao-section-data-standard.js');
function fixture() {
  const byCode = {};
  function add(code,value,unit='',rowKey='A',status='confirmed',kind='database') {
    const f = byCode[code] ||= {status,evidence:[]};
    f.evidence.push({value,unit,rowKey,recordKey:kind+rowKey,status,kind,source:'测试凭据',location:'第2行'});
  }
  function item(row,quantity,unit,price) {
    add('T025.item_name','安装'+row,'',row);
    add('T025.price_tax_basis','含税','',row);
    add('T025.quantity',quantity,'按工程量单位',row);
    add('T025.quantity_unit',unit,'',row);
    add('T025.unit_price',price,'元/工程量单位',row);
  }
  const evidence = {byCode};
  const ctx = {standardVersion:standard.version,evidence,catalog:{fields:[]},databaseStatus:'loaded',canEdit:true};
  return {add,item,evidence,ctx};
}
test('工程项按实际单位逐行计算，保留零，已填金额超出表格精度时标差异',()=>{
  const f=fixture(); f.item('A',240,'㎡',500); f.item('B',15,'套',350); f.item('C',0,'项',170);
  f.add('T025.investment',13,'万元','A');
  assert.deepEqual(estimateLines(f.evidence).map(l=>[l.item,l.amountWan,l.status]),[
    ['安装A',12,'mismatch'],['安装B',0.525,'calculated'],['安装C',0,'calculated']]);
});
test('不同明细不能拼数，单位不匹配、缺含税口径或混有未确认数字都不能核价',()=>{
  const f=fixture(); f.item('A',240,'㎡',500);
  f.evidence.byCode['T025.quantity_unit'].evidence[0].recordKey='databaseB';
  assert.ok(estimateLines(f.evidence).every(l=>l.status==='incomplete'));
  for (const edit of [
    f=>f.evidence.byCode['T025.unit_price'].evidence[0].unit='元/套',
    f=>f.evidence.byCode['T025.price_tax_basis'].evidence[0].status='candidate',
    f=>f.add('T025.quantity',500,'㎡','A','conflict'),
    f=>f.add('T025.investment','', '万元','A'),
  ]){ const g=fixture();g.item('A',240,'㎡',500);edit(g);assert.equal(estimateLines(g.evidence)[0].status,'incomplete'); }
});
test('本节写作只给确认值，候选和未采用项目租金不给数字，无关记录不进入请求',()=>{
  const f=fixture();f.add('T002.existing_gfa',123,'㎡');
  f.add('T005.planned_gfa',48322,'㎡','Z','candidate','material');
  f.add('T015.proposed_rent',88888,'元/㎡/月');
  f.add('T999.unrelated','private-other-topic');
  const section={id:'example',required:['T002.existing_gfa','T005.planned_gfa','T015.proposed_rent'],optional:[]};
  const prompt=formatPrompt(buildPacket(section,f.ctx));
  assert.match(prompt,/123/);assert.match(prompt,/candidate/);assert.doesNotMatch(prompt,/48322|88888|private-other-topic/);
});
test('材料或财务明细读取不全时只能标待核对，仍应保留已读凭据',()=>{
  const f=fixture();
  f.add('T040.standard_irr',12.26,'%','A','confirmed','legacy');
  f.add('T020.agreement_title','合作协议（草案）','','B','candidate','material');
  const section={id:'example',required:['T040.standard_irr','T020.agreement_title','T002.existing_gfa','T033.income_tax'],optional:[]};
  const states=packet=>Object.fromEntries(packet.required.map(row=>[row.code,[row.status,row.values.map(v=>v.value)]]));
  assert.deepEqual(states(buildPacket(section,{...f.ctx,evidence:{...f.evidence,materialCoverageLimited:true}})),{
    'T040.standard_irr':['confirmed',[12.26]],'T020.agreement_title':['candidate',[]],
    'T002.existing_gfa':['unknown',[]],'T033.income_tax':['unknown',[]]
  });
  assert.deepEqual(states(buildPacket(section,{...f.ctx,financeCoverageLimited:true}))['T002.existing_gfa'],['missing',[]]);
  assert.deepEqual(states(buildPacket(section,{...f.ctx,financeCoverageLimited:true}))['T033.income_tax'],['unknown',[]]);
  assert.deepEqual(states(buildPacket(section,{...f.ctx,databaseStatus:'unavailable'}))['T040.standard_irr'],['unknown',[]]);
});
test('经核对的年度测算利润可采用，立项请示未分年的利润仍保留为参考',()=>{
  const f = fixture(), code = 'T033.profit_total', periodCode = 'T033.period_label';
  const section = standard.sections.find(section => section.id === '9.2');
  for (const [year, amount] of [[2027, 45], [2028, 60]]) {
    const rowKey = 'finance-year-' + year;
    f.add(code, amount, '万元', rowKey, 'confirmed', 'legacy');
    f.add(periodCode, year, '年', rowKey, 'confirmed', 'legacy');
    for (const key of [code, periodCode]) Object.assign(f.evidence.byCode[key].evidence.at(-1), {
      source:'项目已确认财务测算',location:'测算快照 V2 · 复算核对一致 · ' + year + '年'
    });
  }
  f.add(code, 185, '万元', 'request-row', 'candidate', 'material');
  const reference = f.evidence.byCode[code].evidence.at(-1);
  Object.assign(reference,{source:'关于某项目合作立项的请示',excerpt:'项目内部收益率为 8%，利润总额 185 万元。'});
  const field = () => fieldForSection(section,f.evidence,code);
  const packet = () => buildPacket(section,f.ctx).required.find(row => row.code === code);
  assert.equal(field().status,'confirmed');
  assert.ok(field().evidence.includes(reference));
  assert.equal(reference.status,'candidate');
  assert.deepEqual(packet().values.map(row => row.value),[45,60]);

  reference.excerpt = '2027年利润总额 185 万元。';
  assert.equal(field().status,'candidate');
  assert.deepEqual(packet().values.map(row => row.value),[45,60]);
  reference.excerpt = '项目内部收益率为 8%，利润总额 185 万元。';
  reference.source = '关于某项目合作立项请示的批复';
  assert.equal(field().status,'candidate');
  reference.source = '关于某项目合作立项的请示';
  f.evidence.byCode[periodCode].evidence.pop();
  assert.equal(field().status,'candidate');
});
test('框架协议签章页可核对被草案引用的同一日期，实施协议仍须单独确认',()=>{
  const f=fixture(), code='T020.signed_date';
  const section=standard.sections.find(section=>section.id==='1.4');
  f.add(code,'2025-03-05','','draft','candidate','material');
  const [reference]=f.evidence.byCode[code].evidence;
  reference.scopeLabel='实施协议所引框架协议';
  f.add(code,'2025-03-05','','signed-framework','confirmed','legacy');
  const proof=f.evidence.byCode[code].evidence.at(-1);
  proof.scopeLabel='合作框架协议';
  const field=()=>fieldForSection(section,f.evidence,code);
  assert.equal(field().status,'confirmed');
  assert.ok(field().evidence.includes(reference));
  assert.equal(reference.status,'candidate');
  const packet=buildPacket(section,f.ctx);
  assert.equal(packet.optional.find(row=>row.code===code).status,'condition_pending');
  assert.deepEqual(packet.optional.find(row=>row.code===code).values,[]);
  proof.scopeLabel='实施协议';
  assert.equal(field().status,'candidate');
  proof.scopeLabel='合作框架协议';
  proof.value='2025-03-06';
  assert.equal(field().status,'candidate');
  proof.value='2025-03-05';
  proof.status='candidate';
  assert.equal(field().status,'candidate');
  proof.status='confirmed';
  reference.conflict=true;
  assert.equal(field().status,'conflict');
});
test('原件已经定位的待核对字段不会在生成数据包或房源记录中当成缺数',()=>{
  const f=fixture(), code='T002.existing_gfa';
  f.add('T002.asset_name','甲楼');
  const section={id:'1.3',required:['T002.asset_name',code,'T002.address'],optional:[]};
  const before=buildPacket(section,f.ctx);
  assert.deepEqual(before.incompleteRows[0].missing,[code,'T002.address']);
  f.evidence.byCode[code]={evidence:[],unresolved:[{source:'原件.pdf',location:'第3页'}]};
  const after=buildPacket(section,f.ctx);
  assert.equal(after.required.find(row=>row.code===code).status,'unknown');
  assert.deepEqual(after.incompleteRows[0].missing,['T002.address']);
  assert.equal(buildPacket(section,{...f.ctx,coverageLimited:true}).incompleteRows,undefined);
});
test('不同风险的同字段只准引用对应业务行',()=>{
  const f=fixture();for(const [k,category,detail] of [['a','市场风险','空置'],['b','政策风险','政策切换']]){
    f.add('T042.risk_category',category,'',k);f.add('T042.risk_item',detail,'',k);
  }
  const section=standard.sections.find(s=>s.id==='11.1');
  const packet=buildPacket(section,f.ctx);
  const items=packet.required.find(f=>f.code==='T042.risk_item');
  assert.deepEqual(items.values.map(v=>v.value),['空置']);
});

test('已复核的原件不再报待核，其他来源继续提示，单位不清的库值不送写作',()=>{
  const f=fixture(), code='T002.existing_gfa';
  const section={id:'example',required:[code],optional:[]};
  const field=()=>buildPacket(section,f.ctx).required[0];
  f.add(code,40,'㎡');f.add(code,40,'㎡','原件甲','candidate','material');
  f.evidence.byCode[code].evidence[1].reviewed=true;
  assert.equal(field().status,'confirmed');assert.deepEqual(field().values.map(v=>v.value),[40]);
  f.add(code,60,'㎡','原件乙','candidate','material');
  assert.equal(field().status,'candidate');assert.deepEqual(field().values.map(v=>v.value),[40]);
  f.evidence.byCode[code].evidence[0].unitPending=true;
  assert.equal(field().status,'candidate');assert.deepEqual(field().values,[]);
});

test('两处房源各缺不同字段时分别报缺，批准的总价和按工程量计价分别核对',()=>{
  const {incompleteRows}=require('../gaibao-section-data-use.js');
  const assets=standard.sections.find(s=>s.id==='1.3'), f=fixture();
  f.add('T002.asset_name','甲楼','','A');f.add('T002.asset_name','乙楼','','B');
  f.add('T002.existing_gfa',400,'㎡','A');f.add('T002.rights_holder','产权人','','B');
  const gaps=incompleteRows(assets,f.evidence);
  assert.ok(gaps.find(k=>k.label==='甲楼').missing.includes('T002.rights_holder'));
  assert.ok(gaps.find(k=>k.label==='乙楼').missing.includes('T002.existing_gfa'));
  const costs=standard.sections.find(s=>s.id==='8.1'), g=fixture();
  g.add('T025.item_name','检测费');g.add('T025.estimate_basis','总价包干：经复核的合同');
  g.add('T025.investment',6.8,'万元');g.add('T025.price_tax_basis','含税');
  assert.equal(estimateLines(g.evidence,costs)[0].status,'fixed_price');
  assert.equal(fieldForSection(costs,g.evidence,'T025.quantity').status,'not_applicable');
  assert.deepEqual(incompleteRows(costs,g.evidence),[]);
  g.item('B',200,'㎡',300);
  assert.equal(estimateLines(g.evidence,costs)[1].amountWan,6);
  const basis=g.evidence.byCode['T025.estimate_basis'].evidence[0];
  for (const excluded of ['未按总价包干','拟按总价包干','总价包干：待审批']) {
    basis.value=excluded;assert.equal(estimateLines(g.evidence,costs)[0].status,'incomplete');
  }
});

test('报告任务实际发送小节固定清单并记版本，资料变化拒绝接收旧结果，其他业态仍可用',async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const src=fs.readFileSync(path.resolve(__dirname,'../report.js'),'utf8');
  const start=src.indexOf('async function reportDurableSectionCall('),end=src.indexOf('async function reportRecoverInitialDeliveryTask',start);
  const f=fixture();f.add('T002.existing_gfa',7654,'㎡');f.ctx.scope={researchId:'caseA',runId:'r1',epoch:1};
  const section=standard.sections.find(s=>s.id==='1.3'), c={name:section.chapter}, s={t:section.title};
  let current=f.ctx, remote=null, afterSend=null, calls=0, request;
  const globals={currentProjectId:'caseA',projectWorkflow:{},rlProjectType:()=>'gaibao',rlBusinessScenario:()=>'housing_conversion',
    GaibaoSectionDataStandard:standard,GaibaoSectionDataUse:require('../gaibao-section-data-use.js'),
    GaibaoSectionDataUI:{prepare:async()=>{if(remote)current=remote;return current;},context:()=>current},saveDraft:()=>{},
    ReportOrchestrationClient:{generateSection:async(input,progress)=>{
      calls++;request=input;progress({id:'offline',status:'running'});afterSend?.();return {text:'[系统测试]模拟回执'};
    }}};
  globals.window=globals;
  const call=vm.runInNewContext(src.slice(start,end)+';reportDurableSectionCall',globals);
  assert.equal(await call(c,s,'系统','写作'), '[系统测试]模拟回执');
  assert.match(request.system,/固定小节取数标准/);assert.match(request.user,/7654/);
  assert.equal(s.executionTask.sectionData.version,standard.version);
  assert.equal(s.executionTask.sectionData.hash.length,64);
  afterSend=()=>{current={...current,evidence:{byCode:{}}};};
  await assert.rejects(call(c,{...s,executionTask:null},'系统','修订'),/本节采用的数据/);
  assert.equal(calls,2);
  current=f.ctx;
  afterSend=()=>{remote={...f.ctx,databaseVersion:2};};
  await assert.rejects(call(c,{...s,executionTask:null},'系统','另一设备修改'),/本节采用的数据/);
  assert.equal(calls,3,'只发出原请求，不自动重试');
  globals.rlBusinessScenario=()=>'commercial_renovation';
  await call(c,{t:s.t},'系统','写作');
  assert.equal(request.system,'系统');assert.equal(request.user,'写作');
});

test('条件确认改变必需清单，未确认保留待核；v1旧回执不强行升级',async()=>{
  const use=require('../gaibao-section-data-use.js'),f=fixture();
  const s=standard.sections.find(x=>x.conditional.some(c=>c.conditionId==='loans'));
  const code=s.conditional.find(c=>c.conditionId==='loans').code;
  assert.equal(buildPacket(s,f.ctx).conditions.find(c=>c.code===code).applicable,null);
  assert.ok(buildPacket(s,{...f.ctx,conditionDecisions:{loans:true}}).required.some(x=>x.code===code));
  assert.ok(!buildPacket(s,{...f.ctx,conditionDecisions:{loans:false}}).optional.some(x=>x.code===code));
  const legacy=standard.resolveVersion('gaibao-housing-data-v1');
  const packet=buildPacket(legacy.sections[0],{...f.ctx,standardVersion:legacy.version});
  assert.equal(Object.hasOwn(packet,'conditions'),false);
  const binding=await use.bind(legacy.sections[0],legacy,{prepare:async()=>f.ctx,context:()=>f.ctx});
  assert.equal(binding.receipt.version,legacy.version);
  assert.equal(binding.payload,JSON.stringify(packet));
  assert.match(binding.instructions,/不能自行视为不适用/);
});

test('新版写作输入带完整的第13行，回执核对原对象内变化，旧版保持原有输入',async()=>{
  const use=require('../gaibao-section-data-use.js'),f=fixture(),code='T002.existing_gfa';
  const section={id:'example',required:[code],optional:[]};
  f.ctx.scope={userId:7,researchId:'A',runId:'one',epoch:1};f.ctx.databaseVersion=1;
  for(let i=1;i<=13;i++)f.add(code,i,'㎡','row'+i);
  const last=f.evidence.byCode[code].evidence[12];
  last.location='原始位置'.repeat(30);
  const ui={prepare:async()=>f.ctx,context:()=>f.ctx};
  const binding=await use.bind(section,standard,ui),packet=JSON.parse(binding.payload);
  assert.equal(packet.required[0].values.length,13);assert.equal(packet.required[0].omitted,0);
  assert.equal(packet.required[0].values[12].location,last.location);
  const legacy=standard.resolveVersion('gaibao-housing-data-v1');
  const legacyField=buildPacket(section,{...f.ctx,standardVersion:legacy.version},legacy).required[0];
  assert.equal(legacyField.values.length,12);assert.equal(legacyField.omitted,1);
  binding.assertCurrent();
  last.value=999;
  assert.equal(use.buildPacket(section,f.ctx).required[0].values[12].value,999);
  assert.throws(binding.assertCurrent,/本节采用的数据/);
  const next=await use.bind(section,standard,ui);assert.notEqual(next.receipt.hash,binding.receipt.hash);
  f.ctx.databaseVersion=2;assert.throws(next.assertCurrent,/本节采用的数据/);
});

test('新版投资估算写作输入保留超过18项的工程明细',()=>{
  const f=fixture();
  for(let i=1;i<=19;i++)f.item('项目'+i,100,'㎡',200);
  const section=standard.sections.find(s=>s.id==='8.1');
  const packet=buildPacket(section,f.ctx);
  assert.equal(packet.estimateLines.length,19);
  assert.equal(packet.estimateOmitted,0);
  assert.ok(packet.estimateLines.some(line=>line.item==='安装项目19'));
});

test('清单关闭也在接收时重新读库，远端变化、权限或读取失败均不采用旧生成结果',async()=>{
  const use=require('../gaibao-section-data-use.js'),f=fixture();
  f.ctx.scope={userId:7,researchId:'A',runId:'one',epoch:1};f.ctx.databaseVersion=1;
  f.add('T002.existing_gfa',100,'㎡');
  const section={id:'example',required:['T002.existing_gfa'],optional:[]};
  let cached=f.ctx,remote=f.ctx,failure=null,reads=0;
  const ui={prepare:async({refresh})=>{assert.equal(refresh,true);reads++;if(failure)throw failure;cached=remote;return cached;},context:()=>cached};
  const binding=await use.bind(section,standard,ui);
  await binding.assertFresh();assert.equal(reads,2);
  remote={...f.ctx,databaseVersion:2};
  binding.assertCurrent(); // The closed tab has not seen the remote edit yet.
  await assert.rejects(binding.assertFresh(),/本节采用的数据/);
  remote=f.ctx;await binding.assertFresh();
  remote={...f.ctx,canEdit:false};
  await assert.rejects(binding.assertFresh(),/编辑权限已变化/);
  remote={...f.ctx,canEdit:undefined};
  await assert.rejects(binding.assertFresh(),/编辑权限已变化/);
  failure=new Error('研究读取权限已收回');
  await assert.rejects(binding.assertFresh(),/权限已收回/);
  failure=new Error('数据库暂时无法读取');
  await assert.rejects(binding.assertFresh(),/暂时无法读取/);
});
