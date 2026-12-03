const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const standard=require('../gaibao-section-data-standard.js');
const use=require('../gaibao-section-data-use.js');
const evidence=require('../gaibao-section-data-evidence.js');
const sources=require('../gaibao-section-data-sources.js');
const scope={userId:'user-a',projectId:'project-a',researchId:'research-a',runId:'run-a',epoch:1};
const script=fs.readFileSync(path.join(__dirname,'../gaibao-section-data-sources.js'),'utf8');
let catalog;
before(async()=>{({FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js'));});
const json=value=>JSON.parse(JSON.stringify(value));
const section=id=>standard.sections.find(s=>s.id===id);
const context=(extra={})=>({catalog,databaseStatus:'loaded',evidence:{byCode:{},databaseRead:{status:'loaded'}},conditionDecisions:{},...extra});
const cell=(code,rowKey,value,status='confirmed')=>({code,rowKey,recordKey:code.split('.')[0]+':'+rowKey,value,status,kind:'database',source:'已核实原件'});
function indexed(cells){
  const byCode={};
  for(const item of cells)(byCode[item.code]||={status:'confirmed',evidence:[]}).evidence.push(item);
  return {byCode,databaseRead:{status:'loaded'}};
}
function browser(archive){
  const sandbox={URL,GaibaoSectionDataStandard:standard,GaibaoSectionDataUse:use,WebResearch:{fieldEvidence:()=>archive}};
  vm.runInNewContext(script,sandbox,{filename:'gaibao-section-data-sources.js'});
  return sandbox.GaibaoSectionDataSources;
}
function webRow(extra={}){
  const s=section('3.6');
  return {id:'quote-1',chapter:s.chapter,section:s.title,title:'公开挂牌报价',url:'https://example.org/listing/123?year=2026&unit=m2%2Fmonth',
    status:'pending',content_text:'竞品月租金单价：45元/㎡/月。',...extra};
}

test('fixed source inventory covers all 337 fields in the 43 published sections, including explicitly inapplicable conditions',()=>{
  const before=JSON.stringify(standard.sections);
  const decisions=Object.fromEntries(Object.keys(standard.conditions).map(id=>[id,false]));
  const inv=sources.inventory(context({conditionDecisions:decisions}),standard,'深圳市');
  assert.equal(inv.fieldCount,337);
  assert.equal(new Set(inv.items.map(item=>item.code)).size,337);
  assert.equal(new Set(inv.items.map(item=>item.dataRequirement.requirementId.split(':').at(-2))).size,43);
  assert.deepEqual(new Set(inv.items.map(item=>item.code)),new Set(catalog.fields.map(f=>f.code)));
  assert.deepEqual(inv.unmappedFields,[]);
  assert.equal(inv.summary.pendingConditions,0);
  assert.equal(inv.chapters.length,12);
  for(const item of inv.items){
    const policy=standard.sourcePolicy(item.code),req=item.dataRequirement;
    assert.equal(req.fields[0].key,item.code);
    assert.equal(req.onlineCanReplaceProjectFact,false);
    assert.equal(req.confirmationRequired,true);
    assert.equal(req.webAllowed,(!Object.hasOwn(item,'applicable')||item.applicable===true)&&(policy.sources.includes('public')||policy.webLeadAllowed));
    assert.ok(req.evidenceGoal.includes(policy.method));
    if(item.applicable===false){assert.equal(item.status,'not_applicable');assert.equal(item.ready,true);assert.deepEqual(item.missing,[]);}
  }
  assert.equal(JSON.stringify(standard.sections),before,'planning must not mutate published rules');
});

test('market priority limits batch searches to seven allowed indicators without changing the overall batch',()=>{
  const ctx=context();
  const readiness={fields:catalog.fields.map(field=>({code:field.code,status:'missing'}))};
  const all=sources.batchPlan(ctx,standard,readiness,'深圳市福田区');
  const priority=sources.batchPlan(ctx,standard,readiness,'深圳市福田区',{marketPriority:true});
  assert.equal(new Set(sources.marketPriorityCodes).size,17);
  assert.deepEqual(new Set(priority.items.map(item=>item.code)),new Set([
    'T012.observed_date','T014.rent_region','T014.housing_form','T014.stat_period',
    'T014.market_rent','T014.statistic_kind','T014.sample_basis'
  ]));
  assert.equal(priority.publicCount,6);
  assert.equal(priority.listingCount,1);
  assert.ok(all.items.length>priority.items.length);
});

test('batch plans one query for each field, public area and period',()=>{
  const citySites=[
    {confirmed:true,location:'114.04,22.52',district:'广东省深圳市福田区福保街道',address:'福强路123号',candidateName:'公开花园',name:'内部资产名'},
    {confirmed:true,location:'114.12,22.55',district:'深圳市罗湖区',address:'深圳市罗湖区清水河街道清水河一路15号',candidateName:'公开家园',projectName:'内部项目'},
    {confirmed:true,location:'114.11,22.55',district:'深圳市罗湖区笋岗街道',candidateName:'私有花园',name:'私有花园'},
    {confirmed:true,skipped:true,location:'114.11,22.58',district:'深圳市南山区南山街道',candidateName:'不得检索花园'},
    {confirmed:true,locationMatch:'conflict',location:'114.11,22.59',district:'深圳市龙岗区布吉街道',candidateName:'冲突花园'},
    {confirmed:true,location:'211.04,22.52',district:'深圳市宝安区西乡街道',candidateName:'无效花园'},
    {confirmed:false,location:'114.04,22.50',district:'深圳市盐田区盐田街道',candidateName:'未确认花园'},
  ];
  const ctx=context({mapSites:citySites,conditionDecisions:{housing_targets:true}});
  const codes=['T008.gdp_growth','T008.housing_target','T010.total_units','T012.monthly_unit','T014.market_rent','T014.annual_change','T014.total_change','T012.occupancy_rate'];
  const readiness={fields:codes.map(code=>({code,status:'missing'}))};
  const batch=sources.batchPlan(ctx,standard,readiness,'深圳市龙华区私用路98号',{statisticsYear:'2025年',marketPeriod:'2026-10'});
  const all=code=>[...new Map(batch.items.filter(item=>item.code===code)
    .map(({dataRequirement:req})=>[req.searchTargetKey,req])).values()];
  const get=code=>all(code)[0];
  assert.equal(batch.publicCount,12);
  assert.equal(batch.listingCount,3);
  assert.equal(batch.publicFieldCount,6);
  assert.equal(batch.listingFieldCount,1);
  const gdp=get('T008.gdp_growth');
  assert.deepEqual(all('T008.gdp_growth').map(req=>req.geoScope),[
    {level:'district',value:'深圳市福田区'},{level:'district',value:'深圳市罗湖区'}
  ]);
  assert.match(gdp.query,/2025年.*福田区.*统计局.*可比价增速/);
  assert.doesNotMatch(gdp.query,/罗湖区/);
  assert.deepEqual(gdp.timeScope,{kind:'statistics_year',period:'2025年'});
  assert.equal(get('T008.housing_target').geoScope.value,'深圳市');
  assert.match(get('T008.housing_target').query,/住建部门.*筹集目标.*不用实际供应量代替/);
  assert.deepEqual(all('T010.total_units').map(req=>req.geoScope.value),[
    '深圳市福田区福保街道','深圳市罗湖区清水河街道','深圳市罗湖区笋岗街道'
  ]);
  assert.match(get('T010.total_units').query,/福保街道.*配租公告.*供应状态/);
  const listing=get('T012.monthly_unit');
  assert.equal(listing.geoScope.level,'property');
  assert.match(listing.query,/福保街道.*公开花园.*2026年10月.*公开挂牌报价.*实际报价日期 非成交/);
  assert.match(all('T012.monthly_unit')[1].query,/清水河街道.*公开家园.*2026年10月/);
  assert.equal(all('T012.monthly_unit')[2].geoScope.level,'street');
  assert.equal(listing.confirmationRequired,true);
  assert.equal(listing.webEvidenceKind,'public_listing_lead');
  assert.equal(get('T012.occupancy_rate'),undefined);
  assert.match(get('T014.annual_change').query,/2026年10月.*上年同月同比/);
  assert.match(get('T014.total_change').query,/两个统计时点 同范围同口径租金变化/);
  assert.match(get('T014.market_rent').query,/福田区.*2026年10月.*元\/平方米\/月/);
  assert.equal(all('T014.market_rent').length,2);
  for(const item of batch.items){
    assert.doesNotMatch(item.dataRequirement.query,/内部|私有|私用路|龙华区|南山区|龙岗区|宝安区|盐田区|123号|15号/);
    assert.ok(item.dataRequirement.query.length<=180);
    assert.equal(item.dataRequirement.budget.maxQueries,1);
    assert.equal(item.dataRequirement.decision.reuseKey,item.dataRequirement.searchTargetKey);
  }
  assert.deepEqual(sources.confirmedProjectRegions({analysisSites:citySites}),['广东省深圳市福田区','深圳市罗湖区']);
});

test('a partial field searches the verified area of its outstanding row, without inheriting an archived date',()=>{
  const code='T014.market_rent';
  const mapSites=['福田区','罗湖区'].map((district,index)=>({
    confirmed:true,location:`114.${index+1},22.52`,district:'深圳市'+district
  }));
  const recordKey='T014:missing-rent';
  const known={...cell('T014.rent_region','missing-rent','深圳市罗湖区'),recordKey,scopeLabel:'深圳市罗湖区'};
  const historic={...cell('T014.stat_period','missing-rent','2020年1月'),recordKey,scopeLabel:'深圳市南山区'};
  const ctx=context({mapSites,evidence:indexed([known,historic])});
  const readiness={fields:[{code,status:'partial',missingRows:[{recordKey}]}]};
  const batch=sources.batchPlan(ctx,standard,readiness);
  assert.equal(batch.publicCount,1);
  assert.equal(batch.items[0].dataRequirement.geoScope.value,'深圳市罗湖区');
  assert.equal(batch.items[0].dataRequirement.timeScope.period,'最近已公开月份');
  assert.doesNotMatch(batch.items[0].dataRequirement.query,/福田区|南山区|2020/);
});

test('batch accepts an administrative fallback and ignores private addresses and malformed time periods',()=>{
  const readiness={fields:['T008.gdp_growth','T012.observed_date','T014.stat_period'].map(code=>({code,status:'missing'}))};
  const ctx=context();
  const batch=sources.batchPlan(ctx,standard,readiness,'广东省深圳市福田区福保街道福强路123号私用大厦',{statisticsYear:'2026-11',marketPeriod:'2026-13'});
  const get=code=>batch.items.find(item=>item.code===code).dataRequirement;
  assert.equal(get('T008.gdp_growth').timeScope.period,'最新正式统计年度');
  assert.equal(get('T012.observed_date').geoScope.value,'深圳市福田区福保街道');
  assert.equal(get('T014.stat_period').geoScope.value,'深圳市福田区');
  assert.equal(get('T014.stat_period').timeScope.period,'最近已公开月份');
  for(const item of batch.items)assert.doesNotMatch(item.dataRequirement.query,/福强路|私用大厦|123号|2026-13|2026-11/);
});

test('without a known project area, only fields with a national fallback get a public query',()=>{
  const codes=['T003.policy_basis','T031.tax_basis','T008.gdp_growth','T012.observed_date','T014.stat_period'];
  const readiness={fields:codes.map(code=>({code,status:'missing'}))};
  const batch=sources.batchPlan(context(),standard,readiness,'私用大厦');
  assert.deepEqual([...new Set(batch.items.map(item=>item.code))],codes.slice(0,2));
  assert.equal(batch.publicCount,2);
  for(const item of batch.items){
    const requirement=item.dataRequirement;
    assert.deepEqual(requirement.geoScope,{level:'country',value:'中国'});
    assert.match(requirement.query,/^中国 /);
    assert.doesNotMatch(requirement.query,/私用大厦/);
  }
});

test('only verified administrative street changes resident-population scope in an annual batch',()=>{
  const codes=['T008.residents','T008.gdp_growth','T014.market_rent'];
  const readiness={fields:codes.map(code=>({code,status:'missing'}))};
  const address='深圳市龙岗区布吉街道测试路99号';
  const site={confirmed:true,location:'114.123,22.604',district:'深圳市龙岗区布吉街道',address};
  const getPlan=site=>sources.batchPlan(context({mapSites:[site]}),standard,readiness,address,{statisticsYear:'2024',marketPeriod:'2026-10'});
  const requirements=plan=>Object.fromEntries(plan.items.map(({code,dataRequirement})=>[code,dataRequirement]));
  const batch=getPlan(site), verified=requirements(batch);
  assert.equal(batch.publicCount,3);
  assert.deepEqual(verified['T008.residents'].geoScope,{level:'street',value:'深圳市龙岗区布吉街道'});
  assert.match(verified['T008.residents'].query,/2024年.*布吉街道.*分街道常住人口表/);
  for(const code of codes.slice(1))assert.deepEqual(verified[code].geoScope,{level:'district',value:'深圳市龙岗区'});
  for(const req of Object.values(verified)){
    assert.doesNotMatch(req.query,/测试路|99号/);
    assert.equal(req.budget.maxQueries,1);
  }
  const unverified=requirements(getPlan({...site,confirmed:false}));
  assert.deepEqual(unverified['T008.residents'].geoScope,{level:'district',value:'深圳市龙岗区'});
  assert.doesNotMatch(unverified['T008.residents'].query,/布吉街道|测试路|99号/);
});

test('project records, actual occupancy, survey-only and calculated facts never gain a web route from a section public source',()=>{
  const inv=sources.inventory(context(),standard);
  for(const code of ['T002.title_basis','T002.existing_gfa','T020.signed_date','T027.loan_rate','T009.rental_preferences',
    'T012.occupancy_rate','T012.occupancy_basis','T015.proposed_rent','T017.compare_rent',
    'T003.check_result','T025.investment','T025.payment_month','T031.tax_relief','T042.risk_owner']){
    const rows=inv.items.filter(item=>item.code===code);
    assert.ok(rows.length,code);
    for(const row of rows){
      assert.equal(row.dataRequirement.webAllowed,false,code);
      assert.equal(row.sourceKinds.includes('web_search'),false,code);
      assert.equal(row.ready,false,code);
    }
  }
  const publicRow=inv.items.find(item=>item.code==='T003.policy_basis');
  assert.equal(publicRow.dataRequirement.webAllowed,true);
  assert.ok(publicRow.missing.includes('web_search'));
});

test('区域统计按行政区寻找官方口径，只给已适用的条件指标创建联网任务',()=>{
  const location='深圳市福田区',make=decisions=>sources.sectionPlan(section('3.1'),context({conditionDecisions:decisions}),standard,location);
  const gdp=make({}).find(item=>item.code==='T008.gdp_growth');
  assert.ok(gdp.dataRequirement.webAllowed);
  assert.match(gdp.dataRequirement.query,/深圳市福田区.*统计局.*可比价增速.*区域层级/);
  assert.deepEqual(sources.officialSource('T008.gdp_growth',location),{label:'深圳市及各区统计数据',url:'https://www.sz.gov.cn/szzt2010/sjfb/'});
  assert.equal(sources.officialSource('T008.gdp_growth','上海市').url,'https://data.stats.gov.cn/');
  assert.equal(sources.officialSource('T025.investment',location),null);
  const findTarget=decisions=>sources.inventory(context({conditionDecisions:decisions}),standard,location).items.find(item=>item.code==='T008.housing_target');
  assert.equal(findTarget({}).status,'condition_pending');
  assert.equal(findTarget({}).missing.includes('web_search'),false);
  assert.equal(findTarget({housing_targets:true}).dataRequirement.webAllowed,true);
  assert.match(findTarget({housing_targets:true}).dataRequirement.query,/当地住建部门.*筹集目标.*实际供应量/);
});

test('published listing exception is limited to 12 quotation fields, with explicit review and fee/area/date restrictions',()=>{
  const plan=sources.sectionPlan(section('3.6'),context(),standard,'福田区');
  const leads=catalog.fields.filter(field=>standard.sourcePolicy(field.code)?.webLeadAllowed);
  assert.equal(leads.length,12);
  assert.ok(leads.every(field=>field.code.startsWith('T012.')));
  assert.ok(!leads.some(field=>/occupancy/.test(field.code)));
  const rent=plan.find(item=>item.code==='T012.monthly_unit');
  assert.equal(rent.dataRequirement.webAllowed,true);
  assert.equal(rent.dataRequirement.webEvidenceKind,'public_listing_lead');
  assert.match(rent.dataRequirement.query,/福田区.*公开挂牌报价/);
  assert.match(rent.dataRequirement.evidenceGoal,/管理费\/服务费/);
  assert.match(rent.dataRequirement.evidenceGoal,/网页发布日期不能直接当作实际调查日期/);
  assert.match(rent.dataRequirement.evidenceGoal,/不直接作为本项目测算租金/);
  assert.equal(rent.ready,false);
});

test('unknown, invalid and inherited condition decisions do not turn an existing confirmed value green',()=>{
  const s=section('9.3'),code='T034.loan_interest',data=indexed([cell(code,'2026-11',10)]);
  for(const decisions of [{},{loans:'false'},{loans:0},Object.create({loans:true}),Object.create({loans:false})]){
    const item=sources.sectionPlan(s,context({evidence:data,conditionDecisions:decisions}),standard).find(x=>x.code===code);
    assert.equal(item.status,'condition_pending');assert.equal(item.ready,false);assert.equal(item.applicable,null);
    assert.equal(item.blocking,false);assert.ok(item.missing.length);
  }
  const applicable=sources.sectionPlan(s,context({conditionDecisions:{loans:true}}),standard).find(x=>x.code===code);
  assert.equal(applicable.blocking,true);assert.equal(applicable.ready,false);assert.equal(applicable.status,'missing');
  const excluded=sources.sectionPlan(s,context({evidence:data,conditionDecisions:{loans:false}}),standard).find(x=>x.code===code);
  assert.equal(excluded.status,'not_applicable');assert.equal(excluded.ready,true);assert.equal(excluded.blocking,false);
});

test('loading, failed or rejected database reads cannot present stale evidence as confirmed',()=>{
  const s=section('1.1'),code='T003.policy_basis',data=indexed([cell(code,'policy-a','文件甲')]);
  const itemFor=ctx=>sources.sectionPlan(s,ctx,standard).find(x=>x.code===code);
  assert.equal(itemFor(context({evidence:data})).ready,true);
  for(const databaseStatus of ['loading','failed','unavailable']){
    const item=itemFor(context({databaseStatus,evidence:data}));assert.equal(item.ready,false);assert.equal(item.status,'unknown');
  }
  for(const status of ['rejected','unavailable']){
    const item=itemFor(context({evidence:{...data,databaseRead:{status}}}));assert.equal(item.ready,false);assert.equal(item.status,'unknown');
  }
  assert.equal(itemFor(null).ready,false);
  assert.deepEqual(sources.sectionPlan(null,context(),standard),[]);
});

test('one property with an area does not complete another property missing its area',()=>{
  const s=section('1.3'),code='T002.existing_gfa';
  const a=cell(code,'asset-a',100),b=cell('T002.asset_name','asset-b','乙楼');
  const item=sources.sectionPlan(s,context({evidence:indexed([a,b])}),standard).find(x=>x.code===code);
  assert.equal(item.status,'partial');assert.equal(item.ready,false);
  assert.deepEqual(item.missingRows.map(row=>row.recordKey),['T002:asset-b']);
  const completed=sources.sectionPlan(s,context({evidence:indexed([a,b,cell(code,'asset-b',200)])}),standard).find(x=>x.code===code);
  assert.equal(completed.status,'confirmed');assert.equal(completed.ready,true);
});

test('supporting documents are separate review gaps; even complete field cells cannot claim the report has every required source',()=>{
  const s=section('1.1'),codes=[...s.required,...s.optional];
  const data=indexed(codes.map(code=>cell(code,'same-record','已核实内容')));
  const input=context({catalog:{...catalog,fields:catalog.fields.filter(f=>codes.includes(f.code))},evidence:data,conditionDecisions:{technical_report:true}});
  const inv=sources.inventory(input,{...standard,sections:[s]});
  assert.equal(inv.fieldsReady,true);assert.equal(inv.allReady,false);
  assert.equal(inv.supportingGaps.length,s.supportingEvidence.length);
  assert.equal(inv.summary.pendingSupporting,s.supportingEvidence.length);
  assert.equal(inv.chapters[0].counts.pendingSupporting,s.supportingEvidence.length);
  for(const gap of inv.supportingGaps){assert.equal(gap.ready,false);assert.equal(gap.status,'needs_review');assert.equal(Object.hasOwn(gap,'code'),false);}
  const futureField={code:'T999.future_field',label:'尚无发布标准'};
  const future=sources.inventory({...input,catalog:{fields:[...input.catalog.fields,futureField]}},{...standard,sections:[s]});
  assert.equal(future.fieldsReady,false);assert.deepEqual(future.unmappedFields,['T999.future_field']);
});

test('same-round public web evidence retains its exact URL and remains a candidate after the real evidence parser',()=>{
  const row=webRow({status:'approved',content_text:[
    '竞品项目\t竞品户型\t竞品调查日期\t竞品户型面积（㎡）\t竞品月租金单价（元/㎡/月）\t竞品每套月租金（元/月）\t竞品出租率（%）',
    '甲公寓\t一房\t2026-11-01\t40\t45\t1800\t95','改造前建筑面积：1234平方米。'
  ].join('\n')});
  const materials=json(browser({scope:{...scope},rows:[row]}).webMaterials(scope));
  assert.equal(materials.length,1);assert.equal(materials[0].url,row.url);
  assert.equal(materials[0].candidateOnly,true);assert.ok(materials[0].content.endsWith('原文网址：'+row.url));
  assert.ok(materials[0].allowedFieldCodes.includes('T012.monthly_unit'));
  assert.equal(materials[0].allowedFieldCodes.includes('T012.occupancy_rate'),false);
  assert.equal(materials[0].allowedFieldCodes.includes('T002.existing_gfa'),false);
  const indexed=evidence.collect({scope,catalog,materials,database:{...scope,values:[],version:1},standardVersion:standard.version});
  const rent=indexed.byCode['T012.monthly_unit'];
  assert.equal(rent.status,'candidate');assert.equal(rent.evidence[0].value,45);
  assert.equal(rent.evidence[0].url,row.url);assert.ok(rent.evidence[0].location.includes(row.url));
  assert.equal(indexed.byCode['T012.occupancy_rate'].status,'missing');
  assert.equal(indexed.byCode['T002.existing_gfa'].status,'missing');
  const planned=sources.sectionPlan(section('3.6'),context({evidence:indexed}),standard).find(x=>x.code==='T012.monthly_unit');
  assert.equal(planned.ready,false);assert.equal(planned.status,'candidate');
});

test('public Longgang records retain the street population year and keep the two rent periods as distinct candidates',async()=>{
  const {extractMarketIndicatorFact,validateIndicatorFact}=await import('../functions/api/_feasibility-web-facts.js');
  const populationCode='T008.residents',rentCode='T014.market_rent';
  const populationUrl='https://www.lg.gov.cn/lgtjj/attachment/1/1591/1591100/12214771.pdf#page=2';
  const population={value:454384,unit:'人',publishedAt:'2025-06-06',period:'2024年末',scopeText:'深圳市龙岗区布吉街道，年末常住人口',
    excerpt:'表2 2024年末各街道常住人口（人），布吉街道454384，常住户籍211380，常住非户籍243004。',publisher:'深圳市龙岗区统计局'};
  const rentDocuments=[['2025',51.80,'-7.59%'],['2026',49.88,'+2.4%']].map(([year,rent,change])=>({
    url:`https://www.creprice.cn/report/sz/${year}-10.html`,
    text:`城市：深圳 时间：${year}年10月 类型：住宅 深圳各区市县房租一览表（${year}年10月） 排名 区市县 平均单价（元/月/㎡） 环比 7 龙岗区 ${rent} ${change} 数据来源：中国房价行情平台`
  }));
  const archiveRow=(id,code,title,url,fact,confirmed=false,missing=[])=>{
    const s=section(code===populationCode?'3.2':'3.6');
    return {id,chapter:s.chapter,section:s.title,searchLogicId:`gaibao:${s.id}:${code}`,title,url,
      status:confirmed?'approved':'pending',publisher:fact.publisher,published_at:fact.publishedAt,data_period:fact.period,
      excerpt:fact.excerpt,fetched_at:'2026-12-01T00:00:00.000Z',verification_status:'source_checked',
      ...(confirmed?{indicatorReview:{code,fact}}:{metadata:{indicatorCandidate:{code,fact,missing}}})};
  };
  const rows=[archiveRow('population',populationCode,'龙岗区2024年统计公报',populationUrl,population,true),
    ...rentDocuments.map(({url,text},index)=>{
      const {fact,missing}=extractMarketIndicatorFact(rentCode,{url,text},{region:'深圳市龙岗区'});
      assert.ok(missing.includes('publishedAt'));
      assert.throws(()=>validateIndicatorFact(rentCode,fact),/原文日期/);
      return archiveRow(`rent-${index}`,rentCode,'深圳房地产数据报告',url,fact,false,missing);
    })];
  const materials=json(browser({scope,rows}).webMaterials(scope));
  const indexed=evidence.collect({scope,catalog,materials,database:{...scope,values:[],version:1},standardVersion:standard.version});
  const resident=indexed.byCode[populationCode];
  assert.equal(resident.status,'confirmed');
  assert.deepEqual(resident.evidence.map(({value,period,url})=>({value,period,url})),[{value:454384,period:'2024年末',url:populationUrl}]);
  const rent=indexed.byCode[rentCode];
  assert.equal(rent.status,'candidate');
  assert.deepEqual(rent.evidence.map(({value,period,url})=>[value,period,url]).sort((a,b)=>a[1].localeCompare(b[1])),[
    [51.80,'2025年10月',rentDocuments[0].url],[49.88,'2026年10月',rentDocuments[1].url]
  ]);
  assert.equal(indexed.byCode['T012.monthly_unit'].status,'missing');
  const ctx=context({scope,standardVersion:standard.version,evidence:indexed});
  const getField=(id,code)=>use.buildPacket(section(id),ctx,standard).required.find(item=>item.code===code);
  assert.equal(getField('3.2',populationCode).values[0].value,454384);
  assert.deepEqual(getField('3.6',rentCode).values,[]);
});

test('archive and row scopes reject another account, project, research, round or epoch; project aliases stay compatible',()=>{
  for(const [key,value] of [['userId','other'],['projectId','other'],['formalProjectId','other'],['researchId','other'],['runId','other'],['epoch',2],['userId',null]]){
    const wrong={...scope,[key]:value};
    assert.equal(browser({scope:wrong,rows:[webRow()]}).webMaterials(scope).length,0,key+' archive');
    assert.equal(browser({scope,rows:[webRow({scope:wrong})]}).webMaterials(scope).length,0,key+' row scope');
    assert.equal(browser({scope,rows:[webRow({[key]:value})]}).webMaterials(scope).length,0,key+' row');
  }
  for(const key of ['researchId','runId','epoch']){
    const incomplete={...scope};delete incomplete[key];
    assert.equal(browser({scope:incomplete,rows:[webRow()]}).webMaterials(scope).length,0,key+' absent archive');
    assert.equal(browser({scope,rows:[webRow()]}).webMaterials(incomplete).length,0,key+' absent request');
  }
  const onlyRound={userId:scope.userId,researchId:scope.researchId,runId:scope.runId,epoch:scope.epoch};
  assert.equal(browser({scope:onlyRound,rows:[webRow()]}).webMaterials(scope).length,1,'current WebResearch omits the optional project property');
  assert.equal(browser({scope:{...onlyRound,formalProjectId:scope.projectId},rows:[webRow()]}).webMaterials(scope).length,1);
});

test('web allowlist uses the exact known section and can only narrow explicit field targeting',()=>{
  const all=browser({scope,rows:[webRow()]}).webMaterials(scope)[0].allowedFieldCodes;
  const expected=[...section('3.6').required,...section('3.6').optional].filter(code=>{
    const policy=standard.sourcePolicy(code);return policy.sources.includes('public')||policy.webLeadAllowed;
  });
  assert.deepEqual(new Set(all),new Set(expected));
  for(const bad of [{chapter:'未知章'},{section:'没有发布的小节'},{fixedFieldCode:'T002.existing_gfa'},{allowedFieldCodes:['T002.existing_gfa']},{allowedFieldCodes:[]}])
    assert.equal(browser({scope,rows:[webRow(bad)]}).webMaterials(scope).length,0,JSON.stringify(bad));
  const narrowed=browser({scope,rows:[webRow({allowedFieldCodes:['T012.monthly_unit','T002.existing_gfa']})]}).webMaterials(scope);
  assert.deepEqual(json(narrowed[0].allowedFieldCodes),['T012.monthly_unit']);
  assert.deepEqual(json(browser({scope,rows:[webRow({fixedFieldCode:'T012.monthly_total'})]}).webMaterials(scope)[0].allowedFieldCodes),['T012.monthly_total']);
});

test('restored web candidates retain the original fixed field and never become confirmed through report-source adoption',()=>{
  const row=webRow({status:'approved',searchLogicId:'gaibao:3.6:T012.monthly_unit',logic_id:'gaibao:3.6:T012.monthly_total'});
  const materials=json(browser({scope,rows:[row]}).webMaterials(scope));
  assert.deepEqual(materials[0].allowedFieldCodes,['T012.monthly_unit']);
  assert.equal(materials[0].candidateOnly,true);
  const invalid=webRow({searchLogicId:'gaibao:3.5:T012.monthly_unit'});
  assert.equal(browser({scope,rows:[invalid]}).webMaterials(scope).length,0);
});

test('legacy web materials admit exact persisted project and approved standard field, excluding owner aliases and round archives',async()=>{
  const {legacyWebMaterials}=await import('../functions/api/_feasibility-legacy-web.js');
  const projectId='formal-a',userId=41,ownerUserId=userId;
  const exact=webRow({user_id:userId,project_id:projectId,logic_id:'gaibao:3.6:T012.monthly_unit',status:'approved',metadata_json:'{}',updated_at:14});
  const rows=[exact,
    {...exact,id:'alias',project_id:'current-project'},
    {...exact,id:'foreign-owner',user_id:50},
    {...exact,id:'foreign-round',metadata_json:JSON.stringify({researchScope:scope})},
    {...exact,id:'generic',logic_id:'legacy-market-rule'},
    {...exact,id:'restricted',logic_id:'gaibao:3.6:T012.occupancy_rate'},
    {...exact,id:'wrong-section',logic_id:'gaibao:3.5:T012.monthly_unit'},
    {...exact,id:'rejected',status:'rejected'}
  ];
  let reads=0;
  const db={prepare(sql){assert.match(sql,/WHERE user_id=\? AND project_id=\?/);return {bind(...values){
    assert.deepEqual(values,[userId,projectId]);return {all:async()=>{reads++;return {results:rows};}};
  }};}};
  const materials=await legacyWebMaterials(db,{userId,ownerUserId,projectId});
  assert.equal(reads,1);
  assert.deepEqual(materials.map(row=>[row.id,row.allowedFieldCodes,row.scope,row.candidateOnly,row.updatedAt]),[
    ['web:quote-1',['T012.monthly_unit'],{legacy:true,userId,projectId},true,14]
  ]);
  assert.deepEqual(await legacyWebMaterials(db,{userId,ownerUserId,projectId:'current-project'}),[]);
  assert.deepEqual(await legacyWebMaterials(db,{userId:50,ownerUserId,projectId}),[]);
  assert.equal(reads,1);
});

test('malformed URLs, rejected rows and unavailable archives cannot enter the evidence index',()=>{
  for(const url of ['https://','https:///','javascript:alert(1)','file:///C:/secret','//example.org/path','https://u:p@example.org/a',
    'https://example.org/a\ntext',' https://example.org/a','https://example.org\\path','not a URL'])
    assert.equal(browser({scope,rows:[webRow({url})]}).webMaterials(scope).length,0,url);
  for(const rows of [[null],[webRow({status:'rejected'})],[webRow({id:''})],{},null])
    assert.equal(browser({scope,rows}).webMaterials(scope).length,0);
  assert.equal(browser(null).webMaterials(scope).length,0);
  assert.equal(browser({scope,rows:[webRow()]}).webMaterials(null).length,0);
  const sandbox={URL,WebResearch:{fieldEvidence:()=>({scope,rows:[webRow()]})}};
  vm.runInNewContext(script,sandbox);
  assert.equal(sandbox.GaibaoSectionDataSources.webMaterials(scope).length,0);
  assert.equal(browser({scope,rows:[webRow({url:'https://example.org/政策?版本=1#正文'})]}).webMaterials(scope)[0].url,'https://example.org/政策?版本=1#正文');
});
