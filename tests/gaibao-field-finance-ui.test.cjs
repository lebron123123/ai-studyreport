'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
let browser,catalog;
test.before(async()=>{
  ({FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js'));
  browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
});
test.after(async()=>{await browser?.close();});
async function fixture(t){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1100}});
  t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body style="font:15px Arial"></body></html>'}));
  await page.goto('http://finance-ui.test');
  await page.evaluate(catalog=>{
    window.calls=[];window.fieldCalls=[];window.readCount=0;window.enterResult=false;
    window.calcParams={area:800,units:12,deco:700,rent:50};window.aiReportSuggested={params:{area:900,units:13,deco:900,rent:60}};
    window.scope={userId:'test-user',researchId:'test-study',runId:'test-round',epoch:1,projectId:null,formalProjectId:'test-formal'};
    window.database={...scope,version:3,canEdit:true,hasMore:false,values:[]};
    const cell=(code,rowKey,value,unit='')=>({code,rowKey,value,status:'confirmed',source:(unit?'【取数单位：'+unit+'】 ':'')+'[系统测试]核对原件',version:2});
    for(const [row,area,units] of [['甲楼一房',600,10],['乙楼二房',400,5]])database.values.push(
      cell('T005.lettable_area',row,area),cell('T005.planned_units',row,units,'套'),cell('T005.area_basis',row,'合同计租面积'));
    for(const [row,amount] of [['甲楼首装',60],['乙楼首装',40]])database.values.push(
      cell('T025.investment',row,amount),cell('T025.item_name',row,row),cell('T025.price_tax_basis',row,'含税'),cell('T025.estimate_basis',row,'首次改造审定清单'));
    window.GaibaoSectionDataUI={
      databaseContext:async()=>{
        readCount++;if(window.holdRead)await new Promise(resolve=>{window.releaseRead=resolve;});
        if(window.readFailure)throw new Error(readFailure);
        return {context:{scope:structuredClone(scope),catalog},database:structuredClone(database)};
      },
      open:options=>{fieldCalls.push(options);}
    };
    window.airStartFullCalc=async(viewResult,selection)=>{
      calls.push(structuredClone({viewResult,selection}));
      if(window.holdEntry)await new Promise(resolve=>{window.releaseEntry=resolve;});
      if(window.entryFailure)throw new Error(entryFailure);
      return enterResult;
    };
  },catalog);
  for(const file of ['gaibao-section-data-structured.js','gaibao-section-data-market.js','gaibao-section-data-evidence.js','gaibao-field-finance.js','gaibao-field-finance-ui.js'])await page.addScriptTag({path:path.resolve(file)});
  await page.addStyleTag({path:path.resolve('gaibao-section-data.css')});
  return page;
}
const open=page=>page.evaluate(()=>GaibaoFieldFinanceUI.open());
async function selectAll(page){
  for(const group of ['data-property','data-cost','data-confirm']){
    for(const box of await page.locator('['+group+']').all())await box.check();
  }
  await page.locator('[data-note]').fill('[系统测试]两处房源同一改造方案，首次改造费用明细无重叠');
}
async function preview(page){await page.locator('[data-preview]').click();await page.locator('[data-apply]').waitFor();}
async function approve(page){for(const box of await page.locator('[data-replace]').all())await box.check();}

test('加载时显示进度且重复打开只保留一个窗口；空库提示补充资料，关闭后可重新进入',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{holdRead=true;database.values=[];void GaibaoFieldFinanceUI.open();});
  assert.match(await page.locator('[data-status]').innerText(),/正在读取/);
  await open(page);assert.equal(await page.locator('dialog').count(),1);assert.equal(await page.evaluate(()=>readCount),1);
  await page.evaluate(()=>{holdRead=false;releaseRead();});
  await page.locator('[data-preview]').waitFor();assert.equal(await page.locator('[data-preview]').isDisabled(),true);
  assert.match(await page.locator('[data-status]').innerText(),/尚无房源户型记录.*尚无改造费用记录/);
  await page.locator('[data-fields]').click();assert.deepEqual(await page.evaluate(()=>fieldCalls),[{stage:'finance'}]);
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});
  await open(page);assert.equal(await page.locator('dialog').count(),1);assert.equal(await page.evaluate(()=>readCount),2);
});

test('读取失败能在原窗口重试；关闭后晚到数据不会重新打开或写入新窗口',async t=>{
  const page=await fixture(t);await page.evaluate(()=>window.readFailure='[系统测试]服务暂不可用');await open(page);
  assert.match(await page.locator('[data-status]').innerText(),/读取失败.*服务暂不可用/);
  assert.equal(await page.locator('[data-apply]').count(),0);
  await page.evaluate(()=>window.readFailure='');await page.locator('[data-retry]').click();await page.locator('[data-preview]').waitFor();
  assert.equal(await page.locator('[data-property]').count(),2);assert.equal(await page.locator('dialog').count(),1);
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});
  await page.evaluate(()=>{window.holdRead=true;void GaibaoFieldFinanceUI.open();});
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});
  await page.evaluate(()=>{holdRead=false;releaseRead();});assert.equal(await page.locator('dialog').count(),0);
});

test('选定房源费用后实际预览差异；人工值逐项批准才能将完整计划交给全量测算',async t=>{
  const page=await fixture(t);await open(page);await selectAll(page);await preview(page);
  assert.match(await page.locator('[data-preview-body]').innerText(),/100 万元/);
  assert.equal(await page.locator('[data-replace]').count(),3);
  const rows=await page.locator('[data-preview-body] tbody tr').allTextContents();
  assert.match(rows[0],/800.*1000/);assert.match(rows[1],/12.*15/);assert.match(rows[2],/700.*1000/);
  await page.locator('[data-apply]').click();assert.match(await page.locator('[data-status]').innerText(),/须明确确认后才替换/);
  assert.equal(await page.evaluate(()=>calls.length),0);
  await page.locator('[data-replace="area"]').check();await page.locator('[data-apply]').click();assert.equal(await page.evaluate(()=>calls.length),0);
  await approve(page);await page.evaluate(()=>{window.holdEntry=true;window.enterResult=true;});
  await page.locator('[data-apply]').click();assert.equal(await page.locator('[data-apply]').isDisabled(),true);
  assert.equal(await page.evaluate(()=>calls.length),1);
  const passed=await page.evaluate(()=>calls[0]);
  assert.equal(passed.viewResult,false);assert.deepEqual(passed.selection.approvedReplacements,['area','units','deco']);
  assert.deepEqual(passed.selection.fieldPlan.proposed,{area:1000,units:15,deco:1000});
  assert.deepEqual(passed.selection.fieldPlan.selection.areaRows,['甲楼一房','乙楼二房']);
  assert.equal(passed.selection.fieldPlan.scope.researchId,'test-study');
  assert.equal(await page.evaluate(()=>calcParams.area),800);
  await page.evaluate(()=>releaseEntry());await page.locator('dialog').waitFor({state:'detached'});
});

test('预览基线与入口一致：无人工参数时使用AI建议，空人工对象不被AI建议覆盖',async t=>{
  const page=await fixture(t);await page.evaluate(()=>window.calcParams=null);await open(page);await selectAll(page);await preview(page);
  let rows=await page.locator('[data-preview-body] tbody tr').allTextContents();
  assert.match(rows[0],/900.*1000/);assert.match(rows[1],/13.*15/);assert.match(rows[2],/900.*1000/);
  await approve(page);await page.locator('[data-apply]').click();
  assert.equal(await page.evaluate(()=>calls[0].selection.fieldPlan.changes[0].before),900);
  await page.evaluate(()=>window.calcParams={});await preview(page);
  assert.equal(await page.locator('[data-replace]').count(),0);rows=await page.locator('[data-preview-body] tbody tr').allTextContents();
  assert.match(rows[0],/未填.*1000/);await page.locator('[data-apply]').click();
  assert.deepEqual(await page.evaluate(()=>calls[1].selection.approvedReplacements),[]);
});

test('更改房源、费用、范围说明、总额模式和核对勾选，立即使旧预览失效',async t=>{
  const page=await fixture(t);await open(page);await selectAll(page);
  for(const change of [
    ()=>page.locator('[data-property]').first().uncheck(),
    ()=>page.locator('[data-cost]').first().uncheck(),
    ()=>page.locator('[data-note]').fill('新的范围'),
    ()=>page.locator('[data-cost-mode]').selectOption('total'),
    ()=>page.locator('[data-confirm]').first().uncheck()
  ]){
    await page.locator('[data-cost-mode]').selectOption('detail');await selectAll(page);await preview(page);await approve(page);
    await change();assert.equal(await page.locator('[data-apply]').count(),0);
    assert.match(await page.locator('[data-preview-body]').innerText(),/所选范围已改变/);
  }
  assert.equal(await page.evaluate(()=>calls.length),0);
});

test('预览后人工参数变化会被拦截；取数错误、只读权限和入口失败均保留当前窗口',async t=>{
  const page=await fixture(t);await open(page);await selectAll(page);await preview(page);await approve(page);
  await page.evaluate(()=>calcParams.area=801);await page.locator('[data-apply]').click();
  assert.match(await page.locator('[data-status]').innerText(),/已被修改/);assert.equal(await page.evaluate(()=>calls.length),0);
  await preview(page);await approve(page);await page.evaluate(()=>window.entryFailure='[系统测试]数据库版本已变化');await page.locator('[data-apply]').click();
  assert.match(await page.locator('[data-status]').innerText(),/数据库版本已变化/);assert.equal(await page.locator('[data-apply]').isDisabled(),false);
  await page.locator('[data-cost-mode]').selectOption('total');await page.locator('[data-preview]').click();
  assert.match(await page.locator('[role="alert"]').innerText(),/只能选一条总额/);assert.equal(await page.locator('[data-apply]').count(),0);
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});
  await page.evaluate(()=>{database.canEdit=false;window.entryFailure='';});await open(page);await selectAll(page);await page.locator('[data-preview]').click();
  assert.match(await page.locator('[role="alert"]').innerText(),/没有编辑权限/);assert.equal(await page.locator('[data-apply]').count(),0);
});
