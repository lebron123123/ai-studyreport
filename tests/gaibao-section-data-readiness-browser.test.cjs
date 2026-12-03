'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');
let browser,catalog;
test.before(async()=>{
  catalog=(await import('../functions/api/_feasibility-field-catalog.js')).FIELD_CATALOG;
  browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
});
test.after(async()=>{await browser?.close();});
async function fixture(t,{active=true,knowledge=false}={}){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}});
  t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',route=>new URL(route.request().url()).pathname==='/xlsx.full.min.js'
    ?route.fulfill({contentType:'application/javascript',path:path.resolve('xlsx.full.min.js')})
    :route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body style="font:15px Arial,sans-serif"></body></html>'}));
  await page.goto('http://readiness.test');await page.clock.install();
  await page.evaluate(({catalog,active})=>{
    window.token={userId:8,researchId:'study',runId:'round',epoch:1};window.active=active;window.currentProjectId=null;window.formalProjectId=null;
    window.rlBusinessScenario=()=> 'housing_conversion';window.rlProjectType=()=> 'gaibao';window.authHeaders=()=>({});
    window.ResearchUI={active:()=>window.active,capture:()=>({...token}),accepts:t=>t.runId===token.runId && t.epoch===token.epoch};
    window.kbEntries=[];window.calls=[];window.data={ok:true,...token,version:1,canEdit:true,catalog,values:[],page:1,hasMore:false};
    window.fetch=async url=>{
      const q=new URL(url,location.href).searchParams,view=q.get('action')==='authority'?'authority':q.get('view');calls.push(view||'fields');
      if(window.hold){await new Promise(resolve=>{window.release=resolve;});window.hold=false;}
      const code=window.failure||200;
      const response=view==='authority'?{ok:true,userId:token.userId,study:{researchId:token.researchId,formalProjectId,role:'manager'},run:{...token}}:view==='catalog'?{ok:true,catalog}:view==='version'?{ok:true,researchId:data.researchId,runId:data.runId,epoch:data.epoch,formalProjectId:data.formalProjectId,version:data.version,canEdit:data.canEdit}:{...data};
      return {ok:code===200,status:code,json:async()=>code===200?response:{ok:false,error:code===403?'没有读取权限':'[系统测试]服务暂不可用'}};
    };
  },{catalog,active});
  for(const file of ['gaibao-section-data-standard.js','gaibao-section-data-structured.js','gaibao-section-data-market.js','gaibao-section-data-evidence.js','gaibao-field-finance.js','gaibao-evidence-confidence.js','gaibao-auto-applicability.js','gaibao-section-data-use.js','gaibao-section-data-sources.js','gaibao-section-data-readiness.js','gaibao-review-actions.js','gaibao-indicator-table-export.js','gaibao-section-data-ui.js'])await page.addScriptTag({path:path.resolve(file)});
  if(knowledge)await page.addScriptTag({path:path.resolve('gaibao-section-data-knowledge.js')});
  await page.addStyleTag({path:path.resolve('gaibao-section-data.css')});
  return page;
}
async function open(page,section){await page.evaluate(section=>GaibaoSectionDataUI.open(section),section);}
async function screenshot(page,name){
  if(!process.env.GAIBAO_READINESS_EVIDENCE)return;
  const directory=path.resolve(process.env.GAIBAO_READINESS_EVIDENCE);fs.mkdirSync(directory,{recursive:true});
  await page.locator('dialog.gsdata').screenshot({path:path.join(directory,name+'.png')});
}

test('完整337字段表可搜索筛选分页，43小节可直接进入，加载和空结果可见',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{window.hold=true;void GaibaoSectionDataUI.open();});
  assert.match(await page.locator('[data-status]').innerText(),/正在核对/);
  assert.equal(await page.locator('[data-refresh]').isDisabled(),true);
  await page.evaluate(()=>window.release());await page.locator('[data-fields]:visible').waitFor();
  const summary=await page.locator('[data-summary]').innerText();
  assert.match(summary,/完整目录 337 个指标 · 小节必需 189 个 · 条件必需 90 个 · 补充 58 个/);
  assert.match(summary,/条件指标只在本项目明确适用时必需/);
  assert.equal(await page.locator('[data-indicator]').count(),30);
  await screenshot(page,'01-全部指标');
  await page.locator('[data-requirement]').selectOption('market-priority');
  assert.equal(await page.locator('[data-indicator]').count(),17);
  assert.equal(await page.locator('[data-indicator="T014.market_rent"]').count(),1);
  await page.locator('[data-requirement]').selectOption('');
  await page.locator('[data-next]').click();assert.equal(await page.locator('[data-page]').innerText(),'2 / 12');
  await page.locator('[data-field-search]').fill('T012.monthly_unit');assert.equal(await page.locator('[data-indicator]').count(),1);
  assert.match(await page.locator('[data-indicator]').innerText(),/竞品月租金单价/);
  await page.locator('[data-field-state]').selectOption('confirmed');assert.match(await page.locator('[data-field-rows]').innerText(),/没有符合条件/);
  await page.locator('[data-field-state]').selectOption('');await page.locator('[data-open-section]').first().click();
  assert.equal(await page.locator('[data-list] button').count(),43);
  await page.locator('[data-overview] summary').click();assert.equal(await page.locator('[data-overview] [data-open-section]').count(),43);
  await screenshot(page,'02-章节小节');
  await page.locator('[data-overview] [data-open-section="8.1"]').click();
  assert.match(await page.locator('[data-detail] h3').innerText(),/8.1/);
  await page.locator('[data-close]').click();await open(page);
  assert.equal(await page.locator('[data-fields]').isVisible(),true);
});
test('逐条核查表可按全部、缺失、找到筛选并导出 Excel 与打印版',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    window.project={name:'[系统测试]指标导出'};
    const {build,labels,counts}=window.GaibaoSectionDataReadiness;
    const definitions={
      'T002.existing_gfa':{status:'confirmed',evidence:[{status:'confirmed',kind:'material',value:0,source:'[系统测试]面积原件',location:'第2页'}]},
      'T001.background':{status:'candidate',evidence:[{status:'candidate',kind:'material',value:'测试背景',source:'[系统测试]背景说明'}]},
      'T027.loan_amount':{status:'condition_pending',evidence:[{status:'confirmed',kind:'material',value:100,source:'[系统测试]融资说明'}]},
      'T001.necessity':{status:'lead',evidence:[{status:'candidate',kind:'web',value:'线索',source:'[系统测试]网页'}]},
      'T001.short_name':{status:'missing'},
      'T001.project_goal':{status:'unknown'}
    };
    window.GaibaoSectionDataReadiness={labels,build(standard,ctx){
      const model=build(standard,ctx);
      const fields=model.fields.map(item=>({...item,...definitions[item.code]}));
      return {...model,fields,counts:counts(fields)};
    }};
  });
  await open(page);
  assert.equal(await page.evaluate(()=>typeof XLSX),'undefined');
  const XLSX=require('../xlsx.full.min.js');
  async function exportedRows(){
    const pending=page.waitForEvent('download');
    await page.locator('[data-export-xlsx]').click();
    const download=await pending;
    const workbook=XLSX.read(fs.readFileSync(await download.path()),{type:'buffer'});
    return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{header:1,range:6});
  }
  await page.locator('[data-next]').click();
  assert.equal(await page.locator('[data-page]').innerText(),'2 / 12');
  assert.equal((await exportedRows()).length,337);
  await page.locator('[data-list-view=found]').click();
  const foundRows=await exportedRows();
  assert.deepEqual(foundRows.map(row=>row[1]),['T001.background','T002.existing_gfa','T027.loan_amount']);
  assert.equal(foundRows[1][7],0);
  assert.match(foundRows[1][9],/面积原件.*第2页/);
  assert.match(foundRows[2][4],/待确认适用/);
  await page.locator('[data-list-view=missing]').click();
  await page.locator('[data-field-search]').fill('T001.project_goal');
  assert.equal(await page.locator('[data-export-xlsx]').isDisabled(),true);
  await page.locator('[data-field-search]').fill('T001.short_name');
  assert.deepEqual((await exportedRows()).map(row=>row[1]),['T001.short_name']);
  const pending=page.waitForEvent('popup');
  await page.locator('[data-export-print]').click();
  const printPage=await pending;
  await printPage.locator('[data-print]').waitFor();
  assert.match(await printPage.locator('header').innerText(),/缺失.*1 项/);
  assert.match(await printPage.locator('tbody').innerText(),/T001.short_name/);
  assert.equal(await printPage.locator('tbody tr').count(),1);
  assert.equal(await printPage.locator('thead th').count(),7);
  await printPage.emulateMedia({media:'print'});
  assert.equal(await printPage.locator('[data-print]').isVisible(),false);
  assert.match(await printPage.locator('style').textContent(),/size:A4 landscape/);
  await printPage.close();
  await page.locator('[data-close]').click();
  await open(page);
  assert.equal(await page.locator('[data-list-view=all]').getAttribute('aria-pressed'),'true');
});
test('取数标签可与缺数一起筛选，区分官方统计、挂牌线索和项目资料，分节同步且不调用检索',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{window.project={location:'广东省深圳市福田区'};});
  await open(page);
  const indicator=code=>page.locator(`[data-indicator="${code}"]`);
  const search=page.locator('[data-field-search]');
  await page.locator('[data-field-source]').selectOption('web');
  await page.locator('[data-field-state]').selectOption('missing');
  await search.fill('T008.gdp');
  const stats=indicator('T008.gdp');
  assert.match(await stats.locator('[data-route=web]').innerText(),/可 AI 联网查询/);
  assert.match(await stats.locator('[data-route=knowledge]').innerText(),/可查知识库/);
  assert.equal(await stats.getByRole('link',{name:'深圳市及各区统计数据'}).getAttribute('href'),'https://www.sz.gov.cn/szzt2010/sjfb/');
  await stats.locator('[data-open-section="3.1"]').click();
  await page.locator('[data-section-source]').selectOption('knowledge');
  assert.equal(await page.locator('[data-detail] [data-field="T008.gdp"] [data-route=knowledge]').count(),1);
  assert.equal(await page.locator('[data-detail] [data-field]:not(:has([data-route=knowledge]))').count(),0);
  await page.locator('[data-tab=fields]').click();
  assert.equal(await page.locator('[data-field-source]').inputValue(),'web');
  await search.fill('T012.monthly_unit');
  const rent=indicator('T012.monthly_unit');
  assert.match(await rent.locator('[data-route=web]').innerText(),/挂牌线索/);
  assert.equal(await rent.locator('[data-route=survey]').count(),1);
  assert.equal(await rent.locator('[data-route=knowledge]').count(),0);
  assert.equal(await rent.locator('[data-state=confirmed]').count(),0);
  await search.fill('T012.occupancy_rate');
  assert.match(await page.locator('[data-field-rows]').innerText(),/没有符合条件/);
  await page.locator('[data-field-source]').selectOption('survey');
  assert.equal(await indicator('T012.occupancy_rate').locator('[data-route=survey]').count(),1);
  await search.fill('T002.existing_gfa');
  await page.locator('[data-field-source]').selectOption('upload');
  assert.equal(await indicator('T002.existing_gfa').locator('[data-route=upload]').count(),1);
  assert.equal(await indicator('T002.existing_gfa').locator('[data-route=web]').count(),0);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
  await screenshot(page,'09-取数方式筛选');
  await page.setViewportSize({width:390,height:780});
  await page.locator('[data-tab=sections]').click();
  const stateFilter=await page.locator('[data-filter]').boundingBox();
  const routeFilter=await page.locator('[data-section-source]').boundingBox();
  assert.ok(stateFilter && routeFilter && stateFilter.y===routeFilter.y && routeFilter.x>stateFilter.x);
  await screenshot(page,'10-窄屏小节筛选');
});
test('没开研究也能查看全目录；未读取单独显示，不乱标缺失',async t=>{
  const page=await fixture(t,{active:false});await open(page);
  assert.match(await page.locator('[data-summary]').innerText(),/尚未核对 337/);
  assert.match(await page.locator('[data-status]').innerText(),/请先打开有明确身份的项目或研究/);
  assert.equal(await page.getByRole('button',{name:'重新读取'}).count(),1);
  assert.deepEqual(await page.evaluate(()=>calls),['catalog']);
  await page.clock.runFor(16000);assert.deepEqual(await page.evaluate(()=>calls),['catalog']);
});

test('进入可研自动读取指标，知识库候选可查看出处并带入核对表单',async t=>{
  const page=await fixture(t,{knowledge:true});
  const source='https://www.lg.gov.cn/bmzz/tjj/tjfx/content/post_12648274.html';
  await page.evaluate(source=>{
    window.authHeaders=()=>({Authorization:'Bearer fixture-token'});
    window.knowledgeReads=[];window.candidateForms=[];window.toolbarRefreshes=0;
    window.airApplyDocMaterialStatuses=()=>{window.toolbarRefreshes++;};
    window.FeasibilityFieldsUI={open:options=>window.candidateForms.push(options.candidate)};
    const readProject=window.fetch;
    const responses={
      '/api/personalnotes':{ok:true,scope:'all',notes:[]},
      '/api/wiki':{ok:true,pages:[{id:'fixture-wiki',title:'[系统测试]龙岗经济运行',status:'published',revision:7,
        content:'2025年当年现价\nT008.gdp (亿元)：6095.92',source_ref:source,effective_date:'2026-02-13'}]}
    };
    window.fetch=async (url,options)=>{
      if(!Object.hasOwn(responses,url))return readProject(url,options);
      knowledgeReads.push({path:url,method:options.method,body:JSON.parse(options.body)});
      return {ok:true,status:200,json:async()=>responses[url]};
    };
  },source);
  await page.evaluate(()=>GaibaoSectionDataUI.mount());
  await page.waitForFunction(()=>knowledgeReads.length===2);
  assert.equal(await page.locator('dialog.gsdata').count(),0);
  const background=await page.evaluate(async ()=>{
    await GaibaoSectionDataUI.mount();
    return {calls,knowledgeReads,toolbarRefreshes,databaseStatus:GaibaoSectionDataUI.context()?.databaseStatus};
  });
  assert.deepEqual(background.calls,['authority','fields']);
  assert.equal(background.databaseStatus,'loaded');
  assert.equal(background.toolbarRefreshes,1);
  const personal=background.knowledgeReads.find(entry=>entry.path==='/api/personalnotes');
  assert.equal(personal.method,'POST');
  assert.equal(personal.body.action,'context');
  assert.equal(personal.body.scope,'all');
  assert.ok(personal.body.question.length>0);
  assert.deepEqual(background.knowledgeReads.find(entry=>entry.path==='/api/wiki'),{path:'/api/wiki',method:'POST',body:{action:'publicList'}});

  await open(page);
  await page.getByText('知识库取数 · 1 条候选',{exact:true}).click();
  const panel=page.locator('[data-knowledge]');
  assert.match(await panel.locator('[data-knowledge-status]').innerText(),/个人笔记：本次读取 0 篇.*公司 Wiki：本次读取 1 篇，找到 1 条/);
  assert.match(await panel.locator('li').innerText(),/6095\.92 亿元[\s\S]*版本 7 · 第 2 行 · 2026-02-13/);
  assert.equal(await panel.getByRole('link',{name:'打开网页出处'}).getAttribute('href'),source);
  await page.locator('[data-field-search]').fill('T008.gdp');
  assert.equal(await page.locator('[data-indicator="T008.gdp"] [data-state="missing"]').count(),1);
  await panel.getByRole('button',{name:'核对并录入'}).click();
  await page.locator('dialog.gsdata').waitFor({state:'hidden'});

  const after=await page.evaluate(()=>({forms:candidateForms,calls,fieldEvidence:GaibaoSectionDataUI.context().evidence.byCode['T008.gdp'].evidence}));
  assert.equal(after.forms.length,1);
  const [candidate]=after.forms;
  assert.equal(candidate.code,'T008.gdp');
  assert.equal(candidate.value,'6095.92');
  assert.equal(candidate.unit,'亿元');
  assert.equal(candidate.version,1);
  assert.equal(candidate.researchId,'study');
  assert.equal(candidate.runId,'round');
  assert.match(candidate.source,/公司 Wiki.*龙岗经济运行.*版本 7.*第 2 行.*2026-02-13/);
  assert.ok(candidate.source.includes(source));
  assert.deepEqual(after.fieldEvidence,[]);
  assert.ok(after.calls.every(call=>['authority','fields','version'].includes(call)));
});
test('一键批量核对读取最新资料，连续点击只取一次，失败和轮次切换不保留核对结果',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    const {build,labels,counts}=window.GaibaoSectionDataReadiness;
    const uploadMatches={
      'T001.background':{uploadMatch:'excerpt',value:'项目背景原句'},
      'T001.short_name':{uploadMatch:'cell',value:'项目简称表格值'}
    };
    window.GaibaoSectionDataReadiness={labels,build(standard,ctx){
      const model=build(standard,ctx);
      if(!data.values.length)return model;
      const fields=model.fields.map(field=>{
        const match=uploadMatches[field.code];
        if(!match)return field;
        return {...field,status:'candidate',uploadMatch:match.uploadMatch,evidence:[{status:'candidate',kind:'material',value:match.value,source:'[系统测试]上传材料'}]};
      });
      return {...model,fields,counts:counts(fields),reviewCounts:{...model.reviewCounts,uploadLocated:2}};
    }};
  });
  await open(page);
  const button=page.getByRole('button',{name:'批量核对已有资料'});
  const result=page.locator('[data-review-result]');
  assert.equal(await result.isVisible(),false);
  await page.evaluate(()=>{
    data.values=[{code:'T001.study_name',rowKey:'project',value:'[系统测试]批量核对',source:'试验资料',status:'confirmed',version:2}];
    data.version=2;window.hold=true;window.calls.length=0;
    const review=document.querySelector('[data-refresh]');review.click();review.click();
  });
  assert.equal(await button.isDisabled(),true);
  assert.equal(await result.isVisible(),false);
  await page.evaluate(()=>window.release());
  await result.waitFor();
  assert.match(await result.innerText(),/本轮资料已批量核对.*已确认 1 项.*仍待核对或仅有线索 2 项（2 项已定位上传原文）.*待判断是否需要/);
  const excerpt=page.locator('[data-indicator="T001.background"]');
  const cell=page.locator('[data-indicator="T001.short_name"]');
  assert.match(await excerpt.locator('td').nth(1).innerText(),/已定位上传摘录，待核对口径或版本/);
  assert.match(await cell.locator('td').nth(1).innerText(),/已定位原表单元格，待核对口径或版本/);
  assert.equal(await excerpt.locator('[data-state="candidate"]').count(),1);
  assert.equal(await cell.locator('[data-state="candidate"]').count(),1);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
  await screenshot(page,'13-批量核对结果');

  await page.evaluate(()=>window.failure=403);
  await button.click();
  await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.includes('没有读取权限'));
  assert.equal(await result.isVisible(),false);
  assert.equal(await page.locator('[data-summary]').isVisible(),false);

  await page.evaluate(()=>{window.failure=0;window.hold=true;document.querySelector('[data-refresh]').click();});
  await page.evaluate(()=>{token.runId='another';window.release();});
  await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.includes('变化'));
  assert.equal(await result.isVisible(),false);
  await page.locator('[data-close]').click();
  await page.evaluate(()=>{data.runId=token.runId;data.values=[];});
  await open(page);
  await button.click();await result.waitFor();
  assert.match(await result.innerText(),/已确认 0 项/);
});
test('批量查询需手动启动，已核对的网页原值和出处进入对应小节',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    window.project={location:'广东省深圳市福田区；内部地址不会发给搜索'};
    const scope={...token,projectId:null,formalProjectId:null};
    const section=GaibaoSectionDataStandard.findSection(null,'3.1')||GaibaoSectionDataStandard.sections.find(s=>s.id==='3.1');
    const code='T008.gdp';
    const fact={value:11941.15,unit:data.catalog.fields.find(f=>f.code===code).unit,publisher:'统计局',publishedAt:'2026-04-09',
      period:'2025年',scopeText:'区级，现价年度总量',excerpt:'2025年区级生产总值 11941.15 亿元。'};
    const row={id:'web-gdp',chapter:section.chapter,section:section.title,searchLogicId:'gaibao:3.1:'+code,title:'统计公报',
      status:'candidate',url:'https://example.test/stat',publisher:fact.publisher,excerpt:fact.excerpt,metadata:{indicatorCandidate:{code,fact}}};
    window.webCalls=[];
    window.WebResearch={
      loadFieldEvidence:async()=>{},
      fieldEvidence:()=>({scope,rows:[row]}),
      batchSearchGaps(items,options){webCalls.push({items,options});},
      async reviewIndicator(id,selectedCode,value,sentScope){
        if(id!==row.id||selectedCode!==code||sentScope.runId!==scope.runId)throw Error('来源与指标不匹配');
        webCalls.push({id,selectedCode,value,sentScope});
        row.status='approved';row.indicatorReview={code,fact:{...value,value:Number(value.value)}};
      }
    };
  });
  await open(page);
  assert.deepEqual(await page.evaluate(()=>webCalls),[]);
  await page.locator('[data-field-search]').fill('T008.gdp');
  const indicator=page.locator('[data-indicator="T008.gdp"]');
  await indicator.locator('[data-state=candidate]').waitFor();
  await indicator.locator('[data-open-web]').click();
  const form=page.locator('[data-web-form] form');
  assert.equal(await form.locator('[name=value]').inputValue(),'11941.15');
  assert.equal(await form.locator('[name=publishedAt]').inputValue(),'2026-04-09');
  await form.getByRole('button',{name:'确认采用'}).click();
  await indicator.locator('[data-state=confirmed]').waitFor();
  const adopted=await page.evaluate(()=>{
    const ctx=GaibaoSectionDataUI.context(), section=GaibaoSectionDataStandard.sections.find(s=>s.id==='3.1');
    const packet=GaibaoSectionDataUse.buildPacket(section,ctx);
    return [...packet.required,...packet.optional].find(f=>f.code==='T008.gdp').values[0];
  });
  assert.equal(adopted.value,11941.15);
  assert.equal(adopted.url,'https://example.test/stat');
  assert.equal(adopted.period,'2025年');
  assert.equal(adopted.scopeText,'区级，现价年度总量');
  await page.evaluate(()=>{window.confirm=()=>false;});
  await page.locator('[data-batch-start]').click();
  assert.equal(await page.evaluate(()=>webCalls.length),1);
  await page.evaluate(()=>{window.confirm=()=>true;});
  await page.locator('[data-batch-start]').click();
  await page.locator('dialog.gsdata').waitFor({state:'detached'});
  const batch=(await page.evaluate(()=>webCalls))[1];
  assert.ok(batch.items.length);
  assert.ok(batch.items.every(item=>item.status==='missing'&&item.code!=='T008.gdp'&&item.dataRequirement.webAllowed));
  assert.ok(batch.items.every(item=>!item.dataRequirement.query.includes('内部地址')));
  assert.equal(batch.options.indicatorBatch,true);
  await open(page);
  assert.match(await page.locator('[data-web-review] summary').innerText(),/1 条已采用/);
});
test('旧项目全表和小节共用确认结果，网页出处可打开，保存版本变动时更新',async t=>{
  const page=await fixture(t,{active:false});
  await page.evaluate(()=>{
    window.getUser=()=> 'test-owner';window.currentProjectId='tax-copy';
    window.legacy={ok:true,legacy:true,userId:8,username:'test-owner',projectId:'tax-copy',legacyEpoch:0,projectCanEdit:true,version:'first'};
    window.fetch=async url=>{
      const q=new URL(url,location.href).searchParams,view=q.get('view');calls.push(view);
      if(q.get('projectId')!==currentProjectId)throw Error('项目身份不对');
      const {legacyEpoch,projectCanEdit,...versionInfo}=legacy;
      return {ok:true,status:200,json:async()=>view==='legacyVersion'?versionInfo:{...legacy,catalog:data.catalog,
        values:[{code:'T040.standard_irr',rowKey:'confirmed-calculation',value:legacy.version==='first'?6.2:7.5,unit:'%',source:'[系统测试]签认测算',location:'V1',status:'confirmed'},
          {code:'T027.loan_amount',rowKey:'loan-a',value:800,unit:'万元',source:'[系统测试]签认融资方案',location:'第2页',status:'confirmed'}],
        materials:[{sourceType:'web_research',title:'[系统测试]租金调查',url:'https://example.test/evidence',content:'竞品月租金单价：91元/平方米/月',
          allowedFieldCodes:['T012.monthly_unit'],scope:{legacy:true,userId:8,projectId:'tax-copy'}}]}};
    };
  });
  await open(page);
  assert.match(await page.locator('[data-summary]').innerText(),/已确认 [12]/);
  await page.locator('[data-conditions] > summary').click();
  const loanAdvice=page.locator('[data-condition-assessment=loans]');
  assert.match(await loanAdvice.innerText(),/AI 自动判定适用/);
  assert.match(await loanAdvice.innerText(),/签认融资方案.*第2页/);
  assert.equal(await page.locator('[data-save-condition=loans]').count(),0);
  await page.locator('[data-conditions] > summary').click();
  await page.locator('[data-field-search]').fill('T040.standard_irr');
  const irr=page.locator('[data-indicator="T040.standard_irr"]');
  assert.match(await irr.innerText(),/6.2.*%/);
  await irr.locator('[data-open-section="9.2"]').click();
  assert.match(await page.locator('[data-detail] [data-field="T040.standard_irr"]').innerText(),/已确认有值/);
  await page.locator('[data-tab="fields"]').click();
  await page.locator('[data-field-search]').fill('T012.monthly_unit');
  const rent=page.locator('[data-indicator="T012.monthly_unit"]');
  assert.match(await rent.innerText(),/仅有线索|待确认/);
  assert.equal(await rent.getByRole('link',{name:'打开网页出处'}).getAttribute('href'),'https://example.test/evidence');
  await page.locator('[data-field-search]').fill('T040.standard_irr');
  await page.evaluate(()=>{legacy.version='second';});await page.clock.runFor(15100);
  await irr.filter({hasText:'7.5 %'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>calls),['legacy','legacyVersion','legacy']);
});
test('材料修改自动重新提取但不重复下载数据库，候选不打勾',async t=>{
  const page=await fixture(t);await open(page);await page.locator('[data-field-search]').fill('T002.existing_gfa');
  assert.match(await page.locator('[data-indicator]').innerText(),/缺数据/);
  await page.evaluate(()=>kbEntries.push({sourceType:'project_upload',fileName:'[系统测试]材料.txt',content:'现状建筑面积：120平方米'}));
  await page.clock.runFor(1100);await page.locator('[data-indicator]').filter({hasText:'120'}).waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/待确认/);
  await screenshot(page,'03-材料候选');
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
  await page.evaluate(()=>kbEntries[0].content='现状建筑面积：130平方米');await page.clock.runFor(1100);
  await page.locator('[data-indicator]').filter({hasText:'130'}).waitFor();
  assert.doesNotMatch(await page.locator('[data-indicator]').innerText(),/120/);
});
test('按原件核对可定位同一来源的多个指标，取消筛选后恢复完整清单',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>kbEntries.push(
    {sourceType:'project_upload',fileName:'[系统测试]房源清单.txt',content:'现状建筑面积：120平方米\n改造后套数：15套'},
    {sourceType:'project_upload',fileName:'[系统测试]项目资料.txt',content:'改造目标：补充保障性租赁住房供应'}));
  await open(page);
  const actions=page.locator('[data-review-actions]');
  await actions.locator('summary').click();
  const compare=actions.locator('[data-review-stage="compare"]');
  assert.match(await compare.innerText(),/按现有出处核对/);
  await compare.getByRole('button',{name:/房源清单/}).click();
  assert.deepEqual(await page.locator('[data-indicator]').evaluateAll(rows=>rows.map(row=>row.dataset.indicator).sort()),
    ['T002.existing_gfa','T005.planned_units']);
  assert.match(await page.locator('[data-indicator="T002.existing_gfa"]').innerText(),/待确认/);
  await page.locator('[data-clear-review]').click();
  assert.equal(await page.locator('[data-indicator]').count(),30);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
});
test('报告分析范围可一次保存，失败保留选择，刷新后按已保存范围取数并可撤销',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    window.projectWorkflow={};window.persistedDecision=null;
    ResearchUI.guard=async()=>{};ResearchUI.editable=()=>true;
    window.airSaveState=async()=>{
      if(window.failSave)return false;
      persistedDecision=structuredClone(projectWorkflow.sectionDataDecisions);
      return true;
    };
  });
  await page.addScriptTag({path:path.resolve('gaibao-section-data-workflow.js')});
  await open(page);
  await page.locator('[data-field-search]').fill('T009.expected_term');
  const row=page.locator('[data-indicator="T009.expected_term"]');
  await row.locator('[data-state="condition_pending"]').waitFor();
  const showPlan=async()=>{
    await page.locator('[data-conditions] > summary').click();
    await page.locator('[data-method-plan] > summary').click();
  };
  await showPlan();
  const checkbox=page.locator('[data-omit-method="customer_lease_term"]');
  assert.equal(await checkbox.isChecked(),false);
  await checkbox.check();
  await page.evaluate(()=>window.failSave=true);
  await page.locator('[data-save-method-plan]').click();
  await page.locator('[data-method-message]').filter({hasText:'保存失败'}).waitFor();
  assert.equal(await checkbox.isChecked(),true);
  await row.locator('[data-state="condition_pending"]').waitFor();
  await page.evaluate(()=>window.failSave=false);
  await page.locator('[data-save-method-plan]').click();
  await row.locator('[data-state="method_not_selected"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>persistedDecision.reportMethodPlan.omitted),['customer_lease_term']);
  await page.locator('[data-close]').click();
  await page.evaluate(()=>{window.projectWorkflow={sectionDataDecisions:structuredClone(persistedDecision)};});
  await open(page);
  await page.locator('[data-field-search]').fill('T009.expected_term');
  await row.locator('[data-state="method_not_selected"]').waitFor();
  await showPlan();
  assert.equal(await checkbox.isChecked(),true);
  await page.locator('[data-reset-method-plan]').click();
  await row.locator('[data-state="condition_pending"]').waitFor();
  assert.equal(await page.evaluate(()=>persistedDecision.reportMethodPlan),undefined);
});
test('材料实际漏页和格式无法核对实时显示，重新读全后以各自证据更新',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>kbEntries.push({sourceType:'project_upload',fileName:'[系统测试]有扫描页.pdf',
    content:'[第1页]\n现状建筑面积：120平方米\n改造后套数：约15套',
    readCoverage:{status:'partial',reasonCodes:['pdf_unread_pages'],unreadPages:[2]}}));
  await open(page);
  await page.locator('[data-field-search]').fill('T005.planned_units');
  assert.match(await page.locator('[data-indicator]').innerText(),/尚未核对.*原件中找到了对应位置/s);
  assert.doesNotMatch(await page.locator('[data-indicator]').innerText(),/❌ 缺数据/);
  const review=page.locator('[data-material-review]');await review.locator('summary').click();
  assert.match(await review.innerText(),/未读到第 2 页/);
  await page.evaluate(()=>{kbEntries[0].readCoverage={status:'complete',reasonCodes:[]};
    kbEntries[0].content+='\n[第2页]\n改造后套数：15套';});
  await page.clock.runFor(1100);
  await page.locator('[data-indicator]').filter({hasText:'15 套'}).waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/已找到 · 待确认/);
  assert.doesNotMatch(await review.innerText(),/未读到第 2 页/);
});
test('数据库版本变化更新值，失败移除旧✅、手动恢复，关闭停止请求',async t=>{
  const page=await fixture(t);await open(page);await page.locator('[data-field-search]').fill('T002.existing_gfa');
  await page.evaluate(()=>{data.version=2;data.values=[{code:'T002.existing_gfa',value:0,rowKey:'asset-a',version:2,status:'confirmed',source:'[系统测试]原件第3页'}];});
  await page.clock.runFor(15100);await page.locator('[data-indicator]').filter({hasText:'✅ 已确认有值'}).waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/0 m2/);assert.match(await page.locator('[data-indicator]').innerText(),/原件第3页/);
  await screenshot(page,'04-确认读回');
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields','version','authority','fields']);
  await page.evaluate(()=>{data.version=3;data.values[0].value=50;GaibaoSectionDataUI.fieldsChanged(token);});
  await page.locator('[data-indicator]').filter({hasText:'50 m2'}).waitFor();
  await page.evaluate(()=>window.failure=503);await page.clock.runFor(15000);
  await page.locator('[data-status]').filter({hasText:'旧状态已隐藏'}).waitFor();assert.equal(await page.locator('[data-indicator]').count(),0);
  const failedCalls=await page.evaluate(()=>calls.length);await page.clock.runFor(30000);assert.equal(await page.evaluate(()=>calls.length),failedCalls);
  await page.evaluate(()=>window.failure=0);await page.locator('[data-refresh]').click();await page.locator('[data-indicator]').filter({hasText:'50 m2'}).waitFor();
  await page.locator('[data-close]').click();const closedCalls=await page.evaluate(()=>calls.length);await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>calls.length),closedCalls);
});
test('读数途中切换轮次拒绝晚回数据，权限收回不保留可用状态',async t=>{
  const page=await fixture(t);await open(page);
  await page.evaluate(()=>{window.hold=true;document.querySelector('[data-refresh]').click();});
  await page.evaluate(()=>{token.runId='changed';window.release();});
  await page.locator('[data-status]').filter({hasText:'项目、材料或测算版本已变化'}).waitFor();
  assert.equal(await page.locator('[data-indicator]').count(),0);
  await page.locator('[data-close]').click();await page.locator('dialog.gsdata').waitFor({state:'detached'});await page.evaluate(()=>{token.runId='round';window.failure=403;});await open(page);
  assert.match(await page.locator('[data-status]').innerText(),/没有读取权限/);assert.equal(await page.locator('[data-indicator]').count(),0);
});

test('正式项目关联研究读出草稿，错误项目显示尚未核对，错误账号隐藏旧数据并拒绝使用',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    formalProjectId='formal-a';data.formalProjectId='formal-a';
    data.values=[{code:'T012.monthly_unit',value:110,rowKey:'quote-a',version:1,status:'draft',source:'[系统测试]调查库报价'}];
  });
  await open(page);await page.locator('[data-field-search]').fill('T012.monthly_unit');
  await page.locator('[data-indicator] [data-state="lead"]').waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/110.*元\/m2\/月/);
  assert.equal(await page.evaluate(()=>currentProjectId),null);
  assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context().scope.formalProjectId),'formal-a');
  await page.evaluate(()=>data.formalProjectId='formal-b');await page.locator('[data-refresh]').click();
  await page.locator('[data-indicator] [data-state="unknown"]').waitFor();
  assert.match(await page.locator('[data-status]').innerText(),/所属项目与当前研究不一致/);
  assert.match(await page.locator('[data-summary]').innerText(),/尚未核对 337/);
  assert.match(await page.locator('[data-summary]').innerText(),/缺数据 0/);
  await page.evaluate(()=>{data.formalProjectId='formal-a';data.userId=9;});await page.locator('[data-refresh]').click();
  await page.locator('[data-status]').filter({hasText:'字段库所属账号与当前研究不一致'}).waitFor();
  assert.match(await page.locator('[data-status]').innerText(),/本次未采用/);
  assert.equal(await page.locator('[data-indicator]').count(),0);
  assert.equal(await page.locator('[data-summary]').isVisible(),false);
  assert.equal(await page.locator('[data-fields]').isVisible(),false);
  assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context()),null);
  await assert.rejects(page.evaluate(()=>GaibaoSectionDataUI.databaseContext()),/字段库所属账号与当前研究不一致/);
  assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context()),null);
  await screenshot(page,'08-账号不匹配拒绝旧草稿');
});

test('所有阶段通知只更新同一清单，重复入口可直接切换小节而不再弹新窗口',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>GaibaoSectionDataUI.notify({stage:'materials',status:'running',message:'正在识别上传原件',scope:token}));
  assert.equal(await page.locator('dialog').count(),0);
  await open(page,{stage:'materials'});assert.match(await page.locator('[data-stage]').innerText(),/材料上传与识别.*处理中/);
  await page.evaluate(()=>GaibaoSectionDataUI.notify({stage:'search',status:'failed',message:'本次查找超时，已有数据保留',scope:token,refresh:false}));
  assert.match(await page.locator('[data-stage]').innerText(),/联网与知识库查找.*未完成.*超时/);
  await open(page,{sectionId:'8.1',stage:'finance'});
  assert.equal(await page.locator('dialog').count(),1);assert.match(await page.locator('[data-detail] h3').innerText(),/8.1/);
  assert.match(await page.locator('[data-stage]').innerText(),/财务测算采用/);
  await page.evaluate(()=>GaibaoSectionDataUI.notify({stage:'generation',status:'running',message:'正在生成第八章',scope:token,refresh:false}));
  assert.match(await page.locator('[data-stage]').innerText(),/报告生成.*第八章/);
  await page.evaluate(()=>GaibaoSectionDataUI.notify({stage:'search',status:'completed',message:'旧轮消息',scope:{...token,epoch:0},refresh:true}));
  assert.doesNotMatch(await page.locator('[data-stage]').innerText(),/旧轮消息/);
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});
  const count=await page.evaluate(()=>calls.length);
  await page.evaluate(()=>GaibaoSectionDataUI.notify({stage:'review',scope:token}));await page.clock.runFor(31000);
  assert.equal(await page.locator('dialog').count(),0);assert.equal(await page.evaluate(()=>calls.length),count);
});

test('条件是否适用由本轮明确保存，保存失败保留选择，刷新重开保持已确认结果',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    data.values=[{code:'T027.loan_amount',value:800,rowKey:'loan-a',version:1,status:'confirmed',source:'[系统测试]签认融资方案'}];
    window.decisions={};window.conditionSaves=[];
    window.GaibaoSectionDataWorkflow={conditionDecisions:()=>({...decisions}),saveConditionDecision:async(id,value)=>{
      conditionSaves.push({id,value});if(window.failCondition)throw new Error('保存连接失败');
      decisions[id]=value;GaibaoSectionDataUI.fieldsChanged(token);
    }};
  });
  await open(page,{sectionId:'8.2',stage:'review'});
  await page.locator('[data-conditions] > summary').click();
  assert.match(await page.locator('[data-conditions] > summary').innerText(),/1 组由 AI 自动判定 · 1 组规则待确认/);
  assert.match(await page.locator('[data-condition-assessment=loans]').innerText(),/AI 自动判定适用.*签认融资方案.*字段库 loan-a/s);
  assert.equal(await page.locator('[data-condition="loans"]').inputValue(),'');
  assert.equal(await page.locator('[data-condition="loans"] option:checked').innerText(),'AI 自动判定适用');
  assert.deepEqual(await page.evaluate(()=>conditionSaves),[]);
  assert.match(await page.locator('[data-field="T027.loan_amount"]').innerText(),/AI 自动判定适用/);
  await page.locator('[data-condition="loans"]').selectOption('false');
  const conditionCount=await page.locator('[data-condition]').count();
  assert.ok(conditionCount>0 && conditionCount<36);
  await page.evaluate(()=>kbEntries.push({sourceType:'project_upload',fileName:'[系统测试]新材料.txt',content:'现状建筑面积：120平方米'}));
  await page.clock.runFor(1100);
  assert.equal(await page.locator('[data-condition="loans"]').inputValue(),'false');
  await page.evaluate(()=>window.failCondition=true);await page.locator('[data-save-condition="loans"]').click();
  await page.locator('[data-condition-message]').filter({hasText:'保存连接失败'}).waitFor();
  assert.equal(await page.locator('[data-condition="loans"]').inputValue(),'false');
  assert.match(await page.locator('[data-field="T027.loan_amount"]').innerText(),/AI 自动判定适用/);
  await page.evaluate(()=>window.failCondition=false);await page.locator('[data-save-condition="loans"]').click();
  await page.locator('[data-field="T027.loan_amount"] [data-state="not_applicable"]').waitFor();
  assert.equal(await page.locator('[data-condition-assessment=loans]').count(),0);
  await screenshot(page,'05-条件适用确认');
  await page.locator('[data-close]').click();await page.locator('dialog').waitFor({state:'detached'});await open(page,'8.2');
  assert.match(await page.locator('[data-field="T027.loan_amount"]').innerText(),/本轮已确认不适用/);
  await page.locator('[data-conditions] > summary').click();await page.locator('[data-condition="loans"]').selectOption('true');
  await page.locator('[data-save-condition="loans"]').click();
  await page.locator('[data-field="T027.loan_amount"] [data-state="confirmed"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>conditionSaves.map(x=>x.value)),[false,false,true]);
});

test('指标清单可以分别筛选自动确认、已有确认、待核对和线索，并展示安全的判定原因',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    const area='T002.existing_gfa', title='T001.study_name', pending='T001.background', lead='T001.necessity';
    const {build,labels,counts}=window.GaibaoSectionDataReadiness;
    const definitions={
      [area]:{status:'confirmed',confirmationMethod:'automatic',review:{score:94,decision:'automatic',reasons:['原件表格有明确面积']},
        evidence:[{status:'confirmed',confirmationMethod:'automatic',kind:'material',value:120,unit:'㎡',source:'[系统测试]面积原件'}]},
      [title]:{status:'confirmed'},
      [pending]:{status:'candidate',review:{score:80,decision:'review',reasons:['<img data-unsafe> 需核对口径']}},
      [lead]:{status:'lead',review:{score:55,decision:'lead',reasons:['缺少采集日期']}}
    };
    window.GaibaoSectionDataReadiness={labels,build(standard,ctx){
      const model=build(standard,ctx);
      const fields=model.fields.map(item=>({...item,...definitions[item.code]}));
      return {...model,fields,counts:counts(fields),reviewCounts:{automaticConfirmed:1,previouslyConfirmed:1}};
    }};
  });
  await open(page);
  const states=page.locator('[data-field-state]'), results=page.locator('[data-indicator]');
  assert.match(await page.locator('[data-summary]').innerText(),/已确认 2（AI 自动确认 1，已有确认 1）.*已找到待核对 1 · 仅作线索 1/);
  await states.selectOption('auto_confirmed');
  assert.equal(await results.count(),1);
  assert.match(await results.innerText(),/AI 自动确认.*证据评分 94 \/ 100.*原件表格有明确面积/s);
  assert.equal(await results.locator('[data-state=auto_confirmed]').count(),1);
  await states.selectOption('previously_confirmed');
  assert.equal(await results.count(),1);
  assert.equal(await results.locator('[data-state=confirmed]').count(),1);
  await states.selectOption('candidate');
  assert.match(await results.innerText(),/证据评分 80 \/ 100.*<img data-unsafe> 需核对口径/);
  assert.equal(await results.locator('img[data-unsafe]').count(),0);
  await states.selectOption('lead');
  assert.match(await results.innerText(),/仅有线索.*证据评分 55 \/ 100.*缺少采集日期/s);
});

test('财务面积改变触发重新核对，已核实指标保留并另示是否采用；换轮停止监控',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{window.finance={params:{area:100,units:12,deco:1000}};window.reportFinancialContext=()=>finance;
    data.values=[{code:'T005.lettable_area',rowKey:'a',value:100,status:'confirmed',source:'[系统测试]原件',version:1}];});
  await open(page);await page.locator('[data-field-search]').fill('T005.lettable_area');
  await page.locator('[data-indicator] [data-state="confirmed"]').waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/尚未采用这项字段数据/);
  await page.evaluate(()=>{window.before=GaibaoSectionDataUI.context();finance.params.area=101;});
  assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context()),null);
  await page.clock.runFor(1100);assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context()!==before),true);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
  await page.evaluate(()=>token.runId='new-round');await page.clock.runFor(1100);
  await page.locator('[data-status]').filter({hasText:'研究轮次已切换'}).waitFor();
  const stopped=await page.evaluate(()=>calls.length);await page.clock.runFor(45000);assert.equal(await page.evaluate(()=>calls.length),stopped);
  assert.equal(await page.locator('[data-indicator]').count(),0);
});

test('网页候选动态进入对应公开指标且保留网址，修改内容重新提取，旧轮和项目专属字段不混入',async t=>{
  const page=await fixture(t);await open(page,{stage:'search'});await page.locator('[data-field-search]').fill('T008.gdp');
  const gdp=page.locator('[data-indicator="T008.gdp"]');
  await page.evaluate(()=>{
    const section=GaibaoSectionDataStandard.sections.find(s=>[...s.required,...s.optional].includes('T008.gdp'));
    window.webArchive={scope:{...token},rows:[{id:'stat-1',chapter:section.chapter,section:section.title,title:'[系统测试]统计公报',
      url:'https://example.gov.cn/stat/2025',content_text:'地区生产总值：123亿元。\n可计租面积：999平方米。'}]};
    window.WebResearch={fieldEvidence:()=>webArchive};
    GaibaoSectionDataUI.notify({stage:'search',scope:token,message:'查到公开统计原文，等候核对'});
  });
  await gdp.filter({hasText:'123 亿元'}).waitFor();
  assert.match(await gdp.innerText(),/待确认/);
  assert.match(await gdp.innerText(),/https:\/\/example.gov.cn\/stat\/2025/);
  assert.equal(await gdp.locator('[data-state="confirmed"]').count(),0);
  assert.equal(await page.evaluate(()=>GaibaoSectionDataUI.context().evidence.byCode['T005.lettable_area'].evidence.length),0);
  await screenshot(page,'06-网页候选与出处');
  await page.evaluate(()=>{webArchive.rows[0].content_text='地区生产总值：124亿元。';webArchive.rows[0].url='https://example.gov.cn/stat/2026';});
  await page.clock.runFor(1100);await gdp.filter({hasText:'124 亿元'}).waitFor();
  assert.doesNotMatch(await gdp.innerText(),/123|2025/);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
  await page.evaluate(()=>webArchive.scope.runId='old-round');await page.clock.runFor(1100);
  await gdp.locator('[data-state="missing"]').waitFor();
  assert.doesNotMatch(await gdp.innerText(),/124|example.gov.cn/);
});

test('真实字段采用快照让面积、套数和费用显示已采用，参数再改则自动撤销采用提示',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{
    const cell=(code,rowKey,value,unit='')=>({code,rowKey,value,status:'confirmed',version:1,source:(unit?'【取数单位：'+unit+'】 ':'')+'[系统测试]核定方案'});
    data.values=[cell('T005.lettable_area','a',100),cell('T005.area_basis','a','合同计租面积'),cell('T005.planned_units','a',2,'套'),
      cell('T025.item_name','c','首次改造'),cell('T025.investment','c',10),cell('T025.price_tax_basis','c','含税'),cell('T025.estimate_basis','c','核定首次改造预算')];
    window.finance={params:{}};window.reportFinancialContext=()=>finance;
  });
  await open(page,{stage:'finance'});
  const frozen=await page.evaluate(()=>{
    const scope=GaibaoSectionDataUI.context().scope;
    const proposal=GaibaoFieldFinance.buildPlan({scope,database:data,catalog:data.catalog,params:{},selection:{version:1,
      areaRows:['a'],unitRows:['a'],costRows:['c'],costMode:'total',scopeNote:'[系统测试]同一方案一处房源和全部首次改造费用',
      scopeConfirmed:true,nonOverlapping:true,initialRenovationOnly:true,commonPricingArea:true}});
    if(!proposal.ok)return proposal;
    const frozen=GaibaoFieldFinance.freezePlan(proposal.plan,{scope,version:1,params:proposal.plan.proposed});
    if(!frozen.ok)return frozen;
    finance={params:proposal.plan.proposed,snapshot:{version:1,params:proposal.plan.proposed,fieldInputs:frozen.fieldInputs}};
    GaibaoSectionDataUI.notify({stage:'finance',scope:token,refresh:false,message:'已确认采用本轮面积、套数和改造费用'});
    return {ok:true};
  });
  assert.equal(frozen.ok,true,JSON.stringify(frozen));
  await page.clock.runFor(1100);
  for(const code of ['T005.lettable_area','T005.planned_units','T025.investment']){
    await page.locator('[data-field-search]').fill(code);
    await page.locator('[data-indicator="'+code+'"] [data-finance="adopted"]').waitFor();
  }
  await screenshot(page,'07-测算已采用');
  await page.evaluate(()=>{finance.params={...finance.params,area:101};});await page.clock.runFor(1100);
  await page.locator('[data-indicator="T025.investment"] [data-finance="not_adopted"]').waitFor();
  assert.match(await page.locator('[data-status]').innerText(),/当前参数、冻结快照/);
  assert.deepEqual(await page.evaluate(()=>calls),['authority','fields']);
});
