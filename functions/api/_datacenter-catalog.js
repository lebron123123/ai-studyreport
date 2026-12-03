import standard from '../../gaibao-section-data-standard.js';
import {FIELD_CATALOG} from './_feasibility-field-catalog.js';
import {fieldCollection} from './_feasibility-field-collection.js';
import {ResearchError} from './_research-store.js';

// Search vocabulary only. Aliases do not change the approved field definition or qualify as evidence.
const fieldAliases={
  'T005.planned_units':['改造房间数','规划房源套数'],
  'T005.lettable_area':['实际计租面积','可计租面积'],
  'T012.price_kind':['竞品挂牌租金和成交租金的价格口径'],
  'T012.monthly_unit':['竞品租金','竞品租金调查单价','竞品挂牌或成交的每平方米月租金'],
  'T012.monthly_total':['竞品租金','竞品租金调查总价','竞品挂牌或成交的整套月租金'],
  'T014.market_rent':['历史租金调查参考','竞品租金的历史市场参考价'],
  'T025.investment':['改造成本','分项改造费用金额','改造投资估算金额'],
  'T025.unit_price':['单位改造成本','单方造价','改造工程单价'],
  'T025.estimate_basis':['改造成本估算依据','工程造价依据'],
  'T037.total_deco':['装修改造成本合计','装修投入合计']
};

function buildPublication() {
  const {categories,groups,entities}=FIELD_CATALOG;
  const byId=items=>new Map(items.map(item=>[item.id,item]));
  const categoryById=byId(categories),groupById=byId(groups),entityById=byId(entities);
  const sectionsByField=new Map();
  for (const section of standard.sections) {
    const {id,chapter,title,question,sources,supportingEvidence,gapRule,aliases}=section;
    for (const code of [...section.required,...section.optional]) {
      if (!sectionsByField.has(code)) sectionsByField.set(code,[]);
      const usage=standard.fieldUsage(code).find(item=>item.sectionId===id);
      const level=usage?.level || (section.required.includes(code)?'required':'supplementary');
      sectionsByField.get(code).push({id,chapter,title,question,sources,supportingEvidence,gapRule,aliases,
        required:level==='required',level,
        ...(level==='conditional'?{conditionId:usage.conditionId,condition:usage.condition}:{})});
    }
  }
  const entityGroups=new Map(entities.map(entity=>[entity.id,new Set()]));
  const entries=FIELD_CATALOG.fields.map(({candidatePath,...definition})=>{
    const group=groupById.get(definition.groupId),category=categoryById.get(group.categoryId),entity=entityById.get(definition.entityId);
    const sections=sectionsByField.get(definition.code)||[],collection=fieldCollection(definition.code);
    const field={...definition,categoryId:category.id,categoryLabel:category.label,groupLabel:group.label,entityLabel:entity.label,
      rowScope:entity.rowScope,sectionIds:sections.map(s=>s.id),sourceTypes:collection.sources,collection};
    entityGroups.get(entity.id).add(group.id);
    return {field,sections,aliases:fieldAliases[field.code]||[]};
  });
  const facets={
    categories,groups,
    entities:entities.map(({id,label})=>{
      const groupIds=[...entityGroups.get(id)];
      return {id,label,groupIds,groupId:groupIds.length===1?groupIds[0]:null};
    }),
    sections:standard.sections.map(({id,chapter,title})=>({id,chapter,title})),
    sourceTypes:Object.entries(standard.sourceLabels).map(([id,label])=>({id,label}))
  };
  return {catalogVersion:FIELD_CATALOG.version,standardVersion:standard.version,catalogSource:FIELD_CATALOG.sourceTitle,
    catalogSha256:FIELD_CATALOG.sourceSha256,facets,entries};
}

export const publishedCatalog=buildPublication();
export const nextOffset=(offset,limit,total)=>offset+limit<total?offset+limit:null;
const normalize=text=>text.normalize('NFKC').toLowerCase().trim();
const facetNames={categoryId:'categories',groupId:'groups',entityId:'entities',sectionId:'sections',sourceType:'sourceTypes'};

export function queryOptions(input,facets=publishedCatalog.facets) {
  const {offset=0,limit=20,filters={}}=input;
  if (!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)
    throw new ResearchError(400,'分页参数无效');
  if (!filters||typeof filters!=='object'||Array.isArray(filters)) throw new ResearchError(400,'筛选条件无效');
  for (const [key,value] of Object.entries(filters)) {
    if (typeof value!=='string'||value.length>200||value.includes('\0')) throw new ResearchError(400,'筛选条件无效');
    if (key==='search'&&input.action!=='fieldDetail') continue;
    if (input.action!=='catalog'||!Object.hasOwn(facetNames,key)||(value&&!facets[facetNames[key]].some(d=>d.id===value)))
      throw new ResearchError(400,'筛选条件无效');
  }
  return {offset,limit,filters};
}

const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
// ICU splits terms such as 竞品 and 挂牌 into single characters. Also preserve field IDs and section IDs.
const protectedWords=/(t\d{3}\.[a-z0-9_]+|\d+\.\d+|竞品|可比项目|对标项目|挂牌|挂盘|调研|调查|造价|平方米|平米|套内|每套|出租率|保租房|保障性租赁住房)/gu;
const synonyms=[['竞品','可比项目','对标项目'],['挂牌','挂盘'],['调查','调研'],['成本','造价','费用'],['平方米','平米','m2'],['保租房','保障性租赁住房']];
const equivalentWords=new Map(synonyms.flatMap(group=>group.map(word=>[word,group])));
function queryTerms(search) {
  const terms=search.split(protectedWords).flatMap((part,i)=>i%2?[part]:
    [...segmenter.segment(part)].filter(s=>s.isWordLike).map(s=>s.segment));
  return [...new Set(terms)].map(word=>equivalentWords.get(word)||[word]);
}

const joined=values=>normalize(values.filter(Boolean).join('\n'));
function searchableEntry({field,sections,aliases},sourceLabels) {
  const identity=normalize(field.code),label=normalize(field.label),names=aliases.map(normalize);
  return {field,identity,label,names,
    levels:[
      [40,joined([label,identity])],[34,joined(names)],[21,joined([field.entityLabel,field.entityId])],
      [16,joined([field.description,field.unit])],[10,joined([field.collection.method,field.collection.evidence])],
      [5,joined([field.categoryLabel,field.groupLabel,field.rowScope,...field.sourceTypes.map(id=>sourceLabels.get(id))])]
    ],
    sections:joined(sections.flatMap(s=>[s.id,s.chapter,s.title,...(s.aliases||[]),s.question,s.gapRule,...s.supportingEvidence]))};
}

function relevance(row,search,terms) {
  if (row.identity===search||row.label===search) return 10000;
  if (row.names.includes(search)) return 9000;
  let score=0;
  for (const alternatives of terms) {
    const match=row.levels.find(([,content])=>alternatives.some(word=>content.includes(word)));
    // Section-wide instructions are shared by many fields. Accept an intact section phrase, never scattered partial tokens.
    if (!match) return row.sections.includes(search)?1:0;
    score+=match[0];
  }
  if (!terms.length) return 0;
  if (row.label.includes(search)) score+=15;
  if (row.names.some(alias=>alias.includes(search))) score+=12;
  return score;
}

export function createCatalogIndex(publication) {
  const {entries,...metadata}=publication;
  const byCode=new Map(entries.map(entry=>[entry.field.code,entry]));
  const sourceLabels=new Map(metadata.facets.sourceTypes.map(s=>[s.id,s.label]));
  const rows=entries.map(entry=>searchableEntry(entry,sourceLabels));
  function catalogPage({filters,offset,limit}) {
    const {categoryId,groupId,entityId,sectionId,sourceType}=filters;
    const search=normalize(filters.search||''),terms=search?queryTerms(search):[];
    const matches=[];
    for (const row of rows) {
      const field=row.field;
      if ((categoryId&&field.categoryId!==categoryId)||(groupId&&field.groupId!==groupId)||(entityId&&field.entityId!==entityId)||
        (sectionId&&!field.sectionIds.includes(sectionId))||(sourceType&&!field.sourceTypes.includes(sourceType))) continue;
      const score=search?relevance(row,search,terms):1;
      if (score) matches.push({field,score});
    }
    if (search) matches.sort((a,b)=>b.score-a.score);
    return {ok:true,catalogTotal:rows.length,...metadata,total:matches.length,offset,limit,nextOffset:nextOffset(offset,limit,matches.length),
      items:matches.slice(offset,offset+limit).map(match=>match.field)};
  }
  function catalogField(code) {
    const entry=byCode.get(code);
    if (!entry) throw new ResearchError(400,'字段代码不在当前业务目录中');
    return {field:entry.field,sections:entry.sections};
  }
  function fieldOptions() {
    const fields=entries.map(({field,aliases})=>{
      const {code,label,entityId,entityLabel,groupLabel}=field;
      const names=code==='T003.policy_basis'?[...aliases,'政策网址','政策链接','政策文件网址','政策原文链接','政策文件名称']:aliases;
      return {code,label,entityId,entityLabel,groupLabel,aliases:names};
    });
    return {ok:true,fields};
  }
  return {catalogPage,catalogField,fieldOptions};
}

export const {catalogPage,catalogField}=createCatalogIndex(publishedCatalog);
