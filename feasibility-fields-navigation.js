/* The field editor owns its data; this bridge owns only page mounting and navigation. */
(function (root) {
  'use strict';
  const mode = 'fieldDatabase';
  let host = null, options = {}, returnMode, adminReturn = null, transferring = false;
  const mounted = () => !!host?.isConnected;
  const adminPage = () => !document.getElementById('sheet') && !!document.getElementById('editBox');
  function canLeave() { return !mounted() || root.FeasibilityFieldsUI?.canLeave() !== false; }
  function dispose() {
    root.FeasibilityFieldsUI?.dispose();
    host = null; options = {};
    document.getElementById('sheet')?.classList.remove('field-database-sheet');
    const main = document.querySelector('.main.field-database-main');
    if (main) {
      main.classList.remove('field-database-main');
      for (const item of adminReturn?.headings || []) item.node.style.display = item.display;
    }
  }
  function leave() {
    if (!canLeave()) return false;
    dispose();
    if (adminReturn) {
      history.replaceState(null, '', adminReturn.url);
      adminReturn = null;
    }
    return true;
  }
  function beforeRender(nextMode) {
    if (!mounted() || adminPage() || nextMode === mode) return true;
    // The existing calculation handoff renders before its promise resolves.
    // Defer that render until its successful return, keeping ordinary clicks guarded.
    if (transferring && nextMode === 'calc') { appMode = mode; root.renderTOC(); return false; }
    if (leave()) return true;
    appMode = mode;
    root.renderTOC();
    return false;
  }
  function mountPage(sheet) {
    sheet.classList.add('field-database-sheet');
    if (!host?.isConnected || !sheet.contains(host)) {
      sheet.replaceChildren();
      mountResearchPicker(sheet);
      host = document.createElement('div'); host.id = 'fieldDatabaseRoot'; sheet.append(host);
    }
    return root.FeasibilityFieldsUI.mount(host, {...options, onClose: close});
  }
  function mountResearchPicker(sheet) {
    if (!root.ResearchUI?.listRecords) return;
    const bar = document.createElement('div'); bar.className = 'field-database-picker';
    const label = document.createElement('label'), select = document.createElement('select');
    label.textContent = '选择研究 / 项目 '; select.setAttribute('aria-label', '选择研究或项目');
    select.id = 'fieldDatabaseResearch'; label.append(select);
    const note = document.createElement('span'); note.setAttribute('role', 'status');
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重新读取'; retry.hidden = true;
    bar.append(label, note, retry); sheet.append(bar);
    const current = root.ResearchUI.current?.(), selected = current?.study?.researchId || '';
    const add = (id, text) => { const item = document.createElement('option'); item.value = id; item.textContent = text; select.append(item); };
    add('', '先查看字段目录，或选择一个研究');
    if (selected) add(selected, current.study.title || '当前研究');
    select.value = selected;
    const known = new Set([selected]); let offset = 0;
    async function load() {
      select.disabled = true; retry.hidden = true; note.textContent = '正在读取可访问的研究…';
      try {
        const visited = new Set();
        while (offset !== null) {
          if (visited.has(offset)) throw new Error('研究列表分页异常，请重试。');
          visited.add(offset);
          const data = await root.ResearchUI.listRecords('active', offset);
          if (!bar.isConnected) return;
          for (const row of data.items || []) {
            const id = row.researchId || row.id;
            if (id && !known.has(id)) { known.add(id); add(id, row.title || '未命名研究'); }
          }
          offset = data.nextOffset == null ? null : data.nextOffset;
        }
        note.textContent = selected ? '正在管理当前研究的数据。' : '选择后在本页管理该研究的数据。';
      } catch (error) { if (bar.isConnected) { note.textContent = error.message || '研究列表读取失败，请重试。'; retry.hidden = false; } }
      finally { if (bar.isConnected) select.disabled = false; }
    }
    select.addEventListener('change', async () => {
      const id = select.value;
      if (!id || id === selected) { select.value = selected; return; }
      select.disabled = true;
      try {
        const outcome = await root.ResearchUI.openResearch(id, undefined, {view:mode});
        if (outcome === false) select.value = selected;
      } catch (error) { note.textContent = error.message || '未能打开研究，请重试。'; select.value = selected; }
      finally { if (bar.isConnected) select.disabled = false; }
    });
    retry.onclick = load; void load();
  }
  async function transferToCalculation(callback) {
    if (!mounted() || transferring || !canLeave()) return false;
    transferring = true;
    try {
      if (await callback() !== true) { appMode = mode; root.renderTOC(); return false; }
      dispose(); appMode = 'calc'; root.renderTOC(); root.renderSheet(); return true;
    } finally { transferring = false; if (mounted()) { appMode = mode; root.renderTOC(); } }
  }
  function openAdmin(nextOptions) {
    if (mounted()) return root.FeasibilityFieldsUI.mount(host, {...nextOptions, onClose: close});
    const main = document.querySelector('.main'), edit = document.getElementById('editBox');
    const previousUrl = new URL(location.href); if (previousUrl.hash === '#fieldDatabase') previousUrl.hash = '';
    adminReturn = {
      id: document.querySelector('.side .nav-item.active')?.id || 'btnRefresh', url: previousUrl.href,
      headings: [...main.querySelectorAll(':scope > h1, :scope > .sub')].map(node => ({node, display:node.style.display}))
    };
    adminReturn.headings.forEach(item => { item.node.style.display = 'none'; });
    main.classList.add('field-database-main');
    document.getElementById('listBox').style.display = 'none'; edit.style.display = 'block';
    edit.replaceChildren(); host = document.createElement('div'); host.id = 'fieldDatabaseRoot'; edit.append(host);
    document.querySelectorAll('.side .nav-item').forEach(node => node.classList.toggle('active', node.id === 'btnFieldDatabase'));
    history.replaceState(null, '', location.pathname + location.search + '#fieldDatabase');
    options = nextOptions;
    return root.FeasibilityFieldsUI.mount(host, {...options, onClose: close});
  }
  function open(nextOptions = {}) {
    if (!root.FeasibilityFieldsUI?.mount) return root.alert('项目数据库组件尚未加载，请刷新后重试。');
    if (adminPage()) return openAdmin(nextOptions);
    // Capture before changing the page, so a loading/switched study does not destroy the current view.
    if (root.ResearchUI?.active()) {
      try { root.ResearchUI.capture('export'); }
      catch (_) { root.alert('研究正在载入或切换，请稍后重新打开项目数据库。'); return false; }
    }
    if (appMode === mode && mounted()) return root.FeasibilityFieldsUI.mount(host, {...nextOptions, onClose: close});
    returnMode = appMode;
    options = nextOptions;
    appMode = mode; root.renderTOC(); root.renderSheet();
    return true;
  }
  function close() {
    if (!canLeave()) return false;
    if (adminPage()) {
      const previous = adminReturn?.id;
      leave();
      const target = document.getElementById(previous === 'btnFieldDatabase' ? 'btnRefresh' : previous || 'btnRefresh');
      target?.click();
      return true;
    }
    const previous = returnMode === undefined ? (root.ResearchUI?.active() ? 'aireport' : null) : returnMode;
    dispose(); returnMode = undefined;
    appMode = previous === mode ? 'aireport' : previous;
    root.renderTOC(); root.renderSheet();
    return true;
  }
  // Protect actions whose handlers mutate identity before renderSheet can run its fallback guard.
  // Opening/closing the project panel or browsing its records does not leave this editor.
  document.addEventListener('click', event => {
    if (!mounted() || !(event.target instanceof Element)) return;
    const navigation = event.target.closest('#ubLogout,#ubNew,#pmNew,[data-pm-create],[data-pm-open],[data-pm-ai],[data-pm-research],[data-pm-legacy],[data-pm-study-action],#draftRestore,#projPanel [data-open]');
    if (!navigation || host.contains(navigation)) return;
    const allowed = navigation.id === 'ubLogout' ? leave() : canLeave();
    if (!allowed) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  root.FeasibilityFieldsNavigation = Object.freeze({open,close,mountPage,canLeave,leave,beforeRender,transferToCalculation});
})(window);
