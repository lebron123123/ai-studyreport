'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs');

const scope={userId:'fields_test_user',researchId:'research_fields_ui',runId:'run_fields_ui',epoch:1};
const cell=(code,value,rowKey='project',status='draft')=>({code,value,rowKey,status,source:'隔离样本 p1',reason:''});
const businessExample=()=>({id:'record_sample',topic:'rent',revision:2,data:{assetName:'[系统测试]样本房源',layoutName:'一房',surveyDate:'2026-11-20',monthlyRent:3000,area:50,sourceUrl:'https://example.com/quote',sourceNote:'隔离调查样本'},fields:[cell('T012.monthly_unit',60,'business_record_sample_2'),cell('T012.sample_ref','[系统测试]样本房源','business_record_sample_2')]});
async function fixture(t,options={}) {
  const {FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js');
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1500,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const state={readingFails:false,savingFails:false,version:0,values:[],writes:[],reads:[],canEdit:true,canExportSchema:false,...options};
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!=='http://localhost:16731')return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:state.siteShell?'<div class="app"><aside class="toc"><button id="open">试验项目数据库</button></aside><main class="sheet-wrap"><div class="user-bar">[系统测试] 项目工作台</div><section id="sheet" class="sheet field-database-sheet"><div class="field-database-picker"><label>当前研究 <select><option>[系统测试] 数据库整页密度验收</option></select></label><span role="status">当前研究的数据与材料独立保存</span></div><div id="workspace"></div></section></main></div>':'<button id="open">试验项目数据库</button><div id="workspace"></div>'});
    if(url.pathname==='/api/datacenter'){
      const body=req.postDataJSON();state.businessReads??=[];state.businessReads.push(body);
      if(state.businessWait)await state.businessWait;
      if(state.businessFails)return route.fulfill({status:409,json:{ok:false,error:'调查资料已修改，请重新搜索后选择。'}});
      const candidates=state.businessCandidates||[];
      return route.fulfill({json:{ok:true,...scope,fieldVersion:state.version,items:body.selected?candidates.filter(r=>body.selected.some(s=>s.id===r.id)):candidates,total:candidates.length,nextOffset:null}});
    }
    if(url.pathname!=='/api/feasibilityfields')return route.abort();
    if(req.method()==='POST') {
      const body=req.postDataJSON();state.writes.push(body);
      if(state.savingFails)return route.fulfill({status:503,json:{ok:false,error:'[系统测试]保存失败'}});
      if(body.expectedVersion!==state.version)return route.fulfill({status:409,json:{ok:false,error:'数据已被其他页面修改，请保留当前输入并重新读取对照'}});
      assert.equal(body.epoch,scope.epoch);assert.equal(body.runId,scope.runId);
      const merged=new Map(state.values.map(v=>[v.code+'|'+v.rowKey,v]));
      for(const change of body.changes)merged.set(change.code+'|'+change.rowKey,change);
      state.values=[...merged.values()];state.version++;return route.fulfill({json:{ok:true,version:state.version}});
    }
    state.reads.push(url.search);
    if(state.waitRead)await state.waitRead;
    if(state.readingFails)return route.fulfill({status:503,json:{ok:false,error:'[系统测试]读取临时不可用'}});
    if(['schema','mapping'].includes(url.searchParams.get('view')))return route.fulfill({json:{ok:true,rows:Array.from({length:230},(_,i)=>({schemaName:'public',tableName:'table_'+i,columnName:'field_'+i,dataType:'text',nullable:'YES'}))}});
    const extra=state.paginate?state.paginate(Number(url.searchParams.get('page')||1)):{};
    return route.fulfill({json:{ok:true,catalog,values:state.values,version:state.version,epoch:scope.epoch,canEdit:state.canEdit&&url.searchParams.has('researchId'),canExportSchema:state.canExportSchema,...extra}});
  });
  async function boot(options={}) {
    await page.goto('http://localhost:16731/');
    await page.evaluate(info=>{
      window.currentScope=info;window.acceptCurrent=true;
      window.ResearchUI={active:()=>true,capture:()=>currentScope,accepts:()=>acceptCurrent};
      window.authHeaders=()=>({});
    },scope);
    if(state.siteShell) {
      const styles=[...fs.readFileSync('index.html','utf8').matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gi)].map(m=>m[1]).join('\n');
      await page.addStyleTag({content:styles});
      await page.evaluate(()=>{window.rlUsesFeasibilityRent=()=>true;window.rlProjectType=()=> 'gaibao';window.rlBusinessScenario=()=> 'housing_conversion';window.chapters=[{name:'三、项目市场分析',sections:[{t:'租金分析'}]}];});
    }
    await page.addStyleTag({content:fs.readFileSync('feasibility-fields.css','utf8')});
    await page.addScriptTag({content:fs.readFileSync('feasibility-fields-business.js','utf8')});
    await page.addScriptTag({content:fs.readFileSync('feasibility-fields-ui.js','utf8')});
    await page.evaluate(opts=>{
      document.querySelector('#open').onclick=()=>FeasibilityFieldsUI.mount(document.querySelector('#workspace'),opts);
    },options);
    await page.click('#open');
  }
  const field=code=>page.locator('[data-cells] [data-code="'+code+'"]');
  return {page,state,errors,catalog,boot,field};
}

test('调查库选取：重核版本后带入待确认，保留原数据、显式保存并读回', {timeout:45000}, async t=>{
  const record=businessExample(),original=cell('T012.monthly_unit',55,'business_record_sample_2','confirmed');
  const {page,state,errors,boot,field}=await fixture(t,{businessCandidates:[record],values:[original]});
  await boot();await field('T001.study_name').waitFor();
  await field('T001.study_name').locator('[data-prop=value]').fill('本页原有输入');
  await page.getByRole('button',{name:'从调查库选取'}).click();
  const table=page.getByRole('table',{name:'项目调查资料'});await table.getByText(/单价 60.00/).waitFor();
  await table.getByRole('checkbox').check();await page.getByRole('button',{name:'带入本轮待确认清单'}).click();
  await page.getByText(/已带入 1 项待确认指标；保留已有 1 项/).waitFor();
  assert.equal(state.writes.length,0,'选取不是直接保存');assert.equal(state.businessReads.length,2,'选取时再次核对版本');
  assert.deepEqual(state.businessReads[1].selected,[{id:record.id,revision:2}]);
  await page.click('[data-save]');await page.getByText('字段已保存 · 版本 1').waitFor();
  assert.equal(state.values.find(v=>v.code==='T012.monthly_unit').value,55,'保留已经确认的旧值');
  assert.equal(state.values.find(v=>v.code==='T012.sample_ref').status,'draft');
  assert.equal(state.values.find(v=>v.code==='T001.study_name').value,'本页原有输入');
  await page.getByRole('button',{name:'从调查库选取'}).click();await table.waitFor();
  await table.getByRole('checkbox').check();await page.getByRole('button',{name:'带入本轮待确认清单'}).click();
  await page.getByText(/已带入 0 项待确认指标；保留已有 2 项/).waitFor();assert.equal(state.writes.length,1);
  assert.deepEqual(errors,[]);
});

test('调查库选取：不符年度口径的资料能查看但不能直接带入', {timeout:45000}, async t=>{
  const record={id:'quarter_record',topic:'region',revision:1,data:{regionName:'试验区',period:'2026-Q1',value:100,unit:'万人',basis:'常住人口'},fields:[],unavailableReason:'本研究使用年度指标；季度、月份数据请先核对全年口径，不能直接当作年度值。'};
  const {page,state,boot,field,errors}=await fixture(t,{businessCandidates:[record]});
  await boot();await field('T001.study_name').waitFor();await page.getByRole('button',{name:'从调查库选取'}).click();
  await page.getByText(record.unavailableReason).waitFor();
  assert.equal(await page.getByRole('checkbox').isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'带入本轮待确认清单'}).isDisabled(),true);
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByText(record.unavailableReason).waitFor();
  assert.equal(await page.getByRole('checkbox').isDisabled(),true);assert.equal(state.writes.length,0);assert.deepEqual(errors,[]);
});

test('调查库选取：空数据、版本变化及切换研究后的晚到结果不会写入', {timeout:45000}, async t=>{
  const {page,state,boot,field,errors}=await fixture(t);
  await boot();await field('T001.study_name').waitFor();await page.getByRole('button',{name:'从调查库选取'}).click();
  await page.getByText(/没有符合条件的已核实资料/).waitFor();assert.equal(await page.getByRole('button',{name:'带入本轮待确认清单'}).isDisabled(),true);
  state.businessCandidates=[businessExample()];await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByRole('checkbox').check();state.businessFails=true;await page.getByRole('button',{name:'带入本轮待确认清单'}).click();
  await page.getByText('调查资料已修改，请重新搜索后选择。').waitFor();assert.equal(state.writes.length,0);
  state.businessFails=false;let release;state.businessWait=new Promise(r=>release=r);
  await page.getByRole('button',{name:'带入本轮待确认清单'}).click();await page.evaluate(()=>{acceptCurrent=false;});release();
  await page.waitForTimeout(100);assert.equal(state.writes.length,0);assert.equal(await page.locator('[data-cells]').count(),0);assert.deepEqual(errors,[]);
});

test('整页字段表：50行分页、跨六类/模式保留输入、重挂载不丢、保存失败幂等重试与刷新读回', {timeout:60000}, async t=>{
  const {page,state,errors,boot,field}=await fixture(t,{readingFails:true});
  await boot();await page.getByText('[系统测试]读取临时不可用').waitFor();
  assert.equal(await page.locator('dialog').count(),0);state.readingFails=false;
  await page.click('[data-retry]');await field('T001.study_name').waitFor();
  assert.equal(await page.locator('[data-category]').count(),6);
  assert.equal(await page.locator('[data-cells] tbody tr').count(),50);
  await page.click('[data-field-next]');assert.equal(await page.locator('[data-cells] tbody tr').count(),50);await page.click('[data-field-prev]');
  await field('T001.study_name').locator('[data-prop=value]').fill('[系统测试]保留输入');
  await field('T001.study_name').locator('[data-prop=source]').fill('隔离样本 p1');
  const before=state.reads.length;
  await page.click('[data-category="02"]');
  await page.fill('[data-query]','T003.');
  const policy=page.locator('[data-cells] [data-code]').first(),policyCode=await policy.getAttribute('data-code');
  await policy.locator('[data-prop=value]').fill('[系统测试]政策输入');
  await page.click('[data-mode=rent]');await page.click('[data-mode=fields]');
  await page.click('[data-category="01"]');
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'[系统测试]保留输入');
  await page.evaluate(()=>FeasibilityFieldsUI.mount(document.querySelector('#workspace')));
  assert.equal(await page.locator('section.ffdb').count(),1);
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'[系统测试]保留输入');
  assert.equal(state.reads.length,before,'分类和同页挂载不能重新读取/升级编辑版本');
  await page.selectOption('[data-filter]','edited');
  await page.fill('[data-query]','系统测试');
  assert.equal(await page.locator('[data-cells] tbody tr').count(),2,'全库搜索跨当前类别');
  state.savingFails=true;await page.click('[data-save]');await page.getByText(/保存失败。.*保留在页面/).waitFor();
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'[系统测试]保留输入');
  state.savingFails=false;await page.click('[data-save]');await page.getByText('字段已保存 · 版本 1').waitFor();
  assert.equal(state.writes.length,2);assert.equal(state.writes[0].requestId,state.writes[1].requestId);
  assert.deepEqual(state.writes[1].changes.map(c=>c.code).sort(),['T001.study_name',policyCode].sort());
  assert.ok(state.writes[1].changes.every(c=>c.status==='draft'),'保存不自动确认');
  await page.click('[data-close]');assert.equal(await page.locator('section.ffdb').count(),0);
  await boot();await field('T001.study_name').waitFor();
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'[系统测试]保留输入');
  await page.selectOption('[data-filter]','missing');assert.equal(await field('T001.study_name').count(),0);
  await page.selectOption('[data-filter]','pending');assert.equal(await field('T001.study_name').count(),1);
  await page.click('[data-mode=rent]');await page.click('[data-quote]');
  const qr=page.locator('[data-quote-row]');await qr.locator('[data-code="T012.monthly_unit"] [data-prop=value]').fill('0');
  await page.click('[data-save]');await page.getByText('字段已保存 · 版本 2').waitFor();
  assert.equal(state.writes.at(-1).changes[0].value,'0');assert.notEqual(state.writes.at(-1).changes[0].rowKey,'project');
  await page.click('[data-confirm]');await page.getByText(/请输入采用租金和定价说明/).waitFor();
  assert.deepEqual(errors,[]);
});

test('批量浏览只保留同一版本：409保留跨组输入，返回取消保留且接受才销毁', {timeout:45000}, async t=>{
  const {page,state,boot,field,errors}=await fixture(t);
  await boot();await field('T001.study_name').waitFor();
  await field('T001.study_name').locator('[data-prop=value]').fill('版本0名称');
  await page.click('[data-category="05"]');await page.fill('[data-query]','T025.item_name');
  await field('T025.item_name').locator('[data-prop=value]').fill('版本0费用');
  const reads=state.reads.length;state.version=1;
  await page.click('[data-save]');await page.getByText(/数据已被其他页面修改.*保留在页面/).waitFor();
  assert.equal(state.writes[0].expectedVersion,0);assert.equal(state.writes[0].changes.length,2);assert.equal(state.reads.length,reads);
  assert.equal(await field('T025.item_name').locator('[data-prop=value]').inputValue(),'版本0费用');
  await page.click('[data-category="01"]');assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'版本0名称');
  page.once('dialog',d=>d.dismiss());await page.click('[data-close]');
  assert.equal(await page.locator('section.ffdb').count(),1);
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'版本0名称');
  page.once('dialog',d=>d.accept());await page.click('[data-close]');assert.equal(await page.locator('section.ffdb').count(),0);
  assert.deepEqual(errors,[]);
});

test('全库分页一致性、加载中不离开、失败不显示部分已读数据，重读恢复', {timeout:45000}, async t=>{
  let release;const waiting=new Promise(resolve=>{release=resolve;});
  const {page,state,boot,field,errors}=await fixture(t,{waitRead:waiting,paginate:page=>({page,hasMore:page===1,version:page===1?0:1,values:[cell('T001.study_name','页面'+page)]})});
  await boot();await page.getByText('正在读取数据库…').waitFor();
  assert.equal(await page.evaluate(()=>FeasibilityFieldsUI.canLeave()),false);
  await page.getByText(/正在读取或保存，请完成后再离开/).waitFor();
  release();await page.getByText(/读取期间数据已更新/).waitFor();assert.equal(await page.locator('[data-cells]').count(),0);
  state.paginate=p=>({page:p,hasMore:p===1,version:0,values:p===1?[cell('T001.study_name','第一页')]:[cell('T002.asset_name','第二页','asset_b')]});
  await page.click('[data-retry]');await field('T001.study_name').waitFor();
  assert.equal(await field('T002.asset_name').locator('[data-prop=value]').inputValue(),'第二页');
  assert.ok(state.reads.every(q=>!q.includes('groupId')&&!q.includes('entityId')));
  assert.deepEqual(errors,[]);
});

test('离页确认只表示本次同意：后续导航失败仍可保存，新增输入必须重新确认', {timeout:45000}, async t=>{
  const {page,state,boot,field,errors}=await fixture(t);
  await boot();await field('T001.study_name').waitFor();
  await field('T001.study_name').locator('[data-prop=value]').fill('导航失败后保留');
  page.once('dialog',d=>d.accept());
  assert.equal(await page.evaluate(()=>FeasibilityFieldsUI.canLeave()),true);
  assert.equal(await page.evaluate(()=>FeasibilityFieldsUI.canLeave()),true,'同一份草稿不重复询问');
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'导航失败后保留');
  await page.click('[data-save]');await page.getByText('字段已保存 · 版本 1').waitFor();
  assert.equal(state.writes[0].changes[0].value,'导航失败后保留');
  await field('T001.study_name').locator('[data-prop=value]').fill('第二次修改');
  page.once('dialog',d=>d.dismiss());
  assert.equal(await page.evaluate(()=>FeasibilityFieldsUI.canLeave()),false);
  assert.equal(await field('T001.study_name').locator('[data-prop=value]').inputValue(),'第二次修改');
  assert.deepEqual(errors,[]);
});

test('多房源rowKey与候选：逐项编辑和显式归属不串行；改已确认值恢复草稿', {timeout:45000}, async t=>{
  const values=[cell('T002.asset_name','甲楼','asset_a'),cell('T002.asset_name','乙楼','asset_b'),cell('T002.existing_gfa',100,'asset_a','confirmed')];
  const {page,state,boot,errors}=await fixture(t,{values});
  await boot({candidate:{...scope,version:0,code:'T002.existing_gfa',value:200,unit:'㎡',source:'【取数单位：㎡】 原件第2行'}});
  await page.locator('[data-destination]').waitFor();
  await page.click('[data-prefill]');await page.getByText('请先选择归属记录。').waitFor();
  await page.selectOption('[data-destination]','asset_b');await page.click('[data-prefill]');
  const b=page.locator('[data-code="T002.existing_gfa"][data-row-key="asset_b"]');
  assert.equal(await b.locator('[data-prop=value]').inputValue(),'200');
  assert.equal(await b.locator('[data-prop=status]').inputValue(),'draft');
  await page.fill('[data-query]','T002.existing_gfa');
  const a=page.locator('[data-code="T002.existing_gfa"][data-row-key="asset_a"]');
  await a.locator('[data-prop=value]').fill('101');assert.equal(await a.locator('[data-prop=status]').inputValue(),'draft');
  await page.click('[data-save]');await page.getByText('字段已保存 · 版本 1').waitFor();
  assert.deepEqual(state.writes[0].changes.map(v=>[v.rowKey,v.value]).sort(),[['asset_a','101'],['asset_b',200]]);
  assert.ok(state.writes[0].changes.every(v=>v.status==='draft'));
  await page.fill('[data-query]','');await page.selectOption('[data-entity]','T002');await page.click('[data-add]');
  const added=await page.locator('[data-row]').inputValue();assert.ok(!['*','project','asset_a','asset_b'].includes(added));
  await page.locator('[data-code="T002.asset_name"] [data-prop=value]').fill('丙楼');
  await page.click('[data-category="03"]');await page.click('[data-category="01"]');await page.selectOption('[data-entity]','T002');await page.selectOption('[data-row]',added);
  assert.equal(await page.locator('[data-code="T002.asset_name"] [data-prop=value]').inputValue(),'丙楼');
  assert.deepEqual(errors,[]);
});

test('只读无编辑入口，技术表230行可翻页到末行且支持筛选', {timeout:45000}, async t=>{
  const {page,boot,errors}=await fixture(t,{canEdit:false,canExportSchema:true});
  await boot();await page.locator('[data-cells]').waitFor();
  assert.equal(await page.locator('[data-save]').count(),0);assert.equal(await page.locator('[data-add]').count(),0);
  assert.equal(await page.locator('[data-cells] input:not([disabled]),[data-cells] select:not([disabled])').count(),0);
  await page.click('[data-mode=tech]');await page.click('[data-inspect=schema]');await page.getByText('共 230 行，匹配 230 行。').waitFor();
  assert.equal(await page.locator('[data-preview] tbody tr').count(),100);
  await page.click('[data-tech-next]');await page.click('[data-tech-next]');
  assert.equal(await page.locator('[data-preview] tbody tr').count(),30);await page.getByText('field_229',{exact:true}).waitFor();
  await page.fill('[data-find]','field_229');assert.equal(await page.locator('[data-preview] tbody tr').count(),1);
  assert.deepEqual(errors,[]);
});

test('open委托导航；无桥回退整页；切换研究或未就绪阻止旧页写入', {timeout:45000}, async t=>{
  const {page,boot,field,state,errors}=await fixture(t);
  await boot();await field('T001.study_name').waitFor();
  await page.evaluate(()=>{
    window.FeasibilityFieldsNavigation={open:opts=>{window.forwarded=opts;return 'forwarded';}};
  });
  assert.equal(await page.evaluate(()=>FeasibilityFieldsUI.open({candidate:{code:'test'}})),'forwarded');
  assert.equal(await page.evaluate(()=>forwarded.candidate.code),'test');
  await page.evaluate(()=>{delete window.FeasibilityFieldsNavigation;window.acceptCurrent=false;});
  await field('T001.study_name').locator('[data-prop=value]').fill('旧轮次不能保存');
  await page.click('[data-save]');await page.getByText(/研究轮次或登录身份已变化.*保留在页面/).waitFor();
  assert.equal(state.writes.length,0);
  await page.evaluate(()=>FeasibilityFieldsUI.dispose());
  const warning=page.waitForEvent('dialog').then(async dialog=>{const message=dialog.message();await dialog.accept();return message;});
  await page.evaluate(()=>{ResearchUI.capture=()=>{throw new Error('载入中');};return FeasibilityFieldsUI.open();});
  assert.match(await warning,/研究正在载入或切换/);assert.equal(await page.locator('section.ffdb').count(),0);
  await page.evaluate(info=>{ResearchUI.capture=()=>info;window.acceptCurrent=true;return FeasibilityFieldsUI.open();},scope);
  assert.equal(await page.locator('body>section.ffdb').count(),1);assert.equal(await page.locator('dialog').count(),0);
  assert.deepEqual(errors,[]);
});

test('真实主站样式下1366与1500宽整页首屏保持可读密度，提示可展开', {timeout:45000}, async t=>{
  const {page,boot,field,errors}=await fixture(t,{siteShell:true});
  await boot();await field('T001.study_name').waitFor();
  assert.equal(await page.locator('.user-bar').innerText(),'[系统测试] 项目工作台');
  assert.equal(await page.locator('.ffdb h2').innerText(),'项目数据库');
  const dir='outputs/1104-database-workspace/visual-'+Date.now();fs.mkdirSync(dir,{recursive:true});
  for(const width of [1366,1500]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>window.scrollTo(0,0));
    const metrics=await page.evaluate(()=>{
      const row=document.querySelector('[data-cells] tbody tr'),table=document.querySelector('[data-cells] table'),input=row.querySelector('input');
      const footerTop=document.querySelector('.ffdb footer').getBoundingClientRect().top;
      const visibleRows=[...table.querySelectorAll('tbody tr')].filter(el=>{const rect=el.getBoundingClientRect();return rect.top>=0&&rect.bottom<=Math.min(footerTop,innerHeight);}).length;
      return {tableTop:Math.round(table.getBoundingClientRect().top),rowHeight:Math.round(row.getBoundingClientRect().height),visibleRows,fontSize:parseFloat(getComputedStyle(input).fontSize),labelMargin:getComputedStyle(document.querySelector('.ffdb label')).marginTop,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    await page.screenshot({path:dir+'/'+width+'-顶部首屏.png',fullPage:false});
    console.log('字段库首屏',JSON.stringify({width,...metrics,path:dir+'/'+width+'-顶部首屏.png'}));
    assert.ok(metrics.tableTop<=480,JSON.stringify({width,...metrics}));
    assert.ok(metrics.rowHeight<=56,JSON.stringify({width,...metrics}));
    assert.ok(metrics.visibleRows>=6,JSON.stringify({width,...metrics}));
    assert.ok(metrics.fontSize>=13);assert.equal(metrics.labelMargin,'0px');assert.equal(metrics.overflow,false);
    if(width===1366) {
      const scroll=await page.locator('.ffdb-fields-table').evaluate(el=>{el.scrollLeft=200;const moved=el.scrollLeft;el.scrollLeft=0;return moved;});
      assert.ok(scroll>0,'窄屏仅表格内部可横向滚动，说明列仍可访问');
    }
  }
  const hint=field('T001.study_name').locator('details');await hint.locator('summary').click();assert.equal(await hint.getAttribute('open'),'');
  assert.ok((await hint.locator('span').innerText()).length>0);assert.deepEqual(errors,[]);
});
