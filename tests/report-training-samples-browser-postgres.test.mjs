import '../scripts/windows-browser-lockout-guard.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {createD1Shim} from '../local-server/d1-shim.js';
import {publicStaticPath} from '../local-server/static-policy.js';
import {signToken} from '../functions/api/_auth.js';

const require=createRequire(import.meta.url), serverRequire=createRequire(new URL('../local-server/package.json',import.meta.url));
const {chromium}=require('playwright'), JSZip=require('jszip');
const {Hono}=serverRequire('hono'), {serve}=serverRequire('@hono/node-server'), {serveStatic}=serverRequire('@hono/node-server/serve-static');
const target=testDatabaseUrl();

async function docx(text){
  const zip=new JSZip();
  zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>');
  return zip.generateAsync({type:'nodebuffer'});
}

test('微调样本整页：DOCX导入、独立依据、审核、刷新、隔离导出、冲突保护和返回', {skip:!target,timeout:180000},async t=>{
  const DB=createD1Shim(target), username='[系统测试]样本网页'+crypto.randomUUID().slice(0,8);
  const env={DB,SESSION_SECRET:crypto.randomUUID(),ADMIN_USERS:username,DEPLOY_MODE:'local'};
  const uid=(await DB.prepare('INSERT INTO users(username,pass_hash,salt,created_at) VALUES(?,?,?,?) RETURNING id').bind(username,'disabled','disabled',Date.now()).first()).id;
  const token=await signToken(env,uid,username), app=new Hono(), calls=[], errors=[];
  const allowed=new Set(['adminpass','reporttrainingsamples','outlines']);
  app.all('/api/:name',async c=>{
    const name=c.req.param('name');calls.push({name,method:c.req.method});
    if(!allowed.has(name))return c.json({ok:false,error:'验收隔离：此接口不允许调用'},403);
    const mod=await import('../functions/api/'+name+'.js');
    const fn=mod[c.req.method==='POST'?'onRequestPost':'onRequestGet'];
    return fn?fn({env,request:c.req.raw}):c.json({ok:false},405);
  });
  app.use('/*',async(c,next)=>publicStaticPath(c.req.path)?next():c.text('Not found',404));
  app.use('/*',serveStatic({root:'.'}));
  const server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
  if(!server.listening)await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  t.after(async()=>{await browser?.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await DB._close();});
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1500,height:1000},serviceWorkers:'block',acceptDownloads:true});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(({token,username})=>{localStorage.setItem('fs_token',token);localStorage.setItem('fs_user',username);},{token,username});
  const page=await context.newPage();page.setDefaultTimeout(20000);
  page.on('pageerror',error=>errors.push(error.message));page.on('dialog',d=>d.accept());
  const host=page.locator('#trainingSamplesRoot .rts'), status=host.locator('[data-ts-status]');
  async function ready(){await host.locator('[data-ts-save]:enabled').waitFor();}
  async function api(body){const r=await fetch(origin+'/api/reporttrainingsamples',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;}
  async function createProject(name,split){
    await host.locator('.rts-project details summary').click();
    await host.locator('[data-ts-new=name]').fill(name);
    await host.locator('[data-ts-new=groupKey]').fill(name);
    await host.locator('[data-ts-new=reportType]').selectOption('gaibao');
    await host.locator('[data-ts-new=split]').selectOption(split);
    await host.locator('[data-ts-create]').click();
  }
  async function importFiles(files,role='report'){
    await host.locator('[data-ts-role]').selectOption(role);
    await host.locator('[data-ts-files]').setInputFiles(files);
    await status.filter({hasText:'本批已处理'}).waitFor();await ready();
  }
  async function save(){await host.locator('[data-ts-save]').click();await status.filter({hasText:'样本草稿已保存'}).waitFor();await ready();}
  async function approve(input,source){
    await host.locator('[data-ts-edit]').first().click();
    for(const [key,value]of Object.entries({task:'根据提供的独立资料分析市场情况，说明判断边界。',input,sourceNote:source,section:'第三章 市场分析'}))await host.locator('[data-ts-field='+key+']').fill(value);
    for(const key of ['authorized','sourceVerified','privacyReviewed'])await host.locator('[data-ts-flag='+key+']').check();
    await host.locator('[data-ts-approve]').click();
    await status.filter({hasText:'该样本已审核'}).waitFor();await ready();
  }
  await page.goto(origin+'/admin.html#trainingSamples');
  await ready();assert.match(await status.innerText(),/已读取样本库/);
  assert.equal(await page.locator('dialog').filter({has:page.locator('.rts')}).count(),0);
  await createProject('[系统测试]训练项目甲','train');
  const outputA='[系统测试]周边房源价格仅代表挂牌意向，不能直接作为本项目成交租金。结合现有供给结构，本项目需要进一步核对户型和配套差异，再确定合理的定价范围。';
  await importFiles([{name:'[系统测试]报告甲.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:await docx(outputA)}]);
  assert.equal(await host.locator('[data-ts-edit]').count(),1);
  const inputA='[系统测试]访谈记录：周边只有挂牌报价，尚未取得已签约成交样本。';
  await importFiles([{name:'[系统测试]依据甲.txt',mimeType:'text/plain',buffer:Buffer.from(inputA)}],'evidence');
  assert.equal(await host.locator('[data-ts-edit]').count(),1,'依据不自动变成答案');
  await approve(inputA,'[系统测试]依据甲.txt 第1段；原报告甲第1段。');
  let stored=await api();assert.equal(stored.dataset.documents.length,2);assert.equal(stored.dataset.samples[0].reviewer,username+' (#'+uid+')');
  assert.match(stored.dataset.documents[0].text,/挂牌意向/);assert.equal(stored.dataset.samples[0].output,outputA);
  await page.reload();await ready();assert.equal((await api()).version,stored.version);
  await host.locator('[data-ts-edit]').first().click();assert.equal(await host.locator('[data-ts-field=input]').inputValue(),inputA);
  const evidenceDir=process.env.TRAINING_ACCEPTANCE_EVIDENCE==='1'?path.resolve('outputs/1105-training-samples/browser'):null;
  if(evidenceDir){await mkdir(evidenceDir,{recursive:true});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(evidenceDir,'training-samples-workspace.png'),fullPage:true});await page.screenshot({path:path.join(evidenceDir,'training-samples-first-screen.png'),fullPage:false});}
  await createProject('[系统测试]独立评测乙','holdout');
  const outputB='[系统测试]本项目配套条件尚需现场核实，当前资料不足以得出稳定的入住需求结论。建议补充交通可达性和目标客群调研后，再评估需求规模。';
  await importFiles([{name:'[系统测试]报告乙.txt',mimeType:'text/plain',buffer:Buffer.from(outputB)}]);
  await approve('[系统测试]现场记录尚未提供交通和客群调查。','[系统测试]独立评测乙项目资料缺项清单。');
  const [download]=await Promise.all([page.waitForEvent('download'),host.locator('[data-ts-export]').click()]);
  const zip=await JSZip.loadAsync(await readFile(await download.path()));
  const training=(await zip.file('train.jsonl').async('string')).trim().split('\n').map(JSON.parse);
  const holdout=(await zip.file('holdout-evaluation.jsonl').async('string')).trim().split('\n').map(JSON.parse);
  assert.equal(training.length,1);assert.equal(holdout.length,1);
  assert.equal(training[0].messages.at(-1).content,outputA);assert.ok(!JSON.stringify(training).includes(outputB));
  assert.ok(JSON.stringify(holdout).includes(outputB));assert.ok(!JSON.stringify(holdout).includes(outputA));
  const backup=JSON.parse(await zip.file('dataset-backup.json').async('string'));assert.equal(backup.documents.length,3);
  const trainingInfo=JSON.parse(await zip.file('dataset_info.json').async('string'));
  assert.deepEqual(Object.keys(trainingInfo),['report_train']);
  const evaluationInputs=await zip.file('evaluation-inputs.jsonl').async('string');
  assert.ok(!evaluationInputs.includes(outputB),'评测模型不能提前看到参考答案');
  assert.ok(!evaluationInputs.includes('expectedOutput'));
  const trainingState=JSON.parse(await zip.file('training-evidence-status.json').async('string'));
  assert.equal(trainingState.trainingStarted,false);assert.equal(trainingState.canStartTraining,false);
  assert.equal(trainingState.evidence.tokenizerLength,'not_checked');
  assert.equal(JSON.parse(await zip.file('hosted-training-plan.json').async('string')).canSubmit,false);
  await host.locator('.rts-training').scrollIntoViewIfNeeded();
  assert.ok((await host.locator('.rts-training').innerText()).includes('国内托管训练'));
  if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'training-route.png'),fullPage:false});
  // A second editor saves first. The stale page must retain its edits and show a conflict.
  await ready();stored=await api();stored.dataset.projects[0].name+='第二页面';stored.dataset.samples[0].reviewStatus='draft';stored.dataset.samples[0].reviewer='';stored.dataset.samples[0].reviewedAt='';
  await api({expectedVersion:stored.version,dataset:stored.dataset});
  await host.locator('[data-ts-edit]').first().click();
  const edited='[系统测试]当前页面未保存的补充依据';
  await host.locator('[data-ts-field=input]').fill(edited);await host.locator('[data-ts-save]').click();
  await status.filter({hasText:'其他页面更新'}).waitFor();await ready();
  assert.equal(await host.locator('[data-ts-field=input]').inputValue(),edited);
  await page.locator('#btnRefresh').click();assert.equal(new URL(page.url()).hash,'#trainingSamples');
  assert.equal(await host.locator('[data-ts-field=input]').inputValue(),edited,'离开受阻后仍保留输入');
  const [backupDownload]=await Promise.all([page.waitForEvent('download'),host.locator('[data-ts-backup]').click()]);
  assert.ok((await readFile(await backupDownload.path(),'utf8')).includes(edited));
  await host.locator('[data-ts-reload]').click();await status.filter({hasText:'已读取样本库'}).waitFor();await ready();
  await page.locator('#btnRefresh').click();await page.locator('#listBox').waitFor({state:'visible'});
  await page.locator('#btnTrainingSamples').click();await ready();
  assert.equal(new URL(page.url()).hash,'#trainingSamples');assert.equal((await api()).dataset.documents.length,3);
  assert.deepEqual(errors,[]);assert.ok(!calls.some(x=>/generate|search|agent|execution/.test(x.name)));
  if(evidenceDir)await writeFile(path.join(evidenceDir,'acceptance.json'),JSON.stringify({at:new Date().toISOString(),status:'passed',projectCount:2,documentCount:3,trainRows:1,holdoutRows:1,conflictInputRetained:true,refreshAndReentry:true,modelCalls:0,pageErrors:errors},null,2));
});
