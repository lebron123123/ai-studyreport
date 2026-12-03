import '../scripts/windows-browser-lockout-guard.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {publicStaticPath} from '../local-server/static-policy.js';
import {createRagObjectStore} from '../local-server/rag-object-store.js';
import {signToken} from '../functions/api/_auth.js';

const require=createRequire(import.meta.url), requireServer=createRequire(new URL('../local-server/package.json',import.meta.url));
const {chromium}=require('playwright'), XLSX=require('../xlsx.full.min.js');
const {Hono}=requireServer('hono'), {serve}=requireServer('@hono/node-server'), {serveStatic}=requireServer('@hono/node-server/serve-static');
const target=testDatabaseUrl();

// Real repository pages and API handlers; dedicated local DB, no provider credentials or external work endpoints.
async function openTestSite(env, modelRequests) {
  const app=new Hono();
  const read=new Set(['research','researchmaterials','feasibilityfields','calcconfig','outlines','reportlogic','reporttables','projects','aireport','calcexperience','knowledge']);
  const write=new Set(['research','researchmaterials','feasibilityfields']);
  app.all('/api/:name',async c=>{
    const name=c.req.param('name'),method=c.req.method;
    if(/generate|agentjobs|reportexecution|websearch|provider/.test(name)) modelRequests.push(name);
    const archiveRead=name==='webresearch'&&method==='POST'&&(await c.req.raw.clone().json()).action==='listEvidence';
    if(!archiveRead&&!(method==='GET'?read:method==='POST'?write:new Set()).has(name))return c.json({ok:false,error:'未开放此验收接口'},403);
    const mod=await import('../functions/api/'+name+'.js');
    return mod[method==='GET'?'onRequestGet':'onRequestPost']({env,request:c.req.raw,waitUntil:p=>p.catch(()=>{})});
  });
  app.use('/*',async(c,next)=>publicStaticPath(c.req.path)?next():c.text('Not found',404));
  app.use('/*',serveStatic({root:'.'}));
  const server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
  if(!server.listening)await once(server,'listening');
  return {server,origin:'http://127.0.0.1:'+server.address().port};
}

test('网页字段库的竞品、采用租金、财务快照、小节依据与三份下载实际贯通', {skip:!target,timeout:240000}, async t=>{
  const DB=createD1Shim(target),name='[系统测试]字段验收'+crypto.randomUUID().slice(0,8);
  const tempRoot=path.resolve(os.tmpdir()),objectRoot=await mkdtemp(path.join(tempRoot,'field-test-'));
  assert.equal(path.dirname(objectRoot),tempRoot);
  assert.match(path.basename(objectRoot),/^field-test-[a-z0-9]+$/i);
  t.after(()=>rm(objectRoot,{recursive:true,force:true}));
  const env={DB,RAG_OBJECTS:createRagObjectStore(objectRoot),DEPLOY_MODE:'local',SESSION_SECRET:crypto.randomUUID(),ADMIN_USERS:name,RESEARCH_IDENTITY_ENABLED:'1',RESEARCH_STORAGE_V2:'1'};
  const modelRequests=[],errors=[],alerts=[],workbooks={},downloads=new Map();
  const {server,origin}=await openTestSite(env,modelRequests);
  let browser;
  t.after(async()=>{
    await browser?.close();
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    await DB._close();
  });
  const uid=(await DB.prepare('INSERT INTO users(username,pass_hash,salt,created_at) VALUES(?,?,?,?) RETURNING id')
    .bind(name,'disabled-no-login','disabled',Date.now()).first()).id;
  const token=await signToken(env,uid,name);
  const title='[系统测试]非居改保字段验收';
  async function research(payload) {
    const response=await fetch(origin+'/api/research',{method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...payload,requestId:crypto.randomUUID()})});
    const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;
  }
  const {researchId,runId}=await research({action:'create',title});
  await research({action:'save',researchId,runId,epoch:1,expectedVersion:1,state:{draft:{
    domainKey:'baozhang_gaibao',appMode:'aireport',calcType:'gaibao',
    project:{name:title,businessScenario:'housing_conversion'},chapters:[{cn:'三',name:'项目市场分析',sections:[{t:'竞品与租金水平分析',numeric:true,content:'[系统测试]保留既有市场正文'}]}]
  }}});
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1500,height:940},acceptDownloads:true});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(({token,name})=>{localStorage.setItem('fs_token',token);localStorage.setItem('fs_user',name);},{token,name});
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async d=>{if(d.type()==='alert')alerts.push(d.message());await d.accept();});
  const dialog=page.locator('#sheet section.ffdb'), entry=page.locator('.air-module-bar [data-module="fieldDatabase"]');
  const projectTools=page.locator('.air-project-tools').locator('..').locator('summary');
  async function retained(stage) {
    const rows=await page.evaluate(()=>chapters.flatMap(c=>c.sections.map(s=>[c.name,s.t,s.content?.slice(0,60)])));
    assert.ok(rows.some(r=>r[2]==='[系统测试]保留既有市场正文'),stage+'：'+JSON.stringify(rows.filter(r=>r[2]||r[0].includes('市场'))));
  }
  async function openRent() {
    await projectTools.click();
    await entry.click();
    assert.equal(await page.locator('dialog.ffdb').count(),0,'字段库使用整页，不创建弹窗');
    assert.equal(new URL(page.url()).hash,'#fieldDatabase');
    await dialog.locator('[data-mode=rent]').click();
    await dialog.locator('[data-quote]').waitFor();
  }
  async function save(action,button) {
    const [response]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/feasibilityfields'&&r.request().method()==='POST'&&r.request().postDataJSON().action===action),
      dialog.locator(button).click()]);
    const result=await response.json();assert.equal(response.status(),200,JSON.stringify(result));
    await dialog.locator('[data-status]').filter({hasText:/字段已保存|项目租金已确认/}).waitFor();
    return result;
  }
  const evidenceDir=process.env.FIELD_ACCEPTANCE_EVIDENCE==='1'?path.resolve('outputs','field-database-acceptance-'+Date.now()):null;
  await page.goto(origin+'/?'+new URLSearchParams({research:researchId,run:runId})+'#aireport');
  await openRent();
  await retained('初次打开研究');
  await dialog.locator('[data-empty]').waitFor();
  const quotes=[{name:'[系统测试]竞品甲',price:60,kind:'挂牌',source:'试验调查表第1行'},{name:'[系统测试]竞品乙',price:70,kind:'访谈报价',source:'试验访谈记录第2页'}];
  const original=Buffer.from('仅供隔离验收。竞品甲挂牌单价60元/㎡/月。');
  for(const item of quotes){
    await dialog.locator('[data-quote]').click();
    const row=dialog.locator('[data-quote-row]').last();
    for(const [code,value] of Object.entries({sample_ref:item.name,observed_date:'2026-10-22',price_kind:item.kind,monthly_unit:item.price,room_type:'一居室',area_basis:'建筑面积',discount_note:'不含管理费'})){
      await row.locator('[data-code="T012.'+code+'"] [data-prop=value]').fill(String(value));
    }
    await row.locator('[data-code="T012.monthly_unit"] [data-prop=source]').fill(item.source);
    if(item===quotes[0]){
      await row.locator('[data-attach]').setInputFiles({name:'[系统测试]调查原始记录.txt',mimeType:'text/plain',buffer:original});
      await row.locator('[data-read-file]').waitFor();
    }
  }
  assert.equal((await save('save','[data-save]')).version,1);
  await page.reload();
  await dialog.locator('[data-mode=rent]').click();
  await dialog.locator('[data-quote-row]').first().waitFor();
  assert.equal(new URL(page.url()).hash,'#fieldDatabase','研究刷新保留整页数据库');
  assert.equal(await dialog.locator('[data-quote-row]').count(),2,'刷新按同一研究轮次读回已保存报价');
  await retained('整页数据库直接刷新');
  await dialog.locator('[data-close]').click();
  await page.reload();await openRent();
  await retained('竞品保存后刷新');
  const rows=dialog.locator('[data-quote-row]');assert.equal(await rows.count(),2);
  for(const item of quotes){
    const row=rows.filter({has:page.locator('summary',{hasText:item.name})});
    await row.locator('summary').click();
    assert.equal(await row.locator('[data-code="T012.monthly_unit"] [data-prop=value]').inputValue(),String(item.price));
    assert.equal(await row.locator('[data-code="T012.monthly_unit"] [data-prop=source]').inputValue(),item.source);
    if(item===quotes[0]){
      const [file]=await Promise.all([page.waitForEvent('download'),row.locator('[data-read-file]').click()]);
      assert.deepEqual(await readFile(await file.path()),original);
    }
    await row.locator('[data-basis]').check();
  }
  const source='试验定价说明：比较两处不含管理费的挂牌及访谈报价后，统一采用66元。';
  await dialog.locator('[data-rent=value]').fill('66');
  await dialog.locator('[data-rent=source]').fill(source);
  await dialog.locator('[data-rent=uniform]').check();
  assert.equal((await save('confirmRent','[data-confirm]')).version,2);
  await dialog.locator('[data-close]').click();
  await page.reload();await openRent();
  await retained('确认统一租金后刷新');
  assert.match(await dialog.locator('.ffdb-adopted').innerText(),/66[\s\S]*版本 2/);
  const screenshot=evidenceDir?await dialog.screenshot():null;
  let workspaceScreenshot=null;
  if(evidenceDir){
    await dialog.locator('[data-mode=fields]').click();
    await page.evaluate(()=>window.scrollTo(0,0));
    workspaceScreenshot=await page.screenshot({fullPage:false});
    await dialog.locator('[data-mode=rent]').click();
  }
  for(const [view,title] of Object.entries({catalog:'业务字段目录',schema:'实际数据库表头',mapping:'字段对应与缺口'})) {
    const [download]=await Promise.all([page.waitForEvent('download'),dialog.locator('[data-export='+view+']').click()]);
    assert.equal(download.suggestedFilename(),'非居改保_'+title+'.xlsx');
    const contents=await readFile(await download.path());
    const workbook=XLSX.read(contents,{type:'buffer'});
    const table=XLSX.utils.sheet_to_json(workbook.Sheets[title],{header:1});
    if(view==='schema'){
      assert.ok(table.some(row=>row[1]==='feasibility_field_values' && row[2]==='value_number' && row[3]==='numeric'));
      assert.ok(table.slice(1).every(row=>!/(?:users|token|credential|secret)/i.test(row[1])));
    }else{
      assert.equal(table.length-1,337);assert.ok(table.some(row=>row.includes('T015.proposed_rent')));
    }
    workbooks[title]=table.length-1;
    if(evidenceDir)downloads.set(download.suggestedFilename(),contents);
  }
  await dialog.locator('[data-finance]').click();
  await page.locator('#scRun').waitFor();
  await retained('带入测算');
  assert.equal(await page.evaluate(()=>readCalcForm().rent),66);
  await page.locator('#scRun').click();await page.locator('#scAdoptAiReport').waitFor();
  await page.locator('#scAdoptAiReport').click();
  await page.waitForFunction(()=>!aiReportFullCalcBusy && appMode==='aireport');
  await retained('采用全量财务结果');
  await page.reload();await projectTools.waitFor();
  const actual=await page.evaluate(()=>{
    const {snapshot,params}=reportFinancialContext();
    const prompt=rlRetrieve('项目市场分析','供给分析：竞品与租金水平分析');
    return {financeRent:params?.rent,snapshot:snapshot?.version,rent:snapshot?.fieldRent,marketEvidence:prompt.includes('【本节租金核对】')?JSON.parse(prompt.split('\n').at(-1)):null,
      existingText:chapters.find(c=>c.name==='项目市场分析')?.sections.find(s=>s.t==='供给分析：竞品与租金水平分析')?.content};
  });
  assert.equal(actual.financeRent,66);
  assert.equal(actual.rent.version,2);assert.equal(actual.rent.source,source);
  assert.deepEqual(actual.rent.quotes.map(q=>[q.sample,q.value,q.source]).sort(),quotes.map(q=>[q.name,q.price,q.source]).sort());
  assert.equal(actual.marketEvidence.项目统一起始租金,66);assert.equal(actual.marketEvidence.测算版本,actual.snapshot);
  const businessFields=['sample','priceKind','observedDate','value','unit','source','version','areaBasis','roomType','feeNote'];
  const publicQuotes=actual.rent.quotes.map(q=>Object.fromEntries(businessFields.map(key=>[key,q[key]])));
  assert.deepEqual(actual.marketEvidence.竞品样本,publicQuotes);
  assert.match(actual.rent.quotes.find(q=>q.sample===quotes[0].name).materialRef.fileId,/^material_/);
  assert.doesNotMatch(JSON.stringify(actual.marketEvidence),/materialRef|material_|actorId|fileId|rowKey|fieldVersions/);
  assert.equal(actual.existingText,'[系统测试]保留既有市场正文');
  const work=page.locator('dialog.gsdata'), check=page.locator('.air-module-bar [data-module="sectionData"]');
  async function openCheck(){await check.click();await work.locator('[data-tab="sections"]').click();await work.locator('[data-section="1.3"]').click();}
  await page.locator('.air-module-bar [data-module="report"]').click();
  const marketCard=page.locator('#airDocPane .section-block').filter({has:page.locator('h4',{hasText:'竞品与租金水平分析'})});
  await marketCard.scrollIntoViewIfNeeded();await marketCard.locator('[data-section-data-id="3.6"]').click();
  await work.locator('[data-detail] h3').filter({hasText:'3.6 供给分析'}).waitFor();
  await work.locator('[data-close]').click();await retained('正文卡片直达对应标准');
  await openCheck();
  assert.equal(await work.locator('nav button').count(),43);
  assert.match(await work.locator('[data-field="T002.existing_gfa"]').innerText(),/缺数据/);
  const sample={name:'[系统测试]房源清单.txt',mimeType:'text/plain',buffer:Buffer.from('改造前建筑面积：1260平方米')};
  await work.locator('[data-files]').setInputFiles(sample);
  await work.locator('[data-upload-result]').filter({hasText:'已保存 1 份材料'}).waitFor();
  const field=work.locator('[data-field="T002.existing_gfa"]');
  await work.locator('[data-refresh]:enabled').waitFor();
  assert.match(await field.innerText(),/1260/,await work.locator('[data-status]').innerText());
  await work.locator('[data-files]').setInputFiles(sample);
  await work.locator('[data-upload-result]').filter({hasText:'已有相同原件 1 份'}).waitFor();
  await work.locator('[data-refresh]:enabled').waitFor();
  assert.equal(await field.locator('[data-candidate]').count(),1);
  await field.locator('[data-candidate]').click();
  await dialog.locator('[data-destination]').selectOption('@new');
  await dialog.locator('[data-prefill]').click();
  const cell=dialog.locator('[data-code="T002.existing_gfa"]');
  assert.equal(await cell.locator('[data-prop=value]').inputValue(),'1260');
  assert.equal(await cell.locator('[data-prop=status]').inputValue(),'draft');
  assert.match(await cell.locator('[data-prop=source]').inputValue(),/^【取数单位：.+?】.*房源清单.*第1行/);
  await cell.locator('[data-prop=status]').selectOption('confirmed');
  await save('save','[data-save]');await dialog.locator('[data-close]').click();
  await page.reload();await openCheck();
  assert.match(await field.innerText(),/已确认/);assert.match(await field.innerText(),/已核对入库/);
  assert.equal(await field.locator('[data-candidate]').count(),0);await retained('字段核对与刷新');
  await work.locator('[data-filter]').selectOption('missing');assert.ok(await work.locator('nav button').count()>0);
  await work.locator('[data-filter]').selectOption('');await work.locator('[data-section="8.1"]').click();
  await work.locator('[data-close]').click();await openCheck();
  if(process.env.GAIBAO_CHECK_ORIGINALS==='1'){
    const proof=JSON.parse(await readFile(path.resolve('outputs/report-import/1014-real-originals/intake-20261014-075444.json'),'utf8'));
    const originals=[];
    for(const f of proof.files){const buffer=await readFile(f.backup);assert.equal(createHash('sha256').update(buffer).digest('hex'),f.sha256.toLowerCase());
      originals.push({name:f.name,mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer});}
    await work.locator('[data-files]').setInputFiles(originals);
    await work.locator('[data-upload-result]').filter({hasText:'已保存 2 份材料'}).waitFor();
    await work.locator('[data-status]').filter({hasText:'43 个小节'}).waitFor();
    await work.locator('[data-section="1.3"]').click();
    const outcome=await page.evaluate(()=>{
      const ctx=GaibaoSectionDataUI.context();
      return kbEntries.filter(m=>m.fileName?.endsWith('.docx')).map(m=>({hash:m.contentHash,parsed:m.content.length,
        fields:Object.values(ctx.evidence.byCode).flatMap(f=>f.evidence).filter(e=>e.kind==='material' && e.source===m.fileName).length}));
    });
    assert.equal(outcome.length,2);assert.ok(outcome.every(x=>x.parsed>1000 && x.fields>0));
    t.diagnostic('两份已核哈希 Word 的网页解析长度 / 带出处的候选数 '+JSON.stringify(outcome));
    await work.locator('[data-close]').click();await page.reload();await openCheck();
    assert.ok(await work.locator('[data-detail]').innerText().then(t=>t.includes('税务局')));
    await retained('两份原件刷新读回');
    const receipts=path.resolve('outputs','gaibao-section-data-acceptance',new Date().toISOString().replace(/[:.]/g,'-'));
    await mkdir(receipts,{recursive:true});
    await work.screenshot({path:path.join(receipts,'逐节核对-原件读回.png')});
    await writeFile(path.join(receipts,'原件核对.json'),JSON.stringify({checkedAt:new Date().toISOString(),outcome,
      sections:await work.locator('nav button').count(),originalTextRetained:true,modelRequests,pageErrors:errors},null,2));
    t.diagnostic('逐节核对证据 '+receipts);
  }
  await work.locator('[data-close]').click();
  // A failed read must be visible and leave the original report intact.
  let releaseRead;
  const holdRead=new Promise(resolve=>{releaseRead=resolve;});
  await page.route('**/api/feasibilityfields?**',async route=>{await holdRead;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:'隔离测试暂不可用'})});});
  await check.click();await work.locator('[data-status]').filter({hasText:'正在核对'}).waitFor();
  assert.equal(await work.locator('[data-refresh]').isDisabled(),true);releaseRead();
  await work.locator('[data-tab="sections"]').click();await work.locator('[data-section="1.3"]').click();assert.match(await work.locator('[data-status]').innerText(),/库内数据尚未核对/);
  await work.locator('[data-close]').click();await retained('数据库不可用');
  assert.deepEqual(alerts,[]);assert.deepEqual(errors,[]);assert.deepEqual(modelRequests,[]);
  if(evidenceDir){
    await mkdir(evidenceDir,{recursive:true});
    for(const [name,contents] of downloads)await writeFile(path.join(evidenceDir,name),contents);
    await writeFile(path.join(evidenceDir,'01-网页报价与已采用租金.png'),screenshot);
    await writeFile(path.join(evidenceDir,'02-数据库整页表格.png'),workspaceScreenshot);
    await writeFile(path.join(evidenceDir,'验收读回.json'),JSON.stringify({testedAt:new Date().toISOString(),fieldVersion:2,workbooks,financeRent:actual.financeRent,
      snapshot:actual.snapshot,marketEvidence:actual.marketEvidence,quoteAttachmentRoundTrip:true,existingText:actual.existingText,modelRequests,pageErrors:errors},null,2));
    t.diagnostic('验收证据 '+evidenceDir);
  }
});
