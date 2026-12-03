(function databaseCenterBusiness(root) {
  'use strict';
  const topics={rent:'竞品租金',policy:'政策文件',region:'区域统计'};
  const common=[['sourceUrl','原文网址','url'],['sourceNote','出处说明'],['status','核实状态','status'],['archived','归档停用','boolean'],['changeReason','修改原因']];
  const fields={
    rent:[['assetId','房源编号'],['assetName','房源名称'],['layoutId','户型编号'],['layoutName','户型名称'],['listingId','挂牌编号'],['listingName','挂牌名称'],['batchId','调查批次'],['surveyDate','调查日期','date'],['monthlyRent','月报价（元/月）','number'],['area','面积（㎡）','number'],['areaBasis','面积口径'],['priceKind','报价口径','price'],['district','行政区'],['street','街道']],
    policy:[['policyId','政策编号'],['title','政策名称'],['documentNo','文号'],['publicationDate','发布日期','date'],['effectiveFrom','生效日期','date'],['effectiveTo','失效日期','date'],['effectStatus','效力状态','effect'],['issuer','发布机关'],['region','适用地区'],['applicableScope','适用范围'],['verificationNote','效力核实依据']],
    region:[['regionId','区域编号'],['regionName','区域名称'],['fieldCode','统计指标','field'],['period','统计期间'],['value','指标数值','number'],['unit','单位'],['basis','统计口径'],['revisionLabel','发布版本'],['publicationDate','发布日期','date']]
  };
  const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const display=v=>v===null||v===undefined||v===''?'—':String(v);
  const timeLabel=v=>{if(!v)return '—';const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString('zh-CN',{hour12:false}):'时间未记录';};
  const columns=topic=>[...fields[topic],...common];
  const label=key=>Object.values(fields).flat().concat(common,[['id','记录编号'],['expectedRevision','修改前版本']]).find(x=>x[0]===key)?.[1]||key;
  const safeUrl=value=>{try{const u=new URL(value);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}};
  const source=d=>(safeUrl(d.sourceUrl)?`<a href="${h(safeUrl(d.sourceUrl))}" target="_blank" rel="noopener noreferrer">查看原文</a>`:'')+`<small>${h(d.sourceNote||(!d.sourceUrl?'未填写出处':''))}</small>`;
  const btn=(name,action,value='',cls='')=>`<button type="button" class="${cls}" data-bm-action="${action}" data-value="${h(value)}">${h(name)}</button>`;
  const statusLabel=s=>({candidate:'待核实',confirmed:'已确认'}[s]||s||'待核实');
  const table=(heads,rows,name)=>`<div class="dc-scroll"><table aria-label="${h(name)}"><thead><tr>${heads.map(x=>`<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('')||`<tr><td colspan="${heads.length}">暂无记录。可以新建或导入真实资料。</td></tr>`}</tbody></table></div>`;
  const visibleFields=topic=>columns(topic).filter(([key])=>!['assetId','layoutId','listingId','policyId','regionId','changeReason'].includes(key));
  function readableValue(key,value) {
    if(key==='status')return statusLabel(value);
    if(key==='archived')return value?'是':'否';
    if(key==='sourceUrl'&&safeUrl(value))return `<a href="${h(safeUrl(value))}" target="_blank" rel="noopener noreferrer">${h(value)}</a>`;
    return h(display(value));
  }
  function recordDetails(topic,data,previous) {
    const defs=visibleFields(topic),changed=previous?defs.filter(([key])=>String(data[key]??'')!==String(previous[key]??'')):defs.filter(([key])=>data[key]!==undefined&&data[key]!==null&&data[key]!=='');
    if(topic==='rent'&&!previous&&data.area>0)changed.splice(4,0,['unitRent','月租金单价（元/㎡/月）']);
    return `<dl class="bm-values">${changed.map(([key,name])=>{const value=key==='unitRent'?Number(data.monthlyRent/data.area).toFixed(2):data[key];return `<div><dt>${h(name)}</dt><dd>${previous?`<span class="bm-old">${readableValue(key,previous[key])}</span><span aria-label="改为"> → </span>`:''}${readableValue(key,value)}</dd></div>`;}).join('')||'<div><dd>本版本业务内容没有变化。</dd></div>'}</dl>`;
  }
  function parseDelimited(text,topic) {
    text=String(text||'').replace(/^\uFEFF/,'');
    if(text.length>2*1024*1024)throw Error('一次最多导入 2 MB，请分批导入。');
    const first=text.split(/\r?\n/,1)[0],delimiter=first.includes('\t')?'\t':',';
    let quoted=false,after=false,cell='',row=[],rows=[];
    for(let i=0;i<=text.length;i++) {
      const c=text[i];
      if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;after=true;}}else if(c===undefined)throw Error('引号没有结束，请检查导入文件。');else cell+=c;continue;}
      if(c==='"'&&!cell&&!after){quoted=true;continue;}
      if(c===delimiter||c==='\n'||c==='\r'||c===undefined){row.push(cell);cell='';after=false;if(c!==delimiter){if(row.some(x=>x!==''))rows.push(row);row=[];if(c==='\r'&&text[i+1]==='\n')i++;}continue;}
      if(after)throw Error('结束引号后只能是分隔符，请重新导出 CSV。');
      cell+=c;
    }
    if(rows.length<2)throw Error('需要表头和至少一行数据。');
    if(rows.length>501)throw Error('一次最多导入 500 行，请拆成几批。');
    const defs=[...columns(topic),['unitRent','月租金单价（元/㎡/月）','number'],['id','记录编号'],['expectedRevision','修改前版本','number']];
    const names=rows.shift().map(x=>x.trim());
    const keys=names.map(n=>defs.find(d=>d[0]===n||d[1]===n)?.[0]);
    if(keys.some(x=>!x))throw Error('不认识这些列：'+names.filter((_,i)=>!keys[i]).join('、')+'。请使用本页模板。');
    if(new Set(keys).size!==keys.length)throw Error('表头有重复列，请保留每个字段一列。');
    return rows.map((r,i)=>{
      if(r.length!==keys.length)throw Error(`第 ${i+2} 行列数与表头不一致。`);
      return Object.fromEntries(r.map((value,j)=>{
        const key=keys[j],type=defs.find(x=>x[0]===key)?.[2];
        if(type==='number'&&value.trim()!==''){if(!Number.isFinite(Number(value)))throw Error(`第 ${i+2} 行的“${label(key)}”不是数值。`);value=Number(value);}
        if(type==='boolean'){if(!['','false','true','否','是'].includes(value))throw Error(`第 ${i+2} 行的归档停用应为是或否。`);value=['true','是'].includes(value);}
        if(type==='status')value=({'待核实':'candidate','已确认':'confirmed'}[value]||value||'candidate');
        return [key,value];
      }));
    });
  }
  function csv(headers,rows) {
    const cell=v=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    return '\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
  }
  function download(name,text) {
    const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function mount(host,{request,accountId,valid=()=>true,onFieldRecords}={}) {
    const shell=document.createElement('section');shell.className='dc-business';
    shell.innerHTML=`<p class="dc-note">按项目长期保存调查资料。每次新调查留一笔记录；改错保留原版本。确认后的资料仍需在可研中选择采用。</p>
      <div class="bm-scope"><label>所属项目<select data-bm-project aria-label="维护所属项目"><option value="">正在读取项目…</option></select></label><label>数据类型<select data-bm-topic>${Object.entries(topics).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>${btn('重新读取项目','projects')}</div>
      <div class="fc-tabs">${btn('记录查询与维护','view','records')}${btn('批量导入','view','import')}${btn('期间统计','view','summary')}</div>
      <div role="status" aria-live="polite" class="dc-status" data-bm-status></div><div data-bm-content></div>`;
    host.append(shell);
    const q=s=>shell.querySelector(s),content=q('[data-bm-content]');
    const storageKey='data-center-business-filters:'+accountId;
    const receiptKey='data-center-business-receipt:'+accountId;
    let projectId='',topic='rent',mode='records',filters={},projects=[],fieldOptions=[],objects={},offset=0,items=[],version=0,editable=false;
    let destroyed=false,seq=0,controller=null,pendingWrite=false,dirty=false,preview=null,previewRows=null,unknown=null,editRecord=null,inputVersion=0;
    try{const saved=JSON.parse(sessionStorage.getItem(storageKey));if(saved&&topics[saved.topic])topic=saved.topic;if(typeof saved?.projectId==='string')projectId=saved.projectId;if(saved?.filters&&typeof saved.filters==='object')filters=saved.filters;}catch{}
    try{const saved=JSON.parse(sessionStorage.getItem(receiptKey));if(saved&&saved.projectId&&topics[saved.topic]&&saved.requestId){unknown=saved;projectId=saved.projectId;topic=saved.topic;}}catch{}
    q('[data-bm-topic]').value=topic;
    const current=()=>!destroyed&&shell.isConnected&&valid();
    const notice=(message,error=false)=>{q('[data-bm-status]').textContent=message;q('[data-bm-status]').toggleAttribute('data-error',error);};
    function persist(){try{sessionStorage.setItem(storageKey,JSON.stringify({projectId,topic,filters}));}catch{}}
    function canLeave(){if(pendingWrite){notice('正在保存，请等保存结果返回。');return false;}if(unknown){notice('上次保存结果尚未确认，请先查询保存结果。',true);return false;}return !dirty||root.confirm('当前内容还没保存，确定离开吗？');}
    function writeLock(locked){for(const control of shell.querySelectorAll('input,select,textarea,button')){if(locked&&!control.disabled){control.disabled=true;control.setAttribute('data-bm-write-lock','');}else if(!locked&&control.hasAttribute('data-bm-write-lock')){control.disabled=false;control.removeAttribute('data-bm-write-lock');}}}
    async function run(payload,success,{write=false}={}) {
      if(!current()||pendingWrite)return;
      if(controller)controller.abort();controller=new AbortController();const id=++seq,abort=controller;
      if(write){pendingWrite=true;writeLock(true);}
      shell.setAttribute('aria-busy','true');
      try{const data=await request(payload,{signal:abort.signal});if(!current()||id!==seq)return;if(data?.ok===false)throw Error(data.error||'操作未完成');if(write){pendingWrite=false;writeLock(false);}await success(data);}
      catch(error){if(!current()||id!==seq)return;notice(error instanceof TypeError?'数据库连接中断，请检查本机服务。':error.message||'操作失败，请重试。',true);if(write){pendingWrite=false;writeLock(false);if([400,403,404,409,422].includes(error.status)){unknown=null;try{sessionStorage.removeItem(receiptKey);}catch{}preview=null;q('[data-bm-preview]')?.replaceChildren();notice(error.message+' 请重新检查并预览。',true);}else{unknown={projectId:payload.projectId,topic:payload.topic,requestId:payload.requestId};renderUnknown();}}}
      finally{if(id===seq){pendingWrite=false;if(write)writeLock(false);shell.removeAttribute('aria-busy');}}
    }
    function renderUnknown(){preview=null;content.innerHTML=`<p class="dc-attention">保存请求已发出，但结果尚未确认。请查询这一次请求的结果，避免重复保存。</p><p>请求编号：${h(unknown.requestId)}</p>${btn('查询保存结果','receipt')}`;}
    function renderTabs(){for(const b of shell.querySelectorAll('[data-bm-action="view"]')){b.toggleAttribute('aria-current',b.dataset.value===mode);if(b.dataset.value===mode)b.setAttribute('aria-current','page');}q('[data-bm-project]').disabled=pendingWrite;q('[data-bm-topic]').disabled=pendingWrite;}
    function selectOptions(list,value,placeholder='全部'){return `<option value="">${placeholder}</option>`+(list||[]).map(x=>`<option value="${h(x.id)}" ${x.id===value?'selected':''}>${h(x.name||x.label||x.id)}</option>`).join('');}
    function filterForm(){return `<form data-bm-search><label>关键词<input name="search" value="${h(filters.search)}" placeholder="房源、政策或地区"></label>${topic==='rent'?`<label>房源<select name="assetId">${selectOptions(objects.assets,filters.assetId)}</select></label>`:''}<label>${topic==='rent'?'调查':'发布'}开始日期<input name="dateFrom" type="date" value="${h(filters.dateFrom)}"></label><label>${topic==='rent'?'调查':'发布'}结束日期<input name="dateTo" type="date" value="${h(filters.dateTo)}"></label>${topic==='region'?`<label>统计期间<input name="period" value="${h(filters.period)}" placeholder="2025 或 2025-Q1"></label>`:''}${topic==='policy'?`<label>查看哪一天适用的政策<input type="date" name="asOf" value="${h(filters.asOf)}"></label>`:''}<label>核实状态<select name="status"><option value="">全部</option><option value="candidate" ${filters.status==='candidate'?'selected':''}>待核实</option><option value="confirmed" ${filters.status==='confirmed'?'selected':''}>已确认</option></select></label><label class="bm-check"><input type="checkbox" name="includeArchived" ${filters.includeArchived?'checked':''}>包含已归档</label><div class="bm-tools"><button class="dc-primary" type="submit">${mode==='summary'?'统计':'搜索'}</button>${btn('重置','reset')}</div></form>`;}
    function draw(){renderTabs();if(unknown){renderUnknown();return;}if(!projectId){content.innerHTML='<p class="dc-empty">请先选择所属项目。</p>';return;}preview=null;previewRows=null;dirty=false;editRecord=null;
      if(mode==='import'){drawImport();return;}
      content.innerHTML=filterForm()+`<div class="bm-tools">${mode==='records'?(editable?btn('新增记录','new'):'')+btn('导出当前筛选全部明细','export')+(onFieldRecords?btn('在字段与来源中查询','field-records'):''):`<label>比较周期<select data-bm-period><option value="year">按年</option><option value="quarter">按季度</option><option value="month">按月</option></select></label><p class="dc-note">只比较已确认、同一口径的数据。缺数及不一致记录分别说明；季度数据不混成全年数据。</p>`}</div><div data-bm-results></div>`;
      loadRows();
    }
    function rowMarkup(record,operations=true){const d=record.data||{},cells=topic==='rent'?[d.assetName,d.layoutName,d.surveyDate,d.monthlyRent,d.area,d.monthlyRent!=null&&d.area>0?(d.monthlyRent/d.area).toFixed(2):'',d.areaBasis,d.priceKind,d.batchId]:topic==='policy'?[d.title,d.documentNo,d.publicationDate,d.effectiveFrom,d.effectiveTo,d.effectStatus,d.region,d.issuer]:[d.regionName,fieldOptions.find(f=>f.code===d.fieldCode)?.label||d.fieldCode,d.period,d.value,d.unit,d.basis,d.revisionLabel];return `<tr>${cells.map(x=>`<td>${h(display(x))}</td>`).join('')}<td>${h(statusLabel(d.status))}${d.archived?' · 已归档':''}</td><td>${source(d)}</td>${operations?`<td>${editable?btn('修改','edit',record.id)+(topic==='rent'?btn('再记一次调查','repeat',record.id):''):''}${btn('修改记录','history',record.id)}</td>`:''}</tr>`;}
    function rowHeads(operations=true){return [...(topic==='rent'?['房源','户型','调查日期','月报价（元/月）','面积（㎡）','单价（元/㎡/月）','面积口径','报价口径','批次']:topic==='policy'?['政策','文号','发布日期','生效日期','失效日期','效力状态','地区','发布机关']:['地区','指标','统计期间','数值','单位','统计口径','发布版本']),'核实状态','出处',...(operations?['操作']:[])];}
    function loadRows(){notice('正在读取…');const payload={action:mode==='summary'?'businessSummary':'businessRows',projectId,topic,filters,offset,limit:20,...(mode==='summary'?{groupBy:q('[data-bm-period]').value}:{})};run(payload,data=>{
      version=data.version;editable=!!data.canEdit;objects=data.objects||objects;if(data.regionalIndicators)fieldOptions=data.regionalIndicators.map(f=>({...f,kind:'number'}));
      if(mode==='summary'){renderSummary(data);return;}
      items=data.items||[];const target=q('[data-bm-results]');target.innerHTML=table(rowHeads(),items.map(r=>rowMarkup(r)),'业务记录')+`<div class="dc-pager">${offset?btn('上一页','page',Math.max(0,offset-20)):''}<span>共 ${h(data.total)} 条 · 第 ${Math.floor(offset/20)+1} 页</span>${data.nextOffset!=null?btn('下一页','page',data.nextOffset):''}</div>`;
      const asset=q('select[name="assetId"]');if(asset)asset.innerHTML=selectOptions(objects.assets,filters.assetId);
      notice(`已读取 ${data.total} 条记录。${editable?'修改将保留历史版本。':'你有查看权限。'}`);
    });}
    function renderSummary(data){const groups=data.groups||[];q('[data-bm-results]').innerHTML=`<p class="dc-note">${h(data.method||'按相同期间和口径分别统计。')}</p>`+table(['分组 / 口径','期间','样本数','结果','核对明细'],groups.map((g,i)=>`<tr><td>${h(g.label||'未命名分组')}<small>口径：${h(g.basis||'未填写')} · 单位：${h(g.unit||(topic==='policy'?'条':'未填写'))}</small></td><td>${h(g.period)}${topic==='region'?`<small>${g.period?.includes('-Q')?'季度数据':g.period?.includes('-')?'月度数据':'年度数据'}</small>`:''}</td><td>${h(g.count??g.sampleCount)}</td><td>${h(g.meanUnitRent!=null?`单价均值 ${g.meanUnitRent}；按面积加权 ${g.weightedUnitRent} 元/㎡/月`:g.value!=null?`${g.value} ${g.unit||''}`:g.summary||`记录 ${g.count??0} 条`)}</td><td>${btn('参与记录','summary-detail',i)}</td></tr>`),'期间统计')+`<details><summary>未计入或需单独核对 ${data.excluded?.length||0} 条</summary>${[...new Set((data.excluded||[]).map(r=>r.reason))].map(reason=>`<p>${h(reason)}（${data.excluded.filter(r=>r.reason===reason).length} 条）</p>`).join('')}${data.excluded?.length?btn('查看未计入记录','excluded-detail'):''}</details><div data-bm-drill></div>`;
      shell._summary=data;notice(`完成 ${groups.length} 组统计，可逐组核对参与记录。`);
    }
    function drawImport(){content.innerHTML=`<p>先下载模板，填好后上传 CSV，或直接粘贴 Excel 表格（包含表头）。同一房源、户型和挂牌沿用原编号；次日调查保留同一挂牌编号并填写新的调查日期。新增对象的编号可用您自己的固定台账号，例如“甲楼”“甲楼一房”“甲楼101”，以后保持一致即可。已有对象可先下载编号对照表。</p><div class="bm-tools">${btn('下载空白模板','template')}${topic==='rent'?btn('下载已有房源和户型编号','objects'):''}<label>选择 CSV 文件<input data-bm-file type="file" accept=".csv,.tsv,.txt" ${editable?'':'disabled'}></label></div><label>表格内容<textarea data-bm-import rows="9" placeholder="将包含表头的表格粘贴到这里" ${editable?'':'disabled'}></textarea></label><p class="dc-note">一次最多 500 行、2 MB。先预览，确认没有错误后才能入库。重复的原记录会跳过，内容变化需要通过“修改”保留修订记录。</p>${btn('检查并预览','preview-import','','dc-primary')}<div data-bm-preview></div>`;q('[data-bm-action="preview-import"]').disabled=!editable;}
    function inputFor([key,name,type],value=''){if(type==='status'||type==='effect'||type==='price'||type==='boolean'||type==='field'){const choices=type==='status'?[['candidate','待核实'],['confirmed','已确认']]:type==='effect'?[['未核实','未核实'],['现行','现行'],['废止','废止']]:type==='price'?[['挂牌','挂牌'],['成交','成交']]:type==='boolean'?[['false','否'],['true','是']]:fieldOptions.filter(f=>f.code.startsWith('T008.')&&['number','integer'].includes(f.kind)&&f.code!=='T008.stat_year').map(f=>[f.code,f.label+'（'+f.unit+'）']);return `<label>${h(name)}<select name="${key}" aria-label="${h(name)}">${choices.map(([v,n])=>`<option value="${h(v)}" ${String(value)===v?'selected':''}>${h(n)}</option>`).join('')}</select></label>`;}return `<label>${h(name)}<input name="${key}" type="${type==='number'?'number':type==='date'?'date':type==='url'?'url':'text'}" ${type==='number'?'step="any"':''} value="${h(value)}" maxlength="2000" ${key==='period'?'placeholder="2025 或 2025-Q1 或 2025-01"':''}></label>`;}
    function objectPicker(kind,name,d){const key=kind+'Id',nameKey=kind+'Name',list=(objects[kind==='asset'?'assets':kind==='layout'?'layouts':'listings']||[]),currentId=d[key];return `<fieldset class="bm-object"><legend>${name}</legend><label>选择已有${name}<select data-bm-object="${kind}" name="${key}"><option value="">新建${name}</option>${list.map(x=>`<option value="${h(x.id)}" ${x.id===currentId?'selected':''}>${h(x.name||x.label||x.id)}</option>`).join('')}${currentId&&!list.some(x=>x.id===currentId)?`<option selected value="${h(currentId)}">${h(d[nameKey]||currentId)}</option>`:''}</select></label>${inputFor([nameKey,name+'名称'],d[nameKey])}</fieldset>`;}
    function drawEditor(record){editRecord=record?.id?record:null;mode='editor';renderTabs();const d=record?.data||{status:'candidate',areaBasis:'建筑面积',priceKind:'挂牌',effectStatus:'未核实'};let defs=columns(topic);if(topic==='rent')defs=defs.filter(([k])=>!['assetId','assetName','layoutId','layoutName','listingId','listingName'].includes(k));if(!editRecord)defs=defs.filter(([k])=>!['archived','changeReason'].includes(k));content.innerHTML=`<div class="bm-tools"><h4>${editRecord?'修改已有记录':'新增'+topics[topic]}</h4>${btn('返回列表','back')}</div><p class="dc-note">${editRecord?'修改前版本 '+record.revision+'。请填写修改原因；归档后保留原记录和历史。':'调查编号用于长期认出同一对象，选择已有房源后不用重复创建。'}</p><form data-bm-editor>${topic==='rent'?objectPicker('asset','房源',d)+objectPicker('layout','户型',d)+objectPicker('listing','挂牌',d):''}${defs.map(f=>inputFor(f,d[f[0]])).join('')}<div class="bm-tools"><button type="submit" class="dc-primary">检查并预览</button></div></form><div data-bm-preview></div>`;dirty=false;if(topic==='rent')syncObjects();}
    function syncObjects(changed) {
      const kinds=['asset','layout','listing'];
      for(const [index,kind] of kinds.entries()) {
        const select=q('[name="'+kind+'Id"]'),name=q('[name="'+kind+'Name"]');if(!select||!name)continue;
        const parentChanged=changed&&kinds.indexOf(changed)<index;
        const currentId=parentChanged?'':select.value,asset=q('[name="assetId"]').value,layout=q('[name="layoutId"]').value;
        const list=(objects[kind==='asset'?'assets':kind==='layout'?'layouts':'listings']||[]).filter(x=>(!x.assetId||x.assetId===asset)&&(!x.layoutId||x.layoutId===layout));
        select.innerHTML=selectOptions(list,currentId,'新建'+({asset:'房源',layout:'户型',listing:'挂牌'}[kind]));
        const selected=list.find(x=>x.id===select.value);name.readOnly=!!selected;
        if(selected)name.value=selected.name||selected.label||'';
        else if(parentChanged||changed===kind)name.value='';
      }
    }
    function editorRows(){const data=Object.fromEntries(new FormData(q('[data-bm-editor]')));for(const [k,,type]of columns(topic)){if(type==='number'&&data[k]!=='')data[k]=Number(data[k]);if(type==='boolean')data[k]=data[k]==='true';}if(topic==='rent')for(const kind of ['asset','layout','listing'])if(!data[kind+'Id'])data[kind+'Id']=kind+'-'+root.crypto.randomUUID();if(editRecord){data.id=editRecord.id;data.expectedRevision=editRecord.revision;}return [data];}
    function showPreview(data,rows){preview=data;previewRows=rows;const counts=data.counts||{};const target=q('[data-bm-preview]');target.innerHTML=`<h4>入库前核对</h4><p>${Object.entries(counts).map(([k,v])=>`${({create:'新增',update:'修改',duplicate:'重复跳过',error:'错误'}[k]||k)} ${v}`).map(h).join(' · ')}</p>`+table(['行','处理','内容','检查结果'],(data.rows||[]).map(r=>`<tr><td>${h(r.line)}</td><td>${h({create:'新增',update:'修改',duplicate:'重复跳过',error:'错误'}[r.action]||r.action)}</td><td>${recordDetails(topic,r.record?.data||r.record||rows[r.line-1]||{})}</td><td>${h((r.errors||[]).join('；')||'通过')}</td></tr>`),'导入预览')+btn('确认保存到数据库','commit','','dc-primary');q('[data-bm-action="commit"]').disabled=!data.canCommit;notice(data.canCommit?'预览完成，请核对后确认保存。':'请按错误行修改后重新预览。',!data.canCommit);}
    function previewInput(rows){if(!editable)return;const stamp=inputVersion;dirty=true;notice('正在检查数据格式、来源和重复记录…');run({action:'businessPreview',projectId,topic,rows},data=>{if(stamp!==inputVersion){notice('检查期间内容有变化，请重新检查并预览。');return;}showPreview(data,rows);});}
    async function loadProjects(){notice('正在读取有权限的项目…');run({action:'businessProjects',offset:0,limit:200},async data=>{const stamp=seq,list=[...(data.items||[])];let next=data.nextOffset,previous=-1;while(next!=null){if(next<=previous)throw Error('项目分页返回异常，请重新读取。');previous=next;const page=await request({action:'businessProjects',offset:next,limit:200},{signal:controller.signal});if(!current()||stamp!==seq)return;if(!page.ok)throw Error(page.error||'项目读取失败');list.push(...page.items);next=page.nextOffset;}projects=list;if(!unknown&&!projects.some(p=>p.projectId===projectId))projectId='';if(data.regionalIndicators)fieldOptions=data.regionalIndicators.map(f=>({...f,kind:'number'}));q('[data-bm-project]').innerHTML='<option value="">请选择项目</option>'+projects.map(p=>`<option value="${h(p.projectId)}" ${p.projectId===projectId?'selected':''}>${h(p.name)}</option>`).join('');editable=!!projects.find(p=>p.projectId===projectId)?.canEdit;notice(projects.length?'请选择项目后维护资料。':'没有可访问的项目，请先在项目台账建立项目。');if(projectId||unknown)draw();else content.innerHTML='<p class="dc-empty">请选择所属项目，资料会保存在该项目下。</p>';});}
    shell.addEventListener('submit',event=>{event.preventDefault();event.stopPropagation();if(!current()||pendingWrite)return;try{if(event.target.matches('[data-bm-search]')){filters={};for(const [k,v]of new FormData(event.target))if(v)filters[k]=k==='includeArchived'?true:v;offset=0;persist();loadRows();}if(event.target.matches('[data-bm-editor]'))previewInput(editorRows());}catch(e){notice(e.message,true);}});
    shell.addEventListener('input',event=>{if(event.target.closest('[data-bm-editor]')||event.target.matches('[data-bm-import]')){inputVersion++;dirty=true;preview=null;q('[data-bm-preview]').replaceChildren();}});
    shell.addEventListener('change',async event=>{
      const target=event.target;
      if(target.matches('[data-bm-project],[data-bm-topic]')){if(!canLeave()){q('[data-bm-project]').value=projectId;q('[data-bm-topic]').value=topic;return;}projectId=q('[data-bm-project]').value;topic=q('[data-bm-topic]').value;editable=!!projects.find(p=>p.projectId===projectId)?.canEdit;filters={};objects={};offset=0;mode='records';persist();draw();}
      if(target.matches('[data-bm-period]'))loadRows();
      if(target.matches('[data-bm-object]')){syncObjects(target.dataset.bmObject);inputVersion++;dirty=true;preview=null;q('[data-bm-preview]').replaceChildren();}
      if(target.matches('[data-bm-file]')){const file=target.files?.[0];if(!file)return;const who=projectId,what=topic;if(file.size>2*1024*1024){notice('文件超过 2 MB，请拆分后导入。',true);return;}try{const data=await file.text();if(!current()||who!==projectId||what!==topic||mode!=='import')return;if(data.includes('\uFFFD'))throw Error('文件编码无法识别，请在 Excel 中另存为 CSV UTF-8。');q('[data-bm-import]').value=data;inputVersion++;dirty=true;preview=null;q('[data-bm-preview]').replaceChildren();notice('文件已读取，请点击检查并预览。');}catch(e){notice(e.message,true);}}
    });
    shell.addEventListener('click',event=>{const target=event.target.closest('[data-bm-action]');if(!target||!current()||pendingWrite)return;const key=target.dataset.bmAction,value=target.dataset.value;
      try{
        if(['view','new','back','edit','repeat','projects','reset'].includes(key)&&!canLeave())return;
        if(key==='projects'){loadProjects();return;}
        if(key==='view'){mode=value;offset=0;draw();}
        if(key==='reset'){filters={};offset=0;persist();draw();}
        if(key==='back'){mode='records';draw();}
        if(key==='page'){offset=Number(value);loadRows();}
        if(key==='new'&&editable)drawEditor();
        if(key==='repeat'&&editable){const record=items.find(x=>x.id===value);if(record){drawEditor({data:{...record.data,surveyDate:'',batchId:'',status:'candidate',archived:false}});}}
        if(key==='edit'&&editable){const record=items.find(x=>x.id===value);if(record)drawEditor(record);}
        if(key==='objects'){const rows=[...(objects.assets||[]).map(x=>['房源',x.id,x.name,'','']),...(objects.layouts||[]).map(x=>['户型',x.id,x.name,x.assetId||'','']),...(objects.listings||[]).map(x=>['挂牌',x.id,x.name,x.assetId||'',x.layoutId||''])];download('已有房源户型挂牌编号.csv',csv(['类型','编号','名称','所属房源编号','所属户型编号'],rows));}
        if(key==='template')download(topics[topic]+'导入模板.csv',csv(columns(topic).map(x=>x[1]),[]));
        if(key==='preview-import')previewInput(parseDelimited(q('[data-bm-import]').value,topic));
        if(key==='commit'&&preview?.canCommit){const payload={action:'businessCommit',projectId,topic,rows:previewRows,expectedVersion:preview.version,digest:preview.digest,requestId:root.crypto.randomUUID()};unknown={projectId,topic,requestId:payload.requestId};try{sessionStorage.setItem(receiptKey,JSON.stringify(unknown));}catch{}preview=null;target.disabled=true;notice('正在保存…');run(payload,data=>{dirty=false;unknown=null;try{sessionStorage.removeItem(receiptKey);}catch{}mode='records';draw();notice('已保存到数据库，重复资料已跳过。');},{write:true});}
        if(key==='receipt'&&unknown)run({action:'businessReceipt',projectId:unknown.projectId,requestId:unknown.requestId},data=>{if(data.found){unknown=null;try{sessionStorage.removeItem(receiptKey);}catch{}dirty=false;mode='records';draw();notice('已查到这次保存的结果。');}else notice('暂未查到保存结果。保留当前请求编号，稍后继续查询；本页没有补发。',true);});
        if(key==='export'){notice('正在导出当前筛选的全部明细…');run({action:'businessExport',projectId,topic,filters},data=>{const rows=data.items||[],defs=[['id','记录编号'],['expectedRevision','修改前版本'],...columns(topic),...(topic==='rent'?[['unitRent','月租金单价（元/㎡/月）']]:[])];download(topics[topic]+'查询明细.csv',csv(defs.map(x=>x[1]),rows.map(r=>defs.map(([k])=>k==='id'?r.id:k==='expectedRevision'?r.revision:k==='status'?statusLabel(r.data?.status):k==='archived'?(r.data?.archived?'是':'否'):k==='unitRent'&&r.data?.area>0?Math.round(r.data.monthlyRent/r.data.area*100)/100:r.data?.[k]))));notice(`已导出 ${rows.length} 条当前筛选明细。`);});}
        if(key==='history')run({action:'businessHistory',projectId,topic,id:value},data=>{const revisions=[...(data.items||[])].sort((a,b)=>a.revision-b.revision);content.innerHTML=`${btn('返回列表','back')}<h4>修改记录</h4>`+table(['版本','修改时间 / 原因','本次变化'],revisions.map((r,i)=>`<tr><td>第 ${h(r.revision)} 版</td><td>${h(timeLabel(r.changedAt||r.updatedAt||r.createdAt))}<small>${h(r.changeReason||r.data?.changeReason||(i===0?'首次入库':'未填写修改原因'))}</small></td><td>${recordDetails(topic,r.data||{},i?revisions[i-1].data||{}:null)}</td></tr>`).reverse(),'修改历史');});
        if(key==='excluded-detail'){const excluded=shell._summary?.excluded||[];run({action:'businessExport',projectId,topic,filters},data=>{const reasons=new Map(excluded.map(r=>[r.id,r.reason])),rows=(data.items||[]).filter(r=>reasons.has(r.id));q('[data-bm-drill]').innerHTML='<h4>未计入的记录及原因</h4>'+table([...rowHeads(false),'未计入原因'],rows.map(r=>rowMarkup(r,false).replace('</tr>',`<td>${h(reasons.get(r.id))}</td></tr>`)),'未计入记录');});}
        if(key==='summary-detail'){const group=shell._summary?.groups?.[Number(value)];if(!group)return;run({action:'businessExport',projectId,topic,filters},data=>{const ids=new Set(group.recordIds||[]),rows=(data.items||[]).filter(r=>ids.has(r.id));q('[data-bm-drill]').innerHTML=`<h4>${h(group.label||group.key)} · 参与记录 ${rows.length} 条</h4>`+table(rowHeads(false),rows.map(r=>rowMarkup(r,false)),'统计参与记录');});}
        if(key==='field-records')onFieldRecords?.(topic==='rent'?'T012.monthly_unit':topic==='policy'?'T003.policy_basis':'T008.gdp');
      }catch(e){notice(e.message,true);}
    });
    void request({action:'fieldOptions'},{}).then(data=>{if(current())fieldOptions=data.fields||[];}).catch(()=>{if(current())notice('统计指标目录暂未读到，重新进入页面可再读取。',true);});
    loadProjects();
    const beforeUnload=event=>{if(current()&&(dirty||pendingWrite||unknown)){event.preventDefault();event.returnValue='';}};
    root.addEventListener('beforeunload',beforeUnload);
    return {canLeave,destroy(){destroyed=true;seq++;controller?.abort();root.removeEventListener('beforeunload',beforeUnload);shell.remove();}};
  }
  root.DatabaseCenterBusiness=Object.freeze({mount,parseDelimited,csv});
})(window);
