import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const script = readFileSync(new URL('../database-center-navigation.js', import.meta.url), 'utf8');
function shell(fetch) {
  let user = 'test-user', options, expired = 0, destroyed = 0, allowLeave = true;
  const sheet = {
    replaceChildren() { if (this.child) this.child.isConnected = false; this.child = null; },
    contains(child) { return this.child === child; },
    append(child) { child.isConnected = true; this.child = child; }
  };
  const context = {fetch, DOMException, appMode:null, getUser:() => user,
    authHeaders:() => ({}), requireLoginAgain:() => { expired++; },
    document:{createElement:() => ({})}, renderTOC() {},
    renderSheet() { context.DatabaseCenterNavigation.mountPage(sheet); },
    DatabaseCenter:{mount(host, props) { options = props; return {
      destroy:() => { destroyed++; }, canLeave:() => allowLeave
    }; }}
  };
  context.window = context;
  vm.runInNewContext(script, context);
  context.DatabaseCenterNavigation.open();
  return {context, sheet, options:() => options, change:() => {user = 'other';}, block:() => {allowLeave = false;},
    expired:() => expired, destroyed:() => destroyed};
}

test('数据库页重复渲染复用实例，未保存时能取消离页，换账号重新读取', async () => {
  const app = shell(async () => Response.json({ok:true}));
  const nav = app.context.DatabaseCenterNavigation, original = app.options();
  nav.mountPage(app.sheet);
  assert.equal(app.options(), original);
  app.block();
  assert.equal(nav.beforeRender('aireport'), false);
  assert.equal(app.context.appMode, 'databaseCenter');
  app.change();
  nav.mountPage(app.sheet);
  assert.equal(app.destroyed(), 1);
  assert.equal(app.options().accountId, 'other');
  await assert.rejects(original.request({action:'stats'}), {name:'AbortError'});
});

test('离页后的旧登录回执不能清除新页面，同页过期会撤下数据', async () => {
  let finish;
  const app = shell(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.options().request({action:'ledger'});
  app.context.DatabaseCenterNavigation.beforeRender(null);
  app.context.DatabaseCenterNavigation.mountPage(app.sheet);
  finish(new Response(null, {status:401}));
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(app.expired(), 0);
  const live = app.options().request({action:'stats'});
  finish(new Response(null, {status:401}));
  await assert.rejects(live, /登录已过期/);
  assert.equal(app.expired(), 1);
  assert.match(app.sheet.textContent, /重新登录/);
});
