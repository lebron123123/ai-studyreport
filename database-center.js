/* Read-only project ledger and indicator queries. Project authorization belongs to the API. */
(function databaseCenter(root) {
  'use strict';

  const sections = {overview:'数据总览', ledger:'项目台账', stats:'指标统计', fields:'字段与来源', business:'业务数据维护'};
  const dimensions = {district:'行政区', street:'街道', type:'项目类型', stage:'项目阶段'};
  const indicators = {units:'套数（套）', rooms:'间数（间）', lettableArea:'可出租面积（㎡）'};
  const types = {rent:'出租类', sale:'出售类', gaibao:'中资产（非居改保等）'};
  const statuses = {confirmed:'已确认', draft:'待确认', not_applicable:'不适用', missing:'缺失'};
  const limit = 20;
  const digits = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:6});
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => (
    {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]
  ));
  const number = value => typeof value === 'number' && Number.isFinite(value) ? digits.format(value) : '—';
  const text = value => escape(value || '—');
  const action = (label, key, value = '', style = '') =>
    `<button type="button" class="${style}" data-dc-action="${key}" data-value="${escape(value)}">${escape(label)}</button>`;
  const table = (headers, rows, label) => rows.length
    ? `<div class="dc-scroll"><table aria-label="${escape(label)}"><thead><tr>${headers.map(item=>`<th scope="col">${escape(item)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    : '<p class="dc-empty">没有符合条件的记录。</p>';

  function mount(host, options = {}) {
    if (!host || typeof options.request !== 'function') throw new Error('数据库中心需要页面容器和查询接口');
    const accountId = String(options.accountId ?? '');
    const storageKey = 'data-center-query-v1:' + accountId;
    const fresh = () => ({filters:{}, groupBy:'district', offset:0, submitted:false});
    const saved = {ledger:fresh(), stats:fresh(), fields:fresh(), business:fresh()};
    let view = 'overview', facets = {}, drill = null, detail = null;
    try {
      const previous = accountId ? JSON.parse(root.sessionStorage.getItem(storageKey)) : null;
      if (previous) {
        if (Object.hasOwn(sections,previous.view)) view = previous.view;
        for (const key of Object.keys(saved)) {
          const prior = previous[key];
          if (!prior || typeof prior.filters !== 'object' || !prior.filters) continue;
          for (const name of ['search', ...Object.keys(dimensions)]) {
            if (typeof prior.filters[name] === 'string') saved[key].filters[name] = prior.filters[name].slice(0,160);
          }
          if (Object.hasOwn(dimensions,prior.groupBy) || prior.groupBy === 'all') saved[key].groupBy = prior.groupBy;
          if (Number.isSafeInteger(prior.offset) && prior.offset >= 0) saved[key].offset = prior.offset;
          saved[key].submitted = prior.submitted === true;
          if (key === 'ledger' && prior.excludeTest === true) saved.ledger.excludeTest = true;
        }
        if (!options.initialView || options.initialView === view) {
          if (view === 'stats' && typeof previous.groupKey === 'string' && previous.groupKey.length <= 200) {
            const by = saved.stats.groupBy, key = previous.groupKey;
            const offset = Number.isSafeInteger(previous.groupOffset) && previous.groupOffset >= 0 ? previous.groupOffset : 0;
            drill = {key,title:by==='all'?'全部':names(by,key),filters:by==='all'?{}:{[by]:key},offset};
          }
          if (typeof previous.projectId === 'string' && previous.projectId.length <= 300) detail = previous.projectId || null;
        }
      }
    } catch { /* Session storage is optional. */ }
    if (Object.hasOwn(sections,options.initialView)) view = options.initialView;
    if (view === 'overview' || view === 'fields' || view === 'business') { detail = null; drill = null; }
    const shell = document.createElement('section');
    shell.className = 'database-center';
    shell.setAttribute('aria-label','数据库中心');
    shell.innerHTML = `<header class="dc-heading"><div><h2>数据库中心</h2><p hidden data-dc-store class="dc-note">项目和已采用的指标保存在服务端 PostgreSQL 数据库。本页在浏览器中只记住筛选条件和当前位置。</p></div>${options.onHome ? action('返回工作台','home') : ''}</header>
      <div class="dc-grid"><nav class="dc-nav" aria-label="数据分类">${Object.entries(sections).map(([key,title])=>action(title,'tab',key)).join('')}</nav>
      <div class="dc-main"><div class="dc-panel-head"></div><div data-dc-form></div><div data-dc-status class="dc-status" role="status" aria-live="polite"></div><div data-dc-body></div></div></div>`;
    host.append(shell);
    root.WorkspaceNavigation?.mountDatabase(shell);
    const el = selector => shell.querySelector(selector);
    const body = el('[data-dc-body]'), status = el('[data-dc-status]');
    const storeNote=el('[data-dc-store]'), projectStoreText=storeNote.textContent;
    let destroyed = false, active = null, response = null, creating = false;
    let lastOp = null, editor = null, catalog = null, lastSaveMessage = '';
    const unchanged = () => !options.getAccountId || String(options.getAccountId() ?? '') === accountId;
    function valid() {
      if (destroyed || !shell.isConnected) return false;
      if (unchanged()) return true;
      destroy();
      return false;
    }
    function persist() {
      if (!accountId || !unchanged()) return;
      try {
        root.sessionStorage.setItem(storageKey,JSON.stringify({view,...saved,groupKey:drill?.key,groupOffset:drill?.offset,projectId:detail}));
      } catch { /* Quota does not affect reads. */ }
    }
    function cancel() {
      if (active) active.abort();
      active = null;
    }
    function destroy() {
      cancel();
      destroyed = true;
      editor?.destroy(); editor = null;
      catalog?.destroy(); catalog = null;
      response = null;
      shell.remove();
    }
    function canLeave() { return (!editor || editor.canLeave()) && (!catalog?.canLeave || catalog.canLeave()); }
    function notify(message, error = false) {
      status.textContent = message;
      status.toggleAttribute('data-error',error);
    }
    function names(key,value) {
      if (value === '__unknown__') return '未填写';
      return key === 'type' ? types[value] || value : value;
    }
    function syncOptions() {
      for (const key of Object.keys(dimensions)) {
        const list = el(`[data-dc-options="${key}"]`);
        if (!list) continue;
        list.replaceChildren();
        for (const entry of facets[key] || []) {
          const option = document.createElement('option');
          option.value = names(key,entry);
          list.append(option);
        }
      }
    }
    function displayForm() {
      const current = saved[view];
      const list = Object.entries(dimensions).map(([key,label]) => `<label>${label}<input list="dc-choices-${key}" name="${key}" value="${escape(names(key,current.filters[key]))}" maxlength="160" placeholder="全部"></label>
        <datalist id="dc-choices-${key}" data-dc-options="${key}"></datalist>`).join('');
      const groupOptions = Object.entries({...dimensions,all:'不分组'}).map(([key,label]) =>
        `<option value="${key}" ${key === current.groupBy ? 'selected' : ''}>${label}</option>`).join('');
      el('[data-dc-form]').innerHTML = `<form><label>项目名称<input type="search" class="dc-keyword" name="search" maxlength="160" value="${escape(current.filters.search)}" placeholder="输入名称或关键词"></label>${list}
        ${view === 'stats' ? `<label>分组方式<select name="groupBy">${groupOptions}</select></label>` : ''}
        <div class="dc-actions"><button class="dc-primary" type="submit">${view === 'stats' ? '统计' : '查询'}</button>${action('重置','reset')}</div></form>`;
      syncOptions();
    }
    function setTitle(label, control = '') {
      el('.dc-panel-head').innerHTML = `<h3 tabindex="-1">${escape(label)}</h3>${control}`;
    }
    function renderPage() {
      for (const button of shell.querySelectorAll('[data-dc-action="tab"]')) {
        if (button.dataset.value === view) button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
      }
      body.replaceChildren();
      if (detail || drill) {
        el('[data-dc-form]').replaceChildren();
        if (detail) setTitle('房源与字段来源',action(drill ? '返回组内项目' : '返回'+sections[view],'back'));
        else setTitle(drill.title+' · 项目明细',action('返回指标统计','back'));
      } else {
        setTitle(sections[view],view==='overview' ? action('刷新数据','retry') : '');
        if (view==='overview' || view==='fields' || view==='business') el('[data-dc-form]').replaceChildren();
        else displayForm();
      }
    }
    function metricCell(metrics, key) {
      const coverage = metrics?.coverage?.[key];
      return `<td class="dc-num">${number(metrics?.[key])}${coverage === 'partial' ? '（部分）' : ''}</td>`;
    }
    function missing(metrics) {
      return Object.keys(indicators).map(key=>number(metrics?.missingProjects?.[key])).join(' / ');
    }
    function ledger(items) {
      return table(['项目名称','行政区 / 街道','项目类型','阶段',...Object.values(indicators),'字段与来源'], items.map(p =>
        `<tr><td class="dc-text">${options.onOpenProject ? action(p.name || '未命名项目','project',p.projectId,'dc-link') : text(p.name)}</td>
        <td>${text(p.district)} / ${text(p.street)}</td><td>${text(names('type',p.type))}</td><td>${text(p.stage)}</td>
        ${Object.keys(indicators).map(key=>metricCell(p.metrics,key)).join('')}<td>${action('查看来源','detail',p.projectId,'dc-link')}</td></tr>`), '项目台账');
    }
    function statistics(result) {
      function row(label,metrics,idx) {
        return `<tr ${idx === null ? 'class="dc-total"' : ''}><td>${idx === null ? escape(label) : action(label,'group',idx,'dc-link')}</td><td class="dc-num">${number(metrics?.projects)}</td>
          ${Object.keys(indicators).map(key=>metricCell(metrics,key)).join('')}<td class="dc-num">${missing(metrics)}</td><td class="dc-num">${number(metrics?.pendingUnitRows)}</td></tr>`;
      }
      const key = saved.stats.groupBy;
      const items = result.items.map((item,index)=>row(names(key,item.label),item.metrics,index));
      if (items.length) items.push(row('全部匹配项目（去重）',result.totals,null));
      return table([dimensions[key] || '范围','项目数',...Object.values(indicators),'完全缺数的项目（套 / 间 / 面积）','单位待确认（条）'],items,'指标统计结果') +
        '<p class="dc-note">按已采用的确认值统计。横线表示缺少数据，部分表示仅合计了已确认的记录。点击分组名称可核对项目、房源和来源。</p>';
    }
    function pagination(result,offset) {
      if (!offset && result.nextOffset == null) return '';
      return `<div class="dc-pager">${offset ? action('上一页','page',Math.max(0,offset-limit)) : ''}
        <span>第 ${Math.floor(offset/limit)+1} 页</span>${result.nextOffset == null ? '' : action('下一页','page',result.nextOffset)}</div>`;
    }
    function provenance(row) {
      const ref = row.materialRef;
      if (!ref || typeof ref !== 'object') return text(row.source);
      return [row.source,ref.label || ref.fileName || ref.name || ref.materialName,ref.locator || ref.location || ref.page].filter(Boolean).map(escape).join(' · ') || '—';
    }
    function renderDetail(result) {
      const project = result.project;
      const rows = result.rows.filter(row=>row.matchesFilter !== false);
      const layouts = new Map(rows.filter(row=>row.fieldCode==='T005.unit_type' && row.status==='confirmed').map(row=>[row.rowKey,row.value]));
      function record(row) {
        const asset = row.assetName || row.assetRowKey;
        if (!row.fieldCode?.startsWith('T005.')) return text(asset || row.rowKey);
        return escape((asset || '未归集房源')+' / '+(layouts.get(row.rowKey) || row.rowKey));
      }
      function label(row) {
        if (row.fieldCode!=='T005.planned_units') return text(row.label || row.fieldCode);
        return row.pendingUnit ? '改造后数量' : row.unit==='间' ? '改造后间数' : text(row.label);
      }
      function use(row) {
        if (row.pendingUnit) return '<strong class="dc-attention">单位待确认</strong>';
        if (row.included) return '已计入';
        return row.fieldCode==='T005.planned_units' || row.fieldCode==='T005.lettable_area' ? '未计入' : '说明字段';
      }
      const details = rows.map(row=>`<tr>
        <td class="dc-text">${record(row)}</td>
        <td>${text(row.district)} / ${text(row.street)}</td><td title="${escape(row.fieldCode)}">${label(row)}</td>
        <td class="dc-num">${row.value == null || row.value === '' ? '—' : text(String(row.value))}${row.unit && !row.pendingUnit && row.value != null ? ' '+escape(row.unit==='m2'?'㎡':row.unit) : ''}</td>
        <td>${text(statuses[row.status] || row.status)}</td><td>${use(row)}</td>
        <td class="dc-text">${provenance(row)}</td><td>${number(row.version)}</td></tr>`);
      const headings = ['房源 / 记录','行政区 / 街道','指标或字段','字段值','状态','统计采用','资料来源','字段版本'];
      const links = result.links || [];
      const researchTable = links.length && options.onOpenFields
        ? '<h4 class="dc-section-title">关联可研</h4>'+table(['研究名称','轮次','字段版本','字段管理'],links.map((link,index)=>
          `<tr><td class="dc-text">${text(link.title)}</td><td>第 ${number(link.ordinal)} 轮</td><td>${link.fieldVersion ? number(link.fieldVersion) : '待录入'}</td><td>${action('查看研究字段','linked-fields',index,'dc-link')}</td></tr>`),'关联可研轮次')
        : '';
      body.innerHTML = `<section><div class="dc-panel-head"><h4>${text(project.name)}</h4>${options.onOpenProject ? action('打开投资项目','project',project.projectId) : ''}</div>
        <p class="dc-note">${project.adoption ? '当前统计采用的字段版本 '+number(project.adoption.fieldVersion) : '该项目尚未采用研究轮次。'}</p>
        <div class="dc-actions">${project.adoption && options.onOpenFields ? action('打开已采用研究的字段','study-fields') : ''}
        ${result.canAdopt && options.onCreateResearch ? action('新建关联可研','create-research') : ''}</div>
        ${table(headings,details,'房源与来源明细')}${researchTable}<div data-adoption></div></section>`;
      editor = root.DatabaseCenterAdoption?.mount(el('[data-adoption]'), {
        detail:result, request:options.request, alive:valid, onReload:openView,
        onSaved() { lastSaveMessage='采用版本已保存。'; openView(); }
      }) || null;
    }
    async function load() {
      if (!valid()) return;
      const current = saved[view];
      const filters = {...current?.filters,...drill?.filters};
      const offset = drill ? drill.offset : current?.offset;
      const payload = view==='overview' ? {action:'overview'}
        : detail ? {action:'detail',projectId:detail,filters}
        : {action:view==='stats'&&!drill?'stats':'ledger',filters,groupBy:current.groupBy,offset,limit,
          ...(view==='ledger' && current.excludeTest ? {excludeTest:true} : {})};
      const key = JSON.stringify(payload);
      if (active && lastOp === key) return;
      cancel();
      const controller = new AbortController();
      active = controller; lastOp = key; response = null;
      body.replaceChildren();
      body.setAttribute('aria-busy','true');
      notify('正在读取…');
      try {
        const result = await options.request(payload,{signal:controller.signal});
        if (!valid() || active !== controller) return;
        if (!result || result.ok === false) throw Error(result?.error || '数据库查询失败，请重试。');
        if (view==='overview') {
          const overview = root.DatabaseCenterOverview;
          if (!overview) throw Error('数据总览未能加载，请刷新页面。');
          const legacyTrend = result.rentalTrend === undefined && result.sharedRentalCount > 0;
          const rentalTrend = result.rentalTrend === undefined && !legacyTrend
            ? {months:[],days:[],undatedCount:0} : result.rentalTrend;
          body.innerHTML = overview.render({...result,rentalTrend});
          response = result;
          overview.bindInteractions(body);
          body.removeAttribute('aria-busy');
          notify('本次读取 '+new Intl.DateTimeFormat('zh-CN',{timeStyle:'medium'}).format(new Date()));
          if (legacyTrend) {
            const trend = await overview.readLegacyRentalTrend(result.sharedRentalCount,options.request,controller.signal).catch(() => null);
            if (valid() && active === controller) overview.updateTrend(body,trend);
          }
        } else if (detail) {
          if (!result.project || !Array.isArray(result.rows) || result.project.projectId !== detail) throw Error('项目来源返回异常，请重新读取。');
          response = result; renderDetail(result);
          notify(lastSaveMessage + '已读取项目来源。'); lastSaveMessage='';
        } else {
          if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0) throw Error('数据返回格式异常，请重新读取。');
          if (result.facets) { facets = result.facets; syncOptions(); }
          response = result;
          let markup;
          if (view==='stats' && !drill) markup = statistics(result);
          else markup = ledger(result.items);
          body.innerHTML = markup + pagination(result,offset);
          const isStats = view === 'stats' && !drill;
          notify(`共 ${number(result.total)} ${isStats ? '组' : '个项目'}${payload.excludeTest ? ' · 已排除系统测试项目' : ''}`);
        }
        if (view!=='overview') storeNote.hidden=false;
      } catch (error) {
        if (!valid() || active !== controller) return;
        body.innerHTML = action('重新读取','retry');
        notify(error instanceof TypeError ? '数据库连接失败，请检查服务后重试。' : error.message || '读取失败，请重试。',true);
      } finally {
        if (active === controller) { active = null; body.removeAttribute('aria-busy'); }
      }
    }
    function openView(initialFieldView,initialFieldCode,initialRecordFilters) {
      editor?.destroy(); editor = null;
      catalog?.destroy(); catalog = null;
      cancel(); response = null;
      body.removeAttribute('aria-busy');
      renderPage();
      storeNote.textContent=projectStoreText;
      storeNote.hidden=true;
      if (view==='business') {
        notify('');
        if (!root.DatabaseCenterBusiness?.mount) { notify('业务数据维护页面未加载，请刷新后再进入。',true); return; }
        catalog=root.DatabaseCenterBusiness.mount(body,{request:options.request,accountId,valid,
          onFieldRecords(fieldCode) { if(!canLeave()) return; view='fields';persist();openView('records',fieldCode); }
        });
        storeNote.textContent='业务调查与修改历史保存在服务端 PostgreSQL 数据库。';storeNote.hidden=false;
      } else if (view==='fields') {
        notify('');
        catalog = root.DatabaseCenterFields.mount(body,{request:options.request,accountId,valid,initialFieldView,initialFieldCode,initialRecordFilters,onOpenFields:options.onOpenFields,
          onReady() {
            storeNote.textContent='项目取值、调查记录和联网检索来源保存在服务端 PostgreSQL 数据库。';
            storeNote.hidden=false;
          }
        });
      } else if (view==='stats' && !saved.stats.submitted && !drill && !detail) {
        notify('请选择条件后点击“统计”。');
      } else void load();
    }
    function openOverview() {
      if (!valid() || !canLeave() || view==='overview') return;
      view='overview'; drill=null; detail=null; persist(); openView();
    }
    function followOverview(key,value) {
      if (!response || view!=='overview') return;
      if (key==='projects' || key==='district') {
        view='ledger';
        saved.ledger={...fresh(),excludeTest:true,filters:key==='district' ? {district:value} : {}};
        persist(); openView(); return;
      }
      let filters = {};
      if (key==='category') filters={categoryId:value};
      if (key==='web') filters={fieldCode:'saved.web',scopeKind:'evidence'};
      if (key==='shared-rent') {
        filters={fieldCode:'T012.monthly_unit',scopeKind:'evidence',sharedRentalOnly:true};
        if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)) {
          const [year,month]=value.split('-').map(Number);
          const lastDay=new Date(Date.UTC(year,month,0)).getUTCDate();
          filters.dateFrom=value+'-01';
          filters.dateTo=`${value}-${lastDay}`;
        } else if (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
          filters.dateFrom=filters.dateTo=value;
        }
      }
      if (key==='business') {
        const [id,period]=JSON.parse(value);
        const group=response.business.find(item=>item.id===id);
        if (!group) return;
        filters={fieldCode:group.fieldCode,scopeKind:'project',managedOnly:true};
        if (period==='undated') filters.datesUnknown=true;
        else if (period) { filters.dateFrom=period+'-01-01'; filters.dateTo=period+'-12-31'; }
      }
      view='fields'; persist();
      if (key==='catalog') openView('catalog');
      else openView('records','',filters);
    }
    shell.addEventListener('submit',event=>{
      if (view==='overview' || view==='fields' || view==='business') return;
      event.preventDefault();
      if (!valid()) return;
      const data = new FormData(event.target);
      const filters = {};
      for (const name of ['search',...Object.keys(dimensions)]) {
        const raw = String(data.get(name) || '').trim();
        if (raw) filters[name] = (facets[name] || []).find(v=>names(name,v) === raw) || raw;
      }
      saved[view].filters = filters;
      if (view==='stats') saved.stats.groupBy = data.get('groupBy');
      saved[view].offset = 0; saved[view].submitted = true; persist();
      void load();
    });
    shell.addEventListener('click',event=>{
      if (!valid()) return;
      const button = event.target.closest('[data-dc-action]');
      if (!button || !shell.contains(button)) return;
      const {dcAction:key,value} = button.dataset;
      if (key==='tab' && value===view && !detail && !drill) return;
      if (!canLeave()) return;
      if (key.startsWith('overview-')) {
        followOverview(key.slice(9),value);
        el('.dc-panel-head h3').focus();
        return;
      }
      if (key==='tab') { view=value; drill=null; detail=null; persist(); openView(); }
      if (key==='reset') { saved[view]=fresh(); persist(); openView(); }
      if (key==='home') options.onHome?.();
      if (key==='fields') options.onOpenFields?.();
      if (key==='study-fields' && response?.project?.adoption) {
        const {researchId,runId} = response.project.adoption;
        options.onOpenFields?.({researchId,runId});
      }
      if (key==='linked-fields') {
        const link = response?.links?.[Number(value)];
        if (link) options.onOpenFields?.({researchId:link.researchId,runId:link.runId});
      }
      if (key==='create-research' && response?.canAdopt && !creating) {
        const target = detail;
        creating = true; button.disabled = true;
        Promise.resolve().then(()=>options.onCreateResearch?.(target)).catch(error=>{
          if (valid() && detail===target) notify(error.message || '关联可研创建失败，请重试。',true);
        }).finally(()=>{
          creating = false;
          if (valid() && detail===target) button.disabled = false;
        });
      }
      if (key==='project') options.onOpenProject?.(value);
      if (key==='retry') void load();
      if (key==='page') {
        if (drill) drill.offset = Number(value); else saved[view].offset = Number(value);
        persist(); void load();
      }
      if (key==='group') {
        const item = response?.items[Number(value)];
        if (!item) return;
        const by = saved.stats.groupBy;
        drill = {key:item.key,title:names(by,item.label),filters:by==='all'?{}:{[by]:item.key},offset:0}; persist(); openView();
      }
      if (key==='detail') { detail=value; persist(); openView(); }
      if (key==='back') { if (detail) detail=null; else drill=null; persist(); openView(); }
    });
    openView(options.initialFieldView);
    return {destroy,canLeave,openOverview};
  }

  root.DatabaseCenter = Object.freeze({mount});
})(window);
