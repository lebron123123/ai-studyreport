/* Fixed field-level source routing. Search finds evidence; it never confirms a project fact. */
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GaibaoSectionDataSources=api;
})(globalThis,function(root){
  'use strict';
  const channels={public:'web_search',project:'manual_upload',survey:'manual_upload',computed:'calculation_engine'};
  const present=value=>value!==null&&value!==undefined&&value!=='';
  const coreScopeKeys=['researchId','runId','epoch'];
  const marketPriorityCodes=Object.freeze([
    'T007.distance_basis','T007.influence_note','T007.survey_date','T009.survey_date','T009.survey_method',
    'T011.distance_basis','T011.compare_reason','T012.observed_date',
    'T014.rent_region','T014.housing_form','T014.stat_period','T014.market_rent','T014.statistic_kind','T014.sample_basis',
    'T015.product_edge','T017.compare_rent','T018.management_fee_rate'
  ]);
  const canSearch=policy=>policy?.sources?.includes('public')||policy?.webLeadAllowed===true;
  const nationalPolicyFields=new Set(['T003.policy_basis','T031.tax_basis','T031.tax_name','T031.tax_duty']);
  const statisticalQueries={
    'T008.gdp':'地区生产总值', 'T008.gdp_growth':'地区生产总值 可比价增速',
    'T008.industry_structure':'三次产业增加值占比', 'T008.disposable_income':'居民人均可支配收入',
    'T008.residents':'年末常住人口', 'T008.employed':'就业人数 从业人员 统计范围',
    'T008.net_migration':'官方人口净迁移或净流入数据 不用常住人口增量代替',
    'T008.housing_use_type':'人口普查 住房来源 租赁住房 统计分类',
    'T008.housing_use_share':'人口普查 租赁住房 家庭户比例 统计基数',
    'T008.stat_basis_limits':'统计公报 注释 指标口径 统计范围',
    'T008.housing_target':'住房年度计划 保障性租赁住房 筹集目标 不用实际供应量代替',
    'T008.delivered_rental_units':'保障性租赁住房 实际交付套数 不用筹集计划或配租公告代替'
  };
  function officialSource(code,location=''){
    if(typeof code!=='string')return null;
    const shenzhen=/深圳/.test(location);
    if(code==='T008.housing_target'||code==='T008.delivered_rental_units'||code.startsWith('T010.'))
      return shenzhen?{label:'深圳市住房建设局',url:'https://zjj.sz.gov.cn/'}:{label:'住房城乡建设部',url:'https://www.mohurd.gov.cn/'};
    if(code.startsWith('T008.')||code.startsWith('T013.'))
      return shenzhen?{label:'深圳市及各区统计数据',url:'https://www.sz.gov.cn/szzt2010/sjfb/'}:{label:'国家统计局 · 国家数据',url:'https://data.stats.gov.cn/'};
    if(code==='T003.policy_basis')return shenzhen?{label:'深圳市人民政府公报',url:'https://www.sz.gov.cn/zfgb/'}:{label:'国务院政策文件库',url:'https://www.gov.cn/zhengce/'};
    if(['T031.tax_basis','T031.tax_name','T031.tax_duty'].includes(code))return {label:'国家税务总局法规库',url:'https://fgk.chinatax.gov.cn/'};
    return null;
  }
  function publicQuery(code,label,policy,location){
    let target=label;
    if(policy.webLeadAllowed)target+=' 公开挂牌报价 房源户型 面积 日期 费用口径';
    else if(code.startsWith('T008.')||code.startsWith('T013.')){
      const prefix=['T008.housing_target','T008.delivered_rental_units'].includes(code)?'当地住建部门':'当地统计局 统计公报或统计年鉴';
      target=[prefix,statisticalQueries[code]||label,'原始发布页 数据年份 区域层级和统计口径'].join(' ');
    }else if(code.startsWith('T014.'))target+=' 中国房价行情 住宅 各区市县房租一览表 月均单价 元/平方米/月';
    else target+=' 原始发布页 日期 口径';
    return [location,target].filter(Boolean).join(' ');
  }
  const provincePrefix=/^(?:[\p{Script=Han}]{2,5}省|内蒙古自治区|广西壮族自治区|西藏自治区|宁夏回族自治区|新疆维吾尔自治区)/u;
  const cityPrefix=/^(?:(?!区|县|镇|乡|路|号|街道|市)[\p{Script=Han}]){2,8}?(?:市|自治州|地区|盟)/u;
  const districtPrefix=/^((?:(?!路|号|街道|镇|乡|市)[\p{Script=Han}]){1,8}?(?:自治县|区|县|旗))/u;
  const streetPrefix=/^((?:(?!号|路|广场|大厦|花园|街道|镇|乡)[\p{Script=Han}]){1,10}?(?:街道|镇|乡))/u;
  const residenceName=/^[\p{Script=Han}A-Za-z0-9·]{2,18}(?:花园|小区|公寓|家园|新村|大厦|名苑|花苑|雅苑|中心|大楼|社区|住宅)$/u;
  function administrativeLocation(value){
    let rest=typeof value==='string'?value.trim():'';
    const prefix=pattern=>{
      const match=rest.match(pattern)?.[0]||'';
      rest=rest.slice(match.length).trimStart();
      return match;
    };
    const province=prefix(provincePrefix),city=prefix(cityPrefix),district=prefix(districtPrefix);
    return {province,city,district,street:city||district?prefix(streetPrefix):''};
  }
  function confirmedMapSite(site){
    if(site?.confirmed!==true||site.skipped||site.locationMatch==='conflict'||
      !/^[+-]?\d+(?:\.\d+)?,[+-]?\d+(?:\.\d+)?$/.test(site.location||'')) return false;
    const [longitude,latitude]=site.location.split(',').map(Number);
    return Math.abs(longitude)<=180&&Math.abs(latitude)<=90;
  }
  function searchLocations(location,mapSites){
    const fallback=administrativeLocation(location);
    const mapped=(Array.isArray(mapSites)?mapSites:[]).filter(confirmedMapSite).map(site=>{
      const districtParts=administrativeLocation(site.district),addressParts=administrativeLocation(site.address);
      const city=districtParts.city||addressParts.city||fallback.city,district=districtParts.district||addressParts.district;
      const sameArea=(!addressParts.city||addressParts.city===city)&&(!addressParts.district||addressParts.district===district);
      const siteStreet=typeof site.street==='string'?site.street.trim():'';
      const street=districtParts.street||(siteStreet.match(streetPrefix)?.[0]===siteStreet?siteStreet:'')||(sameArea?addressParts.street:'');
      const name=typeof site.candidateName==='string'?site.candidateName.trim():'';
      const nameParts=administrativeLocation(name);
      const place=residenceName.test(name)&&!nameParts.city&&!nameParts.district&&name!==site.name&&name!==site.projectName?name:'';
      return {city,district,street,place,verifiedStreet:!!(district&&street)};
    }).filter(area=>area.city||area.district);
    return mapped.length?mapped:[fallback];
  }
  function batchGeoScope(code,area,listing){
    const aroundSite=listing||code.startsWith('T007.');
    const cityOnly=nationalPolicyFields.has(code)||['T008.housing_target','T008.delivered_rental_units'].includes(code);
    const useStreet=aroundSite||code.startsWith('T010.')||code.startsWith('T013.');
    const street=!cityOnly&&(useStreet||code==='T008.residents'&&area.verifiedStreet)?area.street:'';
    const district=cityOnly&&area.city?'':area.district;
    const place=aroundSite?area.place:'';
    const value=[[area.city,district,street].filter(Boolean).join(''),place].filter(Boolean).join(' ');
    if(!value&&nationalPolicyFields.has(code))return {level:'country',value:'中国'};
    return {level:place?'property':street?'street':district?'district':'city',value};
  }
  function batchSearchRequirement(requirement,policy,area,{statisticsYear,marketPeriod}){
    const code=requirement.fixedFieldCode,label=requirement.fields[0].label;
    const geoScope=batchGeoScope(code,area,policy.webLeadAllowed),place=geoScope.value;
    const year=String(statisticsYear??'').match(/^((?:19|20)\d{2})年?$/)?.[1];
    const month=String(marketPeriod??'').match(/^((?:19|20)\d{2})[-年](0?[1-9]|1[0-2])月?$/);
    const statsPeriod=year?year+'年':'最新正式统计年度';
    const rentalPeriod=month?month[1]+'年'+Number(month[2])+'月':'最近已公开月份';
    let query=publicQuery(code,label,policy,place),timeScope={kind:'publication',period:'原始发布日期'};
    if(policy.webLeadAllowed){
      query=[place,rentalPeriod,'周边住宅 '+label+' 公开挂牌报价 户型 面积 月租 面积和费用口径 实际报价日期 非成交'].filter(Boolean).join(' ');
      timeScope={kind:'market_month',period:rentalPeriod};
    }else if(code.startsWith('T014.')){
      const change=code==='T014.annual_change'?'上年同月同比':code==='T014.total_change'?'两个统计时点 同范围同口径租金变化':'';
      query=[place,rentalPeriod,change,label,'中国房价行情 住宅 各区市县租金 元/平方米/月 统计样本和口径'].filter(Boolean).join(' ');
      timeScope={kind:'market_month',period:rentalPeriod};
    }else if(code.startsWith('T008.')||code.startsWith('T013.')){
      const census=code.startsWith('T013.')||['T008.housing_use_type','T008.housing_use_share'].includes(code);
      const period=census&&!year?'最近已公开普查或抽样调查时点':statsPeriod;
      const detail=census?'人口普查或抽样调查 分类分母':
        code==='T008.residents'&&geoScope.level==='street'?'分街道常住人口表 核对街道对应行':'';
      query=[period,publicQuery(code,label,policy,place),detail].filter(Boolean).join(' ');
      timeScope={kind:census?'survey_period':'statistics_year',period};
    }else if(code.startsWith('T010.')){
      query=[place,'住建部门 原始配租公告或供应情况',label,'最新已发布批次 套数 供应状态 适用范围 日期'].filter(Boolean).join(' ');
      timeScope={kind:'supply_batch',period:'最新已发布批次'};
    }
    const searchTargetKey=['gaibao',code,geoScope.level,place,timeScope.kind,timeScope.period].join(':');
    return {...requirement,query,geoScope,timeScope,searchTargetKey,
      decision:{...requirement.decision,reuseKey:searchTargetKey}};
  }
  function batchScopes(areas,missingRows,records,options){
    const approved=areas.map(area=>({area,options}));
    if(!missingRows.length)return approved;
    return missingRows.flatMap(row=>{
      const matches=(records.get(row.recordKey)||[]).flatMap(record=>{
        const {city,district,street}=administrativeLocation(record.scopeLabel);
        if(!district&&!city)return [];
        const relevant=areas.filter(area=>(!city||city===area.city)&&(!district||district===area.district)&&(!street||street===area.street));
        return relevant.map(area=>({area,options}));
      });
      // A private or unresolved row label cannot be sent to the search provider.
      return matches.length?matches:approved;
    });
  }
  function sectionPlan(section,context,standard,location=''){
    if(!section)return [];
    const fields=new Map((context?.catalog?.fields||[]).map(f=>[f.code,f]));
    const use=root.GaibaoSectionDataUse || (typeof require==='function'?require('./gaibao-section-data-use.js'):null);
    context=use.reviewContext(standard,context);
    // Only the published standard may interpret a condition as applicable.
    const decisions=Object.create(null);
    for(const condition of section.conditional||[]){
      const applicable=standard.conditionApplicable?.(condition.conditionId,context?.conditionDecisions);
      if(typeof applicable==='boolean')decisions[condition.conditionId]=applicable;
    }
    const resolved=use.resolveSection(section,decisions);
    const rowGaps=use.verifiedRowGaps(resolved,context||{},{allSections:true});
    const databaseReady=context?.databaseStatus==='loaded'&&
      (!context?.evidence?.databaseRead||['loaded','legacy_loaded'].includes(context.evidence.databaseRead.status));
    // Keep excluded conditional fields visible as "not applicable", so the
    // inventory still accounts for the entire published dictionary.
    return [...new Set([...section.required,...section.optional])].map(code=>{
      const definition=fields.get(code),policy=standard.sourcePolicy?.(code)||{sources:[]};
      const value=use.fieldForSection(resolved,context?.evidence,code);
      const condition=(section.conditional||[]).find(c=>c.code===code);
      const applicable=condition?(decisions[condition.conditionId]??null):true;
      const missingRows=rowGaps.filter(row=>row.missing.includes(code));
      const verified=use.statusAfterSourceRead(value.status,context||{},code);
      const status=applicable===false?'not_applicable':applicable===null?'condition_pending':
        !databaseReady?'unknown':missingRows.length&&['confirmed','not_applicable'].includes(verified)?'partial':verified;
      const ready=applicable===false||databaseReady&&['confirmed','not_applicable'].includes(status);
      const sourceKinds=[...new Set([...(policy.sources||[]).map(s=>channels[s]),...(policy.webLeadAllowed?['web_search']:[])].filter(Boolean))];
      const webAllowed=applicable===true&&canSearch(policy);
      const label=definition?.label||code;
      const requirement={requirementId:'gaibao:'+standard.version+':'+section.id+':'+code,ruleId:'gaibao:'+section.id+':'+code,
        fixedFieldCode:code,fields:[{key:code,label,dataType:definition?.kind||'mixed',required:resolved.required.includes(code)}],
        evidenceGoal:[label,policy.method,...(policy.evidenceRequirements||[]),...(policy.scopeRequirements||[])].filter(Boolean).join('；'),
        onlineCanReplaceProjectFact:false,confirmationRequired:true,
        webEvidenceKind:policy.webLeadAllowed?'public_listing_lead':'public_evidence',
        webAllowed,allowedChannels:sourceKinds,query:publicQuery(code,label,policy,location),
        queryTerms:[label],geoScope:{value:location},quality:{minScore:80,minAuthority:'B',requireCrossCheck:true},
        budget:{maxQueries:1,maxResults:5,maxOutputTokens:900,maxSourcesAccepted:2},
        decision:{priority:resolved.required.includes(code)?90:70,reuseKey:'gaibao:'+code+':'+location,reason:'按非居改保统一字段标准安排来源，不重新猜取数渠道'}};
      return {ruleId:requirement.ruleId,chapter:section.chapter,section:section.title,title:label,code,
        sourceKinds,missing:ready||status==='unknown'?[]:sourceKinds.filter(kind=>kind!=='web_search'||webAllowed),ready,status,missingRows,
        ...(condition?{conditionId:condition.conditionId,applicable}:{}),
        blocking:resolved.required.includes(code),requiredSources:(policy.sources||[]).map(s=>standard.sourceLabels[s]).join('、')+(policy.webLeadAllowed?'（网页仅提供挂牌线索）':''),dataRequirement:requirement};
    });
  }
  function inventory(context,standard,location=''){
    const use=root.GaibaoSectionDataUse || (typeof require==='function'?require('./gaibao-section-data-use.js'):null);
    context=use.reviewContext(standard,context);
    let sourceNo=0;
    const items=standard.sections.flatMap(s=>sectionPlan(s,context,standard,location)).map(x=>({...x,sourceNo:++sourceNo}));
    // These are document-level requirements, not invented dictionary fields.
    // No field value can prove that the full supporting document was reviewed.
    const supportingGaps=standard.sections.flatMap(s=>(s.supportingEvidence||[]).map(title=>({
      sectionId:s.id,chapter:s.chapter,section:s.title,title,status:'needs_review',ready:false,
      reason:'这项配套资料不能仅凭337字段判断齐全，需另外核对原件、适用范围和日期。'})));
    const counts=(rows,gaps)=>({ready:rows.filter(x=>x.ready).length,pendingWeb:rows.filter(x=>x.missing.includes('web_search')).length,
      pendingManual:rows.filter(x=>x.missing.includes('manual_upload')).length,pendingCalculation:rows.filter(x=>x.missing.includes('calculation_engine')).length,pendingKnowledge:0,pendingProvider:0,
      pendingConditions:new Set(rows.filter(x=>x.status==='condition_pending').map(x=>x.conditionId)).size,pendingSupporting:gaps.length});
    const chapters=[...new Set(items.map(x=>x.chapter))].map(chapter=>{
      const rows=items.filter(x=>x.chapter===chapter),gaps=supportingGaps.filter(x=>x.chapter===chapter);
      return {chapter,items:rows,total:rows.length,supportingGaps:gaps,counts:counts(rows,gaps)};
    });
    const mapped=new Set(items.map(item=>item.code)),unmappedFields=(context?.catalog?.fields||[]).filter(field=>!mapped.has(field.code)).map(field=>field.code);
    const fieldsReady=items.length>0&&items.every(item=>item.ready)&&unmappedFields.length===0;
    return {version:standard.version,total:items.length,fieldCount:mapped.size,items,chapters,summary:counts(items,supportingGaps),
      supportingGaps,unmappedFields,fieldsReady,allReady:fieldsReady&&supportingGaps.length===0};
  }
  function batchPlan(context,standard,readiness,location='',options={}){
    const {marketPriority=false,mapSites=context?.mapSites}=options;
    const empty={items:[],publicCount:0,listingCount:0,publicFieldCount:0,listingFieldCount:0};
    if(context?.databaseStatus!=='loaded'||!readiness?.fields?.length)return empty;
    const missing=new Map(readiness.fields.filter(field=>['missing','partial'].includes(field.status)&&
      (!marketPriority||marketPriorityCodes.includes(field.code))).map(field=>[field.code,field]));
    const areas=searchLocations(location,mapSites);
    const records=new Map();
    for(const field of Object.values(context.evidence?.byCode||{}))for(const record of field?.evidence||[]){
      if(record.kind!=='database'||record.status!=='confirmed'||record.conflict||!record.recordKey)continue;
      if(!records.has(record.recordKey))records.set(record.recordKey,[]);
      records.get(record.recordKey).push(record);
    }
    const items=inventory(context,standard).items.flatMap(item=>{
      const field=missing.get(item.code);
      if(!field||!item.dataRequirement.webAllowed||!['missing','partial'].includes(item.status))return [];
      const gaps=item.missingRows?.length?item.missingRows:field.missingRows||[];
      if(field.status==='partial'&&!gaps.length)return [];
      const policy=standard.sourcePolicy(item.code),distinct=new Map();
      for(const scope of batchScopes(areas,gaps,records,options)){
        const requirement=batchSearchRequirement(item.dataRequirement,policy,scope.area,scope.options);
        if(!requirement.geoScope.value)continue;
        distinct.set(requirement.searchTargetKey,{...item,dataRequirement:requirement});
      }
      return [...distinct.values()];
    });
    const listings=items.filter(item=>standard.sourcePolicy(item.code).webLeadAllowed);
    const publicItems=items.filter(item=>!standard.sourcePolicy(item.code).webLeadAllowed);
    const targets=rows=>new Set(rows.map(item=>item.dataRequirement.searchTargetKey)).size;
    const fields=rows=>new Set(rows.map(item=>item.code)).size;
    return {items,publicCount:targets(publicItems),listingCount:targets(listings),
      publicFieldCount:fields(publicItems),listingFieldCount:fields(listings)};
  }
  function foreignScope(record,scope){
    if(!record)return false;
    return [...coreScopeKeys,'userId','projectId','formalProjectId'].some(key=>{
      if(!Object.hasOwn(record,key))return false;
      const expected=key==='formalProjectId'?scope.formalProjectId??scope.projectId:key==='projectId'?scope.projectId??scope.formalProjectId:scope[key];
      return (record[key]??null)!==(expected??null);
    });
  }
  function validUrl(value){
    if(typeof value!=='string'||!/^https?:\/\//i.test(value)||/[\s\u0000-\u001f\u007f\\]/.test(value))return false;
    try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!!url.hostname&&!url.username&&!url.password;}catch{return false;}
  }
  function exactWebRule(row,standard){
    const section=standard?.findSection?.(row?.chapter,row?.section);
    const prefix=section?'gaibao:'+section.id+':':'';
    const logicId=String(row?.searchLogicId||row?.logic_id||'');
    if(!prefix||!logicId.startsWith(prefix))return null;
    const code=logicId.slice(prefix.length),policy=standard.sourcePolicy(code);
    return canSearch(policy)&&[...section.required,...section.optional].includes(code)?{code,policy,logicId}:null;
  }
  function webRowMaterial(row,scope,standard,{exactOnly=false,sourceChecked=false}={}){
    if(!row||!present(row.id)||['rejected','archived'].includes(row.status)||
      foreignScope(row,scope)||foreignScope(row.scope,scope)||!validUrl(row.url))return null;
    const section=standard?.findSection?.(row.chapter,row.section);
    if(!section)return null;
    const searchLogicId=String(row.searchLogicId||row.logic_id||'');
    const prefix='gaibao:'+section.id+':';
    if(searchLogicId.startsWith('gaibao:')&&!searchLogicId.startsWith(prefix))return null;
    const target=searchLogicId.startsWith(prefix)?searchLogicId.slice(prefix.length):'';
    if((exactOnly||searchLogicId.startsWith(prefix))&&!target)return null;
    const codes=[...new Set([...section.required,...section.optional])].filter(code=>
      canSearch(standard.sourcePolicy(code))&&(!target||target===code)&&
      (!row.fixedFieldCode||row.fixedFieldCode===code)&&
      (!Array.isArray(row.allowedFieldCodes)||row.allowedFieldCodes.includes(code)));
    if(!codes.length)return null;
    const exact=exactWebRule(row,standard),metadata=row.metadata||{};
    const review=scope.legacy?metadata.indicatorReview:row.indicatorReview;
    const reviewedFact=!!(exact&&row.status==='approved'&&review?.code===exact.code&&review.fact);
    const staged=metadata.indicatorCandidate;
    const indicatorFact=reviewedFact?review.fact:staged?.code===exact?.code?staged?.fact:null;
    return {id:'web:'+row.id,title:row.title||'网页候选',fileName:row.title||'网页候选',sourceType:'web_research',
      scope:{...scope},url:row.url,candidateOnly:true,allowedFieldCodes:codes,updatedAt:Number(row.updated_at)||0,
      ...(exact?{fieldCode:exact.code,webArchive:{id:row.id,code:exact.code,listing:exact.policy.webLeadAllowed===true,
        title:row.title||'网页候选',publisher:row.publisher||'',publishedAt:row.published_at||'',period:row.data_period||'',url:row.url,
        excerpt:row.excerpt||'',reviewedFact,indicatorFact,sourceChecked:sourceChecked||row.verification_status==='source_checked',
        fetchedAt:row.fetched_at||'',missing:Array.isArray(staged?.missing)?staged.missing:[]}}:{}),
      ...(indicatorFact?{indicatorFact:{...indicatorFact,url:row.url},reviewedFact}:{}),
      content:[row.content_text||row.excerpt||'', '原文网址：'+row.url].join('\n')};
  }
  function webMaterials(scope){
    const standard=root.GaibaoSectionDataStandard,archive=root.WebResearch?.fieldEvidence?.();
    if(!standard?.findSection||!archive||!scope||!coreScopeKeys.every(key=>present(scope[key])&&archive.scope?.[key]===scope[key])||foreignScope(archive.scope,scope))return [];
    return (Array.isArray(archive.rows)?archive.rows:[]).map(row=>webRowMaterial(row,scope,standard)).filter(Boolean);
  }
  function confirmedProjectRegions(project){
    const sites=Array.isArray(project?.analysisSites)?project.analysisSites:[];
    return [...new Set(sites.filter(confirmedMapSite).flatMap(site=>{
      const {province,city,district}=administrativeLocation(site.district);
      return city||district?[province+city+district]:[];
    }))];
  }
  return {sectionPlan,inventory,batchPlan,webMaterials,webRowMaterial,exactWebRule,officialSource,confirmedProjectRegions,marketPriorityCodes};
});
