require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
test('恢复卡片初始展开不触发保存，用户展开收起才保存',()=>{
 const src=fs.readFileSync('aireport.js','utf8');
 const start=src.indexOf("  document.querySelectorAll('.air-persistent-card').forEach");
 const end=src.indexOf("  document.querySelectorAll('.air-location-site-refresh')",start);
 let saves=0;const card={open:true,dataset:{airCard:'info'}};const collapsed={};
 vm.runInNewContext(src.slice(start,end),{document:{querySelectorAll:()=>[card]},aiReportCollapsedCards:collapsed,airSaveLocalState:()=>saves++});
 card.ontoggle();assert.equal(saves,0);
 card.open=false;card.ontoggle();assert.equal(saves,1);assert.equal(collapsed.info,true);
 card.ontoggle();assert.equal(saves,1);
 card.open=true;card.ontoggle();assert.equal(saves,2);assert.equal(collapsed.info,false);
});
test('关闭项目面板不等待报告保存，重复关闭安全且恢复原路由',async t=>{
 const browser=await chromium.launch({headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 const scripts=new Set(['project-workspace-ui.js','project-manager.js','project-map/portfolio-ui.mjs','project-map/portfolio-fields.mjs','project-map/portfolio-core.mjs','project-map/portfolio-location.mjs']);
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),file=url.pathname.slice(1);
   if(url.origin!=='http://report.test')return route.abort();
   if(!file)return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><textarea id="report"></textarea><script src="/project-workspace-ui.js"></script><script src="/project-manager.js"></script>'});
   if(scripts.has(file))return route.fulfill({contentType:'text/javascript',body:await fs.promises.readFile(path.resolve(__dirname,'..',file))});
   if(file==='api/projects')return route.fulfill({json:{ok:true,list:[],nextOffset:null}});
   if(file==='api/projectportfolio')return route.fulfill({json:{ok:true,items:[],nextOffset:null}});
   return route.fulfill({status:404});
 });
 const reportUrl='http://report.test/?research=example&run=first#aireport';
 await page.goto(reportUrl);
 await page.getByRole('textbox').fill('尚未保存的报告正文');
 await page.evaluate(()=>{
   history.replaceState({chapter:4},'');
   window.reportElement=document.querySelector('#report');
   window.saveCalls=0;
   window.ResearchUI={listRecords:async()=>({items:[],nextOffset:null})};
   const pending=new Promise(()=>{});
   window.openPanel=()=>ProjectManager.open({userId:'sample',preserveDraft:()=>{window.saveCalls++;return pending;}});
 });
 for(let opening=0;opening<2;opening++){
   await page.evaluate(()=>openPanel());
   assert.equal(new URL(page.url()).hash,'#investment/projects');
   const close=page.locator('#ppClose'),originalButton=await close.elementHandle();
   await close.click();
   await page.locator('#projPanel').waitFor({state:'detached'});
   const restoredHistoryLength=await page.evaluate(()=>history.length);
   await originalButton.evaluate(button=>button.click());
   await originalButton.dispose();
   assert.equal(await page.evaluate(()=>history.length),restoredHistoryLength,'重复关闭不能再添加一个历史记录');
   assert.equal(page.url(),reportUrl);
   assert.deepEqual(await page.evaluate(()=>({route:history.state,saves:saveCalls,sameReport:reportElement===document.querySelector('#report')})),
     {route:{chapter:4},saves:0,sameReport:true});
   assert.equal(await page.getByRole('textbox').inputValue(),'尚未保存的报告正文');
 }
 assert.deepEqual(errors,[]);
});
