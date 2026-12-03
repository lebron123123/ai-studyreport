'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
let browser;

test.before(async()=>{
  browser = await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.CI ? {channel:'msedge'} : {})});
});
test.after(async()=>{await browser?.close();});

async function fixture(t) {
  const context = await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:800}});
  t.after(()=>context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><div id="workspace"></div>'}));
  await page.goto('http://database.test/');
  await page.addScriptTag({path:path.resolve('database-center-adoption.js')});
  await page.addScriptTag({path:path.resolve('database-center-fields.js')});
  await page.addScriptTag({path:path.resolve('database-center.js')});
  await page.addStyleTag({path:path.resolve('database-center.css')});
  await page.evaluate(()=>{
    const metrics={projects:1,units:0,rooms:null,lettableArea:60,pendingUnitRows:1,coverage:{units:'partial',rooms:'missing',lettableArea:'partial'},missingProjects:{units:0,rooms:1,lettableArea:0}};
    const candidate={researchId:'r1',runId:'run1',ordinal:1,title:'[系统测试]关联研究',fieldVersion:2};
    const project={projectId:'p1',name:'[系统测试]南山项目',district:'南山区',street:'',type:'gaibao',stage:'项目研究',metrics,adoption:{...candidate,fieldVersion:1}};
    const rows=[{assetRowKey:'a',assetName:'[系统测试]一号楼',district:'南山区',rowKey:'h',fieldCode:'T.test',label:'套数',value:0,unit:'套',version:1,status:'confirmed',included:true,matchesFilter:true,source:'资料第3页',materialRef:{name:'核对稿'}},
      {assetName:'[系统测试]二号楼',rowKey:'未注明户型',fieldCode:'T005.planned_units',label:'数量',value:8,unit:'套',status:'confirmed',included:false,matchesFilter:true,pendingUnit:true},
      {assetName:'[系统测试]不匹配街道',matchesFilter:false}];
    const links=[candidate,{researchId:'r0',runId:'run0',ordinal:1,title:'[系统测试]刚建的研究',fieldVersion:0}];
    const details=()=>({ok:true,project,rows,links,candidates:window.noCandidates?[]:[candidate],revision:window.revision,canAdopt:window.canAdopt});
    window.revision=1;window.canAdopt=true;window.account='test-admin';window.calls=[];window.opens=[];
    window.start=(initialView)=>{
      window.controller=DatabaseCenter.mount(document.querySelector('#workspace'),{
        request:async(payload,{signal})=>{
          window.calls.push(payload);
          if(window.slow===payload.action) await new Promise(resolve=>{window.resume=resolve;});
          if(window.error===payload.action)throw Error('服务暂时不可用');
          const field={code:'T005.lettable_area',label:'可出租面积',entityId:'T005',categoryId:'01',groupId:'01.03',categoryLabel:'项目基本情况',groupLabel:'房源规模',entityLabel:'户型表',kind:'number',unit:'㎡',description:'按可出租的建筑面积登记。',sourceTypes:['project'],collection:{sources:['project'],method:'查房源清册与产权资料',evidence:'产权核对清册与页码'}};
          const facets={categories:[{id:'01',label:'项目基本情况'},{id:'03',label:'市场分析'}],groups:[{id:'01.03',label:'房源规模',categoryId:'01'}],entities:[{id:'T005',label:'户型表',groupIds:['01.03']}],sections:[{id:'5.1',title:'建设规模'}],sourceTypes:[{id:'project',label:'项目专属资料'}]};
          const policy={code:'T003.policy_basis',label:'政策依据',entityLabel:'政策对照',aliases:['政策链接','政策网址']};
          if(payload.action==='fieldOptions')return {ok:true,fields:[field,policy,{code:'T003.check_result',label:'政策符合情况',entityLabel:'政策对照'},...(window.businessFields || [])]};
          if(payload.action==='fieldRecords'){
            if(window.businessResponse && payload.filters.fieldCode===window.businessResponse.code){
              return {ok:true,facets,...window.businessResponse.pages[payload.offset?1:0],objectOptions:window.businessResponse.objects};
            }
            const empty=payload.filters.search==='查无此项' || payload.filters.fieldCode==='T003.check_result', more=!Object.keys(payload.filters).length;
            if(payload.filters.fieldCode===policy.code || payload.filters.fieldCode==='saved.web') {
              const row={...policy,value:'人才住房管理办法',projectName:'人才住房项目',scopeKind:'evidence',status:'candidate',evidenceUrl:'https://example.org/policy/notice',evidenceTitle:'政策通知原文',reason:'网页留存的原文摘录'};
              const items=[row,{...row,value:'经办人确认的政策',status:'approved',evidenceUrl:'javascript:alert(1)',evidenceTitle:'留存的说明'}];
              for(const source of ['研究报告引用','项目报告引用'])items.push({...row,source,status:'referenced',evidenceTitle:'引用来源',reason:''});
              if(payload.filters.fieldCode==='saved.web')items.push({...row,status:'archived',evidenceUrl:'',reason:'保存的网址不完整：https://example..org/'},{...row,status:'rejected',evidenceUrl:'',reason:'原记录缺少可打开的网址'});
              return {ok:true,items,total:items.length,facets};
            }
            const row={...field,projectName:'南山存量房',researchTitle:'改造研究',scopeKind:'working',fieldVersion:2,runOrdinal:1,value:0,status:'confirmed',rowLabel:'两居',source:'原件第三页',materialRef:{name:'核对清册'}};
            return {ok:true,items:empty?[]:[row],total:empty?0:more?21:1,nextOffset:more&&!payload.offset?20:null,facets,catalogTotal:337};
          }
          if(payload.action==='catalog'){
            const empty=payload.filters.search==='查无此项',more=!Object.keys(payload.filters).length;
            return {ok:true,catalogTotal:337,total:empty?0:more?21:1,items:empty?[]:[field],facets,nextOffset:more&&!payload.offset?20:null};
          }
          if(payload.action==='fieldProjects')return {ok:true,total:1,items:[project],nextOffset:null};
          if(payload.action==='fieldDetail')return {ok:true,field,sections:window.fieldSections || [{id:'5.1',title:'建设规模',question:'核实建设规模。',required:true,supportingEvidence:['工程量清单']}],project:payload.projectId?project:null,rows:payload.projectId?[{code:field.code,rowKey:'layout-1',value:0,status:'confirmed',unit:'㎡',source:'原件第三页',materialRef:{name:'核对清册'}}]:[],rowTotal:payload.projectId?1:0,offset:0,nextOffset:null};
          if(payload.action==='detail')return details();
          if(payload.action==='preview')return {ok:true,assets:[{rowKey:'a',name:'一号楼',district:'南山区',street:'现有街道'}],layouts:[{rowKey:'h',name:'一居',assetRowKey:'',countUnit:'',units:0,lettableArea:60}]};
          if(payload.action==='adopt'){
            if(window.conflict)throw Error('采用版本冲突，请重新核对');
            project.adoption={...candidate};return {ok:true,revision:++window.revision};
          }
          const empty=payload.filters.search==='查无此项';
          const items=empty?[]:payload.action==='ledger'?[project]:[{key:'__unknown__',label:'未填写',metrics}];
          return {ok:true,total:items.length,items,nextOffset:null,totals:metrics,facets:{district:['南山区'],street:[],type:['gaibao'],stage:[]}};
        },
        initialView,accountId:window.account,getAccountId:()=>window.account,onHome:()=>window.opens.push('home'),onOpenFields:p=>window.opens.push(p || 'catalog'),onOpenProject:p=>window.opens.push(p),onCreateResearch:p=>window.opens.push(['create',p])
      });
    };
    window.start('ledger');
  });
  return page;
}

test('不同调查日期的报价逐笔对照，跨页保留选择，筛选恢复且资料不写进会话',async t=>{
  const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});
  await page.evaluate(()=>{
    const field={code:'T012.monthly_unit',label:'竞品月租金单价',entityLabel:'竞争调查'};
    const row={...field,projectName:'项目甲',scopeKind:'working',status:'draft',rowKey:'r-1',source:'访谈单A',
      value:'80',business:{objectKey:'community1',objectLabel:'小区甲',date:'2024-02-02',monthlyRent:'3200',area:'40',unitRent:'80',layout:'一居',priceKind:'挂牌'}};
    const later={...row,rowKey:'r-2',status:'confirmed',source:'合同B',value:'78',business:{...row.business,date:'2025-05-02',monthlyRent:'3120',unitRent:'78',priceKind:'成交'}};
    window.businessFields=[field];
    window.businessResponse={code:field.code,objects:[{id:'community1',label:'小区甲'},{id:'community2',label:'小区乙'}],
      pages:[{items:[row],total:21,nextOffset:20},{items:[later],total:21,nextOffset:null}]};
  });
  await button('字段与来源').click();const picker=page.getByLabel('选择标准字段');
  await page.evaluate(()=>window.error='fieldRecords');
  await picker.selectOption('T012.monthly_unit');await button('重试对象列表').waitFor();
  await page.evaluate(()=>window.error='');await button('重试对象列表').click();
  await page.getByLabel('竞品房源',{exact:true}).selectOption('community1');
  await page.getByLabel('调查开始日期').fill('2024-01-01');await page.getByLabel('调查结束日期').fill('2025-12-31');
  await button('搜索').click();
  const result=page.getByRole('table',{name:'字段数据结果'});
  assert.match(await result.innerText(),/2024-02-02[\s\S]*3200[\s\S]*40[\s\S]*80[\s\S]*挂牌[\s\S]*访谈单A[\s\S]*待确认/);
  await result.getByRole('checkbox').check();await button('下一页').click();
  assert.match(await result.innerText(),/2025-05-02/);
  await result.getByRole('checkbox').check();
  const compare=page.getByRole('table',{name:'所选报价对比'});
  assert.match(await compare.getByRole('row').filter({hasText:'月租金单价'}).innerText(),/80\s+78/);
  assert.match(await compare.getByRole('row').filter({hasText:'出处'}).innerText(),/访谈单A\s+合同B/);
  await button('清空对比').click();assert.equal(await compare.count(),0);
  await page.evaluate(()=>{window.controller.destroy();window.start();});await result.waitFor();
  assert.equal(await page.getByLabel('调查开始日期').inputValue(),'2024-01-01');
  assert.equal(await page.getByLabel('竞品房源',{exact:true}).inputValue(),'community1');
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/访谈单A|合同B|3200/);
  await page.getByLabel('仅看日期未登记').check();await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T012.monthly_unit',objectKey:'community1',datesUnknown:true});
  await picker.selectOption('T003.policy_basis');await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T003.policy_basis'});
});

test('区域统计按年份发送上下界，政策恢复发布日期，错误区间原地修正',async t=>{
  const page=await fixture(t), button=name=>page.getByRole('button',{name,exact:true});
  await page.evaluate(()=>{
    const field={code:'T008.residents',label:'常住人口',entityLabel:'区域统计'};
    window.businessFields=[field];
    window.businessResponse={code:field.code,objects:[{id:'south',label:'南山区'}],
      pages:[{items:[{...field,value:'42',unit:'万人',scopeKind:'working',status:'confirmed',source:'统计公报',
        business:{region:'南山区',year:'2024',basis:'年末常住人口'}}],total:1}]};
  });
  await button('字段与来源').click();const picker=page.getByLabel('选择标准字段');
  await picker.selectOption('T008.residents');await page.getByLabel('统计地区',{exact:true}).selectOption('south');
  await page.getByLabel('起始统计年份').fill('2025');await page.getByLabel('截止统计年份').fill('2024');
  await button('搜索').click();assert.notEqual(await page.getByLabel('截止统计年份').evaluate(el=>el.validationMessage),'');
  await page.getByLabel('起始统计年份').fill('2023');await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T008.residents',objectKey:'south',dateFrom:'2023-01-01',dateTo:'2024-12-31'});
  const result=page.getByRole('table',{name:'字段数据结果'});assert.match(await result.innerText(),/南山区[\s\S]*2024[\s\S]*42 万人[\s\S]*年末常住人口/);
  await page.evaluate(()=>{
    window.businessResponse={code:'T003.policy_basis',objects:[],pages:[{total:1,items:[{
      code:'T003.policy_basis',value:'征求意见稿',status:'candidate',scopeKind:'evidence',business:{issuer:'市住房局',
        date:'2023-06-14',effectiveDate:'2024-01-01',effectiveStatus:'征求意见',policyScope:'全市租赁住房',applicableClause:'第三条'}}]}]};
  });
  await picker.selectOption('T003.policy_basis');
  await page.getByLabel('发布开始日期').fill('2021-04-02');await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T003.policy_basis',dateFrom:'2021-04-02'});
  const policyCells=result.getByRole('row').nth(1).getByRole('cell');
  assert.equal(await policyCells.nth(1).innerText(),'2023-06-14');assert.equal(await policyCells.nth(2).innerText(),'市住房局');
  assert.match(await policyCells.nth(3).innerText(),/全市租赁住房[\s\S]*第三条[\s\S]*生效日期[\s\S]*2024-01-01[\s\S]*征求意见/);
});

test('数据库中心按条件统计，核对明细并恢复同账号的筛选',async t=>{
  const page=await fixture(t);
  await page.getByRole('button',{name:'指标统计',exact:true}).click();
  await page.getByRole('status').filter({hasText:'点击“统计”'}).waitFor();
  await page.getByLabel('分组方式').selectOption('street');
  await page.getByLabel('行政区',{exact:true}).fill('南山区');
  await page.getByRole('button',{name:'统计',exact:true}).click();
  const result=page.getByRole('table',{name:'指标统计结果'});
  await result.getByRole('button',{name:'未填写'}).waitFor();
  assert.match(await result.innerText(),/0[\s\S]*—[\s\S]*60（部分）/);
  assert.equal(await result.locator('tbody tr').first().locator('td').last().innerText(),'1');
  await result.getByRole('button',{name:'未填写'}).click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{district:'南山区',street:'__unknown__'});
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  const detail=page.getByRole('table',{name:'房源与来源明细'});
  assert.match(await detail.innerText(),/资料第3页 · 核对稿/);assert.doesNotMatch(await detail.innerText(),/不匹配街道/);
  const unresolved=detail.getByRole('row').filter({hasText:'单位待确认'});
  assert.equal(await unresolved.locator('td').nth(3).innerText(),'8');
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await detail.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{district:'南山区',street:'__unknown__'});
  await page.getByRole('button',{name:'打开已采用研究的字段'}).click();
  assert.deepEqual(await page.evaluate(()=>window.opens.pop()),{researchId:'r1',runId:'run1'});
  await page.getByRole('button',{name:'返回组内项目'}).click();
  await page.getByRole('button',{name:'返回指标统计'}).click();
  assert.equal(await page.getByLabel('行政区',{exact:true}).inputValue(),'南山区');
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await result.waitFor();
  await page.getByRole('button',{name:'重置',exact:true}).click();
  assert.equal(await page.getByLabel('行政区',{exact:true}).inputValue(),'');
  await page.getByRole('status').filter({hasText:'点击“统计”'}).waitFor();
  assert.equal(await page.locator('dialog').count(),0);
});

test('新建关联可研与零版研究可从详情进入，窄屏表格在面板内滚动',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>window.noCandidates=true);
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  const emptyStudy=page.getByRole('table',{name:'关联可研轮次'}).getByRole('row').filter({hasText:'刚建的研究'});
  assert.match(await emptyStudy.innerText(),/待录入/);
  await emptyStudy.getByRole('button',{name:'查看研究字段'}).click();
  assert.deepEqual(await page.evaluate(()=>window.opens.pop()),{researchId:'r0',runId:'run0'});
  await page.getByRole('button',{name:'新建关联可研'}).click();
  assert.deepEqual(await page.evaluate(()=>window.opens.pop()),['create','p1']);
  await page.setViewportSize({width:390,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.getByRole('table',{name:'房源与来源明细'}).evaluate(t=>t.parentElement.scrollWidth>t.parentElement.clientWidth),true);
  await page.getByRole('button',{name:'返回项目台账'}).click();
  await page.evaluate(()=>window.canAdopt=false);
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  await emptyStudy.waitFor();
  assert.equal(await page.getByRole('button',{name:'新建关联可研'}).count(),0);
});

test('查询加载、重复提交、空记录、手动重试与账号切换的迟到回执',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>{window.controller.destroy();window.slow='ledger';window.start('ledger');});
  assert.equal(await page.locator('[data-dc-store]').isVisible(),false);
  await page.evaluate(()=>{window.slow='';window.resume();});
  await page.getByText(/保存在服务端 PostgreSQL 数据库/).waitFor();
  await page.getByRole('button',{name:'指标统计',exact:true}).click();
  await page.evaluate(()=>window.slow='stats');
  await page.getByRole('button',{name:'统计',exact:true}).dblclick();
  await page.getByRole('status').filter({hasText:'正在读取'}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='stats').length),1);
  await page.getByRole('button',{name:'项目台账',exact:true}).click();
  await page.evaluate(()=>{window.slow='';window.resume();});
  await page.getByRole('table',{name:'项目台账'}).waitFor();
  await page.getByLabel('项目名称').fill('查无此项');
  await page.getByRole('button',{name:'查询',exact:true}).click();
  await page.getByText('没有符合条件的记录。').waitFor();
  await page.evaluate(()=>window.error='ledger');
  await page.getByRole('button',{name:'重置'}).click();
  await page.getByRole('status').filter({hasText:'服务暂时不可用'}).waitFor();
  await page.evaluate(()=>{window.error='';window.slow='ledger';});
  await page.getByRole('button',{name:'重新读取'}).click();
  await page.evaluate(()=>{window.account='other';window.resume();});
  await page.locator('.database-center').waitFor({state:'detached'});
  await page.evaluate(()=>{window.slow='';window.start('ledger');});
  assert.equal(await page.getByLabel('项目名称').inputValue(),'');
});

test('采用确认保留冲突输入，逐行保存房源关系，查看权限不出现采用选项',async t=>{
  const page=await fixture(t);
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  await page.getByText('设置统计采用版本',{exact:true}).click();
  await page.getByRole('button',{name:'核对候选版本'}).click();
  await page.getByLabel('一居所属房源').selectOption('a');
  await page.getByLabel('一居的数量单位').selectOption('套');
  await page.getByLabel('一号楼的街道').fill('核实街道');
  page.once('dialog',d=>d.dismiss());
  await page.getByRole('button',{name:'项目台账',exact:true}).click();
  assert.equal(await page.getByLabel('一号楼的街道').inputValue(),'核实街道');
  await page.evaluate(()=>window.conflict=true);
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'确认采用此版本'}).click();
  await page.getByText(/采用版本冲突.*当前输入已保留/).waitFor();
  assert.equal(await page.getByLabel('一居的数量单位').inputValue(),'套');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.action==='adopt').at(-1).rowMappings),[{rowKey:'h',assetRowKey:'a',countUnit:'套'}]);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.action==='adopt').at(-1).assetLocations),[{rowKey:'a',street:'核实街道'}]);
  await page.getByRole('button',{name:'核对服务器最新版本'}).click();
  await page.getByText('当前输入已保留。服务器采用记录版本', {exact:false}).waitFor();
  await page.evaluate(()=>window.conflict=false);
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'确认采用此版本'}).click();
  await page.getByText('采用版本已保存。已读取项目来源。').waitFor();
  await page.getByText('当前统计采用的字段版本 2').waitFor();
  await page.getByRole('button',{name:'返回项目台账'}).click();
  await page.evaluate(()=>window.canAdopt=false);
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  await page.getByRole('table',{name:'房源与来源明细'}).waitFor();
  assert.equal(await page.getByText('设置统计采用版本',{exact:true}).count(),0);
});

test('目录详情区分条件必需、普通补充和旧版必需，并安全展示适用条件',async t=>{
  const page=await fixture(t),button=name=>page.getByRole('button',{name,exact:true});
  await page.evaluate(()=>{
    window.fieldSections=[
      {id:'5.1',title:'建设规模',question:'核实建设规模。',required:false,level:'conditional',conditionId:'fixture_condition',condition:'已确认<对应业务>适用；核对面积口径。'},
      {id:'3.2',title:'市场补充分析',question:'作补充参考。',required:false,level:'supplementary'},
      {id:'1.2',title:'原版项目情况',question:'沿用旧记录。',required:true}
    ];
  });
  await button('字段与来源').click();await button('非居改保字段目录').click();await button('搜索').click();
  await button('可出租面积').click();await page.getByText('关联报告小节（3）',{exact:true}).click();
  const rows=page.locator('.fc-sections li');
  const conditional=await rows.nth(0).innerText();
  assert.match(conditional,/条件必需/);
  assert.match(conditional,/适用条件：已确认<对应业务>适用；核对面积口径。/);
  assert.match(conditional,/尚未确认条件时，不能按不适用跳过/);
  assert.doesNotMatch(conditional,/ · 补充/);
  assert.match(await rows.nth(1).innerText(),/ · 补充/);
  assert.match(await rows.nth(2).innerText(),/ · 必需/);
  assert.equal(await rows.nth(0).locator('对应业务').count(),0);
});

test('337字段目录独立检索、分类联动、凭证和项目确认值、分页与刷新',async function catalogSearch(t){
  const page=await fixture(t);
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('字段与来源').click();
  await button('非居改保字段目录').click();
  await page.getByText(/337 个字段/).waitFor();
  assert.equal(await page.getByRole('table').count(),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='ledger').length),1);
  await page.getByLabel('业务类别',{exact:true}).selectOption('01');
  await page.getByLabel('数据分组',{exact:true}).selectOption('01.03');
  await page.getByLabel('业务表',{exact:true}).selectOption('T005');
  const search=page.getByLabel('字段或调查关键词');
  await search.fill('产权资料'); await search.press('Enter');
  const table=page.getByRole('table',{name:'字段搜索结果'});
  assert.match(await table.innerText(),/可出租面积[\s\S]*项目专属资料[\s\S]*查房源清册与产权资料/);
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{search:'产权资料',categoryId:'01',groupId:'01.03',entityId:'T005'});
  await button('可出租面积').click();
  await page.getByText('产权核对清册与页码',{exact:true}).waitFor();
  await page.getByText('关联报告小节（1）',{exact:true}).click();
  await page.getByText('核实建设规模。').waitFor();
  await page.getByText('按项目核对已采用的实际取值',{exact:true}).click();
  await page.getByLabel('项目名称关键词').fill('南山');
  await button('查找项目').click(); await button('[系统测试]南山项目').click();
  await page.getByText('实际来源：原件第三页 · 核对清册').waitFor();
  assert.match(await page.locator('.fc-values').innerText(),/0 ㎡ · 已确认/);
  await button('打开已采用研究的字段').click();
  assert.deepEqual(await page.evaluate(()=>window.opens.at(-1)),{researchId:'r1',runId:'run1'});
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/原件第三页|核对清册|南山项目/);
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await table.waitFor();
  assert.equal(await search.inputValue(),'产权资料');
  assert.equal(await page.getByText('实际来源：原件第三页 · 核对清册').count(),0);
  await button('重置').click(); await page.getByText(/也可留空查看全部字段/).waitFor();
  await button('搜索').click(); await button('下一页').click();
  await page.getByText('第 2 / 2 页',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.at(-1).offset),20);
  await page.setViewportSize({width:390,height:780});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await table.evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth),true);
  assert.equal(await page.getByRole('dialog').count(),0);
});

test('目录的失败重试、重复搜索与跨页或换账号后的旧响应',async function catalogRecovery(t){
  const page=await fixture(t);
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.evaluate(()=>window.error='catalog');
  await button('字段与来源').click(); await button('非居改保字段目录').click(); await page.getByText('服务暂时不可用',{exact:true}).waitFor();
  await page.evaluate(()=>window.error='');
  await button('重新读取字段目录').click(); await page.getByText(/337 个字段/).waitFor();
  const search=page.getByLabel('字段或调查关键词');
  await search.fill('查无此项'); await button('搜索').click(); await page.getByText(/没有匹配的字段/).waitFor();
  await page.evaluate(()=>window.slow='catalog');
  await search.fill('面积'); await button('搜索').dblclick(); await page.getByText('正在读取字段目录…').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='catalog'&&c.filters.search==='面积').length),1);
  await button('项目台账').click(); await page.evaluate(()=>{window.slow='';window.resume();});
  await page.getByRole('table',{name:'项目台账'}).waitFor();
  await button('字段与来源').click(); await button('可出租面积').waitFor();
  await page.evaluate(()=>window.slow='fieldDetail');
  await button('可出租面积').click(); await page.getByText('正在读取字段明细…').waitFor();
  await page.evaluate(()=>{window.account='other';window.resume();});
  await page.locator('.database-center').waitFor({state:'detached'});
});

test('字段数据搜索直接显示取值、对象、版本和凭证，空值、失败、恢复和换页隔离',async t=>{
  const page=await fixture(t), button=name=>page.getByRole('button',{name,exact:true});
  const records=page.getByRole('table',{name:'字段数据结果'}), keyword=page.getByLabel('搜索字段');
  await button('字段与来源').click();
  const row=records.getByRole('row').nth(1);
  assert.match(await row.innerText(),/可出租面积[\s\S]*0 ㎡[\s\S]*南山存量房[\s\S]*改造研究[\s\S]*两居[\s\S]*已确认[\s\S]*研究工作版[\s\S]*原件第三页 · 核对清册/);
  await button('下一页').click();await page.getByText('第 2 / 2 页').waitFor();
  await keyword.fill('查无此项'); await keyword.press('Enter');await page.getByText(/没有符合这些条件的字段数据/).waitFor();
  await page.evaluate(()=>window.error='fieldRecords');
  await keyword.fill('面积');await page.getByLabel('项目或研究名称').fill('南山');
  await page.getByText('更多筛选',{exact:true}).click();
  await page.getByLabel('实际取值',{exact:true}).fill('0');await page.getByLabel('数据范围').selectOption('working');
  await page.getByLabel('业务类别').selectOption('01');await page.getByLabel('数据分组').selectOption('01.03');
  await button('搜索').click(); await button('重新查询字段数据').waitFor();
  assert.equal(await records.count(),0);
  await page.evaluate(()=>window.error='');await button('重新查询字段数据').click();await records.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{search:'面积',categoryId:'01',groupId:'01.03',projectSearch:'南山',valueSearch:'0',scopeKind:'working'});
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await records.waitFor();assert.equal(await keyword.inputValue(),'面积');
  assert.equal(await page.getByLabel('实际取值',{exact:true}).inputValue(),'0');
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/南山存量房|原件第三页|核对清册/);
  await button('重置').click();await page.getByText('第 1 / 2 页').waitFor();
  await page.evaluate(()=>window.slow='fieldRecords');await keyword.fill('测试');await button('搜索').dblclick();
  await page.getByText('正在查询字段数据…').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='fieldRecords'&&c.filters.search==='测试').length),1);
  await button('非居改保字段目录').click();await page.evaluate(()=>{window.resume();window.slow='';});
  await page.getByText(/337 个字段/).waitFor();assert.equal(await records.count(),0);
  await button('字段数据').click();await records.waitFor();
  await page.setViewportSize({width:390,height:780});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await records.evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth));
});

test('选择精确字段后显示留存数据，待核实网址可追溯，目录可直达并恢复查询',async t=>{
  const page=await fixture(t), button=name=>page.getByRole('button',{name,exact:true});
  await button('字段与来源').click();
  const picker=page.getByLabel('选择标准字段'), keyword=page.getByLabel('搜索字段');
  const table=page.getByRole('table',{name:'字段数据结果'});
  await table.waitFor();
  assert.equal(await picker.locator('optgroup option').count(),3);
  const initialSearches=await page.evaluate(()=>window.calls.filter(c=>c.action==='fieldRecords').length);
  await keyword.fill('政策链接');
  assert.equal(await picker.locator('optgroup option').count(),1);
  await picker.selectOption('T003.policy_basis');
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='fieldRecords').length),initialSearches);
  await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T003.policy_basis'});
  assert.match(await table.innerText(),/待核实[\s\S]*政策通知原文[\s\S]*已采用/);
  for(const source of ['研究报告引用','项目报告引用']){
    const citation=table.getByRole('row').filter({hasText:source});
    assert.match(await citation.getByRole('cell').nth(4).innerText(),/报告已引用/);
  }
  const evidence=table.getByRole('link',{name:'政策通知原文'});
  assert.equal(await evidence.getAttribute('href'),'https://example.org/policy/notice');
  assert.match(await evidence.getAttribute('rel'),/noopener/);
  assert.equal(await table.locator('a[href^="javascript:"]').count(),0);
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await evidence.waitFor();
  assert.equal(await picker.inputValue(),'T003.policy_basis');
  await picker.selectOption('T003.check_result');await button('搜索').click();
  await page.getByText('此字段在当前查询范围内暂无已存数据（T003.check_result）。').waitFor();
  await button('非居改保字段目录').click();await button('搜索').click();
  await button('查看可出租面积的已存数据').click();
  assert.equal(await picker.inputValue(),'T005.lettable_area');
  await table.getByText('可出租面积',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T005.lettable_area'});
});

test('字段列表与数据查询分别重试，离开后丢弃晚到的字段列表',async t=>{
  const page=await fixture(t), button=name=>page.getByRole('button',{name,exact:true});
  await page.evaluate(()=>window.error='fieldOptions');
  await button('字段与来源').click();
  await button('重新读取字段列表').waitFor();
  await page.getByRole('table',{name:'字段数据结果'}).waitFor();
  await page.evaluate(()=>window.error='');await button('重新读取字段列表').click();
  await page.getByLabel('选择标准字段').selectOption('T003.policy_basis');
  await page.evaluate(()=>window.slow='fieldOptions');await button('项目台账').click();await button('字段与来源').click();
  await button('非居改保字段目录').click();await page.evaluate(()=>window.resume());
  await page.getByText(/337 个字段/).waitFor();
  assert.equal(await page.getByLabel('选择标准字段').count(),0);
});

test('全部已存网页作为独立入口，支持继续筛选并切回标准字段',async t=>{
  const page=await fixture(t), button=name=>page.getByRole('button',{name,exact:true});
  await button('字段与来源').click();
  const archive=button('全部已存网页'),picker=page.getByLabel('选择标准字段');
  const table=page.getByRole('table',{name:'字段数据结果'});
  await table.waitFor();
  assert.equal(await picker.locator('option:checked').innerText(),'项目台账与研究录入（可选 3 个标准字段）');
  const queries=await page.evaluate(()=>window.calls.filter(c=>c.action==='fieldRecords').length);
  await page.getByLabel('数据范围').selectOption('evidence');
  const guidance=page.getByText('查询检索与调查资料，请先选一个标准字段再搜索，或点击“全部已存网页”。');
  await guidance.waitFor();await button('搜索').click();await guidance.waitFor();
  assert.equal(await table.count(),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='fieldRecords').length),queries);
  await page.evaluate(()=>{window.controller.destroy();window.start();});await guidance.waitFor();
  await picker.selectOption('T003.policy_basis');await button('搜索').click();await table.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T003.policy_basis',scopeKind:'evidence'});
  await archive.click();
  const source=page.getByRole('link',{name:'政策通知原文'});await source.waitFor();
  await page.getByText('查看已存摘录').click();await page.getByText('网页留存的原文摘录',{exact:true}).first().waitFor();
  const archived=page.getByRole('row').filter({hasText:'已归档'}), rejected=page.getByRole('row').filter({hasText:'已拒绝'});
  await archived.getByText('保存的网址不完整：https://example..org/').waitFor();await rejected.getByText('原记录缺少可打开的网址').waitFor();
  assert.equal(await archived.locator('a').count(),0);
  assert.equal(await archive.getAttribute('aria-pressed'),'true');
  assert.match(await picker.locator('option:checked').innerText(),/^全部已存网页/);
  assert.equal(await picker.locator('option[value="saved.web"]').count(),0);
  await page.getByLabel('项目或研究名称').fill('人才住房');await page.getByLabel('搜索字段').fill('通知');
  await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{search:'通知',fieldCode:'saved.web',projectSearch:'人才住房'});
  await page.evaluate(()=>{window.controller.destroy();window.start();});
  await source.waitFor();assert.equal(await archive.getAttribute('aria-pressed'),'true');
  await page.getByLabel('搜索字段').fill('面积');await picker.selectOption('T005.lettable_area');
  assert.equal(await archive.getAttribute('aria-pressed'),'false');
  await button('搜索').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).filters),{fieldCode:'T005.lettable_area',projectSearch:'人才住房'});
});
