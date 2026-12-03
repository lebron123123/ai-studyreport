'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

test('AI可研对话利用可用宽度，预览并列及窄屏恢复均可操作', {timeout:90000}, async t => {
  const root=path.resolve(__dirname,'..'), origin='http://layout.local';
  const {publicStaticPath}=await import('../local-server/static-policy.js');
  const browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const errors=[], paid=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin||!publicStaticPath(url.pathname))return route.abort();
    if(url.pathname.startsWith('/api/')){
      if(/generate|websearch|agentjobs|reportexecution/.test(url.pathname))paid.push(url.pathname);
      return route.fulfill({json:{ok:true,list:[],items:[],nextOffset:null}});
    }
    const file=path.join(root,decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
    try{return route.fulfill({contentType:mime[path.extname(file)]||'application/octet-stream',body:await fs.readFile(file)});}
    catch{return route.fulfill({status:404});}
  });
  await page.addInitScript(()=>{
    localStorage.setItem('fs_user','[系统测试]可研布局');
    localStorage.setItem('fs_token','isolated-test-only');
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>typeof renderAiReportModule==='function');
  const enter=()=>page.evaluate(()=>{appMode='aireport';calcType='gaibao';renderTOC();renderSheet();});
  await enter();
  const chat=page.locator('.air-chat-pane'), shell=page.locator('.air-shell');
  async function verifyInput(){
    const input=page.locator('#airInput');
    await input.fill('布局验收，只填写，不发送');
    assert.equal(await input.inputValue(),'布局验收，只填写，不发送');
    const b=await input.boundingBox();
    assert.ok(b.x>=0&&b.x+b.width<=page.viewportSize().width+1);
    const fits=await shell.evaluate(el=>el.scrollWidth<=el.clientWidth+1);
    assert.equal(fits,true,'对话内容不能横向撑出可用区域');
  }
  assert.ok((await chat.boundingBox()).width>1000,'1440屏幕单栏对话应超过旧860纸面宽度');
  await verifyInput();
  const shots=path.join(root,'outputs','1122-database-readiness');
  if(process.env.DATABASE_READINESS_SCREENSHOTS==='1'){
    await fs.mkdir(shots,{recursive:true});
    await page.screenshot({path:path.join(shots,'01-对话区域加宽.png')});
  }
  await page.setViewportSize({width:1920,height:1080});
  await shell.evaluate(el=>el.classList.remove('solo'));
  const wide=await chat.boundingBox(), preview=await page.locator('#airDocPane').boundingBox();
  assert.ok(wide.width>700&&preview.width>700);
  assert.ok(preview.x>=wide.x+wide.width);
  await verifyInput();
  await shell.evaluate(el=>el.classList.add('chat-collapsed'));
  assert.equal(await chat.isVisible(),false);
  await shell.evaluate(el=>el.classList.remove('chat-collapsed'));
  assert.equal(await chat.isVisible(),true);
  for(const width of [1024,390]){
    await page.setViewportSize({width,height:900});
    const c=await chat.boundingBox(), p=await page.locator('#airDocPane').boundingBox();
    assert.ok(p.y>=c.y+c.height-1,'窄屏上下排列');
    await verifyInput();
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>{appMode='home';renderTOC();renderSheet();});
  await enter();
  assert.equal(await page.locator('.air-shell.solo').count(),1);
  await verifyInput();

  await page.waitForFunction(()=>!aiReportRestoreLoading);
  await page.evaluate(()=>{
    aiReportExtracted={calcType:'gaibao',businessScenario:'housing_conversion'};
    aiReportChat=[{role:'assistant',kind:'materialResult',id:1},...Array.from({length:35},(_,i)=>({role:'assistant',kind:'text',id:i+2,content:'模拟恢复的第 '+i+' 条聊天记录'}))];
    renderAiReportMsgs();
  });
  const checklist=page.getByRole('button',{name:'项目指标清单',exact:true});
  const materials=page.locator('#airMsgs [data-air-msg-kind="materialResult"]');
  assert.equal(await materials.isVisible(),true);
  assert.equal(await page.locator('[data-module="sectionData"]').count(),1);
  assert.equal(await page.locator('[data-module="fieldFinance"]').count(),1);
  const conversation=page.locator('#airConversationScroll');
  const composerBefore=await page.locator('.air-composer').boundingBox();
  const desktopTop=(await checklist.boundingBox()).y;
  assert.ok(await conversation.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;})>200);
  assert.equal((await page.locator('.air-composer').boundingBox()).y,composerBefore.y);
  assert.equal((await checklist.boundingBox()).y,desktopTop);

  const tools=page.locator('.air-toolbar-menu').filter({hasText:'项目工具'});
  await tools.locator('summary').click();
  assert.equal(await tools.getByRole('button',{name:'字段带入财务'}).isVisible(),true);
  await tools.getByRole('button',{name:'字段带入财务'}).focus();
  await page.keyboard.press('Escape');
  assert.equal(await tools.getByRole('button',{name:'字段带入财务'}).isVisible(),false);
  const research=page.locator('.air-research-menu');
  await research.locator('summary').click();
  assert.equal(await research.getByRole('button',{name:'本项目重新开始'}).isVisible(),true);
  await research.locator('summary').click();

  await page.setViewportSize({width:390,height:900});
  await page.evaluate(()=>window.scrollTo(0,750));
  await page.waitForFunction(()=>window.scrollY>500);
  assert.ok((await checklist.boundingBox()).y<170,'窄屏下滚后仍可直接点顶部指标清单');
  await checklist.click();
  const dialog=page.getByRole('dialog',{name:'项目指标清单'});
  await dialog.waitFor({state:'visible'});
  await dialog.getByRole('button',{name:'关闭'}).click();
  await dialog.waitFor({state:'hidden'});
  await checklist.click();
  await dialog.waitFor({state:'visible'});
  await dialog.getByRole('button',{name:'关闭'}).click();

  await page.evaluate(()=>{chapters=[{cn:'一',name:'测试项目总论',checked:true,sections:[{t:'测试小节',content:'隔离测试正文'}]}];});
  const report=page.getByRole('button',{name:'报告预览',exact:true});
  await report.click();
  const doc=page.locator('#airDocPane');
  await doc.locator('.air-doc-head').waitFor({state:'visible'});
  assert.equal(await report.getAttribute('aria-expanded'),'true');
  await doc.locator('.air-doc-close').click();
  assert.equal(await report.getAttribute('aria-expanded'),'false');
  await report.click();
  assert.equal(await doc.locator('.air-doc-head').isVisible(),true);
  assert.deepEqual(errors,[]);
  assert.deepEqual(paid,[]);
});
