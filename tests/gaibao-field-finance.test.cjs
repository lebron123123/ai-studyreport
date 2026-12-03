const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Finance=require('../gaibao-field-finance.js');
const Evidence=require('../gaibao-section-data-evidence.js');
let catalog,engine;
before(async()=>{
  ({FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js'));
  const box={window:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../nrcalc.js'),'utf8'),box);engine=box.window.NRCalc;
});
const scope={userId:'owner',projectId:null,formalProjectId:'formal-A',researchId:'study-A',runId:'round-A',epoch:4};
const copy=x=>JSON.parse(JSON.stringify(x));
const cell=(code,rowKey,value,unit='')=>({code,rowKey,value,status:'confirmed',source:(unit?'【取数单位：'+unit+'】 ':'')+'已核对方案原件第 3 页',version:2});
function setup(){
  const values=[];
  for(const [rowKey,area,units] of [['甲楼一房',600,10],['乙楼二房',400,5]]) values.push(
    cell('T005.lettable_area',rowKey,area),cell('T005.planned_units',rowKey,units,'套'),
    cell('T005.area_basis',rowKey,'改造完成后合同计租面积'),cell('T005.planned_gfa',rowKey,area*1.2));
  for(const [rowKey,value] of [['甲楼首装',60],['乙楼首装',40]]) values.push(
    cell('T025.item_name',rowKey,rowKey),cell('T025.investment',rowKey,value),
    cell('T025.price_tax_basis',rowKey,'含税'),cell('T025.estimate_basis',rowKey,'首次硬装和设备，核定方案预算'));
  return {scope:copy(scope),catalog,params:{area:800,units:12,deco:700,rent:50,startup:9},
    database:{...scope,version:3,canEdit:true,values},selection:{version:3,areaRows:['甲楼一房','乙楼二房'],unitRows:['甲楼一房','乙楼二房'],
      costRows:['甲楼首装','乙楼首装'],costMode:'detail',scopeNote:'批准方案 A，两处房源全部户型及首次改造费用，未重复计算',
      scopeConfirmed:true,nonOverlapping:true,initialRenovationOnly:true,commonPricingArea:true}};
}
function good(){const input=setup(),result=Finance.buildPlan(input);assert.equal(result.ok,true,JSON.stringify(result));return {input,plan:result.plan};}
const options=(input,params=input.params)=>({scope:input.scope,version:input.database.version,params});
const rejects=(input,code)=>{const r=Finance.buildPlan(input);assert.equal(r.ok,false);assert.ok(r.errors.some(e=>e.code===code),JSON.stringify(r));return r;};

test('多房源固定计租面积和套数；费用万元换算等效单价；真实测算收入、首次借款与运营费勾稽',()=>{
  const {input,plan}=good();
  assert.deepEqual(plan.proposed,{area:1000,units:15,deco:1000});assert.equal(plan.totalInvestmentWan,100);
  const applied=Finance.applyPlan(plan,{...options(input),approvedReplacements:['area','units','deco']});
  assert.equal(applied.ok,true);assert.equal(applied.params.startup,9);assert.equal(input.params.area,800);
  const params={...applied.params,buildStart:2026,buildYears:1,operateYears:3,firstMonths:12,
    rentSpan:3,rentRate:0,stableOcc:1,rampOcc:1,collect:20,decoInt:10,decoRatio:0.3,
    unitCost:100,loanRate:3,discount:6,firstDecoLoanPct:80};
  const result=engine.calc(engine.fromParams(params));
  assert.equal(result.income[2027].rent,60);assert.equal(result.summary.totalLoan,80);
  assert.equal(result.cost[2027].opRecurring,1.8);
  assert.equal(plan.cells.some(c=>c.code==='T005.planned_gfa'),false);
});

test('已有人工数值、0 值不被默默覆盖；确认前改动原值、换研究及旧版本均拒绝',()=>{
  const {input,plan}=good();
  assert.equal(Finance.applyPlan(plan,options(input)).errors[0].code,'manual_protection');
  assert.equal(Finance.applyPlan(plan,{...options(input),approvedReplacements:['area']}).ok,false);
  assert.equal(Finance.applyPlan(plan,{...options(input,{...input.params,area:801}),approvedReplacements:['area','units','deco']}).ok,false);
  for(const change of [{scope:{...scope,runId:'round-B'}},{scope:{...scope,formalProjectId:'formal-B'}},{version:4}])
    assert.equal(Finance.applyPlan(plan,{...options(input),approvedReplacements:['area','units','deco'],...change}).ok,false);
  input.params={area:0,units:0,deco:0};const zeroBaseline=Finance.buildPlan(input).plan;
  assert.equal(zeroBaseline.changes.filter(c=>c.requiresApproval).length,3);
  const missing=setup();missing.params={rent:50};
  const emptyPlan=Finance.buildPlan(missing).plan;
  assert.equal(Finance.applyPlan(emptyPlan,options(missing)).ok,true);
});

test('0 是有效值；面积 0、费用 0 可保留；面积 0 但仍有费用不能虚构单价',()=>{
  const input=setup();
  for(const c of input.database.values) if(['T005.lettable_area','T005.planned_units','T025.investment'].includes(c.code))c.value=0;
  assert.deepEqual(Finance.buildPlan(input).plan.proposed,{area:0,units:0,deco:0});
  input.database.values.find(c=>c.code==='T025.investment').value=1;
  rejects(input,'zero_area');
});

test('不能把建筑面积当计租面积、房间当套数、不同房源范围凑数；无来源或冲突不可用',()=>{
  let input=setup();input.database.values=input.database.values.filter(c=>c.code!=='T005.lettable_area');rejects(input,'record');
  input=setup();input.database.values.find(c=>c.code==='T005.planned_units').source='【取数单位：间】 原件';rejects(input,'unit');
  input=setup();input.selection.unitRows=['甲楼一房'];rejects(input,'property_scope');
  input=setup();input.database.values.find(c=>c.code==='T005.area_basis').value='套内面积';rejects(input,'area_basis');
  input=setup();input.database.values.find(c=>c.code==='T005.lettable_area').source='';rejects(input,'unconfirmed');
  input=setup();input.database.values.push({...input.database.values[0],value:999});rejects(input,'record');
  input=setup();input.database.values[0].status='draft';rejects(input,'unconfirmed');
  input=setup();input.database.values[0].value=-1;rejects(input,'number');
});

test('费用明细与总额二选一；重复、税口径、工程量单价与金额不一致阻断',()=>{
  let input=setup();input.selection.costMode='total';rejects(input,'cost_total');
  input=setup();input.selection.costRows.push('甲楼首装');rejects(input,'duplicate');
  input=setup();input.selection.nonOverlapping=false;rejects(input,'nonOverlapping');
  input=setup();input.database.values.find(c=>c.code==='T025.price_tax_basis').value='不含税';rejects(input,'tax_basis');
  input=setup();input.database.values.push(cell('T025.quantity','甲楼首装',600,'m2'),cell('T025.quantity_unit','甲楼首装','平方米'),cell('T025.unit_price','甲楼首装',1000,'元/m2'));
  assert.equal(Finance.buildPlan(input).ok,true);
  input.database.values.find(c=>c.code==='T025.unit_price').value=1100;rejects(input,'cost_check');
  input.database.values.find(c=>c.code==='T025.unit_price').value=1000;
  input.database.values.find(c=>c.code==='T025.quantity_unit').value='台';rejects(input,'quantity_unit');
  input=setup();input.database.values.find(c=>c.code==='T025.investment').source='【取数单位：元】 尚未换算';rejects(input,'unit');
});

test('字段全量身份、权限、分页、字段自身轮次和修订号检查不能跳过',()=>{
  for(const change of [{canEdit:false},{hasMore:true},{runId:'other'},{formalProjectId:'other'},{ok:false}]) {
    const input=setup();Object.assign(input.database,change);assert.equal(Finance.buildPlan(input).ok,false);
  }
  let input=setup();input.database.values[0].runId='other';rejects(input,'record');
  input=setup();input.database.values[0].version=99;rejects(input,'unconfirmed');
  input=setup();input.selection.version=2;rejects(input,'version');
  input=setup();input.selection.scopeNote='';rejects(input,'scope_note');
});

test('冻结原始分项、身份和参数；刷新后回读同一份证据，不让后改参数和损坏快照冒充采用',()=>{
  const {input,plan}=good(),params={...input.params,...plan.proposed};
  const frozen=Finance.freezePlan(plan,options(input,params));assert.equal(frozen.ok,true);
  const snapshot={id:'snapshot-1',version:1,params,fieldInputs:frozen.fieldInputs};
  const read=(opts={})=>Finance.readFrozenEvidence({scope:input.scope,params,snapshot:copy(snapshot),catalog,...opts});
  const restored=read();assert.equal(restored.ok,true);assert.equal(restored.cells.length,14);
  assert.equal(read({params:{...params,deco:2}}).ok,false);
  assert.equal(read({scope:{...scope,epoch:5}}).ok,false);
  assert.equal(read({scope:{...scope,formalProjectId:'formal-other'}}).ok,false);
  const damaged=copy(snapshot);damaged.fieldInputs.cells[0].value=999;assert.equal(read({snapshot:damaged}).ok,false);
  const data=Evidence.collect({scope,catalog,database:input.database,finance:{projectId:null,params,snapshot}});
  for(const code of ['T005.lettable_area','T005.planned_units','T025.investment']) {
    assert.equal(data.byCode[code].status,'confirmed');
    assert.equal(data.byCode[code].evidence.filter(c=>c.kind==='finance').length,2);
  }
  const rejected=Evidence.collect({scope,catalog,finance:{params:{...params,deco:2000},snapshot}});
  assert.equal(rejected.byCode['T025.investment'].evidence.length,0);
  assert.ok(rejected.diagnostics.some(s=>s.includes('不一致')));
  assert.deepEqual(Finance.readFrozenEvidence({snapshot:{},scope,catalog,params}).cells,[]);
});

test('采用方案被改写时不会冻结或替换参数；冻结不改原方案或字段库',()=>{
  const {input,plan}=good(),before=copy(input),params={...input.params,...plan.proposed};
  assert.equal(Finance.freezePlan(plan,options(input,params)).ok,true);assert.deepEqual(input,before);
  plan.proposed.deco=1;
  assert.equal(Finance.applyPlan(plan,{...options(input),approvedReplacements:['area','units','deco']}).ok,false);
  assert.equal(Finance.freezePlan(plan,options(input,params)).ok,false);
});
