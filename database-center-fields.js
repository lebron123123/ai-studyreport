(function databaseCenterFields(root) {
  'use strict';

  const pageSize = 20;
  const filterNames = ['search','categoryId','groupId','entityId','sourceType','sectionId'];
  const statuses = {confirmed:'已确认',draft:'待确认',recorded:'已登记',missing:'缺失',not_applicable:'不适用',candidate:'待核实',approved:'已采用',verified:'已核实',referenced:'报告已引用',archived:'已归档',rejected:'已拒绝'};
  const kinds = {text:'文本',number:'数值',integer:'整数',date:'日期',month:'月份'};
  const h = value => String(value ?? '').replace(/[&<>"']/g, char => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]
  ));
  const button = (label,action,value='') => `<button type="button" data-fc-action="${action}" data-value="${h(value)}">${h(label)}</button>`;
  const inputOptions = (items,value,labelFn=item=>item.label) => '<option value="">全部</option>' + items.map(item =>
    `<option value="${h(item.id)}" ${item.id===value?'selected':''}>${h(labelFn(item))}</option>`).join('');
  const sectionName = s => `${s.id} ${s.title}`;
  const content = value => value == null || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const displayUnit = unit => unit === 'm2' ? '㎡' : unit;
  function externalUrl(value) {
    if(typeof value!=='string' || !/^https?:\/\//i.test(value) || /[\s\\]/.test(value))return '';
    try {
      const url=new URL(value);
      return url.hostname && !url.username && !url.password?url.href:'';
    } catch {return '';}
  }
  function webLink(url,label) {
    return `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(label)}</a>`;
  }

  function linkedFilters(form,facets,group,entity) {
    const cat=form.elements.categoryId.value;
    const groups=(facets?.groups || []).filter(item=>!cat || item.categoryId===cat);
    form.elements.groupId.innerHTML=inputOptions(groups,group);
    const lookup=new Set(groups.map(item=>item.id));
    const groupId=form.elements.groupId.value;
    const entities=(facets?.entities || []).filter(item=>{
      const ids=item.groupIds || [item.groupId];
      return groupId ? ids.includes(groupId) : !cat || ids.some(id=>lookup.has(id));
    });
    form.elements.entityId.innerHTML=inputOptions(entities,entity,item=>`${item.id} · ${item.label}`);
  }
  function provenance(row) {
    const ref=row.materialRef || {};
    const url=externalUrl(row.evidenceUrl) || externalUrl(ref.url) || externalUrl(row.source);
    const title=row.evidenceTitle || ref.title;
    const parts=[row.source,ref.name || ref.fileName,ref.locator || ref.location || ref.page]
      .filter(v=>v!=null && v!=='' && !(url && (v===title || externalUrl(v)===url))).map(h);
    if(url) {
      const label=title || url;
      const showAddress=title && externalUrl(row.value)!==url;
      parts.push(webLink(url,label)+(showAddress?`<small>${h(url)}</small>`:''));
    }
    else if(title && !parts.includes(h(title)))parts.push(h(title));
    return parts.join(' · ') || '未登记来源';
  }

  function mountCatalog(host,{request,accountId,valid,onOpenFields,onReady,onFieldRecords}) {
    const shell = document.createElement('section');
    shell.className='dc-catalog';
    shell.setAttribute('aria-label','非居改保字段目录');
    shell.innerHTML=`<div class="fc-scope"><h4>非居改保字段目录</h4><span data-fc-size></span>${onOpenFields?button('进入研究字段管理','manage'):''}</div>
      <form role="search" aria-label="字段与来源搜索" data-fc-search>
        <label class="fc-keyword">字段或调查关键词<input type="search" name="search" maxlength="160" placeholder="如：竞品租金、面积、字段编码"></label>
        <label>业务类别<select name="categoryId" aria-label="业务类别"></select></label><label>数据分组<select name="groupId" aria-label="数据分组"></select></label>
        <label>业务表<select name="entityId" aria-label="业务表"></select></label><label>取数类别<select name="sourceType" aria-label="取数类别"></select></label>
        <label>报告小节<select name="sectionId" aria-label="报告小节"></select></label>
        <div class="fc-buttons"><button class="dc-primary" type="submit">搜索</button>${button('重置','reset')}</div>
      </form><div class="dc-status" data-fc-status role="status" aria-live="polite"></div>
      <div data-fc-results></div>`;
    host.append(shell);
    const q = selector => shell.querySelector(selector);
    const form = q('[data-fc-search]'), results=q('[data-fc-results]'), notice=q('[data-fc-status]');
    const storageKey='data-center-field-search-v1:'+accountId;
    let filters={},offset=0,submitted=false,facets=null,catalogResult=null;
    let expanded='',project=null,projectItems=[],projectQuery='',detailResult=null;
    let closed=false;
    const requests=new Map();
    if (accountId) {
      try {
        const saved=JSON.parse(root.sessionStorage.getItem(storageKey));
        for (const key of filterNames) if(typeof saved?.filters?.[key]==='string') filters[key]=saved.filters[key].slice(0,160);
        if(Number.isSafeInteger(saved?.offset) && saved.offset>=0) offset=saved.offset;
        submitted=saved?.submitted===true;
      } catch { /* Filters are optional on a new or restricted browser. */ }
    }
    const current = () => !closed && shell.isConnected && valid();
    function persist() {
      if(!accountId || !current())return;
      try {root.sessionStorage.setItem(storageKey,JSON.stringify({filters,offset,submitted}));} catch { /* Queries still work. */ }
    }
    function cancel(key) {
      requests.get(key)?.controller.abort();
      requests.delete(key);
    }
    function destroy() {
      closed=true;
      for(const key of requests.keys())cancel(key);
      shell.remove();
    }
    // Some request adapters cannot abort after a response arrives. Match the request again at delivery.
    async function run(key,payload,{start,success,failure,variant=''}) {
      const fingerprint=variant+JSON.stringify(payload);
      if(requests.get(key)?.fingerprint===fingerprint)return;
      cancel(key);
      const controller=new AbortController();
      requests.set(key,{controller,fingerprint});
      start();
      try {
        const data=await request(payload,{signal:controller.signal});
        if(!current() || requests.get(key)?.controller!==controller)return;
        if(!data || data.ok===false)throw new Error(data?.error || '查询失败，请重试。');
        success(data);
      } catch(error) {
        if(current() && requests.get(key)?.controller===controller)
          failure(error instanceof TypeError?'数据库连接失败，请检查服务后重试。':error.message || '查询失败，请重试。');
      } finally {
        if(requests.get(key)?.controller===controller)requests.delete(key);
      }
    }
    function showStatus(text,error=false) {
      notice.textContent=text;
      notice.toggleAttribute('data-error',error);
    }
    function fillSelects(group,entity) {
      linkedFilters(form,facets,group,entity);
    }
    function fillForm() {
      const data=facets || {};
      form.elements.search.value=filters.search || '';
      form.elements.categoryId.innerHTML=inputOptions(data.categories || [],filters.categoryId);
      fillSelects(filters.groupId,filters.entityId);
      form.elements.sourceType.innerHTML=inputOptions(data.sourceTypes || [],filters.sourceType);
      form.elements.sectionId.innerHTML=inputOptions(data.sections || [],filters.sectionId,sectionName);
    }
    function sources(ids) {
      return (ids || []).map(id=>facets?.sourceTypes?.find(item=>item.id===id)?.label || id).join('、');
    }
    function pager(key,at,total,next) {
      if(!at && next==null)return '';
      const prev=at?button('上一页',key,Math.max(0,at-pageSize)):'';
      return `<nav class="dc-pager" aria-label="${key==='page'?'字段分页':'项目取值分页'}">${prev}<span>第 ${Math.floor(at/pageSize)+1} / ${Math.max(1,Math.ceil(total/pageSize))} 页</span>${next==null?'':button('下一页',key,next)}</nav>`;
    }
    function searchCatalog() {
      const needsResults=submitted;
      void run('catalog',{action:'catalog',filters,offset,limit:needsResults?pageSize:1},{
        variant:needsResults?'results':'overview',
        start() {
          cancel('detail'); cancel('projects');
          expanded='';detailResult=null;project=null;projectItems=[];projectQuery='';catalogResult=null;
          results.replaceChildren();results.setAttribute('aria-busy','true');showStatus('正在读取字段目录…');
        },
        success(data) {
          if(!Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.catalogTotal) || !Array.isArray(data.items) || !data.facets)
            throw Error('字段目录返回不完整，请重新读取。');
          const firstLoad=!facets;
          facets=data.facets;
          if(firstLoad) {
            const draft=form.elements.search.value;
            fillForm();
            form.elements.search.value=draft;
          }
          q('[data-fc-size]').textContent=`${data.catalogTotal} 个字段 · ${facets.categories.length} 类业务 · ${facets.sections.length} 个报告小节`;
          q('[data-fc-size]').title=[data.catalogVersion,data.standardVersion].filter(Boolean).join(' / ');
          onReady?.();
          results.removeAttribute('aria-busy');
          if(!needsResults) {
            results.innerHTML=`<div class="fc-browse"><h5>按业务类别浏览</h5><div class="fc-categories">${facets.categories.map(item=>button(item.label,'category',item.id)).join('')}</div></div>`;
            showStatus('输入条件后点击“搜索”，也可留空查看全部字段。');
            return;
          }
          catalogResult=data;
          showStatus(`找到 ${data.total} 个字段${data.items.length?'，本页显示 '+(offset+1)+'–'+(offset+data.items.length)+' 个':''}。`);
          if(!data.items.length) {
            results.innerHTML='<p class="dc-empty">没有匹配的字段。可缩短关键词或重置筛选。</p>';return;
          }
          const rows=data.items.map((field,index)=>`<tr><td><button class="dc-link" type="button" data-fc-action="expand" data-value="${h(field.code)}" aria-expanded="false" aria-controls="fc-row-${index}">${h(field.label)}</button><small>${h(field.code)}</small><button type="button" class="fc-view-data" data-fc-action="records" data-value="${h(field.code)}" aria-label="查看${h(field.label)}的已存数据">查看已存数据</button></td>
            <td>${h(field.categoryLabel)}<small>${h(field.entityLabel)}</small></td><td>${h(sources(field.sourceTypes))}</td>
            <td>${h(field.collection?.method || '尚未指定')}</td><td>${h(field.description || '尚未注明')}${field.unit?`<small>单位：${h(displayUnit(field.unit))}</small>`:''}</td></tr>
            <tr hidden class="fc-expand-row" id="fc-row-${index}"><td colspan="5"></td></tr>`).join('');
          results.innerHTML=`<div class="dc-scroll" tabindex="0" aria-label="字段结果，可横向滚动"><table class="fc-table" aria-label="字段搜索结果"><thead><tr><th scope="col">字段名称 / 编码</th><th scope="col">业务类别 / 表</th><th scope="col">取数类别</th><th scope="col">建议调查与取数方式</th><th scope="col">字段口径 / 单位</th></tr></thead><tbody>${rows}</tbody></table></div>${pager('page',offset,data.total,data.nextOffset)}`;
        },
        failure(message) {results.removeAttribute('aria-busy');showStatus(message,true);results.innerHTML=button('重新读取字段目录','retry');}
      });
    }
    function panel() {return q('tr.fc-expand-row:not([hidden]) td');}
    function detailBox() {return panel()?.querySelector('[data-fc-detail]');}
    function selection() {
      const el=panel()?.querySelector('[data-fc-selected]');
      if(el)el.innerHTML=project?`当前项目：<strong>${h(project.name)}</strong> ${button('取消项目','clear-project')}`:'';
    }
    function openField(code) {
      const previous=panel();
      if(previous){previous.parentElement.hidden=true;previous.replaceChildren();}
      const old=q('button[data-fc-action="expand"][aria-expanded="true"]');
      if(old)old.setAttribute('aria-expanded','false');
      cancel('detail');cancel('projects');detailResult=null;projectItems=[];projectQuery='';
      if(expanded===code){expanded='';return;}
      expanded=code;
      const index=catalogResult.items.findIndex(field=>field.code===code);
      const row=q(`#fc-row-${index}`);
      const opener=row.previousElementSibling.querySelector('button');
      row.hidden=false;opener.setAttribute('aria-expanded','true');
      row.firstElementChild.innerHTML=`<div class="fc-detail"><div data-fc-detail role="status" aria-live="polite"></div>
        <details data-fc-projects ${project?'open':''}><summary>按项目核对已采用的实际取值</summary>
        <div data-fc-selected></div><form data-fc-project-form><label>项目名称关键词<input name="projectSearch" type="search" maxlength="160" required placeholder="输入项目名称检索"></label><button type="submit">查找项目</button></form>
        <div data-fc-project-list aria-live="polite"></div></details></div>`;
      selection(); loadDetail(0);
    }
    function detailMarkup(data) {
      const field=data.field;
      const sections=data.sections.map(s=>{
        const conditional=s.level==='conditional';
        const label=conditional?'条件必需':s.required?'必需':'补充';
        const condition=conditional?`<p>适用条件：${h(s.condition || '请在当前研究中核对适用情况。')}</p><p>符合条件时必须提供；尚未确认条件时，不能按不适用跳过。</p>`:'';
        return `<li><strong>${h(sectionName(s))}</strong> · ${label}<p>${h(s.question)}</p>${condition}${s.supportingEvidence?.length?`<p>配套证据：${h(s.supportingEvidence.join('、'))}</p>`:''}</li>`;
      }).join('');
      let records='';
      if(project) {
        let recordBody;
        if(!data.project.adoption)recordBody='<p>该项目尚未采用研究轮次。</p>';
        else if(!data.rows.length)recordBody='<p>该项目的已采用版本中尚无此字段的取值。</p>';
        else recordBody=`<ul class="fc-records">${data.rows.map(r=>`<li><strong>${h(content(r.value))}${r.value!=null && r.value!=='' && r.unit?' '+h(displayUnit(r.unit)):''}</strong> · ${h(statuses[r.status] || r.status)} · ${r.rowLabel?h(r.rowLabel)+' · ':''}记录 ${h(r.rowKey)}<p>实际来源：${provenance(r)}</p>${r.reason?`<p>说明：${h(r.reason)}</p>`:''}</li>`).join('')}</ul>${pager('record-page',data.offset,data.rowTotal,data.nextOffset)}`;
        const adoption=data.project.adoption;
        const version=adoption?[adoption.researchTitle,adoption.runOrdinal?'第 '+adoption.runOrdinal+' 轮':'','采用的字段版本 '+adoption.fieldVersion,data.rowTotal+' 条记录'].filter(Boolean).join(' · '):'';
        records=`<section class="fc-values"><h5>${h(data.project.name)} · 已采用的项目取值</h5>${adoption?`<p>${h(version)} ${onOpenFields?button('打开已采用研究的字段','study'):''}</p>`:''}${recordBody}</section>`;
      }
      return `<div class="fc-definition"><div><h5>建议留存的凭证</h5><p>${h(field.collection?.evidence || '尚未指定')}</p></div>
        <div><h5>字段归属</h5><p>${h([field.categoryLabel,field.groupLabel,field.entityLabel].filter(Boolean).join(' / '))} · ${h(kinds[field.kind] || field.kind)} · ${field.required?'必填':'选填'}</p>${field.rowScope?`<p>记录口径：${h(field.rowScope)}</p>`:''}</div></div>
        <details class="fc-sections"><summary>关联报告小节（${data.sections.length}）</summary>${sections?`<ul>${sections}</ul>`:'<p>当前取数标准没有直接绑定此字段的小节。</p>'}</details>${records}`;
    }
    function loadDetail(at) {
      if(!expanded)return;
      const payload={action:'fieldDetail',code:expanded,offset:at,limit:pageSize};
      if(project)payload.projectId=project.projectId;
      const sectionsOpen=detailBox().querySelector('.fc-sections')?.open===true;
      void run('detail',payload,{
        start(){detailResult=null;detailBox().textContent='正在读取字段明细…';},
        success(data) {
          if(data.field?.code!==expanded || !Array.isArray(data.sections) || !Array.isArray(data.rows) || (project && data.project?.projectId!==project.projectId))
            throw Error('字段明细返回异常，请重新读取。');
          detailResult=data;
          detailBox().innerHTML=detailMarkup(data);
          detailBox().querySelector('.fc-sections').open=sectionsOpen;
        },
        failure(message){detailBox().innerHTML=`<p class="dc-error">${h(message)} ${button('重试字段明细','record-page',at)}</p>`;}
      });
    }
    function searchProjects(at=0) {
      const parent=panel(), input=parent.querySelector('[name="projectSearch"]');
      const keyword=input.value.trim();
      if(!keyword){input.focus();return;}
      if(keyword!==projectQuery)at=0;
      projectQuery=keyword;
      const list=parent.querySelector('[data-fc-project-list]');
      void run('projects',{action:'fieldProjects',filters:{search:keyword},offset:at,limit:pageSize},{
        start(){projectItems=[];list.textContent='正在查找项目…';},
        success(data){
          if(!Array.isArray(data.items))throw Error('项目查询返回异常。');
          projectItems=data.items;
          list.innerHTML=data.items.length?`<div class="fc-categories">${data.items.map((p,i)=>button(p.name,'select-project',i)).join('')}</div>${pager('project-page',at,data.total,data.nextOffset)}`:'没有匹配的可访问项目。';
        },
        failure(message){list.innerHTML=`${h(message)} ${button('重试项目查询','project-page',at)}`;}
      });
    }
    function submitSearch() {
      filters={};
      for(const key of filterNames){const val=form.elements[key].value.trim();if(val)filters[key]=val;}
      offset=0;submitted=true;persist();searchCatalog();
    }
    form.addEventListener('change',event=>{
      if(event.target.name==='categoryId')fillSelects('','');
      if(event.target.name==='groupId')fillSelects(form.elements.groupId.value,'');
    });
    shell.addEventListener('submit',event=>{
      event.preventDefault();event.stopPropagation();
      if(!current())return;
      if(event.target===form)submitSearch();
      if(event.target.hasAttribute('data-fc-project-form'))searchProjects();
    });
    shell.addEventListener('click',event=>{
      const control=event.target.closest('button[data-fc-action]');
      if(!control || !current())return;
      const {fcAction:action,value}=control.dataset;
      switch(action) {
        case 'manage':onOpenFields?.();break;
        case 'records':onFieldRecords(value);break;
        case 'category':
          form.elements.categoryId.value=value;fillSelects('','');submitSearch();break;
        case 'reset':
          filters={};offset=0;submitted=false;fillForm();persist();searchCatalog();break;
        case 'page':
          offset=Number(value);persist();searchCatalog();break;
        case 'retry':searchCatalog();break;
        case 'expand':openField(value);break;
        case 'record-page':loadDetail(Number(value));break;
        case 'project-page':searchProjects(Number(value));break;
        case 'select-project':
          project=projectItems[Number(value)];if(!project)return;
          panel().querySelector('[data-fc-project-list]').replaceChildren();selection();loadDetail(0);break;
        case 'clear-project':
          project=null;selection();loadDetail(0);break;
        case 'study':
          if(detailResult?.project?.adoption){const {researchId,runId}=detailResult.project.adoption;onOpenFields?.({researchId,runId});}
          break;
      }
    });
    fillForm();
    searchCatalog();
    return {destroy};
  }
  const scopes={project:'项目台账',adopted:'已采用版本',working:'研究工作版',evidence:'检索与调查资料'};
  const allWebCode='saved.web';
  const recordFilters=[...filterNames,'fieldCode','projectSearch','valueSearch','scopeKind'];
  function topicFor(code='') {
    if(code==='T012.monthly_unit')return 'rent';
    if(code==='T003.policy_basis')return 'policy';
    return code.startsWith('T008.')?'region':'';
  }
  function recordStatus(row) {
    const edition=[row.projectName || row.researchTitle,scopes[row.scopeKind],row.runOrdinal && '第 '+row.runOrdinal+' 轮',row.fieldVersion && 'v'+row.fieldVersion];
    return `<small>${h(edition.filter(Boolean).join(' · '))}</small>${h(statuses[row.status] || row.status || '未登记')}${row.business?.hasDrafts?'<small>关联字段含待确认值</small>':''}`;
  }
  function sourceCell(row) {
    const note=row.scopeKind==='evidence' && row.reason
      ? `<details class="fc-long-value"><summary>查看已存摘录</summary><p>${h(row.reason)}</p></details>`:'';
    return provenance(row)+note;
  }
  function rentCells(row) {
    const b=row.business;
    return [h(b.objectLabel || '房源未登记'),h(b.date || b.dateText || '日期未登记'),h(content(b.monthlyRent)),
      h(content(b.area)),h(content(b.unitRent)),h([b.leaseType,b.layout,b.priceKind,b.areaBasis,b.quoteTerm,b.discountNote].filter(Boolean).join(' · ') || '未登记'),
      sourceCell(row),recordStatus(row)];
  }
  const rentHeaders=['竞品房源','调查日期','月报价（元/月）','面积（㎡）','月租金单价（元/㎡/月）','户型 / 报价口径','出处','项目 / 状态'];
  function policyContext(b) {
    const details=[['地区',b.region],['适用范围',b.policyScope],['适用条款',b.applicableClause],['生效日期',b.effectiveDate],
      ['效力记录',b.effectiveStatus],['项目核对',b.basis]].filter(([,value])=>value!=null && value!=='');
    return details.map(([key,value])=>`<div>${h(key)}　${h(content(value))}</div>`).join('') || '未登记';
  }
  function businessTable(topic,page,checked) {
    const headers=topic==='rent'?['对比',...rentHeaders]:topic==='policy'
      ? ['政策文件 / 依据','发布日期','发布机关 / 来源机构','适用范围 / 核对记录','项目 / 状态','出处']
      : ['统计地区','统计年份','指标名称','已存取值','统计口径','项目 / 状态','出处'];
    const rows=page.map((row,i)=>{
      const b=row.business || {};
      const period=b.date || (b.dateText?b.dateText+'（原文，日期不完整）':'日期未登记');
      const cells=topic==='rent'?
        [`<input type="checkbox" data-quote-index="${i}" aria-label="对比${h(b.objectLabel || '房源')} ${h(period)} 第${i+1}条报价" ${checked(row)?'checked':''}>`,...rentCells({...row,business:b})]
        :topic==='policy'?[h(content(row.value)),h(period),h(b.issuer || '未登记'),policyContext(b),recordStatus(row),sourceCell(row)]
        :[h(b.region || b.objectLabel || '地区未登记'),h(b.year || (b.periodText?b.periodText+'（原始统计期）':'年份未登记')),h(row.label || row.code),
          h([content(row.value),displayUnit(row.unit)].filter(Boolean).join(' ')),h(b.basis || '未登记'),recordStatus(row),sourceCell(row)];
      const dateIndex=topic==='rent'?2:1;
      return '<tr>'+cells.map((cell,j)=>`<td${j===dateIndex && b.date?' class="fc-exact-date"':''}>${cell}</td>`).join('')+'</tr>';
    });
    return `<table class="fc-record-table fc-business-table" aria-label="字段数据结果"><thead><tr>${headers.map(name=>`<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }
  function mountRecords(host,{request,valid,accountId,onReady,initialFieldCode,initialRecordFilters}) {
    const shell=document.createElement('section');
    shell.className='dc-catalog fc-record-view';
    shell.setAttribute('aria-label','字段数据查询');
    const advanced=[['valueSearch','实际取值'],['categoryId','业务类别'],['groupId','数据分组'],['entityId','业务表'],['sourceType','取数类别'],['sectionId','报告小节']];
    shell.innerHTML=`<form role="search" aria-label="字段数据搜索">
      <label>搜索字段<input type="search" name="search" placeholder="如：政策网址、竞品租金" maxlength="160"></label>
      <label>标准字段<select name="fieldCode" aria-label="选择标准字段"></select></label>
      <label>项目或研究名称<input type="search" name="projectSearch" placeholder="输入名称" maxlength="160"></label>
      <label>数据范围<select name="scopeKind">${inputOptions(Object.entries(scopes).map(([id,label])=>({id,label})))}</select></label>
      <div class="fc-buttons"><button type="submit" class="dc-primary">搜索</button>${button('重置','reset')}</div>
      <label class="fc-test" hidden data-fr-overview-filter><input type="checkbox" name="overviewScope"><span></span></label>
      <div class="fc-business-filters" data-fr-business hidden></div>
      <div class="fc-picker-error" data-fr-options-error role="status" hidden></div>
      <div class="fc-query-tools"><details class="fc-refine"><summary>更多筛选</summary><div class="fc-refine-grid">
        ${advanced.map(([key,label])=>`<label>${label}${key==='valueSearch'?'<input type="search" name="valueSearch" maxlength="160" placeholder="按取值进一步筛选">':`<select name="${key}"><option value="">全部</option></select>`}</label>`).join('')}
        <label class="fc-test"><input type="checkbox" name="includeTest">包含系统测试记录</label>
      </div></details><button type="button" class="fc-web-archive" data-fc-action="all-web" aria-pressed="false">全部已存网页</button></div></form>
      <div class="dc-status" data-fr-status role="status" aria-live="polite"></div><div data-fr-results></div>
      <section class="fc-compare" data-fr-compare aria-label="报价对比" hidden></section>`;
    host.append(shell);
    const form=shell.querySelector('form'), notice=shell.querySelector('[data-fr-status]'),results=shell.querySelector('[data-fr-results]');
    const storageKey='data-center-record-query-v1:'+accountId;
    const topicBox=shell.querySelector('[data-fr-business]'),compareBox=shell.querySelector('[data-fr-compare]');
    const compared=new Map();
    let topic='',optionTask=null,optionKey='',currentRows=[];
    let filters={},offset=0,facets=null,active=null,fieldOptions=null,optionsRequest=null,webMode=false;
    if(accountId)try {
      const saved=JSON.parse(root.sessionStorage.getItem(storageKey));
      for(const key of recordFilters)if(typeof saved?.filters?.[key]==='string')filters[key]=saved.filters[key].slice(0,160);
      for(const key of ['objectKey','dateFrom','dateTo'])if(typeof saved?.filters?.[key]==='string')filters[key]=saved.filters[key].slice(0,100);
      if(saved?.filters?.datesUnknown===true)filters.datesUnknown=true;
      if(saved?.filters?.includeTest===true)filters.includeTest=true;
      for(const key of ['managedOnly','sharedRentalOnly'])if(saved?.filters?.[key]===true)filters[key]=true;
      if(Number.isSafeInteger(saved?.offset)&&saved.offset>=0)offset=saved.offset;
    } catch { /* A fresh session starts with all accessible business records. */ }
    if(initialRecordFilters || initialFieldCode){
      filters=initialRecordFilters || {fieldCode:initialFieldCode};offset=0;persist();
    }
    const overviewScope=form.querySelector('[data-fr-overview-filter]');
    const overviewInput=form.elements.overviewScope;
    function overviewRestriction() {
      const scope=form.elements.scopeKind.value, code=form.elements.fieldCode.value;
      if(filters.managedOnly && scope==='project' && code===filters.fieldCode)return 'managedOnly';
      if(filters.sharedRentalOnly && scope==='evidence' && code==='T012.monthly_unit')return 'sharedRentalOnly';
      return '';
    }
    function updateOverviewScope() {
      const restriction=overviewRestriction();
      overviewScope.hidden=!restriction;
      overviewScope.querySelector('span').textContent=restriction==='managedOnly'?'仅看业务台账':'仅看共享租金样本';
    }
    function setWebMode(enabled) {
      webMode=enabled;
      form.querySelector('[data-fc-action="all-web"]').setAttribute('aria-pressed',String(enabled));
    }
    function queryFilters() {
      const values={};
      for(const key of recordFilters){const value=form.elements[key].value.trim();if(value)values[key]=value;}
      if(webMode)values.fieldCode=allWebCode;
      if(form.elements.includeTest.checked)values.includeTest=true;
      const restriction=overviewRestriction();
      if(restriction && overviewInput.checked)values[restriction]=true;
      return values;
    }
    function resetComparison() {
      compared.clear();currentRows=[];compareBox.hidden=true;compareBox.replaceChildren();
    }
    function quoteId(row) {
      return JSON.stringify([row.projectId,row.researchId,row.runId,row.scopeKind,row.rowKey,row.fieldVersion,row.business,row.evidenceUrl,row.source,row.materialRef,row.status]);
    }
    function drawComparison() {
      const entries=[...compared.values()];
      compareBox.hidden=!entries.length;
      for(const input of results.querySelectorAll('[data-quote-index]')){
        const row=currentRows[Number(input.dataset.quoteIndex)];
        input.checked=compared.has(quoteId(row));
        input.disabled=!input.checked && entries.length>=2;
      }
      if(!entries.length){compareBox.replaceChildren();return;}
      const cells=entries.map(rentCells);
      compareBox.innerHTML=`<div class="fc-compare-heading"><h4>报价对比</h4>${button('清空对比','clear-comparison')}</div>
        ${entries.length===1?'<p>再勾选一条报价，可逐项对照。</p>':''}
        <div class="dc-scroll"><table aria-label="所选报价对比"><thead><tr><th scope="col">比较项目</th>${entries.map((r,i)=>`<th scope="col">报价 ${i+1} · ${h(r.business.objectLabel || '房源未登记')}</th>`).join('')}</tr></thead>
        <tbody>${rentHeaders.map((label,i)=>`<tr><th scope="row">${label}</th>${cells.map(values=>`<td>${values[i]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    function setDatesUnknown() {
      const unknown=form.elements.datesUnknown?.checked;
      for(const key of ['dateFrom','dateTo'])if(form.elements[key])form.elements[key].disabled=unknown;
    }
    function syncTopic(saved={}) {
      optionTask?.abort();optionTask=null;optionKey='';
      topic=topicFor(webMode?'':form.elements.fieldCode.value);
      topicBox.hidden=!topic;
      topicBox.replaceChildren();
      if(!topic)return;
      const region=topic==='region',rent=topic==='rent';
      const labels=region?['起始统计年份','截止统计年份']:rent?['调查开始日期','调查结束日期']:['发布开始日期','发布结束日期'];
      const dateInput=region?'type="text" inputmode="numeric" pattern="[1-9][0-9]{3}" placeholder="例如 2024" maxlength="4"':'type="date" min="1000-01-01" max="9999-12-31"';
      const objectLabel=region?'统计地区':'竞品房源';
      topicBox.innerHTML=`${rent||region?`<label>${objectLabel}<select name="objectKey" aria-label="${objectLabel}"><option value="">全部</option></select></label>`:''}
        ${['dateFrom','dateTo'].map((key,i)=>`<label>${labels[i]}<input ${dateInput} name="${key}"></label>`).join('')}
        <label class="fc-test"><input type="checkbox" name="datesUnknown">${region?'仅看年份未登记':'仅看日期未登记'}</label>
        <span data-fr-object-status role="status"></span>`;
      for(const key of ['dateFrom','dateTo'])form.elements[key].value=region?(saved[key] || '').slice(0,4):saved[key] || '';
      form.elements.datesUnknown.checked=saved.datesUnknown===true;setDatesUnknown();
      if(form.elements.objectKey && saved.objectKey){
        form.elements.objectKey.add(new Option('已选对象',saved.objectKey));form.elements.objectKey.value=saved.objectKey;
      }
    }
    function setObjectOptions(options,previous) {
      const select=form.elements.objectKey;
      if(!select || !Array.isArray(options))return;
      select.innerHTML=inputOptions(options,previous);
      // A deleted or newly inaccessible object must never silently broaden a restored query.
      if(previous && !options.some(option=>option.id===previous)) {
        select.add(new Option('所选对象在当前范围无记录',previous));select.value=previous;
      }
    }
    async function readObjectOptions() {
      if(!form.elements.objectKey)return;
      const base=queryFilters(),key=JSON.stringify(base);
      if(optionKey===key)return;
      optionTask?.abort();
      const controller=new AbortController();optionTask=controller;optionKey=key;
      const select=form.elements.objectKey, status=topicBox.querySelector('[data-fr-object-status]');
      const previous=select.value;
      select.innerHTML=inputOptions([],null);
      if(previous){select.add(new Option('已选对象',previous));select.value=previous;}
      select.disabled=true;status.textContent='正在读取可选对象…';
      try {
        const data=await request({action:'fieldRecords',filters:base,offset:0,limit:1},{signal:controller.signal});
        if(controller.signal.aborted || !shell.isConnected || !valid())return;
        if(!data?.ok || !Array.isArray(data.objectOptions))throw Error(data?.error || '未能读取可选对象。');
        setObjectOptions(data.objectOptions,previous);status.textContent='';
      } catch(error) {
        if(controller.signal.aborted || !shell.isConnected || !valid())return;
        optionKey='';status.innerHTML=`${h(error instanceof TypeError?'连接失败。':error.message)} ${button('重试对象列表','object-retry')}`;
      } finally {
        if(optionTask===controller){select.disabled=false;optionTask=null;}
      }
    }
    function fillFields(selected='') {
      const select=form.elements.fieldCode, term=form.elements.search.value.normalize('NFKC').trim().toLowerCase();
      const words=term.split(/\s+/);
      const matches=(fieldOptions || []).filter(field=>{
        const description=[field.code,field.label,field.entityLabel,field.groupLabel,...(field.aliases || [])].join(' ').normalize('NFKC').toLowerCase();
        return words.every(word=>description.includes(word));
      });
      const groups=new Map();
      for(const field of matches){
        const group=field.entityLabel || field.entityId || '其他标准字段';
        if(!groups.has(group))groups.set(group,[]);
        groups.get(group).push(field);
      }
      const label=fieldOptions===null?'正在读取标准字段…':term?`匹配 ${matches.length} 个标准字段`:`可选 ${fieldOptions.length} 个标准字段`;
      const defaultScope=webMode?'全部已存网页':'项目台账与研究录入';
      select.innerHTML=`<option value="">${defaultScope}（${h(label)}）</option>`+
        [...groups].map(([group,fields])=>`<optgroup label="${h(group)}">${fields.map(field=>
          `<option value="${h(field.code)}">${h(field.label)} · ${h(field.code)}</option>`).join('')}</optgroup>`).join('');
      if(selected && !matches.some(field=>field.code===selected))select.add(new Option(selected,selected));
      select.value=selected;
      select.disabled=fieldOptions===null && !selected;
    }
    async function loadFieldOptions() {
      if(optionsRequest)return;
      const controller=new AbortController();optionsRequest=controller;
      const errorBox=shell.querySelector('[data-fr-options-error]');
      errorBox.hidden=true;
      fillFields(form.elements.fieldCode.value);
      try {
        const data=await request({action:'fieldOptions'},{signal:controller.signal});
        if(controller.signal.aborted || !shell.isConnected || !valid())return;
        if(!data?.ok || !Array.isArray(data.fields) || !data.fields.length)throw Error(data?.error || '未能读取标准字段列表。');
        fieldOptions=data.fields;
        fillFields(form.elements.fieldCode.value);
      } catch(error) {
        if(controller.signal.aborted || !shell.isConnected || !valid())return;
        form.elements.fieldCode.options[0].textContent='标准字段列表暂不可用';
        errorBox.innerHTML=`${h(error instanceof TypeError?'无法连接数据库。':error.message)} ${button('重新读取字段列表','options-retry')}`;
        errorBox.hidden=false;
      } finally {optionsRequest=null;}
    }
    function restoreControls() {
      for(const key of ['search','projectSearch','valueSearch','scopeKind'])form.elements[key].value=filters[key] || '';
      setWebMode(filters.fieldCode===allWebCode);
      fillFields(webMode?'':filters.fieldCode);
      form.elements.includeTest.checked=filters.includeTest===true;
      form.querySelector('details').open=!!(filters.includeTest || advanced.some(([key])=>filters[key]));
      overviewInput.checked=Boolean(filters.managedOnly || filters.sharedRentalOnly);
      updateOverviewScope();
      syncTopic(filters);
    }
    function fillFacets() {
      form.elements.categoryId.innerHTML=inputOptions(facets?.categories || [],filters.categoryId);
      linkedFilters(form,facets,filters.groupId,filters.entityId);
      form.elements.sourceType.innerHTML=inputOptions(facets?.sourceTypes || [],filters.sourceType);
      form.elements.sectionId.innerHTML=inputOptions(facets?.sections || [],filters.sectionId,sectionName);
    }
    function persist() {
      if(accountId && valid())try {root.sessionStorage.setItem(storageKey,JSON.stringify({filters,offset}));} catch { /* Queries still work without session storage. */ }
    }
    function recordRow(row) {
      const fieldName=h(row.label || row.code);
      const fromSheet=row.scopeKind==='project' && row.code?.startsWith('ledger.');
      const raw=content(row.value), unit=displayUnit(row.unit);
      const unitMarkup=unit && row.value!=null && row.value!=='' && !raw.trimEnd().endsWith(unit)?` <span>${h(unit)}</span>`:'';
      const href=externalUrl(row.value);
      const valueMarkup=href?webLink(href,raw):raw.length>100
        ? `<details class="fc-long-value"><summary>${h(raw.slice(0,80))}… <span>展开</span></summary><p>${h(raw)}${unitMarkup}</p></details>`
        : `<strong>${h(raw)}</strong>${unitMarkup}`;
      const scope=scopes[row.scopeKind] || '';
      const project=row.projectName || row.researchTitle || '未命名记录';
      const research=row.researchTitle && row.researchTitle!==project?row.researchTitle:'';
      const edition=[scope,row.runOrdinal?'第 '+row.runOrdinal+' 轮':'',row.fieldVersion?'v'+row.fieldVersion:''].filter(Boolean).join(' · ');
      const object=row.rowLabel || (row.scopeKind==='evidence'?'网页资料':row.rowKey==='project'?'项目整体':row.rowKey);
      let evidenceNote='';
      if(row.scopeKind==='evidence' && row.reason) {
        evidenceNote=externalUrl(row.evidenceUrl)
          ? `<details class="fc-long-value"><summary>查看已存摘录</summary><p>${h(row.reason)}</p></details>`
          : `<small>${h(row.reason)}</small>`;
      }
      return `<tr><td><span class="fc-field-name">${fieldName}</span><small>${h(fromSheet?row.entityLabel:row.code)}</small></td>
        <td class="fc-cell-value">${valueMarkup}</td>
        <td>${h(project)}${research?`<small>${h(research)}</small>`:''}</td><td>${h(object || '—')}</td>
        <td>${h(statuses[row.status] || row.status || '未登记')}<small>${h(edition)}</small></td>
        <td class="fc-source">${provenance(row)}${evidenceNote}</td></tr>`;
    }
    function showEvidenceGuidance() {
      active?.controller.abort();active=null;
      resetComparison();
      results.replaceChildren();results.removeAttribute('aria-busy');
      notice.removeAttribute('data-error');notice.dataset.selectField='true';
      notice.textContent='查询检索与调查资料，请先选一个标准字段再搜索，或点击“全部已存网页”。';
    }
    async function load() {
      if(filters.scopeKind==='evidence' && !filters.fieldCode){showEvidenceGuidance();return;}
      delete notice.dataset.selectField;
      const payload={action:'fieldRecords',filters,offset,limit:pageSize};
      const key=JSON.stringify(payload);
      if(active?.key===key)return;
      active?.controller.abort();
      const task={key,controller:new AbortController()};active=task;
      notice.removeAttribute('data-error');notice.textContent='正在查询字段数据…';
      results.replaceChildren();results.setAttribute('aria-busy','true');
      try {
        const data=await request(payload,{signal:task.controller.signal});
        if(active!==task || !shell.isConnected || !valid())return;
        if(!data?.ok || !Number.isSafeInteger(data.total) || !Array.isArray(data.items) || !data.facets)throw Error(data?.error || '字段数据返回不完整，请重新查询。');
        if(!facets){facets=data.facets;fillFacets();}
        if(form.elements.objectKey && form.elements.fieldCode.value===filters.fieldCode && Array.isArray(data.objectOptions)){
          const {objectKey,dateFrom,dateTo,datesUnknown,...base}=filters;
          const current=queryFilters();
          if(Object.keys({...base,...current}).every(k=>base[k]===current[k])){
            optionTask?.abort();optionTask=null;optionKey=JSON.stringify(current);
            form.elements.objectKey.disabled=false;setObjectOptions(data.objectOptions,form.elements.objectKey.value);
            topicBox.querySelector('[data-fr-object-status]').textContent='';
          }
        }
        if(!data.items.length && offset>0) {
          offset=Math.floor(Math.max(0,data.total-1)/pageSize)*pageSize;persist();
          if(offset!==payload.offset){void load();return;}
        }
        onReady?.();
        const page=data.items;
        const fieldLabel=filters.fieldCode===allWebCode?'全部已存网页':filters.fieldCode && (page[0]?.label || fieldOptions?.find(field=>field.code===filters.fieldCode)?.label || filters.fieldCode);
        const count=page.length?`共 ${data.total.toLocaleString('zh-CN')} 条字段数据，当前显示 ${offset+1}–${offset+page.length} 条`:'共 0 条字段数据';
        notice.textContent=fieldLabel?fieldLabel+' · '+count:count;
        if(!page.length) {
          const empty=filters.fieldCode===allWebCode?'当前查询范围内暂无已保存的网页。'
            :filters.fieldCode?`此字段在当前查询范围内暂无已存数据（${filters.fieldCode}）。`
            :Object.keys(filters).length?'没有符合这些条件的字段数据。可调整关键词或数据范围，再搜索。':'当前可查看的项目和研究尚无已存字段数据。进入非居改保字段目录，可查看可采集的字段。';
          results.innerHTML=`<p class="dc-empty">${h(empty)}</p>`;
          return;
        }
        const pages=Math.max(1,Math.ceil(data.total/pageSize));
        const pageTopic=topicFor(filters.fieldCode);
        const structured=pageTopic && page.some(row=>row.business);
        currentRows=structured && pageTopic==='rent'?page:[];
        const table=structured?businessTable(pageTopic,page,row=>compared.has(quoteId(row))):`<table class="fc-record-table" aria-label="字段数据结果">
          <thead><tr>${['字段名称','实际取值','项目 / 研究','记录对象','状态 / 版本','实际来源'].map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead>
          <tbody>${page.map(recordRow).join('')}</tbody></table>`;
        results.innerHTML=`<div class="dc-scroll" tabindex="0" aria-label="字段数据，可横向滚动">${table}</div>
          ${pages>1?`<nav class="dc-pager" aria-label="字段数据分页">${offset?button('上一页','page',Math.max(0,offset-pageSize)):''}<span>第 ${Math.floor(offset/pageSize)+1} / ${pages} 页</span>${data.nextOffset!=null?button('下一页','page',data.nextOffset):''}</nav>`:''}`;
        if(currentRows.length)drawComparison();
      } catch(error) {
        if(active!==task || !shell.isConnected || !valid())return;
        notice.textContent=error instanceof TypeError?'数据库连接失败，请检查服务后重试。':error.message || '查询失败，请重试。';
        notice.setAttribute('data-error','');
        results.innerHTML=button('重新查询字段数据','retry');
      } finally {if(active===task){active=null;results.removeAttribute('aria-busy');}}
    }
    form.elements.search.addEventListener('input',()=>{if(fieldOptions){fillFields();syncTopic();}});
    form.addEventListener('input',event=>{if(['dateFrom','dateTo'].includes(event.target.name))form.elements.dateTo.setCustomValidity('');});
    form.addEventListener('change',event=>{
      if(event.target.name==='fieldCode' && event.target.value){
        const code=event.target.value;
        setWebMode(false);form.elements.search.value='';fillFields(code);
      }
      if(event.target.name==='categoryId')linkedFilters(form,facets,'','');
      if(event.target.name==='groupId')linkedFilters(form,facets,form.elements.groupId.value,'');
      if(event.target.name==='fieldCode')syncTopic();
      if(event.target.name==='datesUnknown'){
        form.elements.dateTo.setCustomValidity('');setDatesUnknown();
      }
      if(form.elements.objectKey && [...recordFilters,'includeTest'].includes(event.target.name))void readObjectOptions();
      if(event.target.name==='scopeKind' || event.target.name==='fieldCode'){
        updateOverviewScope();
        if(!webMode && !form.elements.fieldCode.value && form.elements.scopeKind.value==='evidence')showEvidenceGuidance();
        else if(notice.dataset.selectField){delete notice.dataset.selectField;notice.textContent='点击搜索查看所选条件的记录。';}
      }
    });
    form.addEventListener('submit',event=>{
      event.preventDefault();event.stopPropagation();if(!valid())return;
      const next=queryFilters();
      if(topic){
        if(form.elements.objectKey?.value)next.objectKey=form.elements.objectKey.value;
        if(form.elements.datesUnknown.checked)next.datesUnknown=true;
        else {
          const from=form.elements.dateFrom.value,to=form.elements.dateTo.value;
          if(from && to && from>to){form.elements.dateTo.setCustomValidity('截止时间须晚于或等于起始时间。');form.elements.dateTo.reportValidity();return;}
          if(from)next.dateFrom=from+(topic==='region'?'-01-01':'');
          if(to)next.dateTo=to+(topic==='region'?'-12-31':'');
        }
      }
      if(JSON.stringify(next)!==JSON.stringify(filters))resetComparison();
      filters=next;updateOverviewScope();
      offset=0;persist();void load();
    });
    results.addEventListener('change',event=>{
      if(!valid() || !event.target.matches('[data-quote-index]'))return;
      const row=currentRows[Number(event.target.dataset.quoteIndex)];
      if(!row?.business)return;
      const id=quoteId(row);
      if(event.target.checked && compared.size<2)compared.set(id,row);
      else compared.delete(id);
      drawComparison();
    });
    shell.addEventListener('click',event=>{
      const control=event.target.closest('button[data-fc-action]');
      if(!control || !valid())return;
      const action=control.dataset.fcAction;
      if(action==='options-retry'){void loadFieldOptions();return;}
      if(action==='object-retry'){void readObjectOptions();return;}
      if(action==='clear-comparison'){compared.clear();drawComparison();return;}
      if(action==='reset' || action==='all-web')resetComparison();
      if(action==='all-web'){filters=webMode?{}:{fieldCode:allWebCode};offset=0;restoreControls();fillFacets();}
      if(action==='reset'){filters={};offset=0;restoreControls();fillFacets();}
      if(action==='page')offset=Number(control.dataset.value);
      persist();void load();
    });
    restoreControls();void loadFieldOptions();void load();
    return {destroy(){optionsRequest?.abort();optionTask?.abort();active?.controller.abort();active=null;shell.remove();}};
  }
  function mount(host,options) {
    const shell=document.createElement('div'), key='data-center-field-view-v2:'+options.accountId;
    shell.innerHTML='<nav class="fc-tabs" aria-label="字段查询方式"><button type="button" data-fc-tab="records">字段数据</button><button type="button" data-fc-tab="catalog">非居改保字段目录</button></nav><div data-fc-view></div>';
    host.append(shell);
    const outlet=shell.querySelector('[data-fc-view]');
    let view='',child=null,initial=options.initialFieldView || 'records';
    if(!options.initialFieldView && options.accountId)try{if(root.sessionStorage.getItem(key)==='catalog')initial='catalog';}catch{}
    function open(next,fieldCode='',recordFilters) {
      if(view===next || !options.valid())return;
      child?.destroy();view=next;
      for(const tab of shell.querySelectorAll('[data-fc-tab]')) {
        if(tab.dataset.fcTab===view)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');
      }
      if(options.accountId)try{root.sessionStorage.setItem(key,view);}catch{}
      child=view==='catalog'?mountCatalog(outlet,{...options,onFieldRecords:code=>open('records',code)})
        :mountRecords(outlet,{...options,initialFieldCode:fieldCode,initialRecordFilters:recordFilters});
    }
    shell.querySelector('nav').addEventListener('click',event=>{const tab=event.target.closest('[data-fc-tab]');if(tab)open(tab.dataset.fcTab);});
    open(initial,options.initialFieldCode||'',options.initialRecordFilters);
    return {destroy(){child?.destroy();shell.remove();}};
  }
  root.DatabaseCenterFields=Object.freeze({mount});
})(window);
