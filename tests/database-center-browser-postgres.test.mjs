import '../scripts/windows-browser-lockout-guard.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {lockSharedRentalFixtures,testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {publicStaticPath} from '../local-server/static-policy.js';
import {signToken} from '../functions/api/_auth.js';
import {ensureRentalStore,saveRentalObservation} from '../functions/api/_rental-store.js';

const require = createRequire(import.meta.url);
const serverRequire = createRequire(new URL('../local-server/package.json',import.meta.url));
const {chromium} = require('playwright');
const {Hono} = serverRequire('hono');
const {serve} = serverRequire('@hono/node-server');
const {serveStatic} = serverRequire('@hono/node-server/serve-static');
const target = testDatabaseUrl();

async function checkOverview(page, center, button, post) {
  const apiPath='**/api/datacenter';
  const overview=await post('datacenter',{action:'overview'});
  assert.deepEqual([overview.projectCount,overview.fieldValueCount,overview.fieldDefinitionCount,overview.savedWebSourceCount],[0,0,337,0]);
  assert.equal(overview.categories.reduce((total,category)=>total+category.fieldCount,0),337);
  const empty=center.getByText(/暂无已存字段数据/);
  await center.getByRole('heading',{name:'数据总览',exact:true}).waitFor();
  await empty.waitFor();
  await center.locator('.dc-overview-pie-disc').getByText('337',{exact:true}).waitFor();
  await center.getByText('暂无带采集日期的样本。',{exact:true}).waitFor();
  assert.equal(await button('数据总览').getAttribute('aria-current'),'page');

  const {promise:delayedFailure,resolve:failRequest}=Promise.withResolvers();
  const interceptFailure=async route=>{
    if(route.request().postDataJSON()?.action!=='overview')return route.fallback();
    await delayedFailure;
    await route.fulfill({status:503,json:{ok:false,error:'[系统测试]总览读取失败'}});
  };
  await page.route(apiPath,interceptFailure);
  try {
    await button('刷新数据').click();
    await center.getByRole('status').filter({hasText:'正在读取'}).waitFor();
    failRequest();
    await button('重新读取').waitFor();
    assert.equal(await empty.isVisible(),false);
  } finally {
    failRequest();
    await page.unroute(apiPath,interceptFailure);
  }
  await button('重新读取').click();
  await empty.waitFor();

  // A legacy server can still be reading samples while the rest of the page is usable.
  const {promise:delayedSamples,resolve:sendSamples}=Promise.withResolvers();
  const {rentalTrend:_unusedTrend,...oldOverview}=overview;
  const interceptLegacy=async route=>{
    const payload=route.request().postDataJSON();
    if(payload?.action==='overview') return route.fulfill({json:{...oldOverview,sharedRentalCount:1}});
    if(payload?.action!=='fieldRecords'||!payload.filters.sharedRentalOnly) return route.fallback();
    await delayedSamples;
    return route.fulfill({json:{ok:true,total:1,items:[{rowKey:'[系统测试]旧版租金',business:{date:'2026-01-10'}}]}});
  };
  await page.route(apiPath,interceptLegacy);
  try {
    await button('刷新数据').click();
    const sharedBar=button('共享租金样本，1 条');
    await sharedBar.hover();
    await empty.waitFor();
    const trendPanel=center.locator('[data-dc-overview-trend]');
    assert.equal(await trendPanel.getAttribute('aria-busy'),'true');
    await sharedBar.click();
    sendSamples();
    await button('2026-01-10，1 条').waitFor();
    assert.equal(await sharedBar.getAttribute('aria-pressed'),'true');
  } finally {
    sendSamples();
    await page.unroute(apiPath,interceptLegacy);
  }

  // Keep all persistent fixtures marked [系统测试]. Render a populated snapshot only in this browser.
  const [category,market,finance]=overview.categories;
  const [business]=overview.business;
  const exampleCounts=new Map([[category.id,13],[market.id,26],[finance.id,18]]);
  const results={...overview,projectCount:7,fieldValueCount:57,savedWebSourceCount:11,sharedRentalCount:5,
    projectDistricts:[{key:'南山区',label:'南山区',count:4},{key:'福田区',label:'福田区',count:3}],
    categories:overview.categories.map(item=>({...item,valueCount:exampleCounts.get(item.id)||0})),
    business:overview.business.map((item,index)=>({...item,count:6,undatedCount:1,periods:[{year:2026,count:3},{year:2025-index,count:2}]})),
    rentalTrend:{months:[{month:'2024-02',count:3},{month:'2024-04',count:2}],days:[],undatedCount:0}
  };
  const interceptPopulated=route=>route.request().postDataJSON()?.action==='overview'
    ? route.fulfill({json:results}) : route.fallback();
  await page.route(apiPath,interceptPopulated);
  try {
    await button('刷新数据').click();
    const categoryAction=center.getByRole('button',{name:new RegExp(category.label)}).filter({hasText:'13'});
    await categoryAction.waitFor();
    for(const name of [/^可查看项目 7 个/,/^已存字段数据 57 条/,/^字段目录 337 个/,/^已存网页资料 11 条/,/^共享竞品租金样本 5 条/]) {
      await center.getByRole('button',{name}).waitFor();
    }
    assert.deepEqual(await center.locator('.dc-overview-bar strong').allTextContents(),['0','57','11','5']);
    const webBar=button('已存网页资料，11 条');
    await webBar.hover();
    await center.locator('[data-dc-chart-reading]:visible').filter({hasText:'已存网页资料'}).waitFor();
    await webBar.press('Space');
    assert.equal(await webBar.getAttribute('aria-pressed'),'true');
    const [webRequest]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/api/datacenter')&&request.postDataJSON()?.action==='fieldRecords'),
      button('查看已存网页资料的明细').click()
    ]);
    assert.equal(webRequest.postDataJSON().filters.fieldCode,'saved.web');
    await button('数据总览').click();

    const month=button('2024-02，3 条');
    await month.hover();
    await center.locator('[data-dc-chart-reading]:visible').filter({hasText:'2024-02'}).waitFor();
    await month.click();
    assert.equal(await month.getAttribute('aria-pressed'),'true');
    const [monthRequest]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/api/datacenter')&&request.postDataJSON()?.action==='fieldRecords'),
      button('查看2024-02的明细').click()
    ]);
    const {dateFrom:monthStart,dateTo:monthEnd,sharedRentalOnly}=monthRequest.postDataJSON().filters;
    assert.deepEqual([monthStart,monthEnd,sharedRentalOnly],['2024-02-01','2024-02-29',true]);
    await button('数据总览').click();
    await month.waitFor();
    const screenshotDir=process.env.DATA_CENTER_OVERVIEW_SCREENSHOTS==='1'?path.resolve('.tmp','database-center-overview-browser'):null;
    if(screenshotDir) {
      await mkdir(screenshotDir,{recursive:true});
      await page.screenshot({path:path.join(screenshotDir,'desktop.png')});
    }
    await page.setViewportSize({width:390,height:800});
    const statsArea=center.locator('[data-dc-body]');
    assert.ok(await statsArea.evaluate(element=>element.scrollWidth<=element.clientWidth+1));
    if(screenshotDir)await page.screenshot({path:path.join(screenshotDir,'narrow.png'),fullPage:true});
    await page.setViewportSize({width:1540,height:960});

    const district=center.getByRole('button',{name:/南山区/});
    const [districtRequest]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/api/datacenter')&&request.postDataJSON()?.action==='ledger'),
      district.click()
    ]);
    assert.equal(districtRequest.postDataJSON().filters.district,'南山区');
    assert.equal(districtRequest.postDataJSON().excludeTest,true);
    await button('数据总览').click();
    const [fieldRequest]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/api/datacenter')&&request.postDataJSON()?.action==='fieldRecords'),
      categoryAction.click()
    ]);
    assert.equal(fieldRequest.postDataJSON().filters.categoryId,category.id);
    await center.getByText('共 0 条字段数据',{exact:true}).waitFor();
    await page.locator('#ubDatabaseCenter').click();
    const [yearRequest]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/api/datacenter')&&request.postDataJSON()?.action==='fieldRecords'),
      center.getByRole('button',{name:/^2025 年 2 条$/}).click()
    ]);
    const {fieldCode,managedOnly,scopeKind,dateFrom,dateTo}=yearRequest.postDataJSON().filters;
    assert.deepEqual([fieldCode,managedOnly,scopeKind,dateFrom,dateTo],[business.fieldCode,true,'project','2025-01-01','2025-12-31']);
    await center.getByText(`此字段在当前查询范围内暂无已存数据（${fieldCode}）。`,{exact:true}).waitFor();
    await button('重置').click();
    await center.getByText('共 0 条字段数据',{exact:true}).waitFor();
  } finally {
    await page.unroute(apiPath,interceptPopulated);
  }
  await button('数据总览').click();
  await empty.waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await empty.waitFor();
}

test('整站数据库中心总览、下钻、刷新、房源采用与来源研究', {skip:!target,timeout:240000},async t=>{
  const db=createD1Shim(target);
  const name='[系统测试]数据库中心浏览器'+crypto.randomUUID().slice(0,8);
  const env={DB:db,DEPLOY_MODE:'local',RESEARCH_IDENTITY_ENABLED:'1',RESEARCH_STORAGE_V2:'1',SESSION_SECRET:crypto.randomUUID(),ADMIN_USERS:name};
  const read=new Set(['research','researchmaterials','feasibilityfields','projects','projectbrain','investmentops','projectintelligence','projectworkspace','outlines','reportlogic','reporttables','aireport','calcconfig','calcexperience','knowledge']);
  const write=new Set(['datacenter','research','feasibilityfields']);
  const providerRequests=[],app=new Hono();
  app.all('/api/:name',async c=>{
    const api=c.req.param('name'),method=c.req.method;
    if(/generate|provider|agentjobs|websearch|reportexecution/.test(api))providerRequests.push(api);
    if(!(method==='GET'?read:method==='POST'?write:new Set()).has(api)) return c.json({ok:false,error:'此接口未列入本次隔离验收'},403);
    const handler=await import('../functions/api/'+api+'.js');
    return handler[method==='GET'?'onRequestGet':'onRequestPost']({request:c.req.raw,env,waitUntil:p=>p.catch(()=>{})});
  });
  app.use('/*',async(c,next)=>publicStaticPath(c.req.path)?next():c.text('Not found',404));
  app.use('/*',serveStatic({root:'.'}));
  const server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
  const visibleObservationIds=[];
  let browser,unlockRentalFixtures;
  t.after(async()=>{
    try {
      await browser?.close();
      await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
      for(const id of visibleObservationIds) {
        await db.prepare('DELETE FROM map_rental_observations WHERE id=?').bind(id).run();
      }
    } finally {
      try {await db._close();}
      finally {await unlockRentalFixtures?.();}
    }
  });
  // The overview API test also inserts chart-visible observations into this isolated database.
  unlockRentalFixtures=await lockSharedRentalFixtures(target);
  if(!server.listening)await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const owner=(await db.prepare('INSERT INTO users(username,pass_hash,salt,created_at) VALUES(?,?,?,?) RETURNING id').bind(name,'disabled','disabled',Date.now()).first()).id;
  const token=await signToken(env,owner,name);
  async function post(api,body) {
    const response=await fetch(origin+'/api/'+api,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));return result;
  }
  const projectId='dc-site-'+crypto.randomUUID(),title='[系统测试]南山存量房整备';
  await db.prepare('INSERT INTO projects(id,user_id,name,data,updated_at) VALUES(?,?,?,?,?)')
    .bind(projectId,owner,title,JSON.stringify({project:{name:title,type:'非居改保',scale:1250,portfolio:{
      sourceFile:'[系统测试]项目台账.xlsx',records:[{sheet:'投资进度',row:3,fields:[{label:'权益面积（㎡）',cell:'D3',value:880.5,display:'880.5'}]}]
    }}}),Date.now()).run();
  const webTitle='《[系统测试]保障性租赁住房管理办法》',webUrl='https://example.org/sample-policy/';
  const webExcerpt='[系统测试]留存原文中对保障性租赁住房项目的说明。';
  const issuer='[系统测试]住房主管部门';
  await db.prepare('INSERT INTO web_evidence(id,user_id,project_id,title,url,canonical_url,excerpt,publisher,published_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .bind(crypto.randomUUID(),owner,projectId,webTitle,webUrl,webUrl,webExcerpt,issuer,'2024-04-15',Date.now(),Date.now()).run();
  const undatedTitle='《[系统测试]租赁住房配套设施指引》';
  await db.prepare('INSERT INTO web_evidence(id,user_id,project_id,title,url,canonical_url,published_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .bind(crypto.randomUUID(),owner,projectId,undatedTitle,webUrl+'undated',webUrl+'undated','',Date.now(),Date.now()).run();
  const {researchId,runId}=await post('research',{action:'create',requestId:crypto.randomUUID(),formalProjectId:projectId,title:title+'可研'});
  const source='[系统测试]产权和户型核对清册第3页';
  const field=(code,rowKey,value)=>({code,rowKey,value,status:'confirmed',source:code.startsWith('T008.')?'[系统测试]人口统计年报第 2 表':source});
  await post('feasibilityfields',{researchId,runId,epoch:1,action:'save',expectedVersion:0,requestId:crypto.randomUUID(),changes:[
    field('T002.asset_name','asset-1','一号楼'),field('T002.district_name','asset-1','南山区'),
    field('T005.unit_type','layout-1','两居'),field('T005.planned_units','layout-1',18),field('T005.lettable_area','layout-1',1050.5),
    field('T008.region_name','pop-24','南山区'),field('T008.stat_year','pop-24',2024),field('T008.residents','pop-24',1167200),
    field('T008.stat_basis_limits','pop-24','常住人口，年末数'),field('T008.region_name','pop-25','南山区'),
    field('T008.stat_year','pop-25',2025),field('T008.residents','pop-25',1178900),field('T008.stat_basis_limits','pop-25','常住人口，年中数')
  ]});
  browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1540,height:960}});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(({token,name})=>{localStorage.setItem('fs_user',name);localStorage.setItem('fs_token',token);},{token,name});
  const page=await context.newPage(),errors=[],alerts=[];
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async dialog=>{if(dialog.type()==='alert')alerts.push(dialog.message());await dialog.accept();});
  const evidenceDir=process.env.DATA_CENTER_SCREENSHOTS==='1'?path.resolve('outputs','field-records-workspace'):null;
  const businessEvidenceDir=process.env.DATA_CENTER_BUSINESS_SCREENSHOTS==='1'?path.resolve('outputs','datacenter-business-query'):null;
  async function capture(file) {
    if(evidenceDir){await mkdir(evidenceDir,{recursive:true});await page.screenshot({path:path.join(evidenceDir,file)});}
  }
  async function captureBusiness(file,height=960){
    if(!businessEvidenceDir)return;
    await mkdir(businessEvidenceDir,{recursive:true});
    const viewport=page.viewportSize();
    try {
      await page.setViewportSize({...viewport,height});
      await page.screenshot({path:path.join(businessEvidenceDir,file)});
    } finally {await page.setViewportSize(viewport);}
  }
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#ubDatabaseCenter').click();
  const center=page.locator('#sheet .database-center');
  const button=name=>center.getByRole('button',{name,exact:true});
  const projectRow=center.getByRole('table',{name:'项目台账'}).getByRole('row').filter({hasText:title});
  await checkOverview(page,center,button,post);
  await button('项目台账').click();
  await button('重置').click();
  await center.getByText(/保存在服务端 PostgreSQL 数据库/).waitFor();
  await page.locator('#awBtn').waitFor({state:'attached'});
  assert.equal(await page.locator('#awBtn').isVisible(),false);
  assert.equal(await page.locator('.site-foot').isVisible(),false);
  await projectRow.getByRole('button',{name:'查看来源'}).click();
  await center.locator('summary').filter({hasText:'设置统计采用版本'}).click();
  await center.getByLabel('关联研究轮次').selectOption('0');
  await button('核对候选版本').click();
  await center.getByLabel('一号楼的街道').fill('粤海街道');
  await center.getByLabel('两居所属房源').selectOption('asset-1');
  await center.getByLabel('两居的数量单位').selectOption('套');
  await button('确认采用此版本').click();
  await center.getByText('采用版本已保存。已读取项目来源。').waitFor();
  const saved=await post('datacenter',{action:'detail',projectId});
  assert.deepEqual([saved.revision,saved.project.adoption.researchId,saved.project.adoption.runId,saved.project.adoption.fieldVersion],[1,researchId,runId,1]);
  await button('指标统计').click();
  await center.getByLabel('行政区',{exact:true}).fill('南山区');
  await center.getByLabel('分组方式').selectOption('street');
  await button('统计').click();
  const stats=center.getByRole('table',{name:'指标统计结果'});
  const group=stats.getByRole('row').filter({hasText:'粤海街道'});
  assert.deepEqual(await group.getByRole('cell').allTextContents(),['粤海街道','1','18','0','1,050.5','0 / 0 / 0','0']);
  await capture('01-筛选与统计.png');
  await group.getByRole('button',{name:'粤海街道'}).click();
  await projectRow.getByRole('button',{name:'查看来源'}).click();
  const detail=center.getByRole('table',{name:'房源与来源明细'});
  const valueRow=detail.getByRole('row').filter({hasText:'1,050.5'}).or(detail.getByRole('row').filter({hasText:'1050.5'}));
  await valueRow.waitFor();
  assert.match(await valueRow.innerText(),/一号楼 \/ 两居[\s\S]*粤海街道[\s\S]*已计入[\s\S]*清册第3页/);
  await capture('02-房源与来源.png');
  await button('打开投资项目').click();
  const projectView=page.locator('#projPanel');
  await projectView.getByText(title,{exact:true}).first().waitFor();
  assert.match(await projectView.innerText(),/南山存量房整备/);
  await projectView.locator('[data-pm-origin]').click();
  await projectView.waitFor({state:'detached'});
  await valueRow.waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await valueRow.waitFor();
  await button('打开已采用研究的字段').click();
  await page.locator('#sheet section.ffdb').waitFor();
  assert.equal(new URL(page.url()).hash,'#fieldDatabase');
  assert.equal(new URL(page.url()).searchParams.get('research'),researchId);
  assert.equal(new URL(page.url()).searchParams.get('run'),runId);
  assert.equal(await page.locator('.site-foot').isVisible(),true);
  assert.equal(await page.locator('#awBtn').isVisible(),true);
  await page.locator('#ubDatabaseCenter').click();
  await button('项目台账').click();
  await projectRow.getByRole('button',{name:'查看来源'}).click();
  await button('新建关联可研').click();
  const create=page.locator('#researchDialog');
  const newTitle='[系统测试]新增关联可研的零版字段';
  await create.getByPlaceholder('可研名称').fill(newTitle);
  await create.getByRole('button',{name:'创建并编辑'}).click();
  await page.waitForURL(url=>url.hash==='#fieldDatabase'&&!!url.searchParams.get('research')&&url.searchParams.get('research')!==researchId);
  await page.locator('#sheet section.ffdb').waitFor();
  const createdUrl=new URL(page.url()),newResearch=createdUrl.searchParams.get('research'),newRun=createdUrl.searchParams.get('run');
  assert.ok(newRun);
  const stored=await db.prepare('SELECT formal_project_id,title FROM research_studies WHERE id=?').bind(newResearch).first();
  assert.deepEqual([stored.formal_project_id,stored.title],[projectId,newTitle]);
  const afterCreate=await post('datacenter',{action:'detail',projectId});
  assert.ok(afterCreate.links.some(link=>link.researchId===newResearch&&link.runId===newRun&&link.fieldVersion===0));
  assert.equal(afterCreate.project.adoption.researchId,researchId,'新增研究后保留此前采用的项目数据');
  await page.locator('#ubDatabaseCenter').click();
  await button('项目台账').click();
  await projectRow.getByRole('button',{name:'查看来源'}).click();
  await center.getByRole('table',{name:'关联可研轮次'}).getByRole('row').filter({hasText:newTitle}).getByText('待录入').waitFor();
  await post('feasibilityfields',{researchId,runId,epoch:1,action:'save',expectedVersion:1,requestId:crypto.randomUUID(),changes:[
    {...field('T005.lettable_area','layout-1',1060),status:'draft',source:'[系统测试]待核的新版面积清册第4页'}
  ]});
  await button('字段与来源').click();
  await center.getByLabel('项目或研究名称').fill(title);await button('搜索').click();
  await center.getByText('共 0 条字段数据',{exact:true}).waitFor();
  await center.getByText('更多筛选',{exact:true}).click();
  await center.getByLabel('包含系统测试记录').check();
  const picker=center.getByLabel('选择标准字段');
  await picker.locator('optgroup option').first().waitFor({state:'attached'});
  assert.equal(await picker.locator('optgroup option').count(),337);
  await center.getByLabel('搜索字段').fill('竞品租金');
  assert.ok(await picker.locator('option[value="T012.monthly_unit"]').count());
  assert.ok(await picker.locator('option[value="T012.monthly_total"]').count());
  await center.getByLabel('搜索字段').fill('T005.lettable_area');
  await picker.selectOption('T005.lettable_area');
  await center.getByLabel('项目或研究名称').fill(title);
  await button('搜索').click();
  const actual=center.getByRole('table',{name:'字段数据结果'});
  await actual.waitFor();
  const adopted=actual.getByRole('row').filter({hasText:'已采用版本'}),working=actual.getByRole('row').filter({hasText:'研究工作版'});
  assert.match(await adopted.innerText(),/1050.5 ㎡[\s\S]*两居[\s\S]*已确认[\s\S]*清册第3页/);
  assert.match(await working.innerText(),/1060 ㎡[\s\S]*两居[\s\S]*待确认[\s\S]*清册第4页/);
  await center.getByText('更多筛选',{exact:true}).click();
  await capture('07-一次查询采用值和工作值.png');
  await page.reload({waitUntil:'domcontentloaded'});await adopted.waitFor();await working.waitFor();
  assert.equal(await picker.inputValue(),'T005.lettable_area');
  await page.setViewportSize({width:390,height:800});
  assert.ok(await actual.evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth));
  await actual.evaluate(el=>el.parentElement.scrollIntoView({block:'start'}));await capture('08-窄屏字段数据.png');
  await page.setViewportSize({width:1540,height:960});
  await center.getByLabel('搜索字段').fill('权益面积');await center.getByLabel('数据范围').selectOption('project');await button('搜索').click();
  const imported=actual.getByRole('row').filter({hasText:'权益面积'});
  assert.match(await imported.innerText(),/880.5[\s\S]*项目台账.xlsx/);
  assert.match(await imported.innerText(),/D3/);
  await capture('09-台账单元格字段和来源.png');
  await button('非居改保字段目录').click();
  await center.getByText('337 个字段 · 6 类业务 · 43 个报告小节').waitFor();
  assert.equal(await center.getByRole('table',{name:'项目台账'}).count(),0);
  await capture('03-非居改保字段检索.png');
  const keyword=center.getByLabel('字段或调查关键词');
  await keyword.fill('竞品租金'); await button('搜索').click();
  const fields=center.getByRole('table',{name:'字段搜索结果'});
  await fields.waitFor();
  for (const code of ['T012.monthly_unit','T012.monthly_total','T014.market_rent'])
    await fields.getByText(code,{exact:true}).waitFor();
  await capture('04-竞品租金调查与来源.png');
  await keyword.fill('T005.lettable_area'); await keyword.press('Enter');
  await button('可出租面积').click();
  await center.getByText('建议留存的凭证',{exact:true}).waitFor();
  await center.locator('summary').filter({hasText:'关联报告小节'}).click();
  await center.locator('summary').filter({hasText:'按项目核对已采用的实际取值'}).click();
  await center.getByLabel('项目名称关键词').fill(title); await button('查找项目').click();
  await button(title).click();
  const values=center.locator('.fc-values');
  assert.match(await values.innerText(),/1050.5 ㎡/);
  assert.match(await values.innerText(),/产权和户型核对清册第3页/);
  await center.locator('summary').filter({hasText:'关联报告小节'}).click();
  await capture('05-已采用项目取值和实证.png');
  await page.reload({waitUntil:'domcontentloaded'}); await fields.waitFor();
  assert.equal(await keyword.inputValue(),'T005.lettable_area');
  assert.equal(await center.locator('.fc-values').count(),0);
  await button('可出租面积').click(); await center.getByText('建议留存的凭证',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:800});
  assert.ok(await fields.evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth));
  await fields.evaluate(el=>el.parentElement.scrollIntoView({block:'start'}));
  await capture('06-窄屏字段明细.png');
  await button('查看可出租面积的已存数据').click();
  assert.equal(await picker.inputValue(),'T005.lettable_area');
  await center.getByText('此字段在当前查询范围内暂无已存数据（T005.lettable_area）。').waitFor();
  await page.setViewportSize({width:1540,height:960});
  await center.getByText('更多筛选',{exact:true}).click();
  await center.getByLabel('包含系统测试记录').check();await center.getByLabel('项目或研究名称').fill(title);
  await center.getByLabel('搜索字段').fill('政策网址');await picker.selectOption('T003.policy_basis');
  await button('搜索').click();
  const policy=actual.getByRole('row').filter({hasText:webTitle});
  await policy.waitFor();assert.match(await policy.innerText(),/待核实/);
  assert.ok((await policy.innerText()).includes(issuer));
  assert.ok((await policy.innerText()).includes('2024-04-15'));
  assert.equal(await policy.locator('a').first().getAttribute('href'),webUrl);
  await policy.getByText('查看已存摘录').click();await policy.getByText(webExcerpt,{exact:true}).waitFor();
  await center.getByText('更多筛选',{exact:true}).click();await capture('10-政策依据已存网页与状态.png');
  await center.getByLabel('发布开始日期').fill('2024-04-15');
  await center.getByLabel('发布结束日期').fill('2024-04-15');
  await button('搜索').click();
  await policy.waitFor();
  assert.equal(await actual.getByRole('row').filter({hasText:undatedTitle}).count(),0);
  await captureBusiness('02-按发布日期查询政策.png');
  await center.getByLabel('发布开始日期').fill('');await center.getByLabel('发布结束日期').fill('');
  await center.locator('[name="datesUnknown"]').check();
  await button('搜索').click();await actual.getByRole('row').filter({hasText:undatedTitle}).waitFor();
  assert.equal(await policy.count(),0);
  await button('全部已存网页').click();await center.getByText('更多筛选',{exact:true}).click();
  await center.getByLabel('包含系统测试记录').check();await center.getByLabel('项目或研究名称').fill(title);await button('搜索').click();
  await policy.waitFor();assert.equal(await policy.locator('a').first().getAttribute('href'),webUrl);
  await center.getByText('更多筛选',{exact:true}).click();await capture('11-全部已存网页.png');
  const sampleUrl='https://example.org/rental/'+crypto.randomUUID();
  await ensureRentalStore(db);
  for(const [date,monthlyRent,area] of [['2024-12-01',4800,60],['2025-03-07',5100,60]]){
    await saveRentalObservation(db,{url:sampleUrl+'/'+date,title:'[系统测试]竞品挂牌原文',community:name,monthlyRent,area,
      kind:'residential',district:'南山区',street:'粤海街道',point:[113.94,22.52],observedAt:Date.parse(date+'T08:00:00Z'),status:'candidate'});
  }
  await button('重置').click();await center.getByLabel('搜索字段').fill('竞品租金');await picker.selectOption('T012.monthly_unit');
  await center.getByText('更多筛选',{exact:true}).click();await center.getByLabel('包含系统测试记录').check();
  await button('搜索').click();
  const selectObject=async text=>{
    const list=center.locator('select[name="objectKey"]');
    const option=list.locator('option').filter({hasText:text});
    await option.waitFor({state:'attached'});
    await list.selectOption(await option.getAttribute('value'));
  };
  const rent=actual.getByRole('row').filter({hasText:name});
  await selectObject(name);
  await center.getByLabel('调查开始日期').fill('2024-12-01');await center.getByLabel('调查结束日期').fill('2025-03-07');
  await button('搜索').click();
  const december=rent.filter({hasText:'2024-12-01'}),march=rent.filter({hasText:'2025-03-07'});
  await december.waitFor();await march.waitFor();
  assert.equal(await rent.count(),2);
  for(const [row,date,amount,unit] of [[december,'2024-12-01',4800,80],[march,'2025-03-07',5100,85]]){
    const contents=(await row.innerText()).replaceAll(',','');
    for(const token of [String(amount),'60',String(unit),'待核实'])assert.ok(contents.includes(token),contents);
    assert.equal(await row.locator('a').first().getAttribute('href'),sampleUrl+'/'+date);
    await row.locator('[data-quote-index]').check();
  }
  const comparison=center.getByRole('table',{name:'所选报价对比'});
  await comparison.waitFor();
  const compared=(await comparison.innerText()).replaceAll(',','');
  for(const token of ['2024-12-01','2025-03-07','4800','5100','80','85'])assert.ok(compared.includes(token),compared);
  await center.getByText('更多筛选',{exact:true}).click();await capture('12-竞品租金样本与原网页.png');
  await captureBusiness('01-同一房源两次报价对比.png',1350);
  await center.getByLabel('调查开始日期').fill('2025-03-07');await button('搜索').click();await march.waitFor();
  assert.equal(await december.count(),0);
  await page.reload({waitUntil:'domcontentloaded'});await march.waitFor();
  assert.equal(await center.getByLabel('调查开始日期').inputValue(),'2025-03-07');
  await center.getByLabel('搜索字段').fill('T008.residents');await picker.selectOption('T008.residents');
  await button('搜索').click();await selectObject('南山区');
  await center.getByLabel('起始统计年份').fill('2025');await center.getByLabel('截止统计年份').fill('2025');
  await center.getByLabel('项目或研究名称').fill(title);await button('搜索').click();
  const region=actual.getByRole('row').filter({hasText:'常住人口，年中数'});
  await region.waitFor();assert.match((await region.innerText()).replaceAll(',',''),/1178900/);
  assert.ok((await region.innerText()).includes('2025'));
  assert.equal(await actual.getByRole('row').filter({hasText:'常住人口，年末数'}).count(),0);
  await captureBusiness('03-按地区年份与口径查询.png');
  await button('业务数据维护').click();
  await center.getByLabel('维护所属项目').selectOption(projectId);
  await center.getByText('已读取 0 条记录。修改将保留历史版本。',{exact:true}).waitFor();
  await button('新增记录').click();
  await center.getByLabel('房源名称',{exact:true}).fill('[系统测试]甲竞品楼');
  await center.getByLabel('户型名称',{exact:true}).fill('一居');
  await center.getByLabel('挂牌名称',{exact:true}).fill('101室');
  await center.getByLabel('调查批次',{exact:true}).fill('2025年一季度');
  await center.getByLabel('调查日期',{exact:true}).fill('2025-03-01');
  await center.getByLabel('月报价（元/月）',{exact:true}).fill('3200');
  await center.getByLabel('面积（㎡）',{exact:true}).fill('40');
  await center.getByLabel('行政区',{exact:true}).fill('南山区');
  await center.getByLabel('核实状态',{exact:true}).selectOption('confirmed');
  await center.getByLabel('出处说明',{exact:true}).fill('[系统测试]电话调查记录第1页');
  await button('检查并预览').click();
  const importPreview=center.getByRole('table',{name:'导入预览'});
  await importPreview.getByText('80.00',{exact:true}).waitFor();
  assert.equal((await importPreview.innerText()).includes('"assetId"'),false);
  await captureBusiness('04-业务调查入库前核对.png',1250);
  await button('确认保存到数据库').click();
  const managed=center.getByRole('table',{name:'业务记录'});
  await managed.getByText('80.00',{exact:true}).waitFor();
  const firstBusiness=await post('datacenter',{action:'businessRows',projectId,topic:'rent'});
  assert.equal(firstBusiness.items.length,1);
  assert.equal(firstBusiness.items[0].data.unitRent,80);
  const stableObjectIds=['assetId','layoutId','listingId'].map(key=>firstBusiness.items[0].data[key]);
  await page.reload({waitUntil:'domcontentloaded'});
  await managed.getByText('80.00',{exact:true}).waitFor();
  await button('再记一次调查').click();
  await center.getByLabel('调查批次',{exact:true}).fill('2025年二季度');
  await center.getByLabel('调查日期',{exact:true}).fill('2025-04-01');
  await center.getByLabel('月报价（元/月）',{exact:true}).fill('3400');
  await center.getByLabel('核实状态',{exact:true}).selectOption('confirmed');
  await center.getByLabel('出处说明',{exact:true}).fill('[系统测试]电话调查记录第2页');
  await button('检查并预览').click();await importPreview.getByText('85.00',{exact:true}).waitFor();
  await button('确认保存到数据库').click();await managed.getByText('85.00',{exact:true}).waitFor();
  const secondBusiness=await post('datacenter',{action:'businessRows',projectId,topic:'rent'});
  assert.equal(secondBusiness.items.length,2);
  for(const record of secondBusiness.items)assert.deepEqual(['assetId','layoutId','listingId'].map(key=>record.data[key]),stableObjectIds);
  await captureBusiness('05-同一房源连续调查与来源.png');
  await button('期间统计').click();
  await center.getByText('单价均值 85；按面积加权 85 元/㎡/月',{exact:true}).waitFor();
  await center.getByText('口径：挂牌 · 建筑面积 · 一居 · 单位：元/㎡/月',{exact:true}).waitFor();
  await center.locator('[data-bm-period]').selectOption('quarter');
  const periodStats=center.getByRole('table',{name:'期间统计'});
  await periodStats.getByText('2025-Q1',{exact:true}).waitFor();
  await periodStats.getByText('2025-Q2',{exact:true}).waitFor();
  await periodStats.getByRole('row').filter({hasText:'2025-Q1'}).getByRole('button',{name:'参与记录'}).click();
  await center.getByRole('table',{name:'统计参与记录'}).getByText('80.00',{exact:true}).waitFor();
  await captureBusiness('06-分期同口径统计与原记录.png',1250);
  await button('记录查询与维护').click();await managed.waitFor();
  await button('在字段与来源中查询').click();
  assert.equal(await picker.inputValue(),'T012.monthly_unit');
  await center.getByText('更多筛选',{exact:true}).click();
  await center.getByLabel('包含系统测试记录').check();
  await center.getByLabel('项目或研究名称').fill(title);await button('搜索').click();
  const savedQuotes=actual.getByRole('row').filter({hasText:'[系统测试]甲竞品楼'});
  await savedQuotes.first().waitFor();assert.equal(await savedQuotes.count(),2);
  assert.match(await savedQuotes.allTextContents().then(rows=>rows.join(' ')),/电话调查记录第1页/);
  await captureBusiness('07-业务数据在标准字段中可查询.png',1250);
  // These two fixtures intentionally exercise the visible chart in the isolated database only.
  for(const date of ['2025-03-01','2025-03-07']) {
    visibleObservationIds.push(await saveRentalObservation(db,{url:sampleUrl+'/overview/'+date,title:'图表验收 [系统测试] 竞品报价',
      community:'图表验收 [系统测试] 房源',monthlyRent:4800,area:60,kind:'residential',district:'南山区',
      street:'粤海街道',point:[113.94,22.52],observedAt:Date.parse(date+'T08:00:00Z'),status:'candidate'}));
  }
  await button('数据总览').click();
  const trend=center.getByRole('img',{name:'按日查看共享租金样本数量'});
  await trend.waitFor();
  assert.equal(await trend.locator('.dc-overview-line').count(),1);
  assert.deepEqual(await trend.locator('.dc-overview-point title').allTextContents(),['2025-03-01：1 条','2025-03-07：1 条']);
  const day=button('2025-03-07，1 条');
  await day.press('Enter');
  assert.equal(await day.getAttribute('aria-pressed'),'true');
  const [dayResponse]=await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/api/datacenter')&&response.request().postDataJSON()?.action==='fieldRecords'),
    button('查看2025-03-07的明细').click()
  ]);
  const {dateFrom,dateTo}=dayResponse.request().postDataJSON().filters;
  assert.deepEqual([dateFrom,dateTo],['2025-03-07','2025-03-07']);
  assert.equal((await dayResponse.json()).total,1);
  await center.getByText(/ · 共 1 条字段数据，/).waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(alerts,[]);assert.deepEqual(providerRequests,[]);
});
