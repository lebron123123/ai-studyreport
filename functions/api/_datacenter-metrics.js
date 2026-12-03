import {FIELD_BY_CODE} from './_feasibility-field-catalog.js';

export const unknownKey='__unknown__';
const dimensions=['district','street','type','stage'];
const metricNames=['units','rooms','lettableArea'];
const assetFields=['T002.asset_name','T002.district_name','T002.address'];
const layoutFields=['T005.unit_type','T005.planned_units','T005.lettable_area'];
export const centerFields=[...assetFields,...layoutFields];
const compare=(a,b)=>a.localeCompare(b,'zh-CN');

function confirmedText(field) {
  return field?.status==='confirmed' && typeof field.value==='string' ? field.value.trim() : '';
}
function numberFrom(field,integer=false) {
  if (field?.status!=='confirmed' || field.value==null) return null;
  const value=Number(field.value);
  return Number.isFinite(value) && value>=0 && (!integer || Number.isSafeInteger(value)) ? value : null;
}

// A layout and an asset do not have a foreign key in the old catalog. Only
// relationships that an editor actually saved may attribute quantities to a place.
export function projectDataset(project,fields,settings={},withDetails=true) {
  const assetsByKey=new Map(), layoutsByKey=new Map();
  for (const f of fields) {
    const group=f.fieldCode.startsWith('T002.')?assetsByKey:layoutsByKey;
    if (!group.has(f.rowKey)) group.set(f.rowKey,new Map());
    group.get(f.rowKey).set(f.fieldCode,f);
  }
  const streets=new Map((settings.assetLocations||[]).map(x=>[x.rowKey,x.street]));
  const links=new Map((settings.rowMappings||[]).map(x=>[x.rowKey,x]));
  const assets=[...assetsByKey].map(([rowKey,cells])=>({rowKey,name:confirmedText(cells.get(assetFields[0])),
    district:confirmedText(cells.get(assetFields[1])),street:streets.get(rowKey)||''}));
  const byKey=new Map(assets.map(a=>[a.rowKey,a]));
  const layouts=[],contributions=[],usedAssets=new Set(),rows=[];
  const add=(asset,values={})=>contributions.push({district:asset?.district||'',street:asset?.street||'',
    type:project.type,stage:project.stage,projectId:project.projectId,units:null,rooms:null,lettableArea:null,pendingUnit:false,...values});
  function addRows(cells,codes,rowKey,asset,countUnit,countIncluded=false,areaIncluded=false,pendingUnit=false) {
    if (!withDetails) return;
    for (const fieldCode of codes) {
      const f=cells.get(fieldCode),schema=FIELD_BY_CODE.get(fieldCode);
      rows.push({rowKey,assetRowKey:asset?.rowKey||'',assetName:asset?.name||'',district:asset?.district||'',street:asset?.street||'',
        fieldCode,label:schema.label,value:f?.value??null,unit:fieldCode===layoutFields[1]?countUnit||schema.unit:schema.unit,
        status:f?.status||'missing',source:f?.source||'',version:f?.version||null,materialRef:f?.materialRef||null,
        included:fieldCode===layoutFields[1]?countIncluded:fieldCode===layoutFields[2]&&areaIncluded,
        pendingUnit:fieldCode===layoutFields[1]&&pendingUnit});
    }
  }
  for (const asset of assets) addRows(assetsByKey.get(asset.rowKey),assetFields,asset.rowKey,asset,'');
  for (const [rowKey,cells] of layoutsByKey) {
    // The legacy "project" row is the default project-wide entry. Adding it
    // alongside individual layouts would count the same units/area twice.
    const countable=rowKey!=='project'||layoutsByKey.size===1;
    const link=links.get(rowKey),asset=byKey.get(link?.assetRowKey),countUnit=link?.countUnit||'';
    const count=numberFrom(cells.get(layoutFields[1]),true),area=numberFrom(cells.get(layoutFields[2]));
    if (countable) {
      layouts.push({rowKey,name:confirmedText(cells.get(layoutFields[0])),assetRowKey:asset?.rowKey||'',countUnit,
        units:count,lettableArea:area});
      if (asset) usedAssets.add(asset.rowKey);
      add(asset,{units:countUnit==='套'?count:countUnit==='间'?0:null,
        rooms:countUnit==='间'?count:countUnit==='套'?0:null,lettableArea:area,pendingUnit:count!==null&&!countUnit});
    }
    addRows(cells,layoutFields,rowKey,asset,countUnit,countable && !!countUnit && count!==null,countable && area!==null,
      countable && !countUnit && count!==null);
  }
  for (const asset of assets) if (!usedAssets.has(asset.rowKey)) add(asset);
  if (!contributions.length) add(null);
  return {project,assets,layouts,contributions,rows};
}

export function validateMapping(dataset,input,fail) {
  function validateRows(actual,expected) {
    if (!Array.isArray(actual) || actual.length!==expected.length) fail(400,'请核对全部房源和户型后再采用');
    const keys=new Set(expected.map(x=>x.rowKey));
    for (const item of actual) if (!item || !keys.delete(item.rowKey)) fail(400,'房源或户型标识重复或无效');
  }
  validateRows(input.rowMappings,dataset.layouts);
  validateRows(input.assetLocations,dataset.assets);
  const assetKeys=new Set(dataset.assets.map(a=>a.rowKey));
  const rowMappings=input.rowMappings.map(({rowKey,assetRowKey,countUnit})=>{
    if (assetRowKey!==''&&!assetKeys.has(assetRowKey)) fail(400,'所选房源不在本次采用版本中');
    if (!['','套','间'].includes(countUnit)) fail(400,'计量单位须选择套、间或未注明');
    return {rowKey,assetRowKey,countUnit};
  });
  const assetLocations=input.assetLocations.map(({rowKey,street})=>{
    if (typeof street!=='string'||street.trim().length>100||street.trim()===unknownKey) fail(400,'街道名称无效');
    return {rowKey,street:street.trim()};
  });
  return {rowMappings,assetLocations};
}

function aggregate(entries) {
  const perProject=Map.groupBy(entries,e=>e.projectId);
  const result={projects:perProject.size,pendingUnitRows:entries.filter(e=>e.pendingUnit).length,coverage:{},missingProjects:{}};
  for (const name of metricNames) {
    let known=0,sum=0,missing=0;
    for (const projectRows of perProject.values()) {
      let found=false;
      for (const row of projectRows) if (row[name]!==null) {sum+=row[name];known++;found=true;}
      if (!found) missing++;
    }
    result[name]=known?Number(sum.toFixed(6)):null;
    result.coverage[name]=!known?'missing':known===entries.length?'complete':'partial';
    result.missingProjects[name]=missing;
  }
  return result;
}
const dimensionMatches=(value,filter)=>!filter || (value||unknownKey)===filter;
const geoMatches=(row,filters)=>dimensionMatches(row.district,filters.district)&&dimensionMatches(row.street,filters.street);
const projectMatches=(project,filters)=>(!filters.search||project.name.toLowerCase().includes(filters.search.toLowerCase()))&&
  dimensionMatches(project.type,filters.type)&&dimensionMatches(project.stage,filters.stage);
function summarize(project,entries) {
  const geographical=key=>[...new Set(entries.map(e=>e[key]).filter(Boolean))].sort(compare).join('、');
  return {...project,district:geographical('district'),street:geographical('street'),metrics:aggregate(entries)};
}
export function projectDetail(dataset,filters) {
  const matches=row=>projectMatches(dataset.project,filters)&&geoMatches(row,filters);
  return {project:summarize(dataset.project,dataset.contributions.filter(matches)),
    rows:dataset.rows.map(row=>({...row,matchesFilter:matches(row)}))};
}
export function tabulate(datasets,{action,filters,groupBy,offset,limit}) {
  const facets=Object.fromEntries(dimensions.map(key=>[key,new Set()]));
  const visible=[],entries=[];
  for (const {project,contributions} of datasets) {
    for (const row of contributions) for (const key of dimensions) facets[key].add(row[key]||unknownKey);
    if (!projectMatches(project,filters)) continue;
    const selected=contributions.filter(r=>geoMatches(r,filters));
    if (!selected.length) continue;
    for (const entry of selected) entries.push(entry);
    if (action==='ledger') visible.push(summarize(project,selected));
  }
  if (action==='stats') {
    const groups=Map.groupBy(entries,r=>groupBy==='all'?'all':r[groupBy]||unknownKey);
    for (const [key,group] of groups) visible.push({key,label:key===unknownKey?'未填写':groupBy==='all'?'全部':key,metrics:aggregate(group)});
    visible.sort((a,b)=>compare(a.label,b.label));
  }
  return {ok:true,total:visible.length,items:visible.slice(offset,offset+limit),
    nextOffset:offset+limit<visible.length?offset+limit:null,totals:aggregate(entries),
    facets:Object.fromEntries(dimensions.map(key=>[key,[...facets[key]].sort(compare)]))};
}
