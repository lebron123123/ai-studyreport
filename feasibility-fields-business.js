/* Explicit, read-only selection from the project's maintained observations. */
(function (root) {
  'use strict';
  const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const topics={rent:'竞品报价',policy:'政策文件',region:'区域统计'};
  function mount(host,{scope,epoch,version,alive,onImport}) {
    const box=document.createElement('section');host.replaceChildren(box);
    box.innerHTML='<p class="ffdb-note">这里列出所属项目调查库中已核实的资料。选中后带入本轮待确认清单；已有内容保留，保存后仍需核对是否适用于本项目。</p>'
      +'<form class="ffdb-toolbar"><label>资料类型<select data-fb-topic>'+Object.entries(topics).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><label class="ffdb-search">关键词<input data-fb-search placeholder="房源、政策名称或统计地区"></label><button type="submit">搜索</button></form>'
      +'<p role="status" data-fb-status></p><div class="ffdb-table" data-fb-results></div><div class="ffdb-pagination" data-fb-pages></div><button type="button" class="ffdb-primary" data-fb-import disabled>带入本轮待确认清单</button>';
    const q=s=>box.querySelector(s),chosen=new Map();let disposed=false,number=0,controller,topic='rent',search='',offset=0,rows=[],busy=false;
    const valid=()=>!disposed&&box.isConnected&&alive();
    const notice=(message,error=false)=>{q('[data-fb-status]').textContent=message;q('[data-fb-status]').classList.toggle('ffdb-error',error);};
    function lock(on){busy=on;box.setAttribute('aria-busy',String(on));for(const el of box.querySelectorAll('button,select,input'))el.disabled=on||el.hasAttribute('data-fb-unavailable'); q('[data-fb-import]').disabled=on||!chosen.size;}
    async function request(extra,done){
      if(!valid()||busy)return;
      controller?.abort();controller=new AbortController();const id=++number;lock(true);
      try {
        const response=await fetch('/api/datacenter',{method:'POST',headers:{'Content-Type':'application/json',...authHeaders()},body:JSON.stringify({action:'businessResearchCandidates',...scope,epoch,expectedVersion:version,topic,offset,limit:20,search,...extra}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
        const data=await response.json().catch(()=>({}));if(!valid()||id!==number)return;
        if(!response.ok||!data.ok)throw Error(data.error||'调查库读取失败，请检查本机服务后再试。');
        if(data.researchId!==scope.researchId||data.runId!==scope.runId||data.epoch!==epoch||data.fieldVersion!==version)throw Error('研究轮次或数据版本已变化，请保存现有输入后重新打开。');
        done(data);
      } catch(error){if(valid()&&id===number)notice(error?.name==='TimeoutError'?'调查库读取超时，已有输入和选择保留。请稍后重新搜索。':error instanceof TypeError?'调查库连接中断，已有输入和选择保留。请检查本机服务。':error.message,true);}
      finally{if(valid()&&id===number)lock(false);}
    }
    function summary(r){const d=r.data||{};return r.topic==='rent'?[d.assetName,d.layoutName,d.surveyDate,'月报价 '+d.monthlyRent+' 元','面积 '+d.area+' ㎡',d.area>0?'单价 '+(d.monthlyRent/d.area).toFixed(2)+' 元/㎡/月':'',d.priceKind,d.areaBasis]:r.topic==='policy'?[d.title,d.documentNo,'发布 '+d.publicationDate,'生效 '+(d.effectiveFrom||'未填写'),d.effectStatus]:[d.regionName,d.period,d.fieldCode,String(d.value)+' '+d.unit,d.basis];}
    function show(data){
      rows=data.items||[];
      q('[data-fb-results]').innerHTML='<table aria-label="项目调查资料"><thead><tr><th>选择</th><th>调查内容</th><th>出处</th><th>带入指标数</th></tr></thead><tbody>'+rows.map((r,i)=>'<tr><td><input type="checkbox" data-fb-pick="'+i+'" aria-label="选择第 '+(offset+i+1)+' 条调查资料" '+(!r.fields?.length?'data-fb-unavailable disabled ':'')+(chosen.has(r.id)?'checked':'')+'></td><td>'+summary(r).filter(Boolean).map(h).join(' · ')+'<br><small>资料修订 '+h(r.revision)+'</small></td><td>'+h([r.data?.sourceNote,r.data?.sourceUrl].filter(Boolean).join(' · '))+'</td><td>'+h(r.fields?.length||0)+(!r.fields?.length?'<br><small>'+h(r.unavailableReason||'与本轮指标口径不一致，请先核对。')+'</small>':'')+'</td></tr>').join('')+'</tbody></table>'+(rows.length?'':'<p class="ffdb-empty">没有符合条件的已核实资料。可先到数据库中心的“业务数据维护”新增或核实资料。</p>');
      q('[data-fb-pages]').innerHTML=(offset?'<button type="button" data-fb-page="'+Math.max(0,offset-20)+'">上一页</button>':'')+'<span>共 '+h(data.total)+' 条 · 已选 '+chosen.size+' 条</span>'+(data.nextOffset!=null?'<button type="button" data-fb-page="'+data.nextOffset+'">下一页</button>':'');
      notice('选择适用的资料后带入清单，可跨页选择，最多 50 条。');
    }
    const load=()=>{notice('正在读取项目调查库…');void request({},show);};
    box.querySelector('form').onsubmit=e=>{e.preventDefault();if(busy)return;topic=q('[data-fb-topic]').value;search=q('[data-fb-search]').value.trim();offset=0;chosen.clear();load();};
    box.addEventListener('change',e=>{if(e.target.matches('[data-fb-pick]')){const r=rows[Number(e.target.dataset.fbPick)];if(!r?.fields?.length)return;if(e.target.checked){if(chosen.size>=50){e.target.checked=false;notice('一次最多选择 50 条，请分批带入。',true);return;}chosen.set(r.id,{id:r.id,revision:r.revision});}else chosen.delete(r.id);q('[data-fb-import]').disabled=!chosen.size;notice('已选择 '+chosen.size+' 条资料。');}});
    box.addEventListener('click',e=>{const b=e.target.closest('[data-fb-page]');if(b&&!busy){offset=Number(b.dataset.fbPage);load();}});
    q('[data-fb-import]').onclick=()=>{if(!chosen.size||busy)return;notice('正在重新核对所选资料的版本…');void request({selected:[...chosen.values()],offset:0},data=>onImport(data.items||[]));};
    load();
    return {dispose(){disposed=true;number++;controller?.abort();box.remove();}};
  }
  root.FeasibilityBusinessPicker=Object.freeze({mount});
})(globalThis);
