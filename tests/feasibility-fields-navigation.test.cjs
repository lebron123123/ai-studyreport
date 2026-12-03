'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const STUDY = 'system_test_database_navigation', RUN = 'system_test_database_run';
let browser, server, origin, catalog;

test.before(async () => {
  ({FIELD_CATALOG:catalog} = await import('../functions/api/_feasibility-field-catalog.js'));
  server = http.createServer((req,res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
    if (pathname.startsWith('/api/')) { res.writeHead(503).end('API must be intercepted'); return; }
    const file = path.resolve(ROOT,'.'+(pathname==='/'?'/index.html':pathname));
    if (!file.startsWith(ROOT+path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file,(error,data) => {
      if (error) { res.writeHead(404).end(); return; }
      const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.mp4':'video/mp4','.woff2':'font/woff2'};
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,...(process.env.CI?{}:{channel:'msedge'})});
});
test.after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});

async function app(t,suffix='/') {
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1680,height:1050}});
  t.after(()=>context.close());
  await context.addInitScript(()=>{
    localStorage.setItem('fs_user','[系统测试]数据库导航');
    localStorage.setItem('fs_token','synthetic-database-navigation-token');
  });
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const errors=[],consoleErrors=[],calls=[],served=[],state={values:[],version:0,researchVersion:1,failRead:false,failResearchSave:false,holdSave:null};
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin){await route.fulfill({status:204,body:''});return;}
    if(!url.pathname.startsWith('/api/')){served.push(url.pathname);await route.continue();return;}
    let input={};try{input=req.postDataJSON()||{};}catch{}
    const action=input.action||url.searchParams.get('action')||'';
    calls.push({path:url.pathname,method:req.method(),action});let body;
    if(url.pathname==='/api/feasibilityfields'){
      if(req.method()==='POST'){
        if(state.holdSave)await state.holdSave;
        assert.equal(input.expectedVersion,state.version);
        state.values=input.changes;state.version++;body={ok:true,version:state.version};
      }else if(state.failRead){await route.fulfill({status:503,json:{ok:false,error:'[系统测试]读取失败'}});return;}
      else body={ok:true,catalog,values:state.values,version:state.version,epoch:1,canEdit:url.searchParams.has('researchId'),canExportSchema:suffix.startsWith('/admin')};
    }else if(url.pathname==='/api/research'&&action==='list')body={ok:true,userId:91104,items:[{researchId:STUDY,title:'[系统测试]第一份研究'},{researchId:STUDY+'_2',title:'[系统测试]第二份研究'}],nextOffset:null};
    else if(url.pathname==='/api/research'&&action==='save'){
      if(state.failResearchSave)body={ok:false,error:'[系统测试]研究保存暂不可用'};
      else {state.researchVersion++;body={ok:true,userId:91104,researchId:input.researchId,runId:input.runId,epoch:1,acceptedVersion:state.researchVersion};}
    }
    else if(url.pathname==='/api/research'&&req.method()==='GET'){
      const id=url.searchParams.get('researchId')||STUDY;
      body={ok:true,userId:91104,study:{researchId:id,title:id===STUDY?'[系统测试]第一份研究':'[系统测试]第二份研究',status:'active',role:'owner',visibility:'private',version:1},run:{researchId:id,runId:id===STUDY?RUN:RUN+'_2',ordinal:1,status:'active',version:state.researchVersion,epoch:1,state:{}}};
    }else if(url.pathname==='/api/outlines')body={ok:true,list:[]};
    else if(url.pathname==='/api/calcconfig')body={ok:true,config:{}};
    else if(url.pathname==='/api/aireport'&&req.method()==='GET')body={ok:true,state:null};
    else if(url.pathname==='/api/webresearch'&&action==='listEvidence')body={ok:true,evidence:[]};
    else if(url.pathname==='/api/webresearch'&&action==='listRequirementRefinements')body={ok:true,refinements:{}};
    else if(url.pathname==='/api/reportlogic'&&action==='adminCapability')body={ok:true,isAdmin:false};
    else if(url.pathname==='/api/adminpass')body={ok:true};
    else body={ok:false,error:'此隔离测试禁止调用未列明接口'};
    await route.fulfill({status:200,json:body});
  });
  await page.goto(origin+suffix,{waitUntil:'load'});
  await page.waitForFunction(()=>typeof window.FeasibilityFieldsNavigation?.open==='function');
  return {page,errors,consoleErrors,calls,served,state};
}
async function ready(page){await page.locator('#fieldDatabaseRoot .ffdb [data-code="T001.study_name"]').waitFor();await page.waitForFunction(()=>!document.querySelector('.ffdb[data-busy]'));}
const input=page=>page.locator('[data-code="T001.study_name"] [data-prop=value]');
function clean(a){assert.deepEqual(a.errors,[]);assert.deepEqual(a.consoleErrors,[]);assert.equal(a.calls.some(c=>/\/(?:generate|extract|search)$/.test(c.path)),false);assert.ok(a.served.includes('/feasibility-fields-navigation.js'));}

test('navigation module defers only its successful calculation transfer and leaves failed transfers mounted',async t=>{
  const context=await browser.newContext();t.after(()=>context.close());const page=await context.newPage();
  await page.setContent('<div id="sheet"></div>');
  await page.evaluate(()=>{
    window.appMode='aireport';window.busy=false;window.disposed=0;
    window.FeasibilityFieldsUI={mount:async host=>{host.textContent='字段编辑';},canLeave:()=>!window.busy,dispose:()=>window.disposed++};
    window.renderTOC=()=>{};
    window.renderSheet=()=>{if(FeasibilityFieldsNavigation.beforeRender(appMode)===false)return false;if(appMode==='fieldDatabase')FeasibilityFieldsNavigation.mountPage(document.getElementById('sheet'));else document.getElementById('sheet').textContent=appMode;};
  });
  await page.addScriptTag({path:path.join(ROOT,'feasibility-fields-navigation.js')});
  await page.evaluate(()=>FeasibilityFieldsNavigation.open());
  assert.equal(await page.evaluate(async()=>FeasibilityFieldsNavigation.transferToCalculation(async()=>{busy=true;appMode='aireport';return false;})),false);
  assert.equal(await page.locator('#fieldDatabaseRoot').count(),1);
  await page.evaluate(()=>{busy=false;});
  assert.equal(await page.evaluate(async()=>FeasibilityFieldsNavigation.transferToCalculation(async()=>{busy=true;appMode='calc';renderSheet();if(!document.getElementById('fieldDatabaseRoot'))throw Error('premature disposal');if(FeasibilityFieldsNavigation.leave()!==false)throw Error('ordinary navigation escaped busy guard');return true;})),true);
  assert.equal(await page.locator('#sheet').innerText(),'calc');assert.equal(await page.evaluate(()=>disposed),1);
});

test('real homepage has a full page database, inline study selection, return and refresh',async t=>{
  const a=await app(t),{page}=a;
  await page.locator('[data-home="homeFieldDatabase"]').click();await ready(page);
  assert.equal(new URL(page.url()).hash,'#fieldDatabase');assert.equal(await page.locator('dialog.ffdb').count(),0);
  assert.equal(await page.locator('#sheet.field-database-sheet > #fieldDatabaseRoot').count(),1);
  assert.equal(await page.locator('[data-save]').count(),0);
  await page.locator('#fieldDatabaseResearch option[value="'+STUDY+'"]').waitFor({state:'attached'});
  await page.selectOption('#fieldDatabaseResearch',STUDY);await page.waitForURL('**?research='+STUDY+'#fieldDatabase');await ready(page);
  assert.equal(await page.locator('[data-save]').count(),1);assert.equal(await page.locator('#fieldDatabaseResearch').inputValue(),STUDY);
  await page.reload({waitUntil:'load'});await ready(page);
  assert.equal(new URL(page.url()).hash,'#fieldDatabase');assert.equal(await page.evaluate(()=>ResearchUI.current().study.researchId),STUDY);
  await page.locator('[data-close]').click();await page.locator('#airInput').waitFor();
  await page.locator('[data-home="homeFieldDatabase"]').click();await ready(page);
  await page.locator('#tocList .toc-item').filter({hasText:'返回首页'}).click();
  assert.equal(new URL(page.url()).hash,'');await page.locator('[data-home="homeFieldDatabase"]').waitFor();clean(a);
});

test('cancelled navigation keeps inputs, URL, research identity and repeated entry; saving blocks leaving',async t=>{
  const a=await app(t,'/?research='+STUDY+'&run='+RUN+'#fieldDatabase'),{page,state}=a;await ready(page);
  await input(page).fill('[系统测试]未保存字段');const before=page.url();
  await page.locator('[data-home="homeFieldDatabase"]').click();assert.equal(await input(page).inputValue(),'[系统测试]未保存字段');
  for(const action of [()=>page.locator('#tocList .toc-item').filter({hasText:'返回首页'}).click(),()=>page.locator('[data-report-import]').click(),()=>page.locator('#ubNew').click(),()=>page.locator('#ubLogout').click(),()=>page.selectOption('#fieldDatabaseResearch',STUDY+'_2')]){
    page.once('dialog',dialog=>dialog.dismiss());await action();
    assert.equal(page.url(),before);assert.equal(await input(page).inputValue(),'[系统测试]未保存字段');assert.equal(await page.evaluate(()=>ResearchUI.current().study.researchId),STUDY);
    assert.equal(await page.locator('#tocList [data-home="homeFieldDatabase"].active').count(),1);
    assert.equal(await page.locator('#tocList [data-report-import].active').count(),0);
  }
  assert.equal(a.calls.filter(c=>c.path==='/api/research'&&c.action==='save').length,0);
  state.failResearchSave=true;page.once('dialog',dialog=>dialog.accept());
  await page.selectOption('#fieldDatabaseResearch',STUDY+'_2');
  await page.locator('.field-database-picker [role=status]').filter({hasText:'研究保存暂不可用'}).waitFor();
  assert.equal(page.url(),before);assert.equal(await input(page).inputValue(),'[系统测试]未保存字段');
  assert.match(await page.locator('[data-dirty-count]').innerText(),/1 项修改未保存/);
  state.failResearchSave=false;
  let release;state.holdSave=new Promise(resolve=>release=resolve);
  await page.locator('[data-save]').click();await page.waitForFunction(()=>document.querySelector('.ffdb[data-busy]'));
  await page.locator('#tocList .toc-item').filter({hasText:'返回首页'}).click();assert.equal(page.url(),before);
  assert.match(await page.locator('.ffdb [data-status]').innerText(),/完成后再离开/);
  release();state.holdSave=null;await page.waitForFunction(()=>!document.querySelector('.ffdb[data-busy]'));
  assert.equal(await input(page).inputValue(),'[系统测试]未保存字段');
  await input(page).fill('[系统测试]同意离开后放弃');page.once('dialog',dialog=>dialog.accept());
  await page.selectOption('#fieldDatabaseResearch',STUDY+'_2');await page.waitForURL('**?research='+STUDY+'_2#fieldDatabase');await ready(page);
  assert.equal(await page.locator('#fieldDatabaseResearch').inputValue(),STUDY+'_2');clean(a);
});

test('admin full page restores its preceding page, survives refresh and remains a read-only catalog',async t=>{
  const a=await app(t,'/admin.html'),{page}=a;
  await page.locator('#listBox .empty').waitFor();
  await page.locator('.admin-nav-group').filter({hasText:'项目数据'}).locator('summary').click();
  await page.locator('#btnFieldDatabase').click();await ready(page);
  assert.equal(await page.locator('.main.field-database-main').count(),1);assert.equal(await page.locator('[data-save]').count(),0);assert.equal(await page.locator('dialog.ffdb').count(),0);
  assert.equal(await page.locator('#btnFieldDatabase').getAttribute('aria-current'),'page');
  await page.reload({waitUntil:'load'});await ready(page);assert.equal(new URL(page.url()).hash,'#fieldDatabase');
  await page.locator('[data-close]').click();await page.locator('#listBox .empty').waitFor();
  assert.equal(await page.locator('.main.field-database-main').count(),0);assert.equal(await page.locator('.main > h1').isVisible(),true);
  assert.equal(new URL(page.url()).hash,'');clean(a);
});
