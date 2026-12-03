const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const {collect,createCache,candidateSource}=require('../gaibao-section-data-evidence.js');
const scope={userId:'A',projectId:'P',researchId:'S',runId:'R',epoch:1};
let catalog;
before(async()=>{ ({FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js')); });
const file=(content,fileName='项目材料.txt')=>({fileName,content,sourceType:'project_upload'});
const run=(opts={},cache)=>collect({catalog,scope,standardVersion:'v1',...opts},cache);
const field=(data,code)=>data.byCode[code];
const cells=(data,code)=>field(data,code).evidence;
const db=values=>({...scope,values,version:2});
const cell=(code,rowKey,value,status='confirmed')=>({code,rowKey,value,status,source:'已核验原件',version:2});

test('当前研究用已确认点位复用地图证据，拒绝其他项目字段，地图时间不填竞品报价日期',()=>{
  const mapSites=[{name:'测试楼',confirmed:true,location:'114.01,22.54',poiDesc:'公交：测试站（约0.1km）',
    poiSurvey:{location:'114.01,22.54',observedAt:'2026-11-25T17:03:04.000Z'},
    competitors:[{name:'测试竞品',address:'测试路',dist:0.3}]}];
  const result=run({mapSites,database:db([])});
  for (const code of ['T007.distance_basis','T007.survey_date','T011.distance_basis']) {
    const [entry]=cells(result,code);
    assert.equal(entry.status,'candidate');
    assert.equal(entry.scopeLabel,'测试楼');
    assert.match(entry.source,/高德地图/);
    assert.equal(cells(run({mapSites,database:{...db([]),projectId:'other'}}),code).length,0);
  }
  assert.equal(cells(result,'T007.survey_date')[0].value,'2026-11-26');
  assert.equal(cells(result,'T012.observed_date').length,0);
});

test('原文件明确字段使用实际单位；标准间和套分开，模糊总面积及工程范围不冒充另一个面积',()=>{
  const data=run({materials:[file('总建筑面积：777平方米。\n改造前建筑面积为1,530.50平方米，改造前套数：55间。\n改造范围建筑面积8000㎡；工程不是“可出租面积”。\n可出租面积：0.12万平方米。\n改造后套数：50至55套。\n合同计租面积：约100平方米。\n项目拟执行租金单价：2000元/套/月。')]});
  for (const [code,value,unit] of [['T002.existing_gfa',1530.5,'m2'],['T002.existing_units',55,'间'],['T005.lettable_area',1200,'m2']]) {
    assert.equal(field(data,code).status,'candidate');
    const [c]=cells(data,code); assert.equal(c.value,value); assert.equal(c.unit,unit);
    assert.equal(c.source,'项目材料.txt'); assert.match(c.location,/提取文本第/);
  }
  for (const code of ['T005.planned_gfa','T005.planned_units','T025.quantity','T015.proposed_rent']) assert.equal(field(data,code).status,'missing');
  const explicit=run({materials:[file('现状建筑面积：1260平方米，单位没与其他项目混用。')]});
  assert.deepEqual(cells(explicit,'T002.existing_gfa').map(c=>[c.value,c.unit]),[[1260,'m2']]);
});

test('现状用途只提取范围明确的实际用途，并保留原件位置与房源表逐行记录',()=>{
  const code='T002.current_use';
  for (const [label,value] of [['本项目现状用途：','办公'],['项目整体：现使用用途为','住宅'],['全部房源的改造前实际用途：','仓储用房']]) {
    const [entry]=cells(run({materials:[file('[第5页]\n'+label+value+'。','现状资料.pdf')]}),code);
    assert.equal(entry.value,value);
    assert.equal(entry.scopeLabel,'本项目');
    assert.equal(entry.uploadMatch,'excerpt');
    assert.match(entry.location,/第5页/);
  }
  const data=run({materials:[file([
    '原设计用途为办公。','本项目拟改造后现状用途：保租房。','规划现状用途：住宅。','本项目现状用途：拟改为住宅。',
    '本项目现状用途：办公、商业。','本项目现状用途：办公及商业。','本项目现状用途：1栋办公2栋商业。',
    '甲栋现状用途：办公。','乙栋现状用途：商业。','本批房源现状用途：住宅。','现使用用途：商业。'
  ].join('\n'))]});
  assert.equal(field(data,code).status,'missing');
  const bare=cells(run({materials:[file('现状用途：办公。')]}),code);
  assert.deepEqual(bare.map(row=>[row.value,row.scopeLabel]),[['办公','']]);
  const assets=run({materials:[file('房源名称,改造房源明细,现状用途\n甲栋,整栋,办公\n乙栋,整栋,商业','逐栋清单.csv')]});
  const assetRows=cells(assets,code);
  assert.deepEqual(assetRows.map(row=>[row.value,row.scopeLabel]),[['办公',''],['商业','']]);
  assert.notEqual(assetRows[0].recordKey,assetRows[1].recordKey);
  const alternatives=run({materials:[file('本项目现状用途：办公。','甲.pdf'),file('全部房源改造前实际用途：商业。','乙.pdf')]});
  assert.equal(field(alternatives,code).status,'conflict');
  assert.ok(cells(alternatives,code).every(row=>row.conflict));
});

test('来源资格和研究/轮次/代次过滤；PDF标页，空文和截断给出明确提示',()=>{
  const good=file('[第2页]\n改造前套数：16套。\n…（超长材料已保留前8万字）','本项目.pdf');
  const data=run({materials:[good,{...good,runId:'X'},{...good,materialRef:{researchId:'other'}},
    {...good,scope:{epoch:2}},{...good,sourceType:'web'},{...good,fileName:'空文件',content:''}],
    database:{...db([cell('T002.existing_units','x',45)]),epoch:2}});
  const rows=cells(data,'T002.existing_units');
  assert.equal(rows.length,1); assert.match(rows[0].location,/第2页/);
  assert.match(data.diagnostics.join(' '),/截断/); assert.match(data.diagnostics.join(' '),/尚无可读原文/);
  assert.equal(data.materialCoverageLimited,true);
  assert.match(data.diagnostics.join(' '),/字段库/);
  const otherAccount=run({materials:[{...good,scope:{userId:'other'}}],database:{...db([cell('T002.existing_units','x',45)]),userId:'other'}});
  assert.equal(cells(otherAccount,'T002.existing_units').length,0);
  assert.equal(otherAccount.materialCoverageLimited,false);
  assert.equal(run({scope:{researchId:'S',runId:'R'},materials:[good]}).stats.parsedMaterials,0);
});

test('逐份缓存：不重解原文件，更换一份同名等长文件只重查这一份，删除和更换版本或轮次失效',()=>{
  const cache=createCache(), a=file('改造后套数：12套','一.txt'), b=file('改造后套数：23套','二.txt');
  const mats=materials=>({materials});
  assert.equal(run(mats([a,b]),cache).stats.parsedMaterials,2);
  assert.equal(run(mats([b,a]),cache).stats.reusedMaterials,2);
  const changed={...a,content:'改造后套数：13套'};
  const after=run(mats([b,changed]),cache);
  assert.deepEqual(after.stats,{parsedMaterials:1,reusedMaterials:1,removedMaterials:0});
  assert.deepEqual(cells(after,'T005.planned_units').map(x=>x.value),[23,13]);
  assert.equal(run(mats([changed]),cache).stats.removedMaterials,1);
  assert.equal(run({...mats([changed]),standardVersion:'v2'},cache).stats.parsedMaterials,1);
  assert.equal(run({...mats([changed]),scope:{...scope,runId:'R2'}},cache).stats.parsedMaterials,1);
});

test('打开老研究时，只有页码的 PDF 页继续标成未读，邻页的原文仍可匹配',()=>{
  const cache=createCache();
  const materials=[file('[第1页]\n改造前套数：16套。\n[第2页]\n\n[第3页]\n改造后套数：20套。','旧材料.pdf')];
  for (let i=0; i<2; i++) {
    const data=run({materials},cache);
    assert.equal(data.materialCoverageLimited,true);
    assert.deepEqual(data.materialReview[0].unreadPages,[2]);
    assert.equal(data.materialReview[0].historical,true);
    assert.equal(cells(data,'T002.existing_units')[0].value,16);
    assert.equal(cells(data,'T005.planned_units')[0].value,20);
  }
});

test('工作表分行、单位来自表头或同行单位列；不能跨项或把总价认作单价',()=>{
  const data=run({materials:[file('[工作表 费用表]\n费用项目,工程量,工程量单位,估算单价,费用金额（万元）,估算金额是否含税\n首次硬装,1500,平方米,150,22.5,含税\n家电,30,台,1500,4.5,含税\n[工作表 竞品]\n竞品项目,竞品户型,竞品调查日期,竞品月租金单价（元/㎡/月）,竞品每套月租金（元/月）\n甲公寓,一房,2026-04-22,45,1800\n甲公寓,两房,2026-04-23,55,3000','清单.xlsx')]});
  const q=cells(data,'T025.quantity'),p=cells(data,'T025.unit_price');
  assert.deepEqual(q.map(c=>[c.value,c.unit]),[[1500,'m2'],[30,'台']]);
  assert.deepEqual(p.map(c=>c.unit),['元/m2','元/台']);
  assert.equal(q[0].recordKey,p[0].recordKey);assert.notEqual(q[0].recordKey,p[1].recordKey);
  assert.match(q[1].location,/工作表 费用表 第3行 第2列/);
  assert.deepEqual(cells(data,'T012.monthly_unit').map(c=>c.value),[45,55]);
  assert.deepEqual(cells(data,'T012.monthly_total').map(c=>c.value),[1800,3000]);
  assert.equal(field(data,'T015.proposed_rent').status,'missing');
});

test('跨项目使用同一套带表头的 Word 表、Markdown 和 CSV 定位规则',()=>{
  const a=run({materials:[file('房源明细\n[表格 1]\n房源名称\t改造前建筑面积（㎡）\t改造前套数（套）\n甲楼\t560\t12\n乙楼\t\t6\n[表格结束]\n注：逐处核对','房源甲.docx'),
    file('竞品项目,竞品调查日期,竞品月租金单价（元/㎡/月）\n甲公寓,2026-08-04,57\n甲公寓,2026-08-08,60','报价甲.csv')]});
  const b=run({scope:{...scope,projectId:'Q',researchId:'S2'},materials:[file('| 房源名称 | 改造前建筑面积（㎡） | 改造前套数（间） |\n| --- | --- | --- |\n| 丙楼 | 701 | 21 |\n\n备注') ]});
  assert.deepEqual(cells(a,'T002.existing_gfa').map(v=>v.value),[560]);
  assert.match(cells(a,'T002.existing_gfa')[0].location,/表格 1 第2行 第2列/);
  assert.equal(cells(a,'T002.existing_units')[0].recordKey,cells(a,'T002.existing_gfa')[0].recordKey);
  assert.notEqual(cells(a,'T002.existing_units')[1].recordKey,cells(a,'T002.existing_gfa')[0].recordKey);
  assert.deepEqual(cells(a,'T012.monthly_unit').map(v=>v.value),[57,60]);
  assert.deepEqual(cells(b,'T002.existing_units').map(v=>[v.value,v.unit]),[[21,'间']]);
  assert.deepEqual(cells(b,'T002.existing_gfa').map(v=>v.value),[701]);
});

test('读到字段但原件单位或范围不清时保留待核对位置，不能作确切数值',()=>{
  const data=run({materials:[{...file('[第1页]\n改造前建筑面积：350。\n改造后套数：约15套。\n可出租面积：待补。','范围.pdf'),
    readCoverage:{status:'partial',reasonCodes:['pdf_unread_pages'],totalPages:3,textPages:[1,3],unreadPages:[2]}}]});
  assert.deepEqual(field(data,'T002.existing_gfa').unresolved,[{code:'T002.existing_gfa',source:'范围.pdf',location:'第1页，提取文本第2行'}]);
  assert.equal(field(data,'T005.planned_units').unresolved.length,1);
  assert.equal(field(data,'T005.lettable_area').unresolved,undefined);
  assert.equal(cells(data,'T002.existing_gfa').length,0);
  assert.equal(data.materialCoverageLimited,true);
  assert.equal(data.materialReview[0].readStatus,'limited');
  assert.deepEqual(data.materialReview[0].unreadPages,[2]);
});

test('Word 转纯文本后仅采用有上下文、已知列序及可验证字段类型的行；同楼盘多个数不得借位',()=>{
  const doc=file(['存量房源明细如下','序号','项目名称','辖区','面积（㎡）','面积占比','套数','建成年代','户型特征',
    '1','甲楼','南区','1,200.50','75%','20','2003年','一房',
    '2','乙楼','北区','450','25%','5','2012年','两房',
    '3','坏行','20%','19','2020年','缺列','4','次行'].join('\n\n'),'盘点.docx');
  const data=run({materials:[doc]});
  assert.deepEqual(cells(data,'T002.existing_gfa').map(c=>[c.scopeLabel,c.value]),[['甲楼',1200.5],['乙楼',450]]);
  assert.deepEqual(cells(data,'T002.existing_units').map(c=>c.value),[20,5]);
  assert.match(cells(data,'T002.existing_units')[0].location,/甲楼/);
  assert.equal(cells(data,'T025.quantity').length,0);
  const noContext=run({materials:[{...doc,content:doc.content.replace('存量房源明细如下','同类园区资料')}]});
  assert.equal(cells(noContext,'T002.existing_gfa').length,0);
});

test('数据库草稿、确认、未适用、来源缺口、矛盾值及不同房源不互相冒认；矛盾不会污染缓存',()=>{
  const code='T002.existing_gfa', entries=[cell(code,'甲楼',100),cell(code,'乙楼',200,'draft')];
  const opts={database:db([...entries,{...cell('T002.title_basis','甲楼','某证'),source:''},
    {...cell('T025.amort_years','cost',null,'not_applicable'),reason:'该款项一次付清'}])};
  const data=run(opts);
  assert.deepEqual(cells(data,code).map(c=>[c.rowKey,c.status,c.sourceStatus]),[['甲楼','confirmed','confirmed'],['乙楼','candidate','draft']]);
  assert.equal(field(data,'T002.title_basis').status,'candidate');assert.equal(field(data,'T025.amort_years').status,'not_applicable');
  const conflict=run({database:db([...entries,cell(code,'甲楼',120)])});
  assert.equal(field(conflict,code).status,'conflict');
  assert.deepEqual(cells(conflict,code).filter(c=>c.conflict).map(c=>c.value),[100,120]);
  const mat=file('费用项目：硬装；费用金额：12万元，费用金额：16万元。'),cache=createCache();
  assert.equal(field(run({materials:[mat]},cache),'T025.investment').status,'conflict');
  assert.equal(field(run({materials:[{...mat,content:'费用项目：硬装；费用金额：12万元。'}]},cache),'T025.investment').status,'candidate');
});

test('同竞品两户型、调查日期、价格类型保留独立报价；仅全口径相同数字不同时提示矛盾',()=>{
  const quote=(id,room,date,kind,rate)=>Object.entries({sample_ref:'甲公寓',room_type:room,observed_date:date,
    price_kind:kind,area_basis:'建筑',monthly_unit:rate}).map(([k,v])=>cell('T012.'+k,id,v));
  const data=run({database:db([...quote('1','一房','2026-01-01','挂牌',100),...quote('2','二房','2026-01-01','挂牌',105),
    ...quote('3','一房','2026-01-02','挂牌',95),...quote('4','一房','2026-01-01','成交',87),...quote('5','一房','2026-01-01','挂牌',99)])});
  assert.deepEqual(cells(data,'T012.monthly_unit').filter(c=>c.conflict).map(c=>c.rowKey),['1','5']);
});

test('库中的套间和工程单位只从独立来源标记恢复，单位不明的确认保留供人工处理',()=>{
  const units='T002.existing_units',qty='T025.quantity',price='T025.unit_price';
  const marked=(code,id,source)=>({...cell(code,id,10),source});
  const r=run({database:db([marked(units,'a','【取数单位：套】 盘点.docx · 提取文本第3行 · 10套'),
    marked(units,'b','原件正文提到套数10套，亦有原文单位 间'),marked(units,'c','盘点.docx · 提取文本第4行 · 原文单位 间 · 现状套数10间'),
    marked(units,'d','某文档写着【取数单位：间】'),marked(qty,'工程','【取数单位：平方米】 工程清单'),
    marked(price,'工程','【取数单位：元/台】 工程清单'),marked(qty,'工程2','【取数单位：年】 工程清单'),
    marked(price,'人工录入','合同提到墙面费用100元/平方米')])});
  assert.deepEqual(cells(r,units).map(c=>[c.status,c.unit,c.unitPending]),[
    ['confirmed','套',false],['confirmed','套或间',true],['confirmed','间',false],['confirmed','套或间',true]]);
  assert.deepEqual(cells(r,qty).map(c=>[c.unit,c.unitPending]),[['m2',false],['按工程量单位',true]]);
  assert.deepEqual(cells(r,price).map(c=>[c.unit,c.unitPending]),[['元/台',false],['元/工程量单位',false]]);
});

test('人工确认只认同一材料同一行同一字段；修改、重名歧义、部分摘录和两条确认均不能消除待核',()=>{
  const code='T002.existing_units',cache=createCache();
  const first=file('改造前套数：10套。\n改造前套数：10套。','甲.txt'),second=file(first.content,'乙.txt');
  const materials=[first,second], initial=run({materials},cache);
  const receipt={...cell(code,'actual-property',10),source:candidateSource(cells(initial,code)[0])};
  const read=(files=materials,values=[receipt])=>cells(run({materials:files,database:db(values)},cache),code).filter(c=>c.kind==='material');
  assert.deepEqual(read().map(c=>!!c.reviewed),[true,false,false,false]);
  assert.equal(read()[0].status,'candidate');  // Confirmed source remains the database row alone.
  assert.equal(read([file(first.content.replace('10套。','10套。产权待核。'),'甲.txt')])[0].reviewed,undefined);
  assert.equal(read([first,{...first}])[0].reviewed,undefined);
  assert.equal(read(materials,[receipt,{...receipt,rowKey:'another-property'}])[0].reviewed,undefined);
  assert.equal(read(materials,[{...receipt,value:11}])[0].reviewed,undefined);
  assert.equal(read(materials,[{...receipt,status:'draft'}])[0].reviewed,undefined);
  assert.equal(read(materials,[receipt,{...receipt,value:11}])[0].reviewed,undefined);
  const long=file('改造前套数：10套。'+'来源明细'.repeat(540),'长文.txt');
  const item=cells(run({materials:[long]}),code)[0], short=candidateSource(item);
  assert.ok(short.length<=2000);assert.match(short,/已截短/);
  assert.equal(read([long],[{...receipt,source:short}])[0].reviewed,undefined);
});

test('只有当前已采用的冻结租金与测算参数一致时才能作测算证据；普通参数不当成工程量',()=>{
  const rent={...scope,code:'T015.proposed_rent',pricingScope:'uniform_project',source:'已批准租金表',value:50,version:2};
  const finance={projectId:'P',params:{area:2000,rent:50},snapshot:{version:1,params:{rent:50},fieldRent:rent}};
  const data=run({finance,database:db([])});
  assert.equal(cells(data,rent.code)[0].kind,'finance'); assert.equal(field(data,rent.code).status,'confirmed');
  for (const value of [{...finance,params:{rent:55}},{...finance,snapshot:{...finance.snapshot,fieldRent:{...rent,epoch:2}}}])
    assert.equal(field(run({finance:value}),rent.code).status,'missing');
  assert.equal(field(data,'T025.quantity').status,'missing');
});

test('租金新草稿与旧采用版本分别保存，不覆盖已用于测算的冻结证据',()=>{
  const code='T015.proposed_rent', rent={...scope,code,pricingScope:'uniform_project',source:'批准件',value:50,version:1};
  const receipt={...db([cell(code,'project',55,'draft')]),adoption:rent};
  const data=run({database:receipt,finance:{projectId:'P',params:{rent:50},snapshot:{params:{rent:50},version:2,fieldRent:rent}}});
  assert.equal(field(data,code).status,'confirmed');
  assert.equal(cells(data,code).find(r=>r.sourceStatus==='draft').differsFromAdopted,true);
  assert.equal(cells(data,code).find(r=>r.kind==='finance').value,50);
  assert.match(data.diagnostics.join(' '),/草稿与已采用版本有差异/);
});

test('网页证据只取当前轮次允许的字段，保留网址；网页候选和已采用网页也不自动确认数字',()=>{
  const web={sourceType:'web_research',scope:{...scope},url:'https://example.gov.cn/statistics/2025',
    title:'公开统计资料',allowedFieldCodes:['T012.monthly_unit'],
    content:'竞品平方米月租金：45元/m2/月。\n可计租面积：999平方米。',adopted:true};
  const cache=createCache(),data=run({materials:[web]},cache);
  assert.equal(field(data,'T012.monthly_unit').status,'candidate');
  assert.match(cells(data,'T012.monthly_unit')[0].location,/https:\/\/example\.gov\.cn/);
  assert.equal(field(data,'T005.lettable_area').status,'missing');
  for(const replacement of [{scope:{...scope,runId:'old'}},{scope:null},{allowedFieldCodes:[]},{url:'javascript:alert(1)'}])
    assert.equal(cells(run({materials:[{...web,...replacement}]},cache),'T012.monthly_unit').length,0);
  assert.equal(cells(run({materials:[{...web,allowedFieldCodes:['T008.population']}]},cache),'T012.monthly_unit').length,0);
});

test('经人工核对的结构化公开指标保留发布日期、统计期和区域口径；确认态变化不复用缓存',()=>{
  const code='T008.residents', url='https://example.gov.cn/statistics/2025';
  const fact={value:12500,unit:'人',publishedAt:'2026-03-01',period:'2025年末',scopeText:'甲市常住人口，按居住地统计',
    publisher:'甲市统计局',excerpt:'2025年末甲市常住人口为12500人。',url};
  const web={sourceType:'web_research',scope,url,title:'甲市统计公报',allowedFieldCodes:[code],fieldCode:code,indicatorFact:fact,content:''};
  const cache=createCache();
  const candidate=cells(run({materials:[web]},cache),code)[0];
  assert.equal(candidate.status,'candidate');assert.equal(candidate.reviewedFact,false);
  const signed=cells(run({materials:[{...web,reviewedFact:true}]},cache),code)[0];
  assert.equal(signed.status,'confirmed');assert.equal(signed.kind,'web');assert.equal(signed.granularity,'regional');
  for (const key of ['url','publisher','publishedAt','period','scopeText','excerpt']) assert.equal(signed[key],fact[key]);
  assert.equal(signed.value,12500);assert.match(signed.scopeLabel,/区域公开资料/);
  assert.equal(cells(run({materials:[web]},cache),code)[0].status,'candidate');
  const next={...fact,period:'2026年末'};
  assert.notEqual(cells(run({materials:[{...web,indicatorFact:next}]},cache),code)[0].recordKey,signed.recordKey);
  for (const change of [{unit:'万人'},{publishedAt:'2026-02-31'},{period:''},{scopeText:''},{publisher:''},{excerpt:''},
    {url:'https://different.example.cn/'},{value:[]},{value:'待补'}]) {
    const out=run({materials:[{...web,reviewedFact:true,indicatorFact:{...fact,...change},content:'常住人口：999人。'}]},cache);
    assert.equal(cells(out,code).length,0,'无效结构值不回退从同一段内容猜确认值');
    assert.match(out.diagnostics.join(' '),/结构化网页值/);
  }
  assert.equal(cells(run({materials:[{...web,allowedFieldCodes:['T008.gdp']}]},cache),code).length,0);
  assert.equal(cells(run({materials:[{...web,scope:{...scope,projectId:'other'}}]},cache),code).length,0);
});

test('公开挂牌和分组调查证据保持原粒度，不生成项目房源对应或实际成交记录',()=>{
  const url='https://example.org/quoted-rent';
  const web={sourceType:'web_research',scope,url,title:'挂牌记录',allowedFieldCodes:['T012.monthly_unit'],
    fieldCode:'T012.monthly_unit',reviewedFact:true,indicatorFact:{value:'52',unit:'元/m2/月',publishedAt:'2026-02-01',
      period:'2026年1月挂牌',scopeText:'甲公寓，一房，挂牌价，不含服务费',publisher:'挂牌网站',excerpt:'一房挂牌价52元/m2/月',url}};
  const out=run({materials:[web]});
  const row=cells(out,web.fieldCode)[0];
  assert.equal(row.value,52);assert.equal(row.granularity,'public_listing');assert.match(row.dataNature,/不能替代成交/);
  assert.equal(field(out,'T015.proposed_rent').status,'missing');assert.equal(field(out,'T002.asset_name').status,'missing');
  const survey={...web,fieldCode:'T013.group_ratio',allowedFieldCodes:['T013.group_ratio'],indicatorFact:{...web.indicatorFact,
    value:35,unit:'%',scopeText:'甲市区域居民，18至35岁，全部居民调查总体',period:'2025年调查',excerpt:'区域居民18至35岁占比35%'}};
  const grouped=cells(run({materials:[survey]}),'T013.group_ratio')[0];
  assert.equal(grouped.granularity,'regional');assert.match(grouped.scopeText,/全部居民调查总体/);
});

test('PDF 两侧并排分项估算按承担方分别保存候选，金额单位须与分侧合计吻合',()=>{
  const header='序号   改造内容   预估成本   预估单价   备注';
  const material=[
    '[第7页]',
    '业主预计改造成本， 总投资约为5.7万元；某运营公司预计改造成本，总投资约为3.8万元。',
    '本项目改造分工及成本估算',
    '业主   某运营公司',
    header+'   '+header,
    '1   方案设计   13,000   18   1   户内',
    '灯具安装   38,000   55   试算项目',
    '2   结构检测   24,000   36   合计   38,000   55',
    '3   工程监理   20,000   30',
    '合计   57,000   84',
    '[第8页]',
    '其他项目'
  ].join('\n');
  const from = content=>run({materials:[file(content,'项目投资汇报.pdf')]});
  const out=from(material);
  const values=code=>cells(out,code).map(row=>row.value);
  assert.deepEqual(values('T025.item_name'),['方案设计','结构检测','工程监理','户内灯具安装']);
  assert.deepEqual(values('T025.cost_bearer'),['业主','业主','业主','某运营公司']);
  assert.deepEqual(values('T025.investment'),[1.3,2.4,2,3.8]);
  const costs=cells(out,'T025.investment');
  assert.equal(field(out,'T025.investment').status,'candidate');
  assert.ok(costs.every(row=>row.status==='candidate' && row.unit==='万元' && row.location.startsWith('第7页') &&
    row.excerpt.includes('预估成本')));
  assert.notEqual(costs[0].recordKey,costs[3].recordKey);
  assert.equal(cells(out,'T025.unit_price').length,0);

  const uncertain=from(material.replace('总投资约为3.8万元','总投资约为38万元'));
  assert.deepEqual(cells(uncertain,'T025.investment').map(row=>row.value),[1.3,2.4,2]);
  assert.equal(cells(uncertain,'T025.cost_bearer').length,4);
  assert.equal(cells(from(material.replace('合计   57,000','合计   56,000')),'T025.investment').length,0);
  assert.equal(cells(from(material.replace('本项目改造分工','非本项目改造分工')),'T025.item_name').length,0);
});

test('按页压平的 PDF 项目表按完整表头识别，每行候选保留页码；横排费用表校验金额合计',()=>{
  const pdf=file([
    '[第2页]',
    '整体概况 序  号 项目名称 用途 辖区 改造面积 （㎡） 套数 （套） 1 甲楼 住宅 东区 180 3 2 乙楼 住宅 西区 120 2 合计 300 5 本次合作房源共两处。',
    '[第5页]',
    '收入预估 序号 项目名称 用途 辖区 出租面积（㎡） 预估平均租金（元 / ㎡ / 月） 单套平均面积（㎡） 平均单套租金（元 / 月） 合计（元） 1 甲楼 住宅 东区 165 50 55 2750 8250 2 乙楼 住宅 西区 110 65 55 3575 7150 275 56 15400',
    '[第6页]',
    '成本预估 项目 甲楼 乙楼 合计 面积（平方米） 180 120 300 套数（套） 3 2 5 改造路径 翻新 全面改造 —— 预计成本（元） 15 ， 000 30 ， 000 45 ， 000 平均成本（元 / 平方米） 83.33 250'
  ].join('\n'),'项目附件.pdf');
  const out=run({materials:[pdf]});
  assert.deepEqual(cells(out,'T002.asset_name').map(r=>r.value),['甲楼','乙楼']);
  assert.equal(field(out,'T002.existing_gfa').status,'missing');assert.equal(field(out,'T002.existing_units').status,'missing');
  assert.deepEqual(cells(out,'T005.lettable_area').map(r=>[r.scopeLabel,r.value]),[['甲楼',165],['乙楼',110]]);
  assert.deepEqual(cells(out,'T015.proposed_rent').map(r=>[r.scopeLabel,r.value]),[['甲楼',50],['乙楼',65]]);
  assert.match(cells(out,'T015.proposed_rent')[1].location,/第5页.*第2行/);
  assert.match(candidateSource(cells(out,'T015.proposed_rent')[1]),/预估平均租金.*乙楼/);
  const costs=cells(out,'T025.investment');
  assert.deepEqual(costs.map(r=>[r.scopeLabel,r.value,r.unit,r.status]),[['甲楼',1.5,'万元','candidate'],['乙楼',3,'万元','candidate']]);
  assert.equal(costs[0].recordKey,cells(out,'T025.item_name')[0].recordKey);
  assert.notEqual(costs[0].recordKey,costs[1].recordKey);assert.match(costs[1].location,/第6页/);
  assert.equal(field(out,'T025.quantity').status,'missing');assert.equal(field(out,'T025.unit_price').status,'missing');
  assert.equal(out.materialReview[0].candidateCount,12);assert.equal(out.materialReview[0].fieldCount,6);
  assert.equal(out.materialReview[0].readStatus,'readable');assert.equal(out.materialReview[0].truncated,false);
  const badTotal=run({materials:[{...pdf,content:pdf.content.replace('45 ， 000','46 ， 000')}]});
  assert.equal(cells(badTotal,'T025.investment').length,0);
  const competitor=run({materials:[{...pdf,content:pdf.content.replace('收入预估','竞品收入预估')}]});
  assert.equal(cells(competitor,'T015.proposed_rent').length,0);
  const broken=run({materials:[{...pdf,content:pdf.content.replace('2 乙楼 住宅 西区 110','4 乙楼 住宅 西区 110')}]});
  assert.deepEqual(cells(broken,'T015.proposed_rent').map(r=>r.scopeLabel),['甲楼']);
});

test('压平 PDF 的拟合作存量表按房源定位面积和套数，合计另存且原文口径须一致',()=>{
  const table='序  号 项目名称 用途 辖区 改造面积 （㎡） 套数 （套） '+
    '1 甲楼 住宅 东区 4,249.9 37 2 乙楼 住宅 西区 130.6 2 3 丙楼 住宅 北区 121.92 1 合计 4502.42 40 ';
  const note='本批拟合作的房源共3处，总合作 面积 4502.42 平 方米，共计 40 套。';
  const read=(text)=>run({materials:[file('[第2页]\n'+text,'研究报告.pdf')]});
  const stock=read(table+note+' 改造后新增4套，甲楼小区总建筑面积137221平方米。');
  const areas=cells(stock,'T002.existing_gfa'), units=cells(stock,'T002.existing_units');
  assert.deepEqual(areas.map(c=>[c.scopeLabel,c.value]),[['甲楼',4249.9],['乙楼',130.6],['丙楼',121.92],['项目合计',4502.42]]);
  assert.deepEqual(units.map(c=>[c.scopeLabel,c.value]),[['甲楼',37],['乙楼',2],['丙楼',1],['项目合计',40]]);
  assert.equal(areas[0].recordKey,cells(stock,'T002.asset_name')[0].recordKey);
  assert.equal(areas[0].recordKey,units[0].recordKey);
  assert.notEqual(areas[0].recordKey,areas[3].recordKey);
  assert.equal(areas[3].recordKey,units[3].recordKey);
  assert.ok([...areas,...units].every(c=>c.status==='candidate' && c.uploadMatch==='excerpt'));
  assert.match(areas[0].location,/第2页.*明细第1行/);
  assert.match(areas[3].location,/第2页.*表格合计/);
  assert.match(candidateSource(areas[0]),/拟合作/);
  assert.equal(cells(stock,'T005.planned_gfa').length,0);
  for (const unresolved of [
    table+note.replace('共计 40 套','共计 41 套'),
    table+note.replace('总合作 面积','改造后总合作 面积'),
    table.replace('121.92 1','122.92 1')+note,
    table.replace('3 丙楼','3 乙楼')+note,
    table.replace('37 2 乙楼','37 4 乙楼')+note,
    '改造后预计房源 '+table+note,
    table+note.replace('本批拟合作','本批未拟合作'),
    '竞品对照 '+table+note
  ]) {
    const out=read(unresolved);
    assert.equal(cells(out,'T002.existing_gfa').length,0);
    assert.equal(cells(out,'T002.existing_units').length,0);
  }
});

test('逐份材料核对摘要区分可读但未匹配、完全无文本、截断和排除的外项目',()=>{
  const data=run({materials:[file('这份资料是表格扫描件的说明文字。','未匹配.pdf'),file('','空文件.pdf'),
    {...file('改造后套数：20套。','截断.txt'),originalCharacters:1000,returnedCharacters:10,truncated:true},
    {...file('','读取上限.txt'),originalCharacters:1000,returnedCharacters:0,truncated:true},
    {...file('改造后套数：999套。','其他项目.txt'),scope:{...scope,projectId:'other'}}]});
  assert.equal(data.materialReview.length,4);
  const [unmatched,empty,truncated,limited]=data.materialReview;
  assert.equal(unmatched.readStatus,'readable');assert.equal(unmatched.candidateCount,0);assert.match(unmatched.message,/文本已读取/);
  assert.equal(empty.readStatus,'unreadable');assert.equal(empty.candidateCount,0);assert.match(empty.message,/尚无可读原文/);
  assert.equal(truncated.characters,1000);assert.equal(truncated.truncated,true);assert.equal(truncated.candidateCount,1);
  assert.deepEqual(truncated.fieldCodes,['T005.planned_units']);assert.match(truncated.message,/核对余文/);
  assert.equal(limited.readStatus,'limited');assert.equal(limited.characters,1000);assert.equal(limited.candidateCount,0);
  assert.match(limited.message,/本次读取达到上限，原文仍保留/);
});

const legacyScope={legacy:true,userId:'A',projectId:'P'};
const legacyReceipt=(code,value,rest={})=>({code,value,status:'confirmed',source:'项目登记',location:'项目资料 · 已确认位置',...rest});
const legacyRun=(bundle={},options={},cache)=>run({scope:legacyScope,legacy:{ok:true,userId:'A',projectId:'P',...bundle},...options},cache);

test('旧项目已核实值与材料、AI 抽取各保留状态；精确相符仍保留各自出处',()=>{
  const name='T001.study_name',area='T002.existing_gfa',units='T002.existing_units';
  const values=[legacyReceipt(name,'保障房改造可研'),legacyReceipt(units,10,{rowKey:'房源 1',unit:'套'}),
    legacyReceipt(area,1250,{rowKey:'房源 1',unit:'平方米',status:'candidate',source:'AI 抽取原件',location:'附件 A 第2页'}),
    legacyReceipt(area,500,{rowKey:'房源 2',unit:'万平方米',status:'candidate'})];
  const materials=[file('可研工作名称：保障房改造可研\n改造后套数：20套。','项目原件.txt')];
  const data=legacyRun({values,materials});
  assert.equal(data.databaseRead.status,'legacy_loaded');
  assert.equal(field(data,name).status,'confirmed');
  assert.deepEqual(cells(data,name).map(c=>[c.kind,c.status,c.source,c.corroborated,c.reviewed]),[
    ['legacy','confirmed','项目登记',undefined,undefined],['material','candidate','项目原件.txt',true,undefined]]);
  assert.deepEqual(cells(data,area).map(c=>[c.value,c.unit,c.status,c.location]),[
    [1250,'m2','candidate','附件 A 第2页'],[5000000,'m2','candidate','项目资料 · 已确认位置']]);
  assert.equal(field(data,units).status,'confirmed');
  assert.equal(field(data,'T005.planned_units').status,'candidate');
  assert.equal(field(data,'T001.short_name').status,'missing');
  const conflicting=legacyRun({values,materials:[file('可研工作名称：其他改造可研。')]});
  assert.equal(field(conflicting,name).status,'conflict');
  assert.equal(cells(conflicting,name).some(c=>c.corroborated),false);
});

test('历史资料严格按账号、项目和正式阶段取数，不能读取碰巧同名的研究或外部项目',()=>{
  const code='T002.existing_units';
  const value=legacyReceipt(code,10,{rowKey:'a',unit:'suite'});
  const good=legacyReceipt(code,11,{rowKey:'a',unit:'套'});
  const material=file('改造前套数：15套。');
  const cache=createCache();
  for (const invalid of [{ok:false},{projectId:'Q'},{userId:'B'},{formalProjectId:'Q'},{researchId:'S'},{materials:{}},{values:{}}]) {
    const out=legacyRun({values:[good],materials:[material],...invalid},{},cache);
    assert.equal(out.databaseRead.status,'rejected');
    assert.equal(cells(out,code).length,0);
  }
  const out=legacyRun({values:[value,good,{...good,rowKey:''},{...good,unit:''},{...good,location:''},{...good,value:[11]},
    {...good,scope:{projectId:'Q'}},{...good,runId:'R'}],materials:[{...material,materialRef:{runId:'R'}},
    {...material,scope:{userId:'B'}}]},{materials:[material],database:db([cell(code,'b',999)])},cache);
  assert.deepEqual(cells(out,code).map(c=>c.value),[11]);
  assert.equal(cells(out,code)[0].unit,'套');
  assert.equal(cells(legacyRun({values:[good]},{scope:{...legacyScope,...scope}},cache),code).length,0);
  assert.equal(cells(legacyRun({values:[good]},{scope:{...scope}},cache),code).length,0);
  assert.equal(cells(legacyRun({values:[good]},{legacy:null},cache),code).length,0);
});

test('税率和敏感性变动保留具体单位，未知单位和目录占位值不能进入清单',()=>{
  const tax='T031.tax_value', change='T038.change_value';
  const data=legacyRun({values:[
    legacyReceipt(tax,9,{rowKey:'tax:vat',unit:'%'}),
    legacyReceipt(tax,12,{rowKey:'tax:unknown',unit:'按税率单位'}),
    legacyReceipt(change,10,{rowKey:'change:growth',unit:'%'}),
    legacyReceipt(change,-5,{rowKey:'change:occupancy',unit:'百分点'}),
    legacyReceipt(change,99,{rowKey:'change:unknown',unit:'%或百分点'})
  ]});
  assert.deepEqual(cells(data,tax).map(row=>[row.value,row.unit]),[[9,'%']]);
  assert.deepEqual(cells(data,change).map(row=>[row.value,row.unit]),[[10,'%'],[-5,'百分点']]);
});

test('旧项目网页只取登记允许的字段，历史报价的日期、数值和网址保留，禁止不安全的网址',()=>{
  const code='T012.monthly_unit', date='T012.observed_date';
  const url='https://example.gov.cn/samples/2025';
  const web={sourceType:'web_research',scope:legacyScope,url,title:'历史报价原页',
    allowedFieldCodes:[code,date],content:'竞品平方米月租金：45元/m2/月。\n竞品调查日期：2025-09-01。\n可计租面积：999平方米。'};
  const receipt=legacyReceipt(code,60,{rowKey:'甲项目报价2024年',unit:'元/平方米/月',status:'candidate',url,source:'历史报价',location:'报价表第一行'});
  const materials=[web,{...web,url:'https://other:secret@example.gov.cn/'},{...web,url:'https://\\example.gov.cn/'},
    {...web,scope:{...legacyScope,projectId:'Q'}},{...web,scope:{...legacyScope,epoch:1}},{...web,scope:{userId:'A',projectId:'P'}}];
  const data=legacyRun({materials,values:[receipt,{...receipt,rowKey:'乙项目',url:'javascript:alert(1)'}]});
  assert.deepEqual(cells(data,code).map(c=>[c.value,c.url,c.status]),[[60,url,'candidate'],[45,url,'candidate']]);
  assert.deepEqual(cells(data,date).map(c=>[c.value,c.url]),[['2025-09-01',url]]);
  assert.equal(field(data,'T005.lettable_area').status,'missing');
});

test('旧 Word 的压平房源表、跨行租金表按原列和房源取数，不把无明确口径的面积与套数认成指标',()=>{
  const rentHead='序号\t项目名称\t用途\t辖区\t出租面积(㎡)\t预估租金(元/㎡/月)\t平均面积\n(㎡/套)\t平均单套租金(元/月)\t合计(元)\t';
  const material=file([
    '房源情况', '序号\t项目名称\t用途\t辖区\t改造面(㎡)\t面积比例\t套数\t\t1\t甲楼\t办公\t东城\t180\t60%\t3\t\t2\t乙楼\t商业\t西城区\t120\t40%\t2',
    '测算本项目预估出租收入与租金',
    rentHead+'\t1\t甲楼\t办公\t东城\t165\t50\t55\t2750\t8250\t\t2\t乙楼\t商业\t西城区\t110\t65\t55\t3575\t7150',
    '附：竞品出租与租金', rentHead+'\t1\t丙楼\t办公\t东城\t99\t88\t33\t2904\t8712'
  ].join('\n'),'兼容格式.doc');
  const data=legacyRun({materials:[material]});
  assert.deepEqual(cells(data,'T002.asset_name').map(c=>[c.value,c.status]),[['甲楼','candidate'],['乙楼','candidate']]);
  assert.deepEqual(cells(data,'T005.lettable_area').map(c=>[c.scopeLabel,c.value]),[['甲楼',165],['乙楼',110]]);
  assert.deepEqual(cells(data,'T015.proposed_rent').map(c=>[c.scopeLabel,c.value,c.unit,c.status]),
    [['甲楼',50,'元/m2/月','candidate'],['乙楼',65,'元/m2/月','candidate']]);
  for (const code of ['T002.existing_units','T002.existing_gfa','T005.planned_gfa','T005.planned_units','T012.monthly_unit']) {
    assert.equal(field(data,code).status,'missing');
  }
  assert.notEqual(cells(data,'T005.lettable_area')[0].recordKey,cells(data,'T005.lettable_area')[1].recordKey);
  assert.match(cells(data,'T015.proposed_rent')[1].location,/表格明细第2行.+第6列/);
});

test('旧合作清单保留每条地址与房型，单独识别明示的当前存量与首期年限',()=>{
  const word=file([
    '本次合作房源为依法登记的房屋，产权方拥有共计3套存量国有房屋，分布两处，总建筑面积约128.5平方米，详见附表。',
    '2.1 本协议首期合作期限为12年，自交付日起计算。',
    '附表: 合作房源清单',
    '序号\t详细地址\t所在区域\t面积(㎡)\t房屋类型\t房型\t\t1\t甲址1层\t北区\t100\t办公\t两房',
    '2\t乙址2层\t西区\t28.5\t商业\t一房'
  ].join('\n'),'合同.doc');
  const sheet=file([
    '[工作表 合作房源清单]', '序号,详细地址,所在区域,房屋面积(㎡),房屋类型,房型,备注',
    '1,"甲址,3层",北区,145,办公,三房,现场复核',
    '[工作表 竞品清单]', '序号,详细地址,所在区域,房屋面积(㎡),房屋类型,房型,备注',
    '1,他处,东区,150,办公,四房,与项目无关'
  ].join('\n'),'逐房清单.xlsx');
  const data=legacyRun({materials:[word,sheet]});
  assert.deepEqual(cells(data,'T002.address').map(c=>c.value),['甲址1层','乙址2层','甲址,3层']);
  assert.deepEqual(cells(data,'T002.existing_layout').map(c=>c.value),['两房','一房','三房']);
  assert.match(cells(data,'T002.address')[2].location,/工作表 合作房源清单，表格明细第1行/);
  assert.deepEqual(cells(data,'T002.existing_units').map(c=>[c.value,c.unit,c.scopeLabel,c.status]),[[3,'套','项目合计','candidate']]);
  assert.deepEqual(cells(data,'T020.first_term').map(c=>[c.value,c.unit,c.status]),[[12,'年','candidate']]);
  assert.equal(field(data,'T002.existing_gfa').status,'missing');
  const exact=legacyRun({materials:[{...word,content:word.content.replace('约128.5','为128.5')}]});
  assert.deepEqual(cells(exact,'T002.existing_gfa').map(c=>[c.value,c.unit,c.status]),[[128.5,'m2','candidate']]);
});

// The archived originals are personal materials outside the distributable source. Opt in for local acceptance.
if (process.env.GAIBAO_VERIFY_ORIGINALS === '1') {
  test('两份授权原件的保存哈希、网页解析、分房源取数与增量复用',async()=>{
    const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
    const mammoth=require('../mammoth.min.js');
    const base=path.join(__dirname,'..','outputs','report-import','1014-real-originals');
    const intake=JSON.parse(fs.readFileSync(path.join(base,'intake-20261014-075444.json'),'utf8').replace(/^\uFEFF/,''));
    const materials=[];
    for (const f of intake.files) {
      const buf=fs.readFileSync(path.join(base,'originals',f.name));
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex').toUpperCase(),f.sha256);
      const {value}=await mammoth.extractRawText({arrayBuffer:buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)});
      materials.push(file(value.replace(/\n{4,}/g,'\n\n').trim().slice(0,80000),f.name));
    }
    const cache=createCache(), result=run({materials},cache);
    const assets=cells(result,'T002.existing_gfa').filter(c=>c.scopeLabel!=='项目合计');
    const units=cells(result,'T002.existing_units').filter(c=>c.scopeLabel!=='项目合计');
    assert.equal(assets.length,6);assert.equal(units.length,6);
    assert.equal(Math.round(assets.reduce((s,c)=>s+c.value,0)*100)/100,5621.15);
    assert.equal(units.reduce((s,c)=>s+c.value,0),51);
    const rents=cells(result,'T015.proposed_rent');
    assert.equal(rents.length,12);assert.equal(new Set(rents.map(r=>r.scopeLabel)).size,6);
    assert.deepEqual(rents.filter(r=>r.scopeLabel==='银湖半山').map(r=>r.value),[40,41.18]);
    assert.match(result.diagnostics.join(' '),/6 处房源/);
    assert.equal(cells(result,'T025.investment').length,6);
    assert.equal(cells(result,'T025.quantity').length,0);
    assert.equal(Object.values(result.byCode).flatMap(f=>f.evidence).some(r=>r.status==='confirmed'),false);
    assert.equal(run({materials},cache).stats.reusedMaterials,2);
  });
}


