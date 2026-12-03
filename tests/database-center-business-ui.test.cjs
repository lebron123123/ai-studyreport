'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI?{channel:'msedge'}:{})});});
test.after(async()=>browser?.close());
async function fixture(t){const context=await browser.newContext({serviceWorkers:'block'});t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));await page.route('**/*',r=>r.fulfill({body:'<!doctype html><div class="database-center" id="host"></div>'}));await page.goto('https://database.test');await page.addScriptTag({path:path.resolve('database-center-business.js')});await page.addStyleTag({path:path.resolve('database-center.css')});await page.addStyleTag({path:path.resolve('database-center-business.css')});await page.evaluate(()=>{
window.calls=[];window.items=[];window.account='u1';window.error='';window.version=0;window.saved=[];
window.start=()=>{window.ctrl=DatabaseCenterBusiness.mount(document.querySelector('#host'),{accountId:account,valid:()=>account==='u1',request:async p=>{calls.push(structuredClone(p));if(window.slow===p.action)await new Promise(r=>window.release=r);if(window.error===p.action)throw Error('服务暂时不可用');if(p.action==='fieldOptions')return{ok:true,fields:[{code:'T008.gdp',label:'地区生产总值',kind:'number',unit:'亿元'}]};if(p.action==='businessProjects')return{ok:true,items:[{projectId:'p1',name:'[系统测试]项目甲',canEdit:true},{projectId:'p2',name:'[系统测试]只读项目',canEdit:false}],nextOffset:null};if(p.action==='businessRows')return{ok:true,version,canEdit:p.projectId==='p1',items,total:items.length,objects:{assets:[{id:'asset-1',name:'甲楼'}],layouts:[{id:'layout-1',name:'一房'}],listings:[{id:'listing-1',name:'101室'}]}};if(p.action==='businessPreview')return{ok:true,version,digest:'fixed',canCommit:!window.bad,counts:window.bad?{error:1}:{create:p.rows.length},rows:p.rows.map((r,i)=>({line:i+1,action:window.bad?'error':'create',errors:window.bad?['缺少出处']:[],record:{data:r}}))};if(p.action==='businessCommit'){saved.push(p);items=p.rows.map((data,i)=>({id:'r'+i,revision:1,data}));version++;return{ok:true,version};}if(p.action==='businessReceipt')return{ok:true,found:window.found,result:{version}};if(p.action==='businessExport')return{ok:true,items,total:items.length};if(p.action==='businessHistory')return{ok:true,items};if(p.action==='businessSummary')return{ok:true,version,canEdit:true,method:'每挂牌每期取最新，口径不同分组。',groups:[{key:'g1',label:'南山 一居 建筑面积 挂牌',period:'2025',count:items.length,meanUnitRent:80,weightedUnitRent:80,recordIds:items.map(r=>r.id)}],excluded:[{id:'pending-1',reason:'尚未确认'}]};throw Error('未实现 '+p.action);}});};window.start();
});await page.getByLabel('维护所属项目').selectOption('p1');await page.getByText('已读取 0 条记录。修改将保留历史版本。',{exact:true}).waitFor();return page;}

test('CSV 真解析保留逗号换行和零，坏表头/坏数值拒绝，导出公式内容安全',async t=>{const page=await fixture(t);const result=await page.evaluate(()=>{const parse=DatabaseCenterBusiness.parseDelimited;return{rows:parse('区域名称,统计指标,指标数值,出处说明\n南山区,T008.gdp,0,"公告,第1页\n续行"','region'),csv:DatabaseCenterBusiness.csv(['内容'],[['=1+1'],[-2],['普通文本']]),errors:['指标数值,指标数值\n1,2','指标数值\n不明','不存在\nx'].map(s=>{try{parse(s,'region');return '';}catch(e){return e.message;}})};});assert.equal(result.rows[0].value,0);assert.equal(result.rows[0].sourceNote,'公告,第1页\n续行');assert.match(result.csv,/'=1\+1/);assert.match(result.csv,/"-2"/);assert.ok(result.errors.every(Boolean));});

test('表单新建、预览错误、正式保存、修改版本和历史可操作',async t=>{const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});await button('新增记录').click();await page.locator('[name=assetId]').selectOption('asset-1');await page.locator('[name=layoutId]').selectOption('layout-1');await page.locator('[name=listingId]').selectOption('listing-1');await page.getByLabel('调查批次',{exact:true}).fill('2025-01调查');await page.getByLabel('调查日期',{exact:true}).fill('2025-01-01');await page.getByLabel('月报价（元/月）',{exact:true}).fill('3200');await page.getByLabel('面积（㎡）',{exact:true}).fill('40');await page.evaluate(()=>window.bad=true);await button('检查并预览').click();await page.getByText('缺少出处',{exact:true}).waitFor();assert.equal(await button('确认保存到数据库').isDisabled(),true);await page.getByLabel('出处说明',{exact:true}).fill('调查表第1行');await page.evaluate(()=>window.bad=false);await button('检查并预览').click();await button('确认保存到数据库').click();await page.getByRole('table',{name:'业务记录'}).getByText('80.00',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>saved.length),1);await button('修改').click();await page.getByLabel('修改原因',{exact:true}).fill('核对原表修正面积');await page.getByLabel('面积（㎡）',{exact:true}).fill('50');await button('检查并预览').click();const last=await page.evaluate(()=>calls.filter(x=>x.action==='businessPreview').at(-1).rows[0]);assert.equal(last.id,'r0');assert.equal(last.expectedRevision,1);assert.equal(last.assetId,'asset-1');await button('确认保存到数据库').click();await button('修改记录').click();await page.getByRole('table',{name:'修改历史'}).waitFor();await button('返回列表').click();await page.getByRole('table',{name:'业务记录'}).waitFor();});

test('批量粘贴导入、全筛选导出、期间统计可以追到样本',async t=>{const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});await button('批量导入').click();await page.locator('[data-bm-import]').fill('assetId\tassetName\tlayoutId\tlayoutName\tlistingId\tbatchId\tsurveyDate\tmonthlyRent\tarea\tareaBasis\tpriceKind\tsourceNote\tstatus\na1\t甲楼\tl1\t一居\tr1\tb1\t2025-01-01\t3200\t40\t建筑面积\t挂牌\t调查表\tconfirmed');await button('检查并预览').click();await button('确认保存到数据库').click();await page.getByRole('table',{name:'业务记录'}).waitFor();const down=page.waitForEvent('download');await button('导出当前筛选全部明细').click();const download=await down;assert.match(download.suggestedFilename(),/查询明细/);await button('期间统计').click();await page.getByText('单价均值 80；按面积加权 80 元/㎡/月',{exact:true}).waitFor();await button('参与记录').click();await page.getByRole('table',{name:'统计参与记录'}).getByText('80.00',{exact:true}).waitFor();assert.match(await page.locator('[data-bm-results]').textContent(),/尚未确认/);});

test('保存失回执不重发，查询结果后恢复；只读项目无编辑入口',async t=>{const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});await button('批量导入').click();await page.locator('[data-bm-import]').fill('assetId,sourceNote\na1,调查表');await button('检查并预览').click();await page.evaluate(()=>window.error='businessCommit');await button('确认保存到数据库').click();await button('查询保存结果').waitFor();await button('记录查询与维护').click();assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='businessCommit').length),1);await page.evaluate(()=>window.found=true);await button('查询保存结果').click();await page.getByRole('table',{name:'业务记录'}).waitFor();await page.getByLabel('维护所属项目').selectOption('p2');await page.getByText('已读取 0 条记录。你有查看权限。',{exact:true}).waitFor();assert.equal(await button('新增记录').count(),0);await button('批量导入').click();assert.equal(await button('检查并预览').isDisabled(),true);});

test('项目切换和账号变化拒绝迟到结果，筛选不保存资料正文',async t=>{const page=await fixture(t);await page.evaluate(()=>window.slow='businessRows');await page.getByRole('button',{name:'搜索',exact:true}).click();await page.waitForFunction(()=>typeof release==='function');await page.evaluate(()=>{account='other';release();});await page.waitForTimeout(60);assert.equal(await page.locator('[data-bm-results]').getByRole('table').count(),1);assert.equal(await page.evaluate(()=>sessionStorage.getItem('data-center-business-filters:u1').includes('sourceNote')),false);});

test('政策按适用日查询，区域期间与统计口径可见；失败态保留原记录',async t=>{
  const page=await fixture(t);
  await page.locator('[data-bm-topic]').selectOption('policy');
  await page.getByLabel('查看哪一天适用的政策').fill('2025-03-01');
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.waitForFunction(()=>calls.filter(x=>x.action==='businessRows').at(-1).filters.asOf==='2025-03-01');
  await page.locator('[data-bm-topic]').selectOption('region');
  await page.getByRole('button',{name:'新增记录',exact:true}).click();
  await page.getByLabel('区域编号',{exact:true}).fill('440305');
  await page.getByLabel('区域名称',{exact:true}).fill('南山区');
  await page.getByLabel('统计指标',{exact:true}).selectOption('T008.gdp');
  await page.getByLabel('统计期间',{exact:true}).fill('2025-Q1');
  await page.getByLabel('指标数值',{exact:true}).fill('0');
  await page.getByLabel('单位',{exact:true}).fill('亿元');
  await page.getByLabel('统计口径',{exact:true}).fill('现价，季度累计');
  await page.getByLabel('出处说明',{exact:true}).fill('统计公报第3页');
  await page.getByRole('button',{name:'检查并预览',exact:true}).click();
  const preview=page.getByRole('table',{name:'导入预览'});
  await preview.getByText('统计公报第3页',{exact:true}).waitFor();
  assert.equal((await preview.textContent()).includes('"regionId"'),false);
  await page.getByRole('button',{name:'确认保存到数据库',exact:true}).click();
  await page.getByRole('table',{name:'业务记录'}).getByText('2025-Q1',{exact:true}).waitFor();
  await page.evaluate(()=>window.error='businessRows');
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByText('服务暂时不可用',{exact:true}).waitFor();
  assert.equal(await page.getByRole('table',{name:'业务记录'}).getByText('2025-Q1',{exact:true}).count(),1);
});

test('失回执重新进入仍可查询，重复保存点击不会补发',async t=>{
  const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});
  await button('批量导入').click();await page.locator('[data-bm-import]').fill('assetId,sourceNote\na1,不存进浏览器的出处');
  await button('检查并预览').click();await page.evaluate(()=>{window.slow='businessCommit';window.error='businessCommit';});
  await button('确认保存到数据库').click();await page.waitForFunction(()=>typeof release==='function');
  await page.evaluate(()=>document.querySelector('[data-bm-action="commit"]').dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='businessCommit').length),1);
  await page.evaluate(()=>release());await button('查询保存结果').waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('data-center-business-receipt:u1').includes('不存进浏览器')),false);
  await page.evaluate(()=>{ctrl.destroy();start();});await button('查询保存结果').waitFor();
  await page.evaluate(()=>{window.found=true;window.slow='';});await button('查询保存结果').click();
  await page.getByRole('table',{name:'业务记录'}).waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('data-center-business-receipt:u1')),null);
});

test('新调查沿用已有房源户型挂牌；不同汇总口径明确展示',async t=>{
  const page=await fixture(t);await page.evaluate(()=>items=[{id:'r0',revision:1,data:{assetId:'asset-1',assetName:'甲楼',layoutId:'layout-1',layoutName:'一房',listingId:'listing-1',listingName:'101室',monthlyRent:3200,area:40,surveyDate:'2025-01-01',batchId:'一月',sourceNote:'原表',priceKind:'挂牌',areaBasis:'建筑面积'}}]);
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByRole('button',{name:'再记一次调查',exact:true}).click();
  assert.equal(await page.locator('[name=assetId]').inputValue(),'asset-1');
  assert.equal(await page.locator('[name=assetName]').getAttribute('readonly'),'');
  assert.equal(await page.locator('[name=surveyDate]').inputValue(),'');
  assert.equal(await page.locator('[name=batchId]').inputValue(),'');
  await page.getByRole('button',{name:'期间统计',exact:true}).click();
  await page.getByText('口径：未填写 · 单位：未填写',{exact:true}).waitFor();
});

test('预览途中改内容必须重新核对，保存时锁住编辑避免丢失后来输入',async t=>{
  const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});
  await button('批量导入').click();await page.locator('[data-bm-import]').fill('assetId,sourceNote\na1,旧出处');
  await page.evaluate(()=>window.slow='businessPreview');await button('检查并预览').click();
  await page.waitForFunction(()=>typeof release==='function');await page.locator('[data-bm-import]').fill('assetId,sourceNote\na1,新出处');
  await page.evaluate(()=>release());await page.getByText('检查期间内容有变化，请重新检查并预览。',{exact:true}).waitFor();
  assert.equal(await button('确认保存到数据库').count(),0);
  await page.evaluate(()=>window.slow='');await button('检查并预览').click();
  await page.getByRole('table',{name:'导入预览'}).getByText('新出处',{exact:true}).waitFor();
  await page.evaluate(()=>{window.slow='businessCommit';delete window.release;});await button('确认保存到数据库').click();
  await page.waitForFunction(()=>typeof release==='function');assert.equal(await page.locator('[data-bm-import]').isDisabled(),true);
  assert.equal(await page.getByLabel('维护所属项目').isDisabled(),true);
  await page.evaluate(()=>release());await page.getByRole('table',{name:'业务记录'}).waitFor();
  assert.equal(await page.getByLabel('维护所属项目').isDisabled(),false);
  assert.equal(await page.evaluate(()=>saved[0].rows[0].sourceNote),'新出处');
});
