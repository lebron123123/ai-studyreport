/* Explicit selection and comparison; no calculator input is silently replaced. */
(function(root){
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Keep exactly the same seed precedence as airStartFullCalc, including an empty manual object.
  const calculationSeed=()=> (typeof calcParams!=='undefined'&&calcParams) ||
    (typeof aiReportSuggested!=='undefined'&&aiReportSuggested?.params) || {};
  let opened;
  async function open(){
    if(opened?.open)return opened.focus();
    const d=document.createElement('dialog');opened=d;d.className='gsdata';
    d.innerHTML='<header class="gsdata-head"><h2>把已核实字段带入财务测算</h2><button data-close>关闭</button></header><main style="padding:20px;overflow:auto"><p data-status>正在读取当前研究的数据…</p><div data-body></div></main>';
    document.body.append(d);d.showModal();d.querySelector('[data-close]').onclick=()=>d.close();d.onclose=()=>{d.remove();if(opened===d)opened=null;};
    const status=d.querySelector('[data-status]'),body=d.querySelector('[data-body]');
    try{
      const {context,database}=await root.GaibaoSectionDataUI.databaseContext();if(!d.open)return;
      const rows=entity=>[...new Set(database.values.filter(v=>v.code.startsWith(entity+'.')).map(v=>v.rowKey))];
      const cell=(code,row)=>database.values.find(v=>v.code===code&&v.rowKey===row);
      const value=(code,row)=>esc(cell(code,row)?.value??'未填');
      const source=(code,row)=>esc(cell(code,row)?.source||'出处未填');
      status.textContent='先选择本次方案的房源和费用，再核对与现有参数的差异。这里只带入已确认数据；原报告保持原稿。';
      body.innerHTML='<h3>① 本次纳入的房源 / 户型</h3><table style="width:100%"><thead><tr><th>选择</th><th>记录</th><th>计租面积（㎡）</th><th>套数</th><th>面积口径及出处</th></tr></thead><tbody>'+rows('T005').map(row=>'<tr><td><input type="checkbox" data-property value="'+esc(row)+'"></td><td>'+esc(row)+'</td><td>'+value('T005.lettable_area',row)+'</td><td>'+value('T005.planned_units',row)+'</td><td>'+value('T005.area_basis',row)+'<br>'+source('T005.lettable_area',row)+'</td></tr>').join('')+'</tbody></table>'
        +'<h3>② 本次首次改造费用</h3><label>取数方式 <select data-cost-mode><option value="detail">合计所选费用明细</option><option value="total">直接用一条费用总额</option></select></label><table style="width:100%"><thead><tr><th>选择</th><th>费用项目</th><th>金额（万元）</th><th>税费口径</th><th>估算依据 / 出处</th></tr></thead><tbody>'+rows('T025').map(row=>'<tr><td><input type="checkbox" data-cost value="'+esc(row)+'"></td><td>'+value('T025.item_name',row)+'<small> '+esc(row)+'</small></td><td>'+value('T025.investment',row)+'</td><td>'+value('T025.price_tax_basis',row)+'</td><td>'+value('T025.estimate_basis',row)+'<br>'+source('T025.investment',row)+'</td></tr>').join('')+'</tbody></table>'
        +'<p><label>本次采用范围 <input data-note style="width:70%" placeholder="例如：A、B两处房源的审定改造方案，不含第三期"></label></p>'
        +[['scopeConfirmed','所选面积、套数、费用属于同一方案、同一批房源'],['nonOverlapping','已排除重复房源、重复户型，以及费用合计和明细重复相加'],['initialRenovationOnly','只计首次改造，不含已另计的后续翻新、融资利息等费用'],['commonPricingArea','计租和按面积收储都适用这里选择的面积']].map(([k,label])=>'<p><label><input type="checkbox" data-confirm="'+k+'"> '+label+'</label></p>').join('')
        +'<button data-preview class="btn">核对参数差异</button> <button data-fields class="btn ghost">打开字段清单补充资料</button><div data-preview-body style="margin-top:16px"></div>';
      body.querySelector('[data-fields]').onclick=()=>root.GaibaoSectionDataUI.open({stage:'finance'});
      const propertyRows=rows('T005'),costRows=rows('T025');
      if(!propertyRows.length||!costRows.length){
        status.textContent='当前字段库'+(!propertyRows.length?'尚无房源户型记录':'')+(!propertyRows.length&&!costRows.length?'，':'')+(!costRows.length?'尚无改造费用记录':'')+'。请先打开字段清单补充并确认资料。';
        body.querySelector('[data-preview]').disabled=true;
      }
      let plan;
      const formSelection=()=>({version:database.version,areaRows:[...body.querySelectorAll('[data-property]:checked')].map(x=>x.value),unitRows:[...body.querySelectorAll('[data-property]:checked')].map(x=>x.value),costRows:[...body.querySelectorAll('[data-cost]:checked')].map(x=>x.value),costMode:body.querySelector('[data-cost-mode]').value,scopeNote:body.querySelector('[data-note]').value,...Object.fromEntries([...body.querySelectorAll('[data-confirm]')].map(x=>[x.dataset.confirm,x.checked]))});
      const preview=body.querySelector('[data-preview-body]');
      const invalidate=e=>{
        if(!plan||!e.target.matches('[data-property],[data-cost],[data-cost-mode],[data-note],[data-confirm]'))return;
        plan=null;preview.innerHTML='<p role="status">所选范围已改变，请重新核对参数差异。</p>';
      };
      body.addEventListener('input',invalidate);body.addEventListener('change',invalidate);
      body.querySelector('[data-preview]').onclick=()=>{
        const result=root.GaibaoFieldFinance.buildPlan({scope:context.scope,database,catalog:context.catalog,selection:formSelection(),params:calculationSeed()});
        plan=result.plan;
        if(!result.ok){preview.innerHTML='<p role="alert">'+result.errors.map(e=>esc(e.message)).join('<br>')+'</p>';return;}
        status.textContent='参数差异已列出。请逐项确认需要替换的原值，再带入全量测算。';
        preview.innerHTML='<p>本次改造费用 '+esc(plan.totalInvestmentWan)+' 万元。装修单价按“费用 × 10000 ÷ 计租面积”换算，金额不变。</p><table style="width:100%"><thead><tr><th>参数</th><th>原值</th><th>选定字段算出的值</th><th>确认替换</th></tr></thead><tbody>'+plan.changes.map(c=>'<tr><td>'+({area:'计租面积（㎡）',units:'套数（套）',deco:'首次改造单价（元/㎡）'}[c.key])+'</td><td>'+esc(c.before??'未填')+'</td><td>'+esc(c.after)+'</td><td>'+(c.requiresApproval?'<label><input type="checkbox" data-replace="'+c.key+'">采用此值</label>':'无需替换')+'</td></tr>').join('')+'</tbody></table><p><button class="btn" data-apply>带入全量测算，再核对结果</button></p>';
        preview.querySelector('[data-apply]').onclick=async e=>{
          const button=e.currentTarget;button.disabled=true;
          try{
            if(JSON.stringify(formSelection())!==JSON.stringify(plan.selection))throw new Error('所选范围已改变，请重新核对参数差异。');
            const approvedReplacements=[...preview.querySelectorAll('[data-replace]:checked')].map(x=>x.dataset.replace);
            const checked=root.GaibaoFieldFinance.applyPlan(plan,{scope:context.scope,version:database.version,params:calculationSeed(),approvedReplacements});
            if(!checked.ok)throw new Error(checked.errors.map(e=>e.message).join('\n'));
            const adopted=await airStartFullCalc(false,{fieldPlan:plan,approvedReplacements});
            if(adopted)d.close();
          }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
        };
      };
    }catch(error){
      if(!d.open)return;
      status.textContent='读取失败：'+(error.message||'暂时无法读取当前研究字段，请重试。');
      body.innerHTML='<button class="btn" data-retry>重新读取</button>';
      body.querySelector('[data-retry]').onclick=()=>{d.close();void open();};
    }
  }
  root.GaibaoFieldFinanceUI={open};
})(globalThis);
