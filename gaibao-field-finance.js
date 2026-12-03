// Confirmed field records -> reviewed calculator proposal -> immutable calculation evidence.
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.GaibaoFieldFinance=api;
})(typeof globalThis==='undefined'?this:globalThis,function(root){
  'use strict';
  const mappingVersion='gaibao-field-finance-v1';
  const keys=['area','units','deco'];
  const present=v=>v!==null && v!==undefined && v!=='';
  const clone=value=>JSON.parse(JSON.stringify(value));
  const text=value=>String(value??'').normalize('NFKC').trim();
  const issue=(code,message,extra={})=>({code,message,...extra});
  const fail=errors=>({ok:false,errors,warnings:[]});
  const identity=s=>({userId:s?.userId,researchId:s?.researchId,runId:s?.runId,epoch:s?.epoch,
    formalProjectId:s?.formalProjectId??s?.projectId??null});
  const hasIdentity=s=>['userId','researchId','runId','epoch'].every(k=>present(s?.[k]));
  const sameIdentity=(a,b)=>hasIdentity(a)&&hasIdentity(b)&&Object.keys(identity(a)).every(k=>identity(a)[k]===identity(b)[k]);
  const markedUnit=source=>text(source).match(/^【取数单位[：:]([^】]+)】/)?.[1]
    ?.replace(/平方米|平米|㎡|m²/g,'m2').replace(/立方米/g,'m3')||'';
  const getEvidence=()=>typeof module==='object' && module.exports?require('./gaibao-section-data-evidence.js'):root.GaibaoSectionDataEvidence;
  const signed=plan=>JSON.stringify([plan.mappingVersion,plan.scope,plan.version,plan.catalogVersion,
    plan.selection,plan.proposed,plan.totalInvestmentWan,plan.changes,plan.cells]);

  function buildPlan({scope,database,catalog,selection,params={}}={}) {
    const errors=[],warnings=[];
    if(!hasIdentity(scope)||!sameIdentity(database,scope)) return fail([issue('scope','字段库与当前账号、项目或研究轮次不一致，请重新读取。')]);
    if(database.ok===false||database.hasMore||!Array.isArray(database.values)||!Number.isSafeInteger(database.version)||database.version<1)
      return fail([issue('incomplete','需要完整、同一版本的字段库记录，不能使用分页残缺结果。')]);
    if(database.canEdit!==true) return fail([issue('permission','当前研究没有编辑权限，不能采用测算参数。')]);
    if(!selection||selection.version!==database.version) return fail([issue('version','字段数据版本已变化，请刷新后重新选择。')]);
    if(!text(selection.scopeNote)) errors.push(issue('scope_note','请写明采用哪一个方案、哪些房源和费用范围。'));
    for(const [flag,message] of [
      ['scopeConfirmed','请确认所选面积、套数和费用属于同一方案、同一批房源。'],
      ['nonOverlapping','请确认各行没有重复房源、重复户型，也没有同时选费用合计和明细。'],
      ['initialRenovationOnly','请确认费用只包括本次首次改造，不含后续翻新、融资利息或其他已单独计入的费用。'],
      ['commonPricingArea','请确认本测算的租金和按面积收储口径均适用所选计租面积。']])
      if(selection[flag]!==true) errors.push(issue(flag,message));
    if(!['detail','total'].includes(selection.costMode)) errors.push(issue('cost_mode','请选择费用明细或费用合计，两种不能混用。'));
    const rows={};
    for(const name of ['areaRows','unitRows','costRows']) {
      const selected=selection[name];
      if(!Array.isArray(selected)||!selected.length||selected.some(r=>typeof r!=='string'||!r.trim())) {
        errors.push(issue('rows','请选择有效的'+({areaRows:'计租面积',unitRows:'套数',costRows:'改造费用'}[name])+'记录。')); rows[name]=[];
      } else { rows[name]=selected; if(new Set(selected).size!==selected.length) errors.push(issue('duplicate','同一条记录被重复选择。')); }
    }
    if(selection.costMode==='total'&&rows.costRows.length!==1) errors.push(issue('cost_total','费用合计模式只能选一条总额，不能再加明细或另一条合计。'));
    if(rows.areaRows.length!==rows.unitRows.length||rows.areaRows.some(r=>!rows.unitRows.includes(r)))
      errors.push(issue('property_scope','面积和套数必须选择同一组房源户型记录，不能拼接不同范围。'));
    if(errors.length) return fail(errors);
    const service=getEvidence();
    if(!service?.collect) return fail([issue('module','字段证据模块未加载，请刷新页面。')]);
    const evidence=service.collect({scope,database,catalog});
    if(evidence.databaseRead?.status!=='loaded') return fail([issue('incomplete','当前字段库没有完整读取，不能采用测算参数。')]);
    const used=new Map();
    function take(code,rowKey,{optional=false,unit=''}={}) {
      const raw=database.values.filter(c=>c.code===code&&c.rowKey===rowKey);
      const candidates=evidence.byCode[code]?.evidence.filter(c=>c.kind==='database'&&c.rowKey===rowKey&&c.sourceStatus!=='adopted')||[];
      if(!raw.length&&optional) return null;
      if(raw.length!==1||candidates.length!==1) { errors.push(issue('record','记录缺失、重复或所属研究不符，请核对 '+rowKey+' 的 '+code+'。',{rowKey,fieldCode:code})); return null; }
      const cell=candidates[0],original=raw[0];
      if(cell.status!=='confirmed'||cell.sourceStatus!=='confirmed'||cell.conflict||cell.unitPending||!text(original.source)||
          !Number.isSafeInteger(original.version)||original.version<1||original.version>database.version) {
        errors.push(issue('unconfirmed','请先确认 '+rowKey+' 的 '+code+'，补齐来源并解决冲突或单位缺口。',{rowKey,fieldCode:code})); return null;
      }
      const explicit=markedUnit(original.source);
      if(unit&&(cell.unit!==unit||(explicit&&explicit!==unit))) {
        errors.push(issue('unit',rowKey+' 的 '+code+' 必须明确使用 '+unit+'；不能自动换口径。',{rowKey,fieldCode:code})); return null;
      }
      if(typeof cell.value==='number'&&(!Number.isFinite(cell.value)||cell.value<0)) {
        errors.push(issue('number',rowKey+' 的 '+code+' 不能是负数或无效数值。',{rowKey,fieldCode:code})); return null;
      }
      used.set(JSON.stringify([code,rowKey]),clone({...original,unit:cell.unit,recordKey:cell.recordKey}));
      return cell;
    }
    let area=0,units=0,totalInvestmentWan=0;
    const areaBases=new Set();
    for(const row of rows.areaRows) {
      const value=take('T005.lettable_area',row,{unit:'m2'}),basis=take('T005.area_basis',row);
      if(value) area+=value.value;
      if(basis&&!text(basis.value)) errors.push(issue('area_basis','计租面积口径不能为空。',{rowKey:row}));
      if(basis) areaBases.add(text(basis.value));
    }
    if(areaBases.size>1) errors.push(issue('area_basis','所选房源的计租面积口径不同，请先核对并统一口径，不能把建筑、套内或其他口径直接相加。'));
    for(const row of rows.unitRows) {
      const value=take('T005.planned_units',row,{unit:'套'});
      if(value&&!Number.isSafeInteger(value.value)) errors.push(issue('units','套数必须为非负整数。',{rowKey:row}));
      else if(value) units+=value.value;
    }
    const taxBases=new Set();
    for(const row of rows.costRows) {
      const amount=take('T025.investment',row,{unit:'万元'});
      for(const code of ['T025.item_name','T025.estimate_basis']) {
        const item=take(code,row);
        if(item&&!text(item.value)) errors.push(issue('cost_basis','费用名称和估算依据不能为空。',{rowKey:row,fieldCode:code}));
      }
      const tax=take('T025.price_tax_basis',row);
      if(tax) taxBases.add(text(tax.value));
      if(amount) totalInvestmentWan+=amount.value;
      const quantity=take('T025.quantity',row,{optional:true}),price=take('T025.unit_price',row,{optional:true});
      if(quantity||price) {
        const quantityUnit=take('T025.quantity_unit',row);
        if(!quantity||!price||!quantityUnit) errors.push(issue('quantity_incomplete','已填工程量或单价时，须同时确认工程量、工程单位和单价，或清除未使用的残留值。',{rowKey:row}));
        else {
          const u=text(quantityUnit.value).replace(/平方米|平米|㎡|m²/g,'m2').replace(/立方米/g,'m3');
          if(!/^(m2|m3|米|套|间|台|项|个|组|樘|吨)$/.test(u)||quantity.unit!==u||price.unit!=='元/'+u)
            errors.push(issue('quantity_unit','工程量和估算单价必须使用同一个已确认单位。',{rowKey:row}));
          // Investment schedules commonly keep two decimal places in ten-thousand yuan.
          if(amount&&Math.abs(quantity.value*price.value/10000-amount.value)>0.005000001)
            errors.push(issue('cost_check','工程量×单价÷10000 与费用金额不一致（允许万元保留两位的小数舍入），请先核对。',{rowKey:row}));
        }
      }
    }
    if(taxBases.size!==1||[...taxBases].some(v=>!['含税','含增值税','价税合计'].includes(v)))
      errors.push(issue('tax_basis','当前测算按含税工程成本计算，请将所选费用核实为同一种明确含税口径；不含税或税率不明时不能直接采用。'));
    if(area===0&&totalInvestmentWan!==0) errors.push(issue('zero_area','计租面积为 0 时不能将非零改造费换算为每平方米成本。'));
    const proposed={area,units,deco:area===0?0:totalInvestmentWan*10000/area};
    if(Object.values(proposed).some(v=>!Number.isFinite(v))||!Number.isSafeInteger(units)) errors.push(issue('overflow','所选数值超出安全计算范围。'));
    if(errors.length) return fail(errors);
    warnings.push('改造单价是费用总额÷本次计租面积的等效单价，用于现有测算；不代表实际施工面积单价。');
    warnings.push('房源、方案、费用是否重复及含税适用性以本次人工核对为准；系统不从名称猜测范围。');
    const changes=keys.map(key=>({key,hadValue:present(params[key]),...(present(params[key])?{before:params[key]}:{}),
      after:proposed[key],requiresApproval:present(params[key])&&params[key]!==proposed[key]}));
    const plan={mappingVersion,scope:clone(scope),version:database.version,catalogVersion:catalog?.version||'',
      selection:clone(selection),proposed,totalInvestmentWan,changes,cells:[...used.values()]};
    plan.fingerprint=signed(plan);
    return {ok:true,errors:[],warnings,plan};
  }

  function validate(plan,{scope,version,params}={},baseline=false) {
    const errors=[];
    if(!plan||plan.mappingVersion!==mappingVersion||plan.fingerprint!==signed(plan)) return [issue('plan','取数方案已损坏或被修改，请重新读取字段。')];
    if(!sameIdentity(plan.scope,scope)) errors.push(issue('scope','项目或研究轮次已切换，不能采用旧结果。'));
    if(version!==plan.version) errors.push(issue('version','字段库版本已变化，请重新核对。'));
    for(const change of plan.changes) {
      if(baseline) {
        if(present(params?.[change.key])!==change.hadValue||(change.hadValue&&params[change.key]!==change.before))
          errors.push(issue('params_changed','测算中的 '+change.key+' 已被修改，请重新比较后采用。'));
      } else if(params?.[change.key]!==plan.proposed[change.key]) errors.push(issue('params_changed','测算参数与已核对取数不一致，请重新采用或保留手工值。'));
    }
    return errors;
  }

  function applyPlan(plan,options={}) {
    const errors=validate(plan,options,true),approved=new Set(options.approvedReplacements||[]);
    if(!errors.length) for(const change of plan.changes)
      if(change.requiresApproval&&!approved.has(change.key)) errors.push(issue('manual_protection','已有 '+change.key+' 参数，须明确确认后才替换。',{parameter:change.key}));
    return errors.length?fail(errors):{ok:true,errors:[],params:{...clone(options.params||{}),...plan.proposed}};
  }

  function freezePlan(plan,options={}) {
    const errors=validate(plan,options);
    if(errors.length) return fail(errors);
    const {fingerprint,changes,...fieldInputs}=clone(plan);
    return {ok:true,errors:[],fieldInputs};
  }

  function readFrozenEvidence({scope,params,snapshot,catalog}={}) {
    const frozen=snapshot?.fieldInputs;
    if(!frozen) return {ok:true,errors:[],cells:[]};
    if(frozen.mappingVersion!==mappingVersion||!sameIdentity(frozen.scope,scope)||frozen.catalogVersion!==(catalog?.version||''))
      return {ok:false,errors:[issue('scope','测算字段快照的版本、项目或研究轮次不一致。')],cells:[]};
    const rebuilt=buildPlan({scope,database:{...frozen.scope,version:frozen.version,canEdit:true,values:frozen.cells},
      catalog,selection:frozen.selection,params:{}});
    if(!rebuilt.ok) return {...rebuilt,cells:[]};
    if(keys.some(k=>frozen.proposed?.[k]!==rebuilt.plan.proposed[k]||params?.[k]!==frozen.proposed[k]||snapshot.params?.[k]!==frozen.proposed[k])||
        frozen.totalInvestmentWan!==rebuilt.plan.totalInvestmentWan)
      return {ok:false,errors:[issue('params_changed','当前参数、冻结快照与原始字段计算结果不一致，未作为已采用证据。')],cells:[]};
    return {ok:true,errors:[],cells:clone(rebuilt.plan.cells),version:frozen.version,totalInvestmentWan:frozen.totalInvestmentWan};
  }

  return {mappingVersion,buildPlan,applyPlan,freezePlan,readFrozenEvidence};
});
