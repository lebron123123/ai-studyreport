import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogField,catalogPage,createCatalogIndex,publishedCatalog,queryOptions} from '../functions/api/_datacenter-catalog.js';
import {FIELD_CATALOG} from '../functions/api/_feasibility-field-catalog.js';
import standard from '../gaibao-section-data-standard.js';

const page=(filters={},offset=0,limit=20)=>catalogPage(queryOptions({action:'catalog',filters,offset,limit}));

test('目录分页完整保留337个字段，逐项可读，分组和章节映射均按字段而非表名判断',()=>{
  const first=page({},0,200),last=page({},first.nextOffset,200);
  const all=[...first.items,...last.items];
  assert.equal(first.total,337);
  assert.equal(first.catalogVersion,FIELD_CATALOG.version);
  assert.equal(first.facets.categories.length,6);
  assert.equal(first.facets.groups.length,14);
  assert.equal(first.facets.entities.length,43);
  assert.equal(first.facets.sections.length,43);
  assert.equal(last.nextOffset,null);
  assert.deepEqual(all.map(f=>f.code),FIELD_CATALOG.fields.map(f=>f.code));
  assert.ok(all.every(f=>f.collection.method&&f.collection.evidence&&f.sourceTypes.length&&!('candidatePath' in f)));
  assert.equal(all.filter(f=>f.sectionIds.length).length,337);
  for (const field of all) {
    const details=catalogField(field.code);
    assert.deepEqual(details.sections.map(s=>s.id),field.sectionIds);
    assert.ok(details.sections.every(s=>s.gapRule&&s.sources.length&&s.question));
    for (const section of details.sections) {
      const usage=standard.fieldUsage(field.code).find(item=>item.sectionId===section.id);
      assert.equal(section.level,usage.level);
      assert.equal(section.required,usage.level==='required');
      assert.equal(section.conditionId,usage.conditionId);
      assert.equal(section.condition,usage.condition);
    }
  }
  assert.deepEqual(first.facets.entities.find(e=>e.id==='T025').groupIds,['05.01','05.02']);
  const rows=page({groupId:'05.02',entityId:'T025'}).items;
  assert.ok(rows.length&&rows.every(f=>f.groupId==='05.02'&&f.entityId==='T025'));
});

test('条件必需保留固定适用条件，读回后不误归为普通补充或无条件必需',()=>{
  const index=createCatalogIndex(JSON.parse(JSON.stringify(publishedCatalog)));
  const conditional=index.catalogField('T027.loan_amount').sections.find(s=>s.id==='8.2');
  assert.equal(conditional.level,'conditional');
  assert.equal(conditional.required,false);
  assert.equal(conditional.conditionId,'loans');
  assert.equal(conditional.condition,standard.conditions.loans.description);
  const required=index.catalogField('T012.monthly_unit').sections.find(s=>s.id==='3.6');
  assert.equal(required.level,'required');
  assert.equal(required.required,true);
  const supplementary=index.catalogField('T008.employed').sections;
  assert.ok(supplementary.length&&supplementary.every(s=>s.level==='supplementary'&&!s.required&&!s.conditionId));
});

test('字段关键词、调查依据、组合筛选、精确名称优先及无结果可重复查询',()=>{
  const code='T012.monthly_unit', {field,sections}=catalogField(code);
  assert.equal(page({search:field.label}).items[0].code,code);
  assert.equal(page({search:'  t012.MONTHLY_UNIT  '}).items[0].code,code);
  const filters={categoryId:field.categoryId,entityId:field.entityId,sectionId:'3.6',sourceType:field.sourceTypes[0],search:'竞品 月租金'};
  const found=page(filters);
  assert.ok(found.items.some(f=>f.code===code));
  assert.ok(found.items.every(f=>f.sectionIds.includes('3.6')&&f.sourceTypes.includes(field.sourceTypes[0])));
  assert.equal(sections.find(s=>s.id==='3.6').required,true);
  assert.ok(page({search:field.collection.evidence}).items.length);
  assert.deepEqual(page({search:'[系统测试]不存在的字段或调查'}).items,[]);
  assert.deepEqual(page(filters).items,found.items);
  for (const input of [{action:'catalog',offset:-2},{action:'catalog',limit:201},{action:'catalog',filters:{__wrong:'x'}},
    {action:'catalog',filters:{sectionId:'999.9'}},{action:'fieldProjects',filters:{entityId:'T001'}},
    {action:'fieldDetail',filters:{search:'xx'}}]) assert.throws(()=>queryOptions(input),e=>e.status===400);
});

test('按业务说法搜索，将可实际取数的租金原值和改造金额排在前面',()=>{
  const codes=search=>page({search}).items.map(field=>field.code);
  const rent=['T012.monthly_unit','T012.monthly_total'];
  for (const search of ['竞品租金','竞品成交租金']) {
    const hits=codes(search);
    assert.deepEqual(hits.slice(0,2),rent);
    assert.ok(hits.includes('T014.market_rent'));
  }
  for (const search of ['租金调查','租金调研']) {
    const first=codes(search).slice(0,5);
    assert.ok(rent.every(code=>first.includes(code)));
    assert.ok(first.includes('T014.market_rent'));
  }
  const costs=codes('改造成本');
  assert.equal(costs[0],'T025.investment');
  assert.ok(costs.slice(0,4).includes('T025.unit_price'));
  assert.deepEqual(codes('T012.monthly_unit'),['T012.monthly_unit']);
  assert.deepEqual(codes('竞品不存在的口径2029'),[]);
  const first=page({search:'竞品租金'},0,2),second=page({search:'竞品租金'},first.nextOffset,2);
  assert.deepEqual([...first.items,...second.items].map(f=>f.code),codes('竞品租金').slice(0,4));
});

test('持久化目录读回后使用同一检索和详情规则，并以读回版本的字段、别名为准',()=>{
  const publication=JSON.parse(JSON.stringify(publishedCatalog)),index=createCatalogIndex(publication);
  for (const search of ['竞品租金','改造成本','3.6','租金调查','T025.investment','[系统测试]未找到']) {
    const options=queryOptions({action:'catalog',filters:{search}});
    assert.deepEqual(index.catalogPage(options),catalogPage(options));
  }
  assert.deepEqual(index.catalogField('T012.monthly_unit'),catalogField('T012.monthly_unit'));
  const sample=publication.entries.find(entry=>entry.field.code==='T012.monthly_unit');
  sample.aliases.push('测试版专用术语');
  const changed=createCatalogIndex({...publication,catalogVersion:'测试版本',entries:[sample]});
  const result=changed.catalogPage(queryOptions({action:'catalog',filters:{search:'测试版专用术语'}}));
  assert.equal(result.catalogVersion,'测试版本');
  assert.equal(result.catalogTotal,1);
  assert.deepEqual(result.items.map(item=>item.code),['T012.monthly_unit']);
  assert.throws(()=>changed.catalogField('T025.investment'),error=>error.status===400);
  assert.deepEqual(page({search:'测试版专用术语'}).items,[]);
});
