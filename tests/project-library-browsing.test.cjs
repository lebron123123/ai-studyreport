require('../scripts/windows-browser-lockout-guard.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

test('项目库在同一页面筛选、翻页、进入详情、返回、刷新并切换研究',async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[],requested=[];
    page.on('pageerror',e=>errors.push(e.message));
    const projects=Array.from({length:45},(_,i)=>({id:'project-'+String(i).padStart(3,'0'),name:'样本'+String(i).padStart(2,'0'),type:'rent',stage:'投资研究',updated_at:1000+i,permissions:{view:true}}));
    const root=path.resolve(__dirname,'..');
    const allow=new Set(['project-manager.js','project-workspace-ui.js','investment-workspace.css','project-map/portfolio-ui.mjs','project-map/portfolio-fields.mjs','project-map/portfolio-core.mjs','project-map/portfolio-location.mjs']);
    const shell=(await fs.readFile(path.join(root,'index.html'),'utf8')).match(/<style\b[^>]*>[\s\S]*?<\/style>/gi).join('');
    const html='<!doctype html><html lang="zh"><head><meta charset="UTF-8">'+shell+'<link rel="stylesheet" href="/investment-workspace.css"></head><body><main id="original">工作台</main><script src="/project-workspace-ui.js"></script><script src="/project-manager.js"></script></body></html>';
    let failProjects=false;
    await page.route('http://library-test.local/**',async route=>{
      const url=new URL(route.request().url()),key=url.pathname.slice(1);
      if(!key)return route.fulfill({contentType:'text/html',body:html});
      if(allow.has(key))return route.fulfill({contentType:key.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(path.join(root,key))});
      const json=body=>route.fulfill({json:body});
      if(key==='api/projects')return failProjects?route.fulfill({status:503,json:{ok:false,error:'索引暂不可用'}}):json({ok:true,list:projects,nextOffset:null});
      if(key==='api/projectportfolio')return json({ok:true,items:[],nextOffset:null});
      if(key==='api/projectintelligence'){requested.push(url.searchParams.get('projectId'));return json({ok:true,readModel:{}});}
      return route.fulfill({status:404});
    });
    await page.addInitScript(()=>{
      window.queries=[];
      window.ResearchUI={listRecords:async(status,offset)=>{
        queries.push([status,offset]);
        if(offset===0)return {items:Array.from({length:20},(_,i)=>({id:'research-'+i,title:'普通研究'+i,status})),nextOffset:20};
        return {items:[{id:'last-study',title:'远页研究',status}],nextOffset:null};
      },openResearch:async id=>window.openedResearch=id};
      window.openLibrary=(options={})=>ProjectManager.open({userId:'test-user',...options});
    });
    await page.goto('http://library-test.local/');
    await page.evaluate(()=>openLibrary());
    const formal=page.locator('.pm-library-section:visible');
    assert.deepEqual(await page.locator('#projPanel').boundingBox(),{x:0,y:0,width:1280,height:800});
    await page.locator('#pmSearch').fill('样本');
    await page.locator('[data-pm-filter="type"]').selectOption('出租类');
    await page.locator('#pmSort').selectOption('name');
    await formal.getByText('下一页').click();
    assert.match(await formal.innerText(),/共 45 条 · 第 2 \/ 3 页/);
    const secondPageProject=formal.locator('[data-pm-select="project-030"]');
    await secondPageProject.scrollIntoViewIfNeeded();
    const scroll=await page.locator('.pm-page-content').evaluate(el=>el.scrollTop);
    await secondPageProject.click();
    await page.waitForURL('**/#project/project-030/overview');
    assert.match(await page.locator('#pmSidebar').innerText(),/样本30/);
    await page.locator('[data-pm-library]').click();
    assert.match(await formal.innerText(),/第 2 \/ 3 页/);
    assert.equal(await page.locator('#pmSearch').inputValue(),'样本');
    assert.equal(await page.locator('.pm-page-content').evaluate(el=>el.scrollTop),scroll);
    await page.reload();
    await page.evaluate(()=>openLibrary());
    assert.match(await formal.innerText(),/第 2 \/ 3 页/);
    assert.equal(await page.locator('#pmSort').inputValue(),'name');
    assert.equal(await page.locator('[data-pm-filter="type"]').inputValue(),'出租类');
    await page.locator('[data-pm-kind="research"]').click();
    await page.locator('#pmSearch').fill('远页研究');
    await formal.getByRole('button',{name:'远页研究'}).click();
    assert.equal(await page.evaluate(()=>window.openedResearch),'last-study');
    assert.deepEqual(await page.evaluate(()=>queries),[['active',0],['active',20]]);
    await page.setViewportSize({width:390,height:844});
    for(const entry of await page.locator('[data-pm-module]').all()){
      const bounds=await entry.boundingBox();
      assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=391);
    }
    assert.deepEqual(await page.locator('#projPanel').boundingBox(),{x:0,y:0,width:390,height:844});
    await page.setViewportSize({width:1280,height:800});
    await page.locator('#ppClose').click();

    await page.evaluate(()=>{history.replaceState({sampleFilter:'A'},'','#database');return openLibrary({initialProjectId:'project-XXX',onReturn:()=>window.backFilter=history.state.sampleFilter});});
    assert.match(await page.locator('#pmDetail').innerText(),/此项目当前不可查看/);
    assert.ok(!requested.includes('project-XXX'));
    const returnButton=await page.locator('[data-pm-origin]').elementHandle();
    await returnButton.click();
    const historyAfterReturn=await page.evaluate(()=>history.length);
    await returnButton.evaluate(button=>button.click());
    assert.equal(await page.evaluate(()=>history.length),historyAfterReturn);
    await returnButton.dispose();
    assert.equal(await page.evaluate(()=>window.backFilter),'A');
    assert.equal(await page.locator('#projPanel').count(),0);
    failProjects=true;
    await page.evaluate(()=>openLibrary({initialProjectId:'project-030'}));
    assert.match(await page.locator('#pmDetail').innerText(),/项目列表读取失败/);
    failProjects=false;
    await page.locator('#pmDetail [data-pm-reload]').click();
    await page.waitForFunction(()=>document.querySelector('#pmSidebar').innerText.includes('样本30'));
    await page.evaluate(()=>{window.DatabaseCenterNavigation={open:()=>window.enteredCenter=true};});
    await page.locator('[data-pm-module="database"]').click();
    assert.equal(await page.evaluate(()=>window.enteredCenter),true);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
