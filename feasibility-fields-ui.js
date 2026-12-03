/* Database editor for one research round. The API remains authoritative for edit and export permissions. */
(function (root) {
  'use strict';
  const endpoint = '/api/feasibilityfields';
  const rentCode = 'T015.proposed_rent';
  const quoteCodes = ['sample_ref', 'observed_date', 'price_kind', 'monthly_unit', 'room_type', 'area_basis', 'discount_note'].map(s => 'T012.' + s);
  const statusText = {draft: '待确认', confirmed: '已确认', not_applicable: '不适用'};
  const columns = {
    schema: {schemaName:'数据库模式',tableName:'实际表名',columnName:'实际列名',dataType:'列类型',nullable:'允许空值'},
    mapping: {code:'字段码',label:'字段名',unit:'单位',tableName:'实际表名',columnName:'实际列名',storageStatus:'存储状态',candidatePath:'候选路径（方案）',candidateStatus:'候选位置实查情况',consumerStatus:'取用状态',gap:'待接通事项'}
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const option = (value, text, selected) => '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(text) + '</option>';
  const key = (code, row) => code + '|' + row;
  const present = value => value !== null && value !== undefined && value !== '';
  let instance;

  function open(options = {}) {
    return root.FeasibilityFieldsNavigation?.open ? root.FeasibilityFieldsNavigation.open(options) : mount(document.body, options);
  }
  function canLeave() { return instance ? instance.canLeave() : true; }
  function dispose() { instance?.dispose(); }

  async function api(query, payload) {
    const response = await fetch(endpoint + (query ? '?' + new URLSearchParams(query) : ''), {
      method: payload ? 'POST' : 'GET', headers: {'Content-Type':'application/json', ...authHeaders()},
      ...(payload && {body: JSON.stringify(payload)}), signal: AbortSignal.timeout(30000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || '数据库读取或保存失败，请检查本机服务后重试');
    return result;
  }

  async function mount(host, options = {}) {
    if (!host?.append) throw new TypeError('项目数据库需要有效的页面容器');
    if (instance?.host === host && instance.alive()) {
      await instance.ready;
      instance.update(options);
      instance.node.focus({preventScroll:true});
      return true;
    }
    if (instance && !instance.canLeave()) return false;
    instance?.dispose();
    let {candidate = null} = options;
    const ui = root.ResearchUI;
    let token = null;
    if (ui?.active()) {
      try { token = ui.capture('export'); }
      catch { root.alert('研究正在载入或切换，请稍后重新打开项目数据库。'); return; }
    }
    const scope = token ? {researchId: token.researchId, runId: token.runId} : null;
    if (candidate && (!token || candidate.userId !== token.userId || candidate.researchId !== token.researchId || candidate.runId !== token.runId || candidate.epoch !== token.epoch)) {
      root.alert('项目轮次已变化，请重新核对材料。');return;
    }
    const d = document.createElement('section');
    d.className = 'ffdb'; d.tabIndex = -1; d.setAttribute('aria-labelledby', 'ffdb-title');
    d.innerHTML = '<header><div><small>AI可研 / 数据与材料</small><h2 id="ffdb-title">项目数据库</h2><p data-summary></p></div><button type="button" data-close aria-label="返回上一页">返回上一页</button></header>'
      + '<div data-status aria-live="polite" role="status"></div><div data-candidate-pick></div><div data-controls></div><div data-body></div><footer></footer>';
    host.append(d);
    const el = selector => d.querySelector(selector);
    let catalog, result, mode = 'fields', category = '', group = '', entity = '', row = '*', filter = 'all', query = '', section = '', fieldPage = 1;
    let busy = false, pendingRequest, requestNumber = 0, businessPicker;
    let rentDraft = null, disposed = false, storedCells = new Map(), draftRevision = 0, discardApproval = -1;
    const edits = new Map();
    const extraRows = new Map(), defaultRows = new Map();
    const dirty = () => edits.size > 0 || !!rentDraft;
    const alive = () => !disposed && d.isConnected && (!token || ui.accepts(token));
    const stale = () => { if (!alive()) throw new Error('研究轮次或登录身份已变化，请重新打开项目数据库'); };
    const status = (message, error = false) => {
      el('[data-status]').textContent = message;
      el('[data-status]').classList.toggle('ffdb-error', error);
    };
    function askDiscard() {
      if (!dirty() || discardApproval===draftRevision) return true;
      if (!root.confirm('还有未保存的输入。确定放弃这些输入吗？')) return false;
      discardApproval=draftRevision;return true;
    }
    function leave() {
      if (busy) { status('正在读取或保存，请完成后再离开。', true); return false; }
      if (!askDiscard()) return false;
      return true;
    }
    function close() {
      if (options.onClose) return options.onClose();
      if (root.FeasibilityFieldsNavigation?.close) return root.FeasibilityFieldsNavigation.close();
      if (leave()) cleanup();
    }
    function cleanup() {
      disposed = true; requestNumber++;
      businessPicker?.dispose();
      resetDraft();
      root.removeEventListener('beforeunload', beforeUnload);
      d.remove(); if (instance?.node === d) instance = null;
    }
    function beforeUnload(event) {
      if (dirty() || busy) { event.preventDefault(); event.returnValue = ''; }
    }
    root.addEventListener('beforeunload', beforeUnload);
    el('[data-close]').onclick = close;
    function locked(on) { busy = on; d.toggleAttribute('data-busy', on); for (const area of ['[data-controls]', '[data-body]', '[data-candidate-pick]', 'footer']) el(area).inert = on; }
    const fieldByCode = code => catalog.fields.find(f => f.code === code);
    function snapshot(code, rowKey) {
      return edits.get(key(code,rowKey)) || storedCells.get(key(code,rowKey)) || {code, rowKey, status:'draft', value:null, source:'', reason:''};
    }
    function fieldRows(id) {
      return [...new Set([...(result?.values || []), ...edits.values()].filter(v => v.code.split('.')[0] === id).map(v => v.rowKey).concat([...(extraRows.get(id) || [])]))];
    }
    function rowLabel(id, rowKey, index) {
      const records = catalog.fields.filter(f=>f.entityId===id).map(f=>snapshot(f.code,rowKey));
      const label = id === 'T012' ? snapshot('T012.sample_ref', rowKey).value : records.find(v => fieldByCode(v.code)?.kind === 'text' && present(v.value))?.value;
      return (rowKey === 'project' ? '项目级' : '第 ' + (index + 1) + ' 条') + (label ? ' · ' + String(label).slice(0, 40) : '');
    }
    function touchDraft() { draftRevision++; discardApproval=-1; pendingRequest=null; }
    function resetDraft() { edits.clear(); extraRows.clear(); rentDraft = null; touchDraft(); }
    function defaultRow(id) {
      if (!defaultRows.has(id)) defaultRows.set(id,id==='T012'?crypto.randomUUID():'project');
      return defaultRows.get(id);
    }
    function chooseCandidate(value) {
      const f=fieldByCode(value.code);
      if (!f) throw new Error('当前目录没有这个字段，请重新核对材料。');
      group=f.groupId; category=catalog.groups.find(g=>g.id===group).categoryId;
      entity=f.entityId; query=f.code; row='*'; fieldPage=1; mode='fields';
    }
    const current = instance = {host,node:d,alive,canLeave:leave,dispose:cleanup,ready:null,update(next) {
      options={...options,...next};
      if (!next.candidate) return;
      const c=next.candidate;
      if (!token || c.userId!==token.userId || c.researchId!==token.researchId || c.runId!==token.runId || c.epoch!==token.epoch || c.version!==result?.version) {
        status('候选与当前页面的数据版本或研究轮次不一致。请先保留输入，再重新读取逐节核对结果。',true); return;
      }
      candidate=c;chooseCandidate(c);render();
    }};

    async function load() {
      const generation = ++requestNumber;
      locked(true); status('正在读取数据库…');
      try {
        const args = scope ? {...scope, ...(catalog && {includeCatalog:'0'})} : {view:'catalog'};
        let data = await api(args); stale();
        if (generation !== requestNumber) return;
        if (!catalog) {
          catalog = data.catalog;
          if (candidate) chooseCandidate(candidate);
        }
        while(data.hasMore) {
          status('已读取 '+data.values.length+' 个数据项，继续读取本轮全部记录…');
          const next=await api({...args,page:String(data.page+1)});stale();
          if(next.version!==data.version || next.epoch!==data.epoch)throw new Error('读取期间数据已更新，请重新读取完整记录');
          data={...data,values:data.values.concat(next.values),page:next.page,hasMore:next.hasMore};
        }
        result = data;
        storedCells = new Map((data.values||[]).map(v=>[key(v.code,v.rowKey),v]));
        if (token && data.epoch !== token.epoch) throw new Error('研究轮次已更新，请刷新页面');
        if (candidate && data.version !== candidate.version) throw new Error('数据已更新，请返回并重新读取逐节核对结果。');
        status(scope ? '已读取数据库 · 版本 ' + data.version : '正在查看业务目录。项目数据请从对应可研研究轮次打开后保存。');
        render();
      } catch (error) {
        result = null; el('[data-candidate-pick]').replaceChildren(); el('[data-controls]').replaceChildren(); el('footer').replaceChildren();
        el('[data-body]').innerHTML = '<p>无法读取本次数据。输入不会提交。</p><button type="button" data-retry>重新读取</button>';
        el('[data-retry]').onclick = load; status(error.message, true);
      } finally { if (generation === requestNumber) locked(false); }
    }
    function inputType(field) { return {integer:'number', number:'number', date:'date', month:'month'}[field.kind] || 'text'; }
    function inputHtml(field, value, attr) {
      const type = inputType(field);
      return '<input type="' + type + '" ' + attr + (type === 'number' ? ' step="' + (field.kind === 'integer' ? '1' : 'any') + '"' : '') + ' value="' + esc(value) + '">';
    }
    function render() {
      businessPicker?.dispose();businessPicker=null;
      const total = catalog.fields.length, required = catalog.fields.filter(f => f.required).length;
      el('[data-summary]').textContent = '非居改保 · ' + catalog.categories.length + ' 类 / ' + catalog.groups.length + ' 组 / ' + total + ' 项 · ' + required + ' 项通用，' + (total - required) + ' 项按项目情况填写';
      el('[data-controls]').innerHTML = '<nav aria-label="管理视图"><button data-mode="fields" aria-pressed="' + (mode === 'fields') + '">业务字段</button>' + (scope ? '<button data-mode="rent" aria-pressed="' + (mode === 'rent') + '">竞品报价与项目租金</button>' : '') + (result.canExportSchema ? '<button data-mode="tech" aria-pressed="' + (mode === 'tech') + '">实际库表与对应情况</button>' : '') + '</nav>';
      el('[data-controls]').querySelectorAll('[data-mode]').forEach(b => b.onclick = () => navigate(() => { mode = b.dataset.mode; section=''; }));
      if(scope && result.canEdit && root.FeasibilityBusinessPicker) {
        const button=document.createElement('button');button.type='button';button.textContent='从调查库选取';button.dataset.mode='business';button.setAttribute('aria-pressed',String(mode==='business'));
        button.onclick=()=>navigate(()=>{mode='business';section='';});el('[data-controls] nav').append(button);
      }
      if(scope && typeof rlUsesFeasibilityRent==='function' && typeof chapters!=='undefined' && Array.isArray(chapters) && rlProjectType()==='gaibao' && rlBusinessScenario()==='housing_conversion') {
        const available=chapters.flatMap(c=>(c.sections||[]).filter(s=>rlUsesFeasibilityRent(c.name,s.t)).map(s=>c.name+' / '+s.t));
        if(available.length) {
          el('[data-controls]').insertAdjacentHTML('beforeend','<label>只看本节已接通的数据<select data-section>'+option('','选择可研小节',!section)+available.map(n=>option(n,n,n===section)).join('')+'</select></label>');
          el('[data-section]').onchange=e=>{const selected=e.target.value;navigate(()=>{section=selected;mode=selected?'rent':'fields';});};
        }
      }
      if (mode === 'fields') renderFields(); else if (mode === 'rent') renderRent(); else if(mode==='business') renderBusiness(); else renderTech();
      renderCandidate();
      el('footer').innerHTML = '<div><button data-export="catalog">下载业务字段目录</button>'
        + (result.canExportSchema ? '<button data-export="schema">下载实际库表头</button><button data-export="mapping">下载对应与缺口</button>' : '') + '</div>'
        + '<div><small data-dirty-count></small>' + (result.canEdit && mode!=='tech' ? '<button class="ffdb-primary" data-save>保存修改</button>' : !scope && ui?.list ? (root.FeasibilityFieldsNavigation?'<small>请在上方选择研究</small>':'<button data-research>打开研究列表</button>') : '<small>只读</small>')+'</div>';
      el('[data-save]')?.addEventListener('click', () => save(false));
      el('[data-research]')?.addEventListener('click', () => { if(leave()){cleanup();ui?.list();} });
      d.querySelectorAll('[data-export]').forEach(b => b.onclick = () => download(b.dataset.export));
      renderDirty();
    }
    function renderBusiness() {
      businessPicker=root.FeasibilityBusinessPicker.mount(el('[data-body]'),{scope,epoch:token.epoch,version:result.version,alive,onImport(records){
        stale();let added=0,kept=0;const changes=[];
        for(const record of records)for(const cell of record.fields||[]) {
          if(!fieldByCode(cell.code)||!cell.rowKey||!present(cell.value))continue;
          const id=key(cell.code,cell.rowKey);
          if(storedCells.has(id)||edits.has(id)||changes.some(x=>key(x.code,x.rowKey)===id)){kept++;continue;}
          changes.push({code:cell.code,rowKey:cell.rowKey,value:cell.value,source:cell.source,status:'draft',reason:''});
        }
        if(edits.size+changes.length>350)throw Error('一次最多保存 350 项指标，请先保存已有修改，再少选一些调查记录。');
        for(const cell of changes){edits.set(key(cell.code,cell.rowKey),cell);added++;}
        touchDraft();mode='fields';query='';filter='edited';fieldPage=1;render();
        status('已带入 '+added+' 项待确认指标；保留已有 '+kept+' 项。请核对本项目的适用性，再保存修改。');
      }});
    }
    function renderDirty() {
      if(el('[data-dirty-count]'))el('[data-dirty-count]').textContent=edits.size+' 项修改未保存'+(rentDraft?' · 项目租金尚待确认':'')+' · 切换分类保留输入';
      if(el('[data-save]'))el('[data-save]').textContent=edits.size?'保存修改（'+edits.size+' 项）':'保存修改';
    }
    function navigate(fn) {
      if (busy) return;
      fn();fieldPage=1;render();
    }
    function renderCandidate() {
      const box=el('[data-candidate-pick]');
      box.replaceChildren();
      if (!candidate || !result?.canEdit) return;
      const f=fieldByCode(candidate.code), rows=fieldRows(f.entityId);
      // A paragraph rarely identifies a database row uniquely. Require an explicit destination.
      const choices=[['','选择这条数据属于哪条记录'],['@new','新增独立记录（单处房源、户型或明细）']];
      if(f.entityId!=='T012' && !rows.includes('project'))choices.push(['project','项目级记录']);
      rows.forEach((r,i)=>choices.push([r,rowLabel(f.entityId,r,i)]));
      box.innerHTML='<div class="ffdb-note"><strong>核对材料中的'+esc(f.label)+'</strong><p>'+esc(candidate.value)+' '+esc(candidate.unit)+' · '+esc(candidate.source)+'</p>'
        +'<label>归属记录 <select data-destination>'+choices.map(([v,n])=>option(v,n,!v)).join('')+'</select></label> <button data-prefill>带入待确认草稿</button>'
        +'<p>多处房源、户型或竞品请分行。已有值保留，可在原记录中人工比较。</p></div>';
      box.querySelector('[data-prefill]').onclick=()=>{
        try {
          stale();const chosen=box.querySelector('[data-destination]').value;
          if(!chosen)return status('请先选择归属记录。',true);
          if(f.code===rentCode && chosen==='project'){
            const v=candidate;candidate=null;mode='rent';section='';
            rentDraft={value:v.value,source:v.source,uniform:false,quoteRows:[]};touchDraft();render();
            status('候选单价已带入。只有确认全项目统一单价，并核实竞品依据后，才能采用。');return;
          }
          const target=chosen==='@new'?crypto.randomUUID():chosen;
          const previous=snapshot(f.code,target);
          row=target;entity=f.entityId;group=f.groupId;category=catalog.groups.find(g=>g.id===group).categoryId;query=f.code;mode='fields';fieldPage=1;
          if (['T025.quantity','T025.unit_price'].includes(f.code)) {
            const unit=snapshot('T025.quantity_unit',target).value;
            const normalized=v=>String(v||'').normalize('NFKC').replace(/平方米|平米|m2/gi,'㎡').replace(/\s/g,'');
            const expected=f.code==='T025.unit_price'?'元/'+normalized(unit):normalized(unit);
            if(unit && normalized(candidate.unit)!==expected){
              renderFields();return status('候选的取数单位与当前费用行不同，请核对工程量单位或选择另一条明细。',true);
            }
          }
          if(present(previous.value)||previous.status==='not_applicable'){
            renderFields();return status('所选记录已有值，已定位原记录。请对照出处人工编辑，或选择另一条记录。',true);
          }
          if(edits.size>=350 && !edits.has(key(f.code,target)))return status('本次已修改 350 项，请先保存后再填写其他字段。',true);
          edits.set(key(f.code,target),{...previous,value:candidate.value,source:candidate.source,status:'draft'});
          touchDraft();candidate=null;render();status('候选值和出处已带入待确认草稿。核对归属及单位后，选择状态并保存。');
        }catch(error){status(error.message,true);}
      };
    }
    function renderTech() {
      const body=el('[data-body]');
      body.innerHTML='<p>选择要查看的清单。实际表头读取当前数据库中允许展示的业务表，导出包含完整清单。</p><div class="ffdb-toolbar"><button data-inspect="schema">读取实际表头</button><button data-inspect="mapping">读取对应与缺口</button></div><section data-preview></section>';
      body.querySelectorAll('[data-inspect]').forEach(b=>b.onclick=async()=>{
        try {
          locked(true);status('正在读取实际数据库…');
          const view=b.dataset.inspect, {rows}=await api({view});stale();
          const cols=columns[view], preview=el('[data-preview]');
          preview.innerHTML='<label>查找表名或字段<input type="search" data-find></label><p data-count></p><div class="ffdb-table"><table><thead><tr>'+Object.values(cols).map(n=>'<th>'+esc(n)+'</th>').join('')+'</tr></thead><tbody></tbody></table></div>';
          let previewPage=1;
          preview.insertAdjacentHTML('beforeend','<div class="ffdb-pagination"><button data-tech-prev>上一页</button><span data-tech-page></span><button data-tech-next>下一页</button></div>');
          const show=()=>{
            const needle=el('[data-find]').value.trim().toLowerCase(), filtered=rows.filter(r=>Object.keys(cols).some(k=>String(r[k]??'').toLowerCase().includes(needle)));
            const pages=Math.max(1,Math.ceil(filtered.length/100));previewPage=Math.min(previewPage,pages);
            el('[data-count]').textContent='共 '+rows.length+' 行，匹配 '+filtered.length+' 行。';
            preview.querySelector('tbody').innerHTML=filtered.slice((previewPage-1)*100,previewPage*100).map(r=>'<tr>'+Object.keys(cols).map(k=>'<td>'+esc(r[k])+'</td>').join('')+'</tr>').join('');
            el('[data-tech-page]').textContent='第 '+previewPage+' / '+pages+' 页';
            el('[data-tech-prev]').disabled=previewPage===1;el('[data-tech-next]').disabled=previewPage===pages;
          };
          el('[data-find]').oninput=()=>{previewPage=1;show();};
          el('[data-tech-prev]').onclick=()=>{previewPage--;show();};el('[data-tech-next]').onclick=()=>{previewPage++;show();};
          show();status('已从当前数据库读取');
        }catch(e){el('[data-preview]').replaceChildren();status(e.message,true);}finally{locked(false);}
      });
    }
    function renderFields() {
      const groups=catalog.groups.filter(g=>!category || g.categoryId===category);
      const groupIds=new Set(groups.map(g=>g.id));
      const entityIds=[...new Set(catalog.fields.filter(f=>group?f.groupId===group:groupIds.has(f.groupId)).map(f=>f.entityId))];
      if(entity && !entityIds.includes(entity)){entity='';row='*';}
      const rows=entity?fieldRows(entity):[];
      if(entity && !rows.length)rows.push(defaultRow(entity));
      if(entity && row!=='*' && !rows.includes(row))rows.push(row);
      const body = el('[data-body]');
      body.innerHTML = '<div class="ffdb-workspace"><aside class="ffdb-directory" aria-label="数据分类"><button data-all aria-pressed="'+!category+'">全部业务字段 <small>'+catalog.fields.length+' 项</small></button>'
        +catalog.categories.map(c=>'<div><button data-category="'+esc(c.id)+'" aria-pressed="'+(c.id===category)+'">'+esc(c.label)+'</button>'
          +(c.id===category?'<div class="ffdb-groups">'+groups.map(g=>'<button data-group-nav="'+esc(g.id)+'" aria-pressed="'+(g.id===group)+'">'+esc(g.label)+'</button>').join('')+'</div>':'')+'</div>').join('')+'</aside><div class="ffdb-content">'
        +'<div class="ffdb-toolbar"><label>业务分组<select data-group>'+option('','全部分组',!group)+groups.map(g=>option(g.id,g.label,g.id===group)).join('')+'</select></label>'
        +'<label>数据对象<select data-entity>'+option('','全部对象',!entity)+entityIds.map(id=>option(id,catalog.entities.find(e=>e.id===id)?.label||id,id===entity)).join('')+'</select></label>'
        +'<label>记录<select data-row'+(!entity?' disabled':'')+'>'+option('*','全部记录',row==='*')+rows.map((r,i)=>option(r,rowLabel(entity,r,i),r===row)).join('')+'</select></label>'
        +(result.canEdit?'<button data-add'+(!entity?' disabled title="先选择数据对象，再新增对应记录"':'')+'>＋ 新增记录</button>':'')+'</div>'
        +'<div class="ffdb-toolbar"><label>状态筛选<select data-filter>'+[['all','全部字段'],['missing','只看缺失'],['pending','只看待确认'],['confirmed','只看已确认'],['required','通用必填'],['edited','只看本次修改']].map(([v,n])=>option(v,n,v===filter)).join('')+'</select></label>'
        +'<label class="ffdb-search">全库搜索（跨分类）<input data-query type="search" placeholder="字段、记录、值或出处" value="'+esc(query)+'"></label></div>'
        +'<p class="ffdb-note">每行对应一条记录的一个字段。保存只提交修改，待确认数据不会自动变为已确认。'+(entity?' '+esc(catalog.entities.find(e=>e.id===entity)?.rowScope || ''):' 新增房源、户型或费用明细时，请先选择数据对象。')+'</p>'
        +'<section data-cells></section></div></div>';
      el('[data-all]').onclick=()=>navigate(()=>{category='';group='';entity='';row='*';query='';});
      body.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>navigate(()=>{category=b.dataset.category;group='';entity='';row='*';query='';}));
      body.querySelectorAll('[data-group-nav]').forEach(b=>b.onclick=()=>navigate(()=>{group=b.dataset.groupNav;entity='';row='*';query='';}));
      el('[data-group]').onchange=e=>navigate(()=>{group=e.target.value;entity='';row='*';query='';});
      el('[data-entity]').onchange=e=>navigate(()=>{entity=e.target.value;row='*';query='';});
      el('[data-row]').onchange=e=>navigate(()=>{row=e.target.value;query='';});
      el('[data-add]')?.addEventListener('click',()=>{
        if(!entity)return;
        row=crypto.randomUUID();
        if(!extraRows.has(entity))extraRows.set(entity,new Set());
        extraRows.get(entity).add(row);query='';filter='all';fieldPage=1;renderFields();
      });
      el('[data-filter]').onchange=e=>{filter=e.target.value;fieldPage=1;renderCells();};
      el('[data-query]').oninput=e=>{query=e.target.value;fieldPage=1;renderCells();};
      renderCells();
    }
    function renderCells() {
      const needle=query.trim().toLowerCase(), matching=[];
      for(const f of catalog.fields) {
        const g=catalog.groups.find(g=>g.id===f.groupId), object=catalog.entities.find(e=>e.id===f.entityId);
        if(!needle && ((category&&g.categoryId!==category)||(group&&f.groupId!==group)||(entity&&f.entityId!==entity)))continue;
        let rows=fieldRows(f.entityId);if(!rows.length)rows=[defaultRow(f.entityId)];
        if(!needle && entity===f.entityId && row!=='*')rows=[row];
        for(const r of rows) {
          const v=snapshot(f.code,r), label=rowLabel(f.entityId,r,rows.indexOf(r)), missing=!present(v.value)&&v.status!=='not_applicable';
          if(needle && ![f.code,f.label,g.label,object?.label,label,v.value,v.source,v.reason].some(s=>String(s??'').toLowerCase().includes(needle)))continue;
          if(filter==='missing'?!missing:filter==='pending'?(missing||v.status!=='draft'):filter==='confirmed'?v.status!=='confirmed':filter==='required'?!f.required:filter==='edited'?!edits.has(key(f.code,r)):false)continue;
          matching.push({f,v,rowKey:r,label,object});
        }
      }
      const cells=el('[data-cells]');
      const pageSize=50,pages=Math.max(1,Math.ceil(matching.length/pageSize));fieldPage=Math.min(fieldPage,pages);
      cells.innerHTML='<div class="ffdb-result-count">'+(needle?'全库搜索 · ':'')+'匹配 '+matching.length+' 个字段值（'+new Set(matching.map(x=>x.f.code)).size+' 种字段）<span>目录共 '+catalog.fields.length+' 种字段；多记录分别列出</span></div>'
        +'<div class="ffdb-table ffdb-fields-table"><table><thead><tr><th>数据对象 / 记录</th><th>字段</th><th>值</th><th>单位</th><th>出处</th><th>状态</th><th>说明</th></tr></thead><tbody>'
        +matching.slice((fieldPage-1)*pageSize,fieldPage*pageSize).map(({f,v,rowKey,label,object})=>{
          const disabled=!result.canEdit || (f.code===rentCode && rowKey==='project'),attr=disabled?' disabled':'';
          return '<tr data-code="'+esc(f.code)+'" data-row-key="'+esc(rowKey)+'"'+(edits.has(key(f.code,rowKey))?' class="ffdb-edited"':'')+'>'
            +'<td><strong>'+esc(object?.label||f.entityId)+'</strong><small title="'+esc(rowKey)+'">'+esc(label)+'</small></td>'
            +'<th scope="row"><span title="'+esc(f.description)+'">'+esc(f.label)+'</span><small title="'+esc(f.code)+(f.required?' · 通用必填':'')+'">'+esc(f.code)+(f.required?' · 必填':'')+'</small></th>'
            +'<td>'+inputHtml(f,v.value,'data-prop="value" aria-label="'+esc(f.label)+'"'+attr)+'</td><td>'+esc(f.unit||'—')+'</td>'
            +'<td><input data-prop="source" aria-label="'+esc(f.label)+'出处" maxlength="2000" value="'+esc(v.source)+'" placeholder="原件名称、页码或调查记录"'+attr+'></td>'
            +'<td><select data-prop="status" aria-label="'+esc(f.label)+'状态"'+attr+'>'+Object.entries(statusText).filter(([s])=>!f.required||s!=='not_applicable').map(([s,n])=>option(s,n,s===v.status)).join('')+'</select></td>'
            +'<td><div class="ffdb-cell-note"><input data-prop="reason" aria-label="'+esc(f.label)+'说明" maxlength="2000" value="'+esc(v.reason)+'" placeholder="不适用时填写原因"'+attr+'><details><summary title="填写提示" aria-label="查看'+esc(f.label)+'填写提示">?</summary><span>'+esc(f.description||'按项目实际情况填写。')+(f.code===rentCode&&rowKey==='project'?' 请在“竞品报价与项目租金”中确认项目采用值。':'')+'</span></details></div></td></tr>';
        }).join('')+'</tbody></table>'+(!matching.length?'<p class="ffdb-empty">当前筛选没有匹配字段。</p>':'')+'</div>'
        +'<div class="ffdb-pagination"><button data-field-prev'+(fieldPage===1?' disabled':'')+'>上一页</button><span>第 '+fieldPage+' / '+pages+' 页 · 每页 '+pageSize+' 行</span><button data-field-next'+(fieldPage===pages?' disabled':'')+'>下一页</button></div>';
      el('[data-field-prev]').onclick=()=>{fieldPage--;renderCells();};el('[data-field-next]').onclick=()=>{fieldPage++;renderCells();};
    }
    function renderRent() {
      const body=el('[data-body]'), rows=fieldRows('T012'), adoption=result.adoption;
      body.innerHTML=(section?'<p class="ffdb-note"><b>'+esc(section)+'</b> · 本批接通项目采用租金及其竞品依据，其余字段可在业务目录中维护。</p>':'')
        +'<p class="ffdb-note">先保存各个竞品的报价和出处，再确认本项目采用的单价。支持与草稿一起一次性确认。</p>'
        + (adoption ? '<section class="ffdb-adopted"><b>当前采用租金 '+esc(adoption.value)+' '+esc(adoption.unit)+'</b><p>'+esc(adoption.source)+' · 版本 '+esc(adoption.version)+'</p><small>市场、定位小节和确认采用后的测算引用同一版租金。</small> '+(result.canEdit?'<button data-finance>带入全量财务测算</button>':'')
          +'<details><summary>查看确认时的报价和出处</summary><ul>'+(adoption.quotes||[]).map((q,i)=>'<li>'+esc([q.sample,q.observedDate,q.priceKind,String(q.value)+' '+q.unit,q.areaBasis,q.source].filter(Boolean).join(' · '))+(q.materialRef?' <button data-frozen-file="'+i+'">下载留存原件</button>':'')+'</li>').join('')+'</ul></details></section>' : '<p>本轮还没有已确认的项目租金。</p>')
        + '<div class="ffdb-toolbar"><h3>竞品报价</h3>'+(result.canEdit?'<button data-quote>＋ 新增竞品报价</button>':'')+'</div>'
        + '<div data-quotes>'+rows.map((r,i)=>quoteHtml(r,i)).join('')+'</div>'
        + (result.canEdit?'<fieldset class="ffdb-field"><legend>确认项目采用租金</legend><label>项目采用租金（元/㎡/月）<input data-rent="value" type="number" step="any" min="0"></label><label>定价说明与出处<input data-rent="source" placeholder="与哪些竞品可比、是否含管理费等"></label><label class="ffdb-check"><input type="checkbox" data-rent="uniform"> 本项目各房源、户型均使用这一单价</label><button class="ffdb-primary" data-confirm>确认采用所选报价作为定价依据</button></fieldset>':'');
      body.querySelectorAll('[data-frozen-file]').forEach(b=>b.onclick=()=>readOriginal(adoption.quotes[Number(b.dataset.frozenFile)].materialRef));
      if(rentDraft) for (const x of body.querySelectorAll('[data-rent]')) {
        if(x.type==='checkbox') x.checked=!!rentDraft.uniform; else x.value=rentDraft[x.dataset.rent]??'';
      }
      if (!rows.length) el('[data-quotes]').innerHTML='<p data-empty>本轮暂无竞品报价。</p>';
      el('[data-quote]')?.addEventListener('click',()=>{
        const id=crypto.randomUUID();
        if(!extraRows.has('T012'))extraRows.set('T012',new Set());
        extraRows.get('T012').add(id);
        el('[data-empty]')?.remove();
        el('[data-quotes]').insertAdjacentHTML('beforeend',quoteHtml(id,d.querySelectorAll('[data-quote-row]').length,true));
      });
      el('[data-confirm]')?.addEventListener('click',()=>save(true));
      el('[data-finance]')?.addEventListener('click',async()=>{
        if (dirty()) return status('请先保存报价，并完成或撤销本次定价输入，再带入测算。',true);
        try {
          stale();
          const transfer=async()=>{locked(true);return await airStartFullCalc(false,{...scope,epoch:token.epoch,version:adoption.version});};
          if(root.FeasibilityFieldsNavigation?.transferToCalculation)await root.FeasibilityFieldsNavigation.transferToCalculation(transfer);
          else if(await transfer())cleanup();
        }
        catch(e){status(e.message,true);}finally{locked(false);}
      });
    }
    function quoteHtml(id,index,fresh=false) {
      return '<details data-quote-row="'+esc(id)+'" '+(fresh?'open':'')+'><summary>'+esc(rowLabel('T012',id,index))+'</summary><fieldset '+(result.canEdit?'':'disabled')+'><label class="ffdb-check"><input type="checkbox" data-basis '+(rentDraft?.quoteRows?.includes(id)?'checked':'')+'> 纳入本次定价依据</label><div class="ffdb-grid">'+quoteCodes.map(code=>{
        const f=fieldByCode(code), v=snapshot(code,id);
        return '<label data-code="'+esc(code)+'">'+esc(f.label)+(f.unit?'（'+esc(f.unit)+'）':'')+inputHtml(f,v.value,'data-prop="value"')+'</label>';
      }).join('')+'<label data-code="T012.monthly_unit">报价出处<input data-prop="source" value="'+esc(snapshot('T012.monthly_unit',id).source)+'" placeholder="调查记录或材料名称、页码"></label>'
        +(result.canEdit?'<label>关联报价原件（选填）<input type="file" data-attach></label>':'')+'</div></fieldset><span data-file-info>'+fileInfo(snapshot('T012.monthly_unit',id).materialRef)+'</span></details>';
    }
    function fileInfo(ref){return ref?'已留存 '+esc(ref.name)+' <button data-read-file>下载报价原件</button>':'';}
    async function readOriginal(ref){
      try{stale();await root.ResearchMaterials.download(ref);}catch(e){status(e.message,true);}
    }
    d.addEventListener('click',e=>{
      if(!e.target.matches('[data-read-file]'))return;
      const rowKey=e.target.closest('[data-quote-row]').dataset.quoteRow;
      readOriginal(snapshot('T012.monthly_unit',rowKey).materialRef);
    });
    d.addEventListener('change',async e=>{
      if(!e.target.matches('[data-attach]') || !e.target.files.length || !result?.canEdit)return;
      const details=e.target.closest('[data-quote-row]'),id=details.dataset.quoteRow,code='T012.monthly_unit',file=e.target.files[0];
      if(edits.size>=350 && !edits.has(key(code,id))){e.target.value='';return status('本次已修改 350 项，请先保存后再关联其他原件。',true);}
      try{
        stale();locked(true);status('正在保存并核验报价原件…');
        const {materialRef}=await root.ResearchMaterials.store(file);stale();
        if(!materialRef || materialRef.researchId!==scope.researchId || materialRef.runId!==scope.runId)throw new Error('未收到本轮原件的有效回执');
        const v=snapshot(code,id),source=v.source || materialRef.name;
        edits.set(key(code,id),{...v,source,materialRef,status:'draft'});touchDraft();
        details.querySelector('[data-prop="source"]').value=source;
        details.querySelector('[data-file-info]').innerHTML=fileInfo(materialRef);renderDirty();status('原件已校验，请保存本次报价以保留关联。');
      }catch(error){status(error.message,true);}finally{e.target.value='';locked(false);}
    });
    function captureInput(e){
      const t=e.target, prop=t.dataset.prop;
      if(!result?.canEdit)return;
      if(prop) {
        const code=t.closest('[data-code]').dataset.code,rowKey=t.closest('[data-quote-row]')?.dataset.quoteRow || t.closest('[data-row-key]')?.dataset.rowKey || row;
        const prev=snapshot(code,rowKey), value=prop==='value' && t.value==='' ? null : t.value;
        if(edits.size>=350 && !edits.has(key(code,rowKey))) {t.value=prev[prop]??'';return status('本次已修改 350 项，请先保存后再填写其他字段。',true);}
        const update={...prev,[prop]:value};
        if((prop==='value' || prop==='source') && prev.status==='confirmed') {
          update.status='draft';
          const selector=t.closest('[data-row-key],fieldset')?.querySelector('[data-prop="status"]');if(selector)selector.value='draft';
        }
        edits.set(key(code,rowKey),update);touchDraft();
        t.closest('[data-row-key]')?.classList.add('ffdb-edited');
      } else if (t.matches('[data-basis],[data-rent]')) {
        rentDraft={value:el('[data-rent="value"]').value,source:el('[data-rent="source"]').value,uniform:el('[data-rent="uniform"]').checked,
          quoteRows:[...d.querySelectorAll('[data-basis]:checked')].map(b=>b.closest('[data-quote-row]').dataset.quoteRow)};
        touchDraft();
      } else return;
      renderDirty();status('有未保存的输入，切换分类和筛选仍会保留。');
    }
    d.addEventListener('input',captureInput);
    async function save(confirming) {
      if(busy || !scope || !result?.canEdit)return;
      if(!edits.size && !confirming)return status(rentDraft?'定价输入尚未确认。核对后请点击“确认采用”。':'没有待保存的字段');
      const invalid=[...d.querySelectorAll('input')].find(input=>!input.checkValidity());
      if(invalid)return invalid.reportValidity();
      if(confirming && (!rentDraft?.uniform || !rentDraft.quoteRows.length || !rentDraft.source.trim() || !present(rentDraft.value)))return status('请输入采用租金和定价说明，选择竞品依据，并核实是否为全项目统一单价。',true);
      const changes=[...edits.values()].map(({code,rowKey,status,value,source,reason,materialRef})=>({code,rowKey,status,value,source,reason,materialRef}));
      const payload={...scope,epoch:token.epoch,expectedVersion:result.version,action:confirming?'confirmRent':'save',changes,
        ...(confirming && {rent:{value:rentDraft.value,source:rentDraft.source,quoteRows:rentDraft.quoteRows,pricingScope:'uniform_project'}})};
      try {
        stale(); locked(true); status('正在保存，请稍候…');
        const signature=JSON.stringify(payload);
        if(!pendingRequest || pendingRequest.signature!==signature)pendingRequest={signature,id:crypto.randomUUID()};
        const saved=await api(null,{...payload,requestId:pendingRequest.id});stale();
        root.GaibaoSectionDataUI?.fieldsChanged(scope);
        const retainedRent=confirming?null:rentDraft;
        resetDraft(); rentDraft=retainedRent; await load();
        if(result)status((confirming?'项目租金已确认':'字段已保存')+' · 版本 '+saved.version+(retainedRent?' · 定价输入仍待确认':''));
      }catch(e){status(e.message+'。本次输入保留在页面中。',true);}finally{locked(false);}
    }
    async function download(view) {
      const names={catalog:'业务字段目录',schema:'实际数据库表头',mapping:'字段对应与缺口'};
      try {
        locked(true);status('正在准备'+names[view]+'…');
        const data=await api({view});stale();
        let table;
        if(view==='catalog'){
          const c=data.catalog, groups=new Map(c.groups.map(g=>[g.id,g])), cats=new Map(c.categories.map(c=>[c.id,c.label]));
          table=[['业务类别','业务分组','字段编码','字段名称','数据类型','单位','填写要求','字段说明'],...c.fields.map(f=>{
            const g=groups.get(f.groupId);
            return [cats.get(g.categoryId),g.label,f.code,f.label,{text:'文字',number:'数值',integer:'整数',date:'日期',month:'年月'}[f.kind],f.unit,f.required?'通用必填':'按项目事项填写',f.description];
          })];
        }else {
          const cols=columns[view];
          table=[Object.values(cols),...data.rows.map(r=>Object.keys(cols).map(k=>r[k]))];
        }
        if(!root.XLSX)await loadScript('xlsx.full.min.js');
        stale();const workbook=XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(table),names[view]);
        XLSX.writeFile(workbook,'非居改保_'+names[view]+'.xlsx');status(names[view]+'已导出，共 '+(table.length-1)+' 行');
      } catch(e){status(e.message,true);}finally{locked(false);}
    }
    current.ready=load();
    await current.ready;
    return true;
  }
  root.FeasibilityFieldsUI=Object.freeze({open,mount,canLeave,dispose});
})(globalThis);
