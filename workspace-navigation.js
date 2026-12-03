/* Only layout preferences belong here. Project selection and data access stay with the modules. */
(function (root) {
  'use strict';
  const narrow = root.matchMedia('(max-width: 900px)');
  const prefs = new Map();
  const names = {home:'工作台导航', database:'数据分类'};
  const tabIcons = {overview:'◫', ledger:'▤', stats:'▥', fields:'▦'};
  function read(key, fallback) {
    if (prefs.has(key)) return prefs.get(key);
    try {
      const value = root.localStorage.getItem('workspace-navigation:v1:' + key);
      if (value !== null) return value === 'true';
    } catch { /* Optional on restricted devices. */ }
    return fallback;
  }
  function store(key, value) {
    prefs.set(key, value);
    try { root.localStorage.setItem('workspace-navigation:v1:' + key, String(value)); } catch { /* In-memory state still works. */ }
  }
  function railKey(rail) { return rail.dataset.workspaceRail + (narrow.matches ? ':narrow' : ':wide'); }
  function update(rail) {
    const collapsed = read(railKey(rail), narrow.matches);
    rail.dataset.collapsed = String(collapsed);
    const button = rail.querySelector('[data-rail-toggle]');
    const label = (collapsed ? '展开' : '收起') + names[rail.dataset.workspaceRail];
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-expanded', String(!collapsed));
  }
  function attach(rail, scope) {
    rail.dataset.workspaceRail = scope;
    const toggle = rail.querySelector('[data-rail-toggle]');
    toggle.onclick = () => {
      store(railKey(rail), rail.dataset.collapsed !== 'true');
      update(rail);
    };
    update(rail);
  }
  function mountHome(list) {
    const rail = list.closest('.toc');
    if (!rail?.querySelector('[data-rail-toggle]')) return;
    attach(rail, 'home');
    for (const group of list.querySelectorAll('[data-nav-group]')) {
      const button = group.querySelector('.toc-group-label');
      const key = 'group:' + group.dataset.navGroup;
      button.setAttribute('aria-expanded', String(read(key, true)));
      button.onclick = () => {
        const expanded = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(expanded));
        store(key, expanded);
      };
    }
  }
  function mountDatabase(shell) {
    const nav = shell.querySelector('.dc-nav');
    if (!nav || nav.querySelector('[data-rail-toggle]')) return;
    const tabs = document.createElement('div');
    tabs.className = 'dc-nav-links';
    tabs.id = 'dc-navigation-links';
    for (const button of nav.querySelectorAll('[data-dc-action="tab"]')) {
      const name = button.textContent;
      button.title = name;
      button.setAttribute('aria-label', name);
      const icon = document.createElement('span');
      icon.className = 'dc-nav-icon';
      icon.setAttribute('aria-hidden','true');
      icon.textContent = tabIcons[button.dataset.value] || '•';
      const label = document.createElement('span');
      label.className = 'dc-nav-label';
      label.textContent = name;
      button.replaceChildren(icon,label);
      tabs.append(button);
    }
    nav.innerHTML = '<div class="workspace-rail-head"><strong>数据分类</strong><button type="button" data-rail-toggle aria-controls="dc-navigation-links"></button></div>';
    nav.append(tabs);
    attach(nav, 'database');
  }
  narrow.addEventListener('change', () => document.querySelectorAll('[data-workspace-rail]').forEach(update));
  root.WorkspaceNavigation = {mountHome, mountDatabase};
})(window);
