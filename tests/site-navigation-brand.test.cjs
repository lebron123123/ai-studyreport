'use strict';
require('../scripts/windows-browser-lockout-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const imagePath = '/assets/anju-construction-group.png';
const screenDir = process.env.FIELD_SELECTION_SCREENSHOTS === '1' ? path.join(root,'outputs','field-selection-workspace')
  : process.env.WORKSPACE_NAV_SCREENSHOTS === '1' ? path.join(root,'outputs','field-records-workspace')
  : process.env.DATA_CENTER_SCREENSHOTS === '1' ? path.join(root, 'outputs', '1109-database-field-search') : null;

test('集团标识在首页、可研、数据库和投资工作台共用同一原图，桌面和窄屏入口可点击', {timeout:180000}, async t => {
  const {publicStaticPath} = await import('../local-server/static-policy.js');
  assert.equal(publicStaticPath(imagePath), true);
  const logo = await fs.readFile(path.join(root, imagePath));
  assert.equal(createHash('sha256').update(logo).digest('hex'), 'b3b3d642a0e1026dd62ffb3fc5d1ac70f939bf00718a1c2eba5588465ada168c');
  const browser = await chromium.launch({headless:true, ...(process.platform === 'win32' && !process.env.CI ? {channel:'msedge'} : {})});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440, height:900}, serviceWorkers:'block'});
  await page.emulateMedia({reducedMotion:'no-preference'});
  page.setDefaultTimeout(10000);
  const errors = [], paid = [];
  page.on('pageerror', e => errors.push(e.message));
  const origin = 'http://brand.local';
  const types = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2'};
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !publicStaticPath(url.pathname)) return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (/generate|provider|websearch|agentjobs|reportexecution/.test(url.pathname)) paid.push(url.pathname);
      if (url.pathname === '/api/datacenter') {
        if (route.request().postDataJSON()?.action === 'overview') {
          return route.fulfill({json:{ok:true,projectCount:0,fieldValueCount:0,fieldDefinitionCount:337,
            savedWebSourceCount:0,sharedRentalCount:0,projectDistricts:[],categories:[],business:[]}});
        }
        return route.fulfill({json:{ok:true,items:[],total:0,nextOffset:null,facets:{},metrics:{}}});
      }
      if (url.pathname === '/api/projects' && url.searchParams.has('offset')) {
        return route.fulfill({json:{ok:true,list:[{id:'brand-preview',name:'[系统测试]导航配色',type:'rent'}],nextOffset:null}});
      }
      if (url.pathname === '/api/projectbrain' || url.pathname === '/api/projectintelligence') {
        return route.fulfill({json:{ok:true,context:{},readModel:{}}});
      }
      return route.fulfill({json:{ok:true,list:[],items:[],nextOffset:null}});
    }
    const filename = path.join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    try {
      return await route.fulfill({contentType:types[path.extname(filename)] || 'application/octet-stream',body:await fs.readFile(filename)});
    } catch { return route.fulfill({status:404}); }
  });
  await page.addInitScript(() => {
    localStorage.setItem('fs_user','[系统测试]导航验收');
    localStorage.setItem('fs_token','isolated-test-only');
  });
  await page.goto(origin, {waitUntil:'domcontentloaded'});

  async function checkHeader(header) {
    const image = header.getByRole('img', {name:'安居集团'});
    await image.evaluate(el => el.decode());
    assert.deepEqual(await image.evaluate(el => [el.getAttribute('src'),el.naturalWidth,el.naturalHeight]),[imagePath,418,112]);
    const width = page.viewportSize().width;
    const bounds = await image.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x < 28 && bounds.y < 16 && bounds.width >= 95);
    for (const name of ['投资管理','AI可研','数据库中心','地图模式']) {
      const button = header.getByRole('button',{name,exact:true});
      const box = await button.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, name + '应完整可见');
      assert.ok(await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),name + '应可点击');
      if (name === '地图模式') assert.ok(width - box.x - box.width < 28 && box.y < 18);
    }
    assert.equal(await header.evaluate(el => getComputedStyle(el).backgroundColor),'rgb(23, 78, 119)');
  }
  async function capture(name) {
    if (!screenDir) return;
    await fs.mkdir(screenDir,{recursive:true});
    await page.screenshot({path:path.join(screenDir,name)});
  }
  async function checkArtwork() {
    const layout = await page.locator('#housingHero').evaluate(async hero => {
      const canvas = hero.querySelector('canvas');
      const bounds = canvas.getBoundingClientRect();
      const image = hero.querySelector('[data-bay-image="day"]');
      await image.decode();
      const cards = [...document.querySelectorAll('.workspace-shortcut-grid button')];
      return {
        canvasWidth:bounds.width, canvasHeight:bounds.height, hostWidth:hero.clientWidth, hostHeight:hero.clientHeight,
        bitmapWidth:canvas.width, bitmapHeight:canvas.height, dpr:Math.min(devicePixelRatio,2),
        source:[image.naturalWidth,image.naturalHeight],
        mask:getComputedStyle(canvas).maskImage, count:cards.length,
        below:cards.every(card => card.getBoundingClientRect().top >= bounds.bottom),
      };
    });
    assert.ok(Math.abs(layout.canvasWidth - layout.hostWidth) < 1);
    assert.ok(Math.abs(layout.canvasHeight - layout.canvasWidth * 718 / 3072) < 1);
    assert.ok(layout.canvasHeight < layout.hostHeight);
    assert.equal(layout.bitmapWidth,Math.round(layout.canvasWidth * layout.dpr));
    assert.equal(layout.bitmapHeight,Math.round(layout.canvasHeight * layout.dpr));
    assert.deepEqual(layout.source,[3072,768]);
    assert.equal(layout.mask,'none');
    assert.equal(layout.count,3);
    assert.ok(layout.below);
  }
  async function checkRailColor(rail) {
    assert.equal(await rail.evaluate(el => getComputedStyle(el).backgroundColor),
      await page.locator('#userBar').evaluate(el => getComputedStyle(el).backgroundColor));
  }
  const bar = page.locator('#userBar'), investment = page.locator('#projPanel .pm-head');
  await bar.waitFor();
  await checkHeader(bar);
  const homeNav = page.getByRole('navigation',{name:'工作台导航'});
  const side = await homeNav.boundingBox();
  assert.equal(side.y,(await bar.boundingBox()).height);
  await checkRailColor(homeNav);
  await checkArtwork();
  const hero = page.locator('#housingHero');
  await hero.locator('[data-art-time="dusk"][data-ready="true"]').waitFor({state:'attached'});
  await hero.locator('[data-art-time="night"][data-ready="true"]').waitFor({state:'attached'});
  assert.equal(await hero.getAttribute('data-time'),'day');
  await capture('导航-工作台.png');
  await hero.getByRole('button',{name:'当前白天，切换黄昏'}).click();
  assert.equal(await hero.getAttribute('data-time'),'dusk');
  await hero.getByRole('button',{name:'当前黄昏，切换傍晚'}).press('Enter');
  assert.equal(await hero.getAttribute('data-time'),'night');
  await page.emulateMedia({reducedMotion:'reduce'});
  await capture('首页-海湾傍晚.png');
  await hero.getByRole('button',{name:'当前傍晚，切换白天'}).click();
  assert.equal(await hero.getAttribute('data-time'),'day');
  const group = homeNav.getByRole('button',{name:'可研与测算',exact:true});
  await group.focus();
  await page.keyboard.press('Space');
  assert.equal(await homeNav.locator('[data-home="homeCalc"]').isVisible(),false);
  await homeNav.getByRole('button',{name:'收起工作台导航'}).click();
  assert.ok((await homeNav.boundingBox()).width < side.width / 2);
  assert.equal(await homeNav.getByRole('button',{name:'财务测算',exact:true}).isVisible(),true);
  await page.reload({waitUntil:'domcontentloaded'});
  await homeNav.getByRole('button',{name:'展开工作台导航'}).click();
  assert.equal(await homeNav.locator('[data-home="homeCalc"]').isVisible(),false);
  await group.click();
  assert.equal(await homeNav.locator('[data-home="homeCalc"]').isVisible(),true);
  await page.locator('#ubDatabaseCenter').click();
  const tabs = page.getByRole('navigation',{name:'数据分类'});
  assert.equal(await tabs.getByRole('button',{name:'数据总览'}).getAttribute('aria-current'),'page');
  await tabs.getByRole('button',{name:'字段与来源'}).click();
  await page.getByRole('button',{name:'非居改保字段目录',exact:true}).click();
  await tabs.getByRole('button',{name:'项目台账'}).click();
  await page.getByRole('button',{name:'返回工作台',exact:true}).click();
  await page.locator('#homeDataCenter').click();
  await page.getByRole('heading',{name:'数据总览',exact:true}).waitFor();
  assert.equal(await tabs.getByRole('button',{name:'数据总览'}).getAttribute('aria-current'),'page');
  await page.getByRole('button',{name:'返回工作台',exact:true}).click();
  await page.locator('#homeAiReport').waitFor();
  await page.locator('#ubAiReport').click();
  await page.waitForFunction(() => document.querySelector('#ubAiReport')?.getAttribute('aria-current') === 'page');
  await checkHeader(bar);
  await page.locator('#ubDatabaseCenter').click();
  await page.locator('#sheet.database-center-sheet .database-center').waitFor();
  await checkHeader(bar);
  await capture('04-集团顶栏与数据库中心.png');
  const dataNav = page.getByRole('navigation',{name:'数据分类'});
  await checkRailColor(dataNav);
  const railBox = await dataNav.boundingBox();
  assert.equal(railBox.x,0);
  assert.equal(railBox.y,(await bar.boundingBox()).height);
  assert.ok(railBox.y+railBox.height >= page.viewportSize().height);
  const wide = (await dataNav.boundingBox()).width;
  await dataNav.getByRole('button',{name:'收起数据分类'}).press('Enter');
  assert.ok((await dataNav.boundingBox()).width < wide / 2);
  await dataNav.getByRole('button',{name:'指标统计',exact:true}).click();
  assert.equal(await dataNav.getByRole('button',{name:'指标统计',exact:true}).getAttribute('aria-current'),'page');
  await capture('导航-数据库收起.png');
  await page.reload({waitUntil:'domcontentloaded'});
  await dataNav.getByRole('button',{name:'展开数据分类'}).waitFor();
  assert.ok((await dataNav.boundingBox()).width < wide / 2);
  await dataNav.getByRole('button',{name:'展开数据分类'}).click();
  await page.locator('#ubProjects').click();
  await checkHeader(investment);
  await capture('05-集团顶栏与投资管理.png');
  await page.getByRole('button',{name:'[系统测试]导航配色',exact:true}).click();
  const projectRail = page.locator('#pmSidebar');
  await projectRail.getByRole('navigation',{name:'投资全周期子功能'}).waitFor();
  await checkRailColor(projectRail);
  await capture('投资项目-蓝色导航.png');
  await projectRail.getByRole('button',{name:/项目库 \/ 切换项目/}).click();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:844});
    await checkHeader(investment);
    await investment.getByRole('button',{name:'数据库中心',exact:true}).click();
    await page.locator('#projPanel').waitFor({state:'detached'});
    await page.locator('#sheet.database-center-sheet').waitFor();
    await dataNav.getByRole('button',{name:'展开数据分类'}).click();
    assert.equal(await dataNav.getByRole('button',{name:'项目台账',exact:true}).isVisible(),true);
    await dataNav.getByRole('button',{name:'收起数据分类'}).click();
    assert.equal(await dataNav.getByRole('button',{name:'项目台账',exact:true}).isVisible(),false);
    if(width===390)await capture('06-窄屏集团顶栏.png');
    await page.evaluate(() => setSaveState('conflict'));
    await checkHeader(bar);
    assert.equal(await page.locator('#saveState').isVisible(),true);
    await page.locator('#ubProjects').click();
  }
  await investment.getByRole('button',{name:'数据库中心',exact:true}).click();
  await page.getByRole('button',{name:'返回工作台',exact:true}).click();
  await homeNav.getByRole('button',{name:'展开工作台导航'}).click();
  assert.ok(await homeNav.getByRole('button',{name:'财务测算',exact:true}).isVisible());
  await homeNav.getByRole('button',{name:'收起工作台导航'}).click();
  assert.equal(await homeNav.locator('[data-home="homeCalc"]').isVisible(),false);
  await checkRailColor(homeNav);
  await checkArtwork();
  assert.equal(await hero.getAttribute('data-time'),'day');
  await capture('导航-窄屏工作台.png');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors,[]);
  assert.deepEqual(paid,[]);
});
