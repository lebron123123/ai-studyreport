require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ProjectMaterialReading=require('../project-material-reading.js');
const source=fs.readFileSync(path.join(__dirname,'../aireport.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const plain=x=>JSON.parse(JSON.stringify(x));

function harness({fixed=true,research=false}={}){
  const calls={legacy:0,prepare:0,save:0,draft:0,generate:0,notify:[],alerts:[]},tools={},identity={user:'test-user',run:'run-a',editable:true};
  const c={console:{...console,warn(){}},setTimeout,clearTimeout,structuredClone,URL,ProjectMaterialReading,
    currentProjectId:research?null:'test-project',calcType:fixed?'gaibao':'rent',rptCtype:fixed?'gaibao':'rent',calcResult:null,calcParams:{},
    project:{name:'[系统测试]入口',location:'测试地址'},projectWorkflow:{},kbEntries:[],chapters:[{cn:'一',name:'项目概况',sections:[{t:'面积',content:'原正式正文'}]}],
    document:{getElementById:()=>null,querySelectorAll:()=>[],createElement:()=>({}),body:{appendChild(){}}},
    getUser:()=>identity.user,projectCanEdit:()=>identity.editable,
    ResearchUI:{active:()=>research,capture:chain=>({run:identity.run,chain}),accepts:t=>t.run===identity.run,guard:async t=>{if(t.run!==identity.run||!identity.editable)throw Error('权限或轮次变化');}},
    escapeHtml:x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),alert:x=>calls.alerts.push(x),
    saveDraft:async()=>{calls.draft++;return true;},AgentCore:{registerTool:(name,spec)=>tools[name]=spec},
    GaibaoSectionDataWorkflow:{notify:(...args)=>calls.notify.push(args)},
    ReportLogicCore:{load:async()=>{},normalize:x=>String(x??'').trim(),current:()=>({data:{rules:[{id:'legacy-area',sourceNo:1,chapter:'项目概况',section:'面积'}]}}),
      suggestMaterialRuleLinks:()=>[{ruleId:'legacy-area'}],materialInventory:()=>{calls.legacy++;return inventory('legacy');}},
    GaibaoSectionDataStandard:{version:'v2'},
  };
  function inventory(kind='fixed'){
    const items=[{code:'T005.lettable_area',chapter:'第一章',section:'项目概况',title:'可出租面积',requiredSources:'面积资料',sourceKinds:['manual_upload'],ready:false,status:c.kbEntries.length?'candidate':'missing',blocking:true},
      {code:'T030.loan',chapter:'第二章',section:'资金筹措',title:'贷款',sourceKinds:['manual_upload'],ready:false,status:'condition_pending'},
      {code:'T009.unknown',chapter:'第三章',section:'市场分析',title:'市场',sourceKinds:['web_search'],ready:false,status:'unknown'}];
    return {kind,version:'v2',fieldCount:kind==='fixed'?337:undefined,total:items.length,items,summary:{pendingWeb:1},chapters:[{chapter:'第一章',total:items.length,counts:{},items}]};
  }
  c.GaibaoSectionDataUI={applicable:()=>fixed,prepare:async options=>{assert.equal(options.refresh,true);calls.prepare++;c.fresh={};},context:()=>c.fresh};
  c.GaibaoSectionDataSources={inventory:context=>{assert.equal(context,c.fresh);return inventory();}};
  c.window=c;vm.createContext(c);vm.runInContext(source,c,{filename:'aireport.js'});
  c.renderAiReportMsgs=()=>{};c.airApplyDocMaterialStatuses=()=>{};c.airSaveState=async()=>{calls.save++;return true;};
  c.airDriveSectionGen=async()=>{calls.generate++;};
  const evaluate=s=>vm.runInContext(s,c),chat=()=>plain(evaluate('aiReportChat'));
  const target=()=>evaluate("aiReportMaterialTarget={ruleIds:['legacy-area'],chapter:'第一章',section:'面积',cn:'一',si:0,context:airCaptureMaterialContext()}");
  return {c,calls,tools,identity,evaluate,chat,target,inventory};
}

test('full table and tool refresh fixed data, show candidates/unknown/conditions honestly',async()=>{
  const h=harness();h.c.kbEntries.push({content:'面积 1000'});
  const markdown=await h.c.airFullMaterialTableMarkdown();
  assert.match(markdown,/337 个不同指标/);assert.match(markdown,/有候选，待确认/);assert.match(markdown,/待确认是否适用/);assert.match(markdown,/暂未读到，不能判断/);
  h.c.airRegisterAgentTools();const all=JSON.parse(await h.tools.check_section_material_requirements.run({title:'全报告'}));
  assert.equal(all.fieldCount,337);assert.equal(all.chapters[0].items[0].status,'candidate');
  const one=JSON.parse(await h.tools.check_section_material_requirements.run({title:'T005.lettable_area'}));
  assert.equal(one.items.length,1);assert.equal(one.items[0].ready,false);assert.equal(h.calls.prepare,3);assert.equal(h.calls.legacy,0);
});

test('single upload saves candidate, refreshes inventory and preserves report without AI',async()=>{
  const h=harness({research:true});h.target();h.evaluate("aiReportChat.push({kind:'materialCheck',inventory:{old:true}})");
  const before=plain(h.c.chapters);
  await h.c.airHandleMaterialFiles([{name:'面积.txt',text:async()=> '可出租面积 1000 平方米'}]);
  assert.equal(h.c.kbEntries.length,1);assert.equal(h.c.kbEntries[0].content,'可出租面积 1000 平方米');assert.equal(h.calls.draft,1);
  assert.equal(h.chat()[0].inventory.items[0].status,'candidate');assert.deepEqual(plain(h.c.chapters),before);assert.equal(h.calls.generate,0);assert.equal(h.calls.legacy,0);
  assert.match(h.chat().at(-1).content,/原报告正文已保留/);
});

test('late upload parsing cannot write into a different project, user or research round',{timeout:5000},async()=>{
  for(const change of ['project','user','run']){
    const h=harness({research:change==='run'}),gate=deferred(),started=deferred();h.target();
    const work=h.c.airHandleMaterialFiles([{name:'面积.txt',text:async()=>{started.resolve();return gate.promise;}}]);
    await started.promise;if(change==='project')h.c.currentProjectId='different';if(change==='user')h.identity.user='other';if(change==='run')h.identity.run='run-b';
    gate.resolve('旧材料');await work;assert.equal(h.c.kbEntries.length,0,change);assert.equal(h.calls.draft,0);assert.equal(h.calls.prepare,0);
  }
});

test('partial file parse retains good content and the failure, while revoked permission commits nothing new',async()=>{
  const h=harness({research:true});h.target();
  await h.c.airHandleMaterialFiles([{name:'a.txt',text:async()=> '第一份'},{name:'b.txt',text:async()=>{throw Error('无法读取');}}]);
  assert.equal(h.c.kbEntries.length,2);assert.equal(h.calls.draft,1);
  assert.equal(h.c.kbEntries[0].content,'第一份');
  assert.equal(h.c.kbEntries[1].readCoverage.status,'unknown');
  assert.equal(h.c.kbEntries[1].ruleIds.length,0);
  assert.match(h.chat().at(-1).content,/b\.txt.*无法读取/);
  await h.c.airHandleMaterialFiles([{name:'c.txt',text:async()=>{h.identity.editable=false;return '第二份';}}]);
  assert.equal(h.c.kbEntries.length,2);assert.equal(h.calls.draft,1);
});

test('failed field refresh preserves uploaded material and report with clear failure',async()=>{
  const h=harness();h.target();h.c.GaibaoSectionDataUI.prepare=async()=>{throw Error('数据库暂时不可用');};
  await h.c.airHandleMaterialFiles([{name:'a.txt',text:async()=> '真实材料'}]);
  assert.equal(h.c.kbEntries.length,1);assert.equal(h.c.chapters[0].sections[0].content,'原正式正文');
  assert.match(h.chat().at(-1).content,/材料已接收，后续核对未完成/);assert.equal(h.calls.generate,0);
});

test('restore fresh inventory and rejects a late result after switching research',async()=>{
  const h=harness({research:true});await h.c.airRestoreMaterialCheck({hasDoc:true,calcType:'gaibao'});
  assert.equal(h.chat()[0].inventory.kind,'fixed');assert.equal(h.calls.prepare,1);
  h.evaluate('aiReportChat=[]');const gate=deferred(),started=deferred();h.c.GaibaoSectionDataUI.prepare=async()=>{started.resolve();await gate.promise;h.c.fresh={};};
  const work=h.c.airRestoreMaterialCheck({hasDoc:true,calcType:'gaibao'});await started.promise;h.identity.run='next';gate.resolve();await work;
  assert.equal(h.chat().length,0);assert.equal(h.calls.legacy,0);
});

test('refresh callbacks await new evidence; stale callback never reads or saves a new workspace',async()=>{
  const h=harness();h.evaluate("aiReportChat.push({kind:'materialCheck',inventory:{old:true}})");
  const context=h.c.airCaptureMaterialContext(),gate=deferred(),started=deferred();
  h.c.GaibaoSectionDataUI.prepare=async()=>{started.resolve();await gate.promise;h.c.fresh={};};
  const work=h.c.airRefreshMaterialInventory(context);await started.promise;assert.equal(h.chat()[0].inventory.old,true);
  gate.resolve();assert.equal(await work,true);assert.equal(h.chat()[0].inventory.kind,'fixed');
  h.c.currentProjectId='next';assert.equal(await h.c.airRefreshMaterialInventory(context),false);assert.equal(h.calls.save,1);
});

test('batch parse freezes the original context and discards a late result',{timeout:5000},async()=>{
  const h=harness({research:true});h.target();let shown;h.c.airShowBatchMaterialModal=(type,batch)=>{shown=batch;};
  await h.c.airPrepareBatchMaterialFiles([{name:'面积.txt',text:async()=> '1000 平方米'}]);
  assert.equal(shown.files[0].content,'1000 平方米');assert.equal(h.c.kbEntries.length,0);assert.equal(shown.context.accepts(),true);
  shown=null;const gate=deferred(),started=deferred();
  const work=h.c.airPrepareBatchMaterialFiles([{name:'面积.txt',text:async()=>{started.resolve();return gate.promise;}}]);
  await started.promise;h.identity.run='new';gate.resolve('旧轮次材料');await work;assert.equal(shown,null);assert.equal(h.c.kbEntries.length,0);
});

function batchModal(h){
  const button={disabled:false},modal={_airBatch:{type:h.c.calcType,context:h.c.airCaptureMaterialContext(),sequence:1,
    files:[{fileName:'原件.txt',title:'原件',content:'原件内容'}],rules:[{id:'legacy-area',chapter:'项目概况',section:'面积'}]},
    querySelector:()=>button,querySelectorAll:()=>[{dataset:{index:'0'},selectedOptions:[{value:'legacy-area'}]}],remove:()=>{modal.removed=true;}};
  h.evaluate("aiReportBatchParseSeq=1;aiReportBatchFiles=[{fileName:'其他.txt',content:'不能串入'}]");
  h.c.document.getElementById=id=>id==='airBatchMaterialModal'&&!modal.removed?modal:null;return modal;
}

test('batch confirmation uses frozen files, saves once on double click, never rewrites body',async()=>{
  const h=harness({research:true}),modal=batchModal(h),gate=deferred();h.c.ResearchUI.guard=async()=>gate.promise;
  const work=h.c.airCommitBatchMaterials('gaibao');await h.c.airCommitBatchMaterials('gaibao');gate.resolve();await work;
  assert.equal(h.c.kbEntries.length,1);assert.equal(h.c.kbEntries[0].content,'原件内容');assert.equal(h.calls.draft,1);assert.equal(modal._airBatch.committed,true);
  assert.equal(h.calls.prepare,1);assert.equal(h.calls.generate,0);assert.equal(h.c.chapters[0].sections[0].content,'原正式正文');
});

test('batch modal from an earlier research round cannot commit into current project',async()=>{
  const h=harness({research:true}),modal=batchModal(h);h.identity.run='other';await h.c.airCommitBatchMaterials('gaibao');
  assert.equal(h.c.kbEntries.length,0);assert.equal(h.calls.draft,0);assert.equal(modal.removed,true);assert.equal(h.calls.alerts.length,1);
});

test('ordinary rental project keeps its existing inventory path',async()=>{
  const h=harness({fixed:false});await h.c.airFullMaterialTableMarkdown();h.target();
  await h.c.airHandleMaterialFiles([{name:'普通.txt',text:async()=> '出租项目材料'}]);
  assert.equal(h.calls.prepare,0);assert.equal(h.calls.legacy,2);assert.equal(h.c.kbEntries.length,1);assert.equal(h.calls.generate,0);
});

test('unprepared fixed context fails rather than falling back to a falsely ready legacy list',()=>{
  const h=harness();assert.throws(()=>h.c.airCurrentMaterialInventory('gaibao'),/尚未完成/);assert.equal(h.calls.legacy,0);
});

test('browser: actual batch upload, confirmation and refreshed 337-field view preserve original body',async t=>{
  const {chromium}=require('playwright'),catalog=(await import('../functions/api/_feasibility-field-catalog.js')).FIELD_CATALOG;
  const browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});
  t.after(()=>browser.close());const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}});
  const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];let external=0;
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',route=>{
    if(route.request().resourceType()==='document')return route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><html lang="zh"><meta charset="utf-8"><body style="font:15px Arial"><div id="airMsgs"></div></body></html>'});
    external++;return route.abort();
  });
  await page.goto('http://field-upload.test');
  async function setup(saved=[]){
    await page.evaluate(({catalog,saved})=>{
      window.token={userId:8,researchId:'[系统测试]study',runId:'round',epoch:1};window.currentProjectId=null;
      window.calcType='gaibao';window.rptCtype='gaibao';window.calcResult=null;window.calcParams={};window.projectWorkflow={};
      window.project={name:'[系统测试]上传联动',location:'测试地址'};window.chapters=[{cn:'一',name:'总论',sections:[{t:'项目概况',content:'必须保留的原报告正文'}]}];
      window.kbEntries=saved;window.savedMaterials=saved;window.paidCalls=0;window.fieldReads=0;
      window.rlProjectType=()=> 'gaibao';window.rlBusinessScenario=()=> 'housing_conversion';window.getUser=()=> 'synthetic-user';window.authHeaders=()=>({});
      window.ResearchUI={active:()=>true,capture:chain=>({...token,chain}),accepts:t=>t.runId===token.runId&&t.epoch===token.epoch,guard:async t=>{if(t.runId!==token.runId)throw Error('轮次变化');}};
      window.ReportLogicCore={load:async()=>{},normalize:x=>String(x||''),current:()=>({data:{rules:[{id:'legacy-area',sourceNo:1,chapter:'总论',section:'项目概况'}]}}),suggestMaterialRuleLinks:()=>[{ruleId:'legacy-area'}],materialInventory:()=>{throw Error('固定标准禁止回旧清单');}};
      window.saveDraft=async()=>{window.savedMaterials=structuredClone(kbEntries);return true;};
      window.fetch=async url=>{
        const q=new URL(url,location.href);if(q.pathname!=='/api/feasibilityfields'&&q.pathname!=='/api/research'){paidCalls++;throw Error('禁止外部和 AI 调用：'+q.pathname);}
        const authority=q.searchParams.get('action')==='authority';if(!authority)fieldReads++;
        return {ok:true,status:200,json:async()=>authority?{ok:true,userId:token.userId,study:{researchId:token.researchId,formalProjectId:null,role:'manager'},run:{...token}}:{ok:true,...token,version:1,canEdit:true,catalog,values:[],page:1,hasMore:false}};
      };
      window.escapeHtml=x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
    },{catalog,saved});
    for(const file of ['gaibao-section-data-standard.js','gaibao-section-data-structured.js','gaibao-section-data-market.js','gaibao-section-data-evidence.js','gaibao-field-finance.js','gaibao-evidence-confidence.js','gaibao-auto-applicability.js','gaibao-section-data-use.js','gaibao-section-data-sources.js','gaibao-section-data-readiness.js','gaibao-review-actions.js','gaibao-section-data-ui.js','project-material-reading.js','aireport.js'])await page.addScriptTag({path:path.resolve(__dirname,'..',file)});
    await page.addStyleTag({path:path.resolve(__dirname,'../gaibao-section-data.css')});
    await page.evaluate(()=>{
      airSaveState=async()=>true;airSaveLocalState=()=>true;
      airGenerationFlowLocked=()=>true;airReportGenerationStatus=()=>({complete:true,generated:1,total:1});
      airDriveSectionGen=async()=>{paidCalls++;throw Error('上传不可自动生成');};
      airSyncConfirmButtonState=()=>{};
    });
    await page.evaluate(()=>airRestoreMaterialCheck({materialCheckOpen:true,calcType:'gaibao'}));
    await page.evaluate(()=>renderAiReportMsgs());
  }
  await setup();
  if(!await page.locator('.air-persistent-card').evaluate(el=>el.open))await page.locator('.air-persistent-card > summary').click();
  await page.locator('#airBatchMaterialUpload').click();
  assert.equal(await page.evaluate(()=>aiReportMaterialTarget?.batch),true);
  await page.locator('#airMaterialFile').setInputFiles({name:'[系统测试]面积原件.txt',mimeType:'text/plain',buffer:Buffer.from('现状建筑面积：120平方米\n原件签章待核对','utf8')});
  await page.locator('#airBatchMaterialModal').waitFor();
  assert.equal(await page.evaluate(()=>kbEntries.length),0);
  await page.locator('#airCommitBatchMaterials').click();
  await page.locator('[data-air-msg-kind="text"]').filter({hasText:'批量材料已保存'}).waitFor();
  assert.equal(await page.evaluate(()=>kbEntries.length),1);assert.equal(await page.evaluate(()=>paidCalls),0);
  assert.equal(await page.evaluate(()=>chapters[0].sections[0].content),'必须保留的原报告正文');
  await page.evaluate(()=>GaibaoSectionDataUI.open());
  await page.locator('[data-field-search]').fill('T002.existing_gfa');
  await page.locator('[data-indicator] [data-state="candidate"]').waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/120/);assert.match(await page.locator('[data-indicator]').innerText(),/面积原件/);
  if(process.env.AIREPORT_FIELD_EVIDENCE){fs.mkdirSync(process.env.AIREPORT_FIELD_EVIDENCE,{recursive:true});await page.locator('dialog.gsdata').screenshot({path:path.join(process.env.AIREPORT_FIELD_EVIDENCE,'01-upload-candidate.png')});}
  const saved=await page.evaluate(()=>savedMaterials);await page.reload();await setup(saved);
  await page.evaluate(()=>GaibaoSectionDataUI.open());await page.locator('[data-field-search]').fill('T002.existing_gfa');
  await page.locator('[data-indicator] [data-state="candidate"]').waitFor();
  assert.match(await page.locator('[data-indicator]').innerText(),/120/);assert.equal(await page.evaluate(()=>paidCalls),0);assert.equal(external,0);
  assert.equal(await page.evaluate(()=>chapters[0].sections[0].content),'必须保留的原报告正文');
  assert.equal(await page.evaluate(()=>aiReportChat.find(m=>m.kind==='materialCheck').inventory.fieldCount),337);
  if(process.env.AIREPORT_FIELD_EVIDENCE)await page.locator('dialog.gsdata').screenshot({path:path.join(process.env.AIREPORT_FIELD_EVIDENCE,'02-refresh-candidate.png')});
  assert.deepEqual(errors,[]);
});
