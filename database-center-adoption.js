(function databaseCenterAdoption(root) {
  'use strict';
  const esc = x => String(x ?? '').replace(/[<>&"']/g, ch=>({'<':'&lt;', '>':'&gt;', '&':'&amp;', '"':'&quot;', "'":'&#39;'}[ch]));
  const option = (value,label,selected) => `<option value="${esc(value)}"${selected?' selected':''}>${esc(label)}</option>`;
  const caption = c=>`${c.title || '研究'} · 第 ${c.ordinal ?? '—'} 轮 · 字段版 ${c.fieldVersion}`;
  const show = x=>x == null || x === '' ? '—' : esc(x);

  function mount(host,{detail,request,alive,onSaved,onReload}) {
    if (!detail.canAdopt) return null;
    const choices = detail.candidates || [];
    if (!choices.length) {
      host.innerHTML='<p class="dc-note">该正式项目暂无可采用的关联研究轮次。</p>';
      return null;
    }
    const current = detail.project.adoption;
    const chosen = choices.findIndex(c=>c.researchId===current?.researchId && c.runId===current?.runId);
    const projectId = detail.project.projectId;
    let controller = null, dirty = false, approved = false, writing = false, closed = false;
    let candidate = null, draft = null;
    host.className='dc-detail';
    host.innerHTML=`<details><summary>设置统计采用版本</summary><div class="dc-adoption">
      <label>关联研究轮次 <select data-dc-candidate>${option('','选择要核对的研究轮次',chosen<0)}${choices.map((c,i)=>option(i,caption(c),i===chosen)).join('')}</select></label>
      <button type="button" data-preview>核对候选版本</button><p class="dc-note" data-adoption-status role="status"></p>
      <div data-mappings></div></div></details>`;
    const el = q=>host.querySelector(q);
    const status = el('[data-adoption-status]');
    function notify(message,error=false) {status.textContent=message;status.toggleAttribute('data-error',error);}
    function stillHere(token) {return !closed && host.isConnected && alive() && controller===token;}
    function stop() {controller?.abort();controller=null;el('[data-preview]').disabled=false;}
    function canLeave() {
      if (writing) {notify('正在保存采用版本，请等候回执。');return false;}
      if (!dirty || approved) return true;
      approved = root.confirm('还有未保存的采用设置，要放弃这次修改吗？');
      return approved;
    }
    function beforeUnload(event) {
      if (writing || (dirty && !approved)) {event.preventDefault();event.returnValue='';}
    }
    function destroy() {
      closed=true;stop();
      root.removeEventListener('beforeunload',beforeUnload);
    }
    root.addEventListener('beforeunload',beforeUnload);
    function setDirty() {dirty=true;approved=false;}
    function mappingTable(heads,rows,label) {
      if (!rows.length) return `<p class="dc-note">暂无${esc(label)}。</p>`;
      return `<div class="dc-scroll"><table aria-label="${esc(label)}"><thead><tr>${heads.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    }
    function renderMappings(data) {
      const assets = data.assets || [], layouts = data.layouts || [];
      const assetNames = new Map(assets.map(a=>[a.rowKey,a.name || a.rowKey]));
      draft = {assetLocations:assets.map(a=>({rowKey:a.rowKey,street:a.street || ''})),
        rowMappings:layouts.map(l=>({rowKey:l.rowKey,assetRowKey:l.assetRowKey || '',countUnit:l.countUnit || ''}))};
      const assetRows=assets.map((a,index)=>`<tr><td class="dc-text">${show(a.name || a.rowKey)}</td><td>${show(a.district)}</td>
        <td><input data-street="${index}" aria-label="${esc(a.name || a.rowKey)}的街道" maxlength="100" value="${esc(a.street)}" placeholder="未填写"></td></tr>`);
      const unitRows=layouts.map((l,index)=>`<tr><td class="dc-text">${show(l.name || l.rowKey)}</td><td class="dc-num">${show(l.units)}</td><td class="dc-num">${show(l.lettableArea)}</td>
        <td><select data-asset="${index}" aria-label="${esc(l.name || l.rowKey)}所属房源">${option('','未归集',!l.assetRowKey)}${[...assetNames].map(([key,name])=>option(key,name,l.assetRowKey===key)).join('')}</select></td>
        <td><select data-unit="${index}" aria-label="${esc(l.name || l.rowKey)}的数量单位">${option('','未注明',!l.countUnit)}${['套','间'].map(u=>option(u,u,l.countUnit===u)).join('')}</select></td></tr>`);
      el('[data-mappings]').innerHTML=`<p class="dc-note">按已核实的房源和计量单位归集。未知街道或房源可留空。数量单位待确认的原值可在来源明细查看。</p>
        <h4>房源与街道</h4>${mappingTable(['房源','行政区','街道'],assetRows,'房源记录')}
        <h4>户型与数量口径</h4>${mappingTable(['户型 / 记录','原始数量','可出租面积（㎡）','所属房源','数量单位'],unitRows,'户型记录')}
        <div class="dc-actions">${assets.length || layouts.length ? '<button type="button" class="dc-primary" data-save-adoption>确认采用此版本</button>' : '<span class="dc-note">先录入房源或户型字段，再选择采用版本。</span>'}
          <button type="button" data-check-latest hidden>核对服务器最新版本</button><button type="button" data-reload-adoption hidden>重读并重新选择</button></div>`;
    }
    async function readPreview() {
      const select=el('[data-dc-candidate]');
      if(select.value===''){notify('请先选择关联研究轮次。',true);return;}
      if(!canLeave())return;
      const next=choices[Number(select.value)];
      if(!next)return;
      stop();const token=new AbortController();controller=token;
      dirty=false;approved=false;candidate=null;draft=null;el('[data-mappings]').replaceChildren();
      el('[data-preview]').disabled=true;
      notify('正在读取候选字段…');
      try {
        const result=await request({action:'preview',projectId,researchId:next.researchId,runId:next.runId,fieldVersion:next.fieldVersion},{signal:token.signal});
        if(!stillHere(token))return;
        if(!result || result.ok===false || !Array.isArray(result.layouts) || !Array.isArray(result.assets)) throw Error(result?.error || '候选版本读取异常，请重试。');
        candidate=next;renderMappings(result);notify('已读取 '+caption(next)+'。');
      } catch(e) {
        if(stillHere(token)) {
          notify(e instanceof TypeError?'候选版本连接失败，请重新核对。':e.message || '读取失败，请重试。',true);
          el('[data-mappings]').innerHTML='<button type="button" data-reload-adoption>重读并重新选择</button>';
        }
      }
      finally {if(controller===token){controller=null;el('[data-preview]').disabled=false;}}
    }
    async function checkLatest() {
      stop();const token=new AbortController();controller=token;
      try {
        notify('正在核对服务器版本…');
        const data=await request({action:'detail',projectId},{signal:token.signal});
        if(!stillHere(token))return;
        if(!data || data.ok===false || data.project?.projectId!==projectId)throw Error(data?.error || '版本读取异常，请重试。');
        const live=data.project.adoption;
        notify(`当前输入已保留。服务器采用记录版本 ${data.revision}，${live ? '采用字段版 '+live.fieldVersion : '尚未采用研究轮次'}。本次编辑基于采用记录版本 ${detail.revision}。`);
      } catch(e){if(stillHere(token))notify(e.message || '无法核对版本，请重新读取。',true);}
      finally{if(controller===token)controller=null;}
    }
    function disableEditor(value) {
      for(const entry of host.querySelectorAll('button,select,input'))entry.disabled=value;
    }
    async function save() {
      if(writing || !draft || !candidate)return;
      if(!root.confirm(`将「${detail.project.name}」的统计口径更新为「${caption(candidate)}」并保存房源归属和数量单位？`))return;
      stop();const token=new AbortController();controller=token;writing=true;disableEditor(true);
      notify('正在保存统计采用版本…');
      let success=false;
      try {
        const result=await request({action:'adopt',projectId,researchId:candidate.researchId,runId:candidate.runId,fieldVersion:candidate.fieldVersion,
          expectedRevision:detail.revision,rowMappings:draft.rowMappings,assetLocations:draft.assetLocations},{signal:token.signal});
        if(!stillHere(token))return;
        if(!result || result.ok===false || !Number.isSafeInteger(result.revision))throw Error(result?.error || '保存回执异常，请核对服务器版本。');
        success=true;dirty=false;approved=false;
      } catch(e) {
        if(stillHere(token)) {
          setDirty();
          notify((e instanceof TypeError?'连接中断，请核对服务器是否已保存。':e.message || '保存失败，请核对服务器版本。')+' 当前输入已保留。',true);
          el('[data-check-latest]').hidden=false;el('[data-reload-adoption]').hidden=false;
        }
      } finally {if(controller===token)controller=null;writing=false;if(!closed)disableEditor(false);}
      if(success && !closed && alive())onSaved();
    }
    host.addEventListener('click',e=>{
      if(!alive() || closed)return;
      const button=e.target.closest('button');if(!button)return;
      if(button.hasAttribute('data-preview'))void readPreview();
      if(button.hasAttribute('data-save-adoption'))void save();
      if(button.hasAttribute('data-check-latest'))void checkLatest();
      if(button.hasAttribute('data-reload-adoption') && canLeave())onReload();
    });
    el('[data-dc-candidate]').addEventListener('change',()=>{
      if(writing || closed || !alive())return;
      const select=el('[data-dc-candidate]');
      if(!canLeave()){select.value=candidate ? String(choices.indexOf(candidate)) : '';return;}
      stop();candidate=null;draft=null;dirty=false;approved=false;el('[data-mappings]').replaceChildren();
      notify('点击“核对候选版本”查看房源和户型。');
    });
    host.addEventListener('input',e=>{
      if(!draft || !alive() || closed)return;
      const d=e.target.dataset;
      if(d.street!==undefined)draft.assetLocations[Number(d.street)].street=e.target.value.trim();
      else if(d.asset!==undefined)draft.rowMappings[Number(d.asset)].assetRowKey=e.target.value;
      else if(d.unit!==undefined)draft.rowMappings[Number(d.unit)].countUnit=e.target.value;
      else return;
      setDirty();
    });
    return {destroy,canLeave};
  }
  root.DatabaseCenterAdoption=Object.freeze({mount});
})(window);
