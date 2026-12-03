'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const JSZip=require('../local-server/node_modules/jszip');
const domain=require('../report-training-samples.js');

async function fixture(t,overrides={}){
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const state={dataset:domain.emptyDataset(),version:0,getFailure:false,saveFailure:false,posts:[],reads:0,identityRequests:[],invalidTokens:new Set(),validAdminPass:'system-test-admin-v1',...overrides};
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());if(u.origin!=='http://localhost:16732')return route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<main id="host"></main>'});
    if(u.pathname!=='/api/reporttrainingsamples')return route.abort();
    const token=req.headers().authorization,letter=/^Bearer system-test-([AB])(?:-[\w-]+)?$/.exec(token||'')?.[1],ownerId=letter==='A'?101:letter==='B'?202:null;
    const authStatus=!ownerId||state.invalidTokens.has(token)?401:req.headers()['x-admin-pass']!==state.validAdminPass?403:200;
    if(req.method()==='GET'&&u.search==='?identity=1'){
      state.identityRequests.push({token,ownerId});const status=state.identityStatus||authStatus;
      if(state.waitIdentity)await state.waitIdentity;
      if(state.identityNetworkFailure)return route.abort('failed');
      if(state.identityInvalidJson)return route.fulfill({contentType:'application/json',body:'{invalid-json'});
      return route.fulfill(status===200?{json:{ok:true,ownerId}}:{status,json:{ok:false,error:'[系统测试]身份核验拒绝'}});
    }
    if(authStatus!==200)return route.fulfill({status:authStatus,json:{ok:false,error:'[系统测试]登录或管理员口令失效'}});
    if(req.method()==='GET'){state.reads++;if(state.waitRead)await state.waitRead;return route.fulfill(state.getFailure?{status:503,json:{ok:false,error:'[系统测试]数据库未就绪'}}:{json:{ok:true,dataset:state.dataset,version:state.version,ownerId}});}
    const body=req.postDataJSON();state.posts.push(body);assert.equal(req.headers()['x-test-admin'],'yes');assert.equal(body.action,undefined);
    if(state.saveFailure)return route.fulfill({status:503,json:{ok:false,error:'[系统测试]暂时保存失败'}});
    if(body.expectedVersion!==state.version)return route.fulfill({status:409,json:{ok:false,error:'版本冲突'}});
    state.dataset=domain.normalizeDataset(body.dataset);
    for(const x of state.dataset.samples)if(x.reviewStatus==='approved'){x.reviewer='[系统测试]审核人';x.reviewedAt=new Date().toISOString();}
    state.version++;return route.fulfill({json:{ok:true,dataset:state.dataset,version:state.version,ownerId}});
  });
  await page.goto('http://localhost:16732/');
  await page.evaluate(()=>{window.testUser='A';window.testAdminPass='system-test-admin-v1';window.authHeaders=()=>({'x-test-admin':'yes','x-admin-pass':window.testAdminPass,Authorization:'Bearer system-test-'+window.testUser});});
  await page.addStyleTag({path:'report-training-samples.css'});
  for(const file of ['assets/vendor/jszip-3.10.1.min.js','report-import-core.js','report-training-samples.js','report-training-recipe.js','report-training-samples-ui.js'])await page.addScriptTag({path:file});
  const open=()=>page.evaluate(()=>ReportTrainingSamplesUI.open(document.querySelector('#host')));
  return {page,state,errors,open};
}
async function project(page){await page.getByText('创建项目',{exact:true}).first().click();await page.fill('[data-ts-new=name]','[系统测试]样本项目');await page.fill('[data-ts-new=groupKey]','sample-project');await page.selectOption('[data-ts-new=split]','train');await page.selectOption('[data-ts-new=reportType]','gaibao');await page.click('[data-ts-create]');}
async function docx(text){const zip=new JSZip();zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>');return zip.generateAsync({type:'nodebuffer'});}

test('整页空库/加载/503恢复；离开保护与迟到读取不覆盖其他页面', {timeout:30000},async t=>{
  let release;const pending=new Promise(r=>release=r);const {page,state,errors,open}=await fixture(t,{waitRead:pending,getFailure:true});
  const loading=open();await page.getByText('正在读取样本库…',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>ReportTrainingSamplesUI.canLeave()),false);release();await loading;
  await page.getByText('[系统测试]数据库未就绪',{exact:true}).waitFor();assert.equal(await page.locator('dialog').count(),0);assert.equal(await page.locator('[data-ts-files]').count(),0);
  state.getFailure=false;state.waitRead=null;await page.click('[data-ts-reload]');await page.locator('[data-ts-project]').waitFor();assert.equal(await page.locator('[data-ts-edit]').count(),0);
  await project(page);assert.equal(await page.evaluate(()=>ReportTrainingSamplesUI.canLeave()),false);await page.click('[data-ts-save]');await page.getByText('样本草稿已保存 · 版本 1',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>ReportTrainingSamplesUI.canLeave()),true);
  await page.evaluate(()=>ReportTrainingSamplesUI.dispose());assert.equal(await page.locator('.rts').count(),0);
  assert.deepEqual(errors,[]);
});

test('真实DOCX+坏文件逐件导入、依据不生成答案；保存失败/409保稿、刷新与审核撤回', {timeout:45000},async t=>{
  const {page,state,errors,open}=await fixture(t);await open();await project(page);
  const good=await docx('第三章市场分析：本项目需根据独立调查核实需求及租金。');
  await page.setInputFiles('[data-ts-files]',[{name:'[系统测试]报告.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:good},{name:'损坏.txt',mimeType:'text/plain',buffer:Buffer.from([0xff,0xfe,0xfd])}]);
  await page.getByText(/本批已处理/).waitFor();await page.getByText(/TXT 编码不是有效 UTF-8/).waitFor();assert.equal(await page.locator('[data-ts-edit]').count(),1);assert.equal(await page.locator('[data-ts-field=input]').inputValue(),'');
  await page.selectOption('[data-ts-role]','evidence');await page.setInputFiles('[data-ts-files]',{name:'依据.txt',mimeType:'text/plain',buffer:Buffer.from('现场问卷：实际回收100份。')});await page.getByText(/本批已处理/).waitFor();
  assert.equal(await page.locator('[data-ts-edit]').count(),1);assert.equal(await page.locator('[data-ts-field=input]').inputValue(),'');
  await page.fill('[data-ts-field=task]','分析现有调查需求');await page.fill('[data-ts-field=input]','依据.txt：实际回收100份。');await page.fill('[data-ts-field=sourceNote]','依据.txt 第1行；已核对问卷汇总');
  for(const flag of ['authorized','sourceVerified','privacyReviewed'])await page.check('[data-ts-flag='+flag+']');
  state.saveFailure=true;await page.click('[data-ts-save]');await page.getByText('[系统测试]暂时保存失败').waitFor();assert.equal(await page.locator('[data-ts-field=task]').inputValue(),'分析现有调查需求');
  state.saveFailure=false;state.version=1;await page.click('[data-ts-save]');await page.getByText(/样本库已在其他页面更新/).waitFor();assert.equal(await page.locator('[data-ts-field=task]').inputValue(),'分析现有调查需求');
  page.once('dialog',d=>d.dismiss());await page.click('[data-ts-reload]');assert.equal(await page.locator('[data-ts-field=task]').inputValue(),'分析现有调查需求');
  state.version=0;await page.click('[data-ts-approve]');await page.getByText(/该样本已审核/).waitFor();assert.equal(state.posts.at(-2).dataset.samples[0].reviewStatus,'draft');assert.equal(state.posts.at(-1).dataset.samples[0].reviewStatus,'approved');assert.equal(state.posts.at(-1).dataset.samples[0].reviewer,'');assert.equal(state.dataset.projects[0].reportType,'gaibao');
  await page.fill('[data-ts-field=output]','人工修订后的目标正文。');await page.getByText('待整理 · 修改后需要重新审核',{exact:true}).waitFor();await page.click('[data-ts-save]');await page.getByText(/样本草稿已保存/).waitFor();assert.equal(state.dataset.samples[0].reviewStatus,'draft');
  await page.evaluate(()=>ReportTrainingSamplesUI.dispose());await open();await page.locator('[data-ts-edit]').first().click();assert.equal(await page.locator('[data-ts-field=output]').inputValue(),'人工修订后的目标正文。');assert.deepEqual(errors,[]);
});

test('私有资料文字转义、未保存重开保留、ZIP含版本与备份提醒', {timeout:30000},async t=>{
  const {page,state,errors,open}=await fixture(t);await open();await project(page);
  await page.setInputFiles('[data-ts-files]',{name:'<img onerror=bad>.txt',mimeType:'text/plain',buffer:Buffer.from('原文 <script>window.injected=true</script> 安全显示。')});await page.getByText(/本批已处理/).waitFor();
  await page.fill('[data-ts-field=task]','保留原文');await page.fill('[data-ts-field=input]','输入材料');await page.fill('[data-ts-field=sourceNote]','第1行');for(const flag of ['authorized','sourceVerified','privacyReviewed'])await page.check('[data-ts-flag='+flag+']');
  await open();assert.equal(await page.locator('[data-ts-field=task]').inputValue(),'保留原文');assert.equal(await page.evaluate(()=>window.injected),undefined);
  await page.click('[data-ts-approve]');await page.getByText(/该样本已审核/).waitFor();
  const downloading=page.waitForEvent('download');await page.click('[data-ts-export]');const file=await downloading,zip=await JSZip.loadAsync(fs.readFileSync(await file.path()));
  const manifest=JSON.parse(await zip.file('manifest.json').async('string'));assert.equal(manifest.datasetVersion,state.version);assert.ok(zip.file('train.jsonl'));assert.match(await zip.file('README.txt').async('string'),/训练/);
  const dir='outputs/1105-training-samples-ui-'+Date.now();fs.mkdirSync(dir,{recursive:true});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/整页样本准备.png',fullPage:true});
  console.log('样本页截图 '+dir+'/整页样本准备.png');assert.deepEqual(errors,[]);
});

test('账号变化阻止保存、备份和导出；恢复原账号保留未保存输入', {timeout:30000},async t=>{
  const {page,state,errors,open}=await fixture(t);await open();await project(page);
  await page.fill('[data-ts-pfield=name]','[系统测试]尚未保存私有项目');
  const downloads=[];page.on('download',x=>downloads.push(x));
  // No storage event: action-time validation must still block the write.
  await page.evaluate(()=>{window.testUser='B';document.querySelector('[data-ts-save]').click();});
  await page.locator('[data-ts-isolated]').waitFor();assert.equal(state.posts.length,0);assert.equal(await page.locator('[data-ts-pfield]').count(),0);
  assert.doesNotMatch(await page.locator('.rts').innerText(),/尚未保存私有项目/);
  await page.evaluate(()=>{window.testUser='A';dispatchEvent(new Event('focus'));});
  await page.click('[data-ts-owner-check]');await page.locator('[data-ts-pfield=name]').waitFor();
  assert.equal(await page.locator('[data-ts-pfield=name]').inputValue(),'[系统测试]尚未保存私有项目');
  await page.evaluate(()=>{window.testUser='B';document.querySelector('[data-ts-backup]').click();});
  await page.locator('[data-ts-isolated]').waitFor();assert.equal(downloads.length,0);
  await page.evaluate(()=>{window.testUser='A';dispatchEvent(new Event('storage'));});
  await page.click('[data-ts-owner-check]');await page.locator('[data-ts-pfield=name]').waitFor();
  await page.evaluate(()=>{window.testUser='B';document.querySelector('[data-ts-export]').click();});
  await page.locator('[data-ts-isolated]').waitFor();assert.equal(downloads.length,0);
  await page.evaluate(()=>{window.testUser='A';dispatchEvent(new Event('focus'));});
  await page.click('[data-ts-owner-check]');await page.locator('[data-ts-pfield=name]').waitFor();
  await page.click('[data-ts-save]');await page.getByText(/样本草稿已保存/).waitFor();assert.equal(state.posts.length,1);assert.equal(state.dataset.projects[0].name,'[系统测试]尚未保存私有项目');assert.deepEqual(errors,[]);
});

test('等待GET时切换账号拒绝迟到私有资料，销毁后不恢复旧视图', {timeout:30000},async t=>{
  let release;const waitRead=new Promise(r=>release=r),dataset=domain.emptyDataset();dataset.projects.push({id:'private-project',name:'[系统测试]原账号私有资料',groupKey:'private',split:'train',reportType:'other'});
  const {page,state,errors,open}=await fixture(t,{waitRead,dataset});const reading=open();await page.getByText('正在读取样本库…',{exact:true}).waitFor();
  await page.evaluate(()=>{window.testUser='B';dispatchEvent(new Event('storage'));});release();await reading;
  assert.equal(await page.locator('[data-ts-isolated]').count(),1);assert.doesNotMatch(await page.locator('.rts').innerText(),/原账号私有资料/);
  await page.evaluate(()=>{window.testUser='A-new';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.getByText(/首次读取尚未确认原账号/).waitFor();assert.equal(await page.locator('[data-ts-project]').count(),0);
  await page.evaluate(()=>{window.testUser='A';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.locator('[data-ts-reload]').waitFor();assert.equal(await page.locator('[data-ts-project]').count(),0);
  state.waitRead=null;await page.click('[data-ts-reload]');await page.locator('[data-ts-project]').waitFor();assert.equal(await page.locator('[data-ts-pfield=name]').inputValue(),'[系统测试]原账号私有资料');
  let again;state.waitRead=new Promise(r=>again=r);await page.click('[data-ts-reload]');await page.evaluate(()=>ReportTrainingSamplesUI.dispose());again();await page.waitForTimeout(50);assert.equal(await page.locator('.rts').count(),0);assert.deepEqual(errors,[]);
});

test('同账号新令牌及新管理员口令经服务器核验恢复草稿，保留原版本和未创建项目输入', {timeout:30000},async t=>{
  const {page,state,errors,open}=await fixture(t,{version:7});await open();await project(page);
  await page.fill('[data-ts-pfield=name]','[系统测试]重登前未保存项目');
  await page.getByText('创建项目',{exact:true}).first().click();await page.fill('[data-ts-new=name]','[系统测试]未创建名称');await page.fill('[data-ts-new=groupKey]','unsaved-group');
  let release;state.waitIdentity=new Promise(r=>release=r);state.validAdminPass='system-test-admin-v2';state.version=8;
  await page.evaluate(()=>{window.testUser='A-new-token';window.testAdminPass='system-test-admin-v2';dispatchEvent(new Event('storage'));});
  await page.click('[data-ts-owner-check]');await page.getByText('正在核验账号…',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>ReportTrainingSamplesUI.canLeave()),false);assert.doesNotMatch(await page.locator('.rts').innerText(),/重登前未保存项目|未创建名称/);
  assert.equal(await page.locator('[data-ts-owner-check]').isDisabled(),true);release();state.waitIdentity=null;
  await page.locator('[data-ts-pfield=name]').waitFor();assert.equal(await page.locator('[data-ts-pfield=name]').inputValue(),'[系统测试]重登前未保存项目');
  assert.equal(await page.locator('[data-ts-new=name]').inputValue(),'[系统测试]未创建名称');assert.equal(await page.locator('[data-ts-new=groupKey]').inputValue(),'unsaved-group');
  assert.match(await page.locator('[data-ts-summary]').innerText(),/版本 7 · 未保存/);assert.equal(state.reads,1);assert.equal(state.posts.length,0);assert.equal(state.identityRequests.length,1);
  await page.click('[data-ts-save]');await page.getByText(/样本库已在其他页面更新/).waitFor();assert.equal(state.posts[0].expectedVersion,7);assert.equal(await page.locator('[data-ts-pfield=name]').inputValue(),'[系统测试]重登前未保存项目');assert.equal(await page.evaluate(()=>ReportTrainingSamplesUI.canLeave()),false);
  state.version=7;await page.click('[data-ts-save]');await page.getByText('样本草稿已保存 · 版本 8',{exact:true}).waitFor();assert.equal(state.dataset.projects[0].name,'[系统测试]重登前未保存项目');assert.deepEqual(errors,[]);
});

test('恢复核验拒绝其他账号、失效令牌及管理员口令；迟到或销毁后的回执不能解锁资料', {timeout:30000},async t=>{
  const {page,state,errors,open}=await fixture(t);await open();await project(page);await page.fill('[data-ts-pfield=name]','[系统测试]隔离私有草稿');
  const downloads=[];page.on('download',file=>downloads.push(file));
  await page.evaluate(()=>{window.testUser='B';dispatchEvent(new Event('storage'));});await page.click('[data-ts-owner-check]');await page.getByText(/当前登录的不是原账号/).waitFor();
  assert.equal(await page.locator('[data-ts-pfield]').count(),0);assert.doesNotMatch(await page.locator('.rts').innerText(),/隔离私有草稿/);
  state.invalidTokens.add('Bearer system-test-A');await page.evaluate(()=>{window.testUser='A';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.getByText(/登录已失效/).waitFor();
  state.invalidTokens.clear();await page.evaluate(()=>{window.testUser='A-renewed';window.testAdminPass='wrong';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.getByText(/管理员权限或口令未通过/).waitFor();
  await page.evaluate(()=>{window.testAdminPass='system-test-admin-v1';});state.identityNetworkFailure=true;await page.click('[data-ts-owner-check]');await page.getByText(/账号核验连接失败，请检查本地服务和网络/).waitFor();state.identityNetworkFailure=false;
  state.identityInvalidJson=true;await page.click('[data-ts-owner-check]');await page.getByText(/账号核验返回格式不正确/).waitFor();state.identityInvalidJson=false;assert.equal(await page.locator('[data-ts-pfield]').count(),0);
  let release;state.waitIdentity=new Promise(r=>release=r);await page.evaluate(()=>{window.testAdminPass='system-test-admin-v1';});await page.click('[data-ts-owner-check]');await page.getByText('正在核验账号…',{exact:true}).waitFor();
  await page.evaluate(()=>{window.testUser='B';dispatchEvent(new Event('storage'));});release();state.waitIdentity=null;await page.getByText(/核验期间登录凭据再次变化/).waitFor();
  assert.equal(await page.locator('[data-ts-pfield]').count(),0);assert.equal(state.posts.length,0);assert.equal(downloads.length,0);
  await page.evaluate(()=>{window.testUser='A-renewed';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.locator('[data-ts-pfield=name]').waitFor();assert.equal(await page.locator('[data-ts-pfield=name]').inputValue(),'[系统测试]隔离私有草稿');
  let finish;state.waitIdentity=new Promise(r=>finish=r);await page.evaluate(()=>{window.testUser='A-another-token';dispatchEvent(new Event('focus'));});await page.click('[data-ts-owner-check]');await page.getByText('正在核验账号…',{exact:true}).waitFor();
  await page.evaluate(()=>ReportTrainingSamplesUI.dispose());finish();await page.waitForTimeout(50);assert.equal(await page.locator('.rts').count(),0);assert.equal(downloads.length,0);assert.deepEqual(errors,[]);
});

test('仅依据可预览；已审核项目改分组退审；临时空项目名不会卡住操作', {timeout:30000},async t=>{
  const {page,state,errors,open}=await fixture(t);await open();await project(page);
  await page.selectOption('[data-ts-role]','evidence');await page.setInputFiles('[data-ts-files]',{name:'独立依据.txt',mimeType:'text/plain',buffer:Buffer.from('独立依据原文。')});await page.getByText(/本批已处理/).waitFor();
  assert.equal(await page.locator('[data-ts-edit]').count(),0);assert.equal(await page.locator('[data-ts-document-text]').inputValue(),'独立依据原文。');
  await page.selectOption('[data-ts-role]','report');await page.setInputFiles('[data-ts-files]',{name:'报告.txt',mimeType:'text/plain',buffer:Buffer.from('报告目标正文。')});await page.getByText(/本批已处理/).waitFor();
  await page.fill('[data-ts-field=task]','整理正文');await page.fill('[data-ts-field=input]','独立依据原文');await page.fill('[data-ts-field=sourceNote]','独立依据第1行');for(const flag of ['authorized','sourceVerified','privacyReviewed'])await page.check('[data-ts-flag='+flag+']');
  await page.click('[data-ts-approve]');await page.getByText(/该样本已审核/).waitFor();
  await page.fill('[data-ts-pfield=groupKey]','new-group');await page.getByText(/关联 1 条已审核样本已退回待整理/).waitFor();
  await page.fill('[data-ts-pfield=name]','');await page.click('[data-ts-save]');await page.locator('[data-ts-status].rts-error').waitFor();assert.equal(await page.locator('[data-ts-pfield=name]').isEnabled(),true);
  await page.fill('[data-ts-pfield=name]','[系统测试]改名后项目');await page.click('[data-ts-save]');await page.getByText(/样本草稿已保存/).waitFor();assert.equal(state.dataset.samples[0].reviewStatus,'draft');assert.equal(state.dataset.samples[0].reviewer,'');assert.deepEqual(errors,[]);
});
