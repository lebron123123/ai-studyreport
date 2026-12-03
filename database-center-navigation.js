/* The database center reads project data through the authenticated server endpoint. */
(function (root) {
  'use strict';
  const mode = 'databaseCenter';
  let controller, host, mountedAccount, initialView, initialFieldView;
  const account = () => typeof getUser === 'function' ? getUser() || '' : '';

  function enter(fieldView, restore) {
    if (appMode === mode && host?.isConnected && account() === mountedAccount) {
      if (!restore && !fieldView) controller?.openOverview?.();
      return;
    }
    if (root.ResearchUI?.active()) {
      try { root.ResearchUI.capture('export'); }
      catch { root.alert('当前研究正在载入或切换，请稍后再打开数据库中心。'); return; }
    }
    initialFieldView = fieldView === 'records' ? fieldView : undefined;
    initialView = restore ? undefined : initialFieldView ? 'fields' : 'overview';
    try {
      appMode = mode;
      root.renderTOC();
      root.renderSheet();
    } finally { initialView = undefined; initialFieldView = undefined; }
  }

  function open(fieldView) { enter(fieldView,false); }

  function dispose() {
    controller?.destroy();
    controller = null;
    host = null;
    mountedAccount = null;
  }

  function beforeRender(nextMode) {
    if (!controller || nextMode === mode) return true;
    if (mountedAccount === account() && controller.canLeave?.() === false) {
      appMode = mode;
      root.renderTOC();
      root.UiRouteState?.write();
      return false;
    }
    dispose();
    return true;
  }

  function mountPage(sheet) {
    const user = account();
    if (host?.isConnected && sheet.contains(host) && user === mountedAccount) return;
    dispose();
    sheet.replaceChildren();
    if (!user) { sheet.textContent = '登录后查看有权限的项目数据。'; return; }
    if (!root.DatabaseCenter?.mount) { sheet.textContent = '数据库中心未能加载，请刷新重试。'; return; }
    mountedAccount = user;
    host = document.createElement('div');
    host.id = 'databaseCenterRoot';
    sheet.append(host);
    const pageHost = host;
    function checkIdentity() {
      if (host !== pageHost || !pageHost.isConnected || account() !== user)
        throw new DOMException('页面或账号已经切换', 'AbortError');
    }
    async function request(body, {signal} = {}) {
      checkIdentity();
      const response = await fetch('/api/datacenter', {
        method:'POST', headers:{...authHeaders(),'Content-Type':'application/json'}, cache:'no-store',
        body:JSON.stringify(body), signal
      });
      checkIdentity();
      if (response.status === 401) {
        dispose();
        sheet.textContent = '登录已过期，请重新登录后查看项目数据。';
        requireLoginAgain();
        throw new Error('登录已过期，请重新登录。');
      }
      let data;
      try { data = await response.json(); }
      catch { throw new Error('数据库服务没有返回可读取的内容，请重试。'); }
      checkIdentity();
      if (!response.ok || data.ok === false) {
        const error = new Error(data.error || '项目数据读取失败，请重试。');
        error.status = response.status;
        throw error;
      }
      return data;
    }
    controller = root.DatabaseCenter.mount(host, {
      request, accountId:user, getAccountId:account, onHome:() => root.goHome(),
      initialView, initialFieldView,
      onOpenFields:scope => scope?.researchId && scope.runId
        ? root.ResearchUI.openResearch(scope.researchId, scope.runId, {view:'fieldDatabase'})
        : root.FeasibilityFieldsNavigation.open(),
      onCreateResearch:id => root.ResearchUI.create({formalProjectId:id}),
      onOpenProject:id => root.openProjectsPanel({initialProjectId:id, onReturn:() => enter(undefined,true)})
    });
  }

  function canLeave() {
    return mountedAccount !== account() || controller?.canLeave?.() !== false;
  }

  root.DatabaseCenterNavigation = Object.freeze({open, beforeRender, canLeave, mountPage});
})(window);
