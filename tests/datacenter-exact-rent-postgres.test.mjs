import test from 'node:test';
import assert from 'node:assert/strict';
import {createD1Shim} from '../local-server/d1-shim.js';
import {testDatabaseUrl} from '../scripts/require-test-database.mjs';
import {dataCenter} from '../functions/api/_datacenter-store.js';
import {ensureRentalStore,saveRentalObservation} from '../functions/api/_rental-store.js';

const databaseUrl=testDatabaseUrl();
test('按标准字段区分每套月租、折算单价和报价区间，销售及政策限价不混入租金样本',{skip:!databaseUrl},async()=>{
  const db=createD1Shim(databaseUrl);
  const ids=[];
  const prefix='https://example.org/'+crypto.randomUUID()+'/';
  try {
    await ensureRentalStore(db);
    const examples=[
      ['listing',{monthlyRent:2500,area:25}],
      ['range',{priceBasis:'operator-range',rentRange:[1800,2300]}],
      ['zero-area',{monthlyRent:900,area:0}],
      ['sale',{market:'sale',monthlyRent:9900,area:1}],
      ['policy',{priceBasis:'policy',monthlyRent:3300,area:1}],
      ['reference',{referenceKind:'other-phase',monthlyRent:4400,area:1}],
      ['rejected',{status:'rejected',monthlyRent:5555,area:1}]
    ];
    for (const [id,record] of examples) {
      const doc={community:'[系统测试]样本 '+id,market:'rent',status:'candidate',title:'租赁挂牌 '+id,
        url:prefix+id,observedAt:1790000000000,kind:'apartment',district:'测试区',street:'测试路',point:[114,22],...record};
      ids.push(await saveRentalObservation(db,doc));
    }
    const query=(code,filters={})=>dataCenter(db,9420611,{action:'fieldRecords',filters:{includeTest:true,scopeKind:'evidence',fieldCode:code,valueSearch:prefix,...filters}});
    const unit=await query('T012.monthly_unit');
    assert.deepEqual(unit.items.map(r=>[r.code,r.value,r.evidenceUrl,r.status]),[
      ['T012.monthly_unit',100,prefix+'listing','candidate']]);
    assert.match(unit.items[0].source,/2500.*25/);
    const monthly=await query('T012.monthly_total');
    assert.equal(monthly.total,3);
    assert.deepEqual(new Set(monthly.items.map(r=>r.value)),new Set([2500,900,'1800–2300（运营方起租区间）']));
    assert.equal((await query('T012.monthly_total',{valueSearch:prefix+'listing'})).total,1);
    assert.equal((await query('T012.monthly_unit',{scopeKind:'adopted'})).total,0);
    await assert.rejects(query('T099.missing'),/字段/);
    const community='[系统测试]同一花园'+crypto.randomUUID().slice(0,8);
    for (const [suffix,date,monthlyRent,area,place] of [
      ['winter','2025-01-08',3500,35,community],
      ['spring','2025-04-30',3780,36,community],
      ['other','2025-04-30',7000,50,community+'二期']
    ]) {
      ids.push(await saveRentalObservation(db,{community:place,kind:'apartment',district:'测试区',street:'测试路',
        title:'[系统测试]挂牌'+suffix,point:[114,22],status:'candidate',url:prefix+suffix,monthlyRent,area,
        observedAt:Date.parse(date+'T06:00:00Z')}));
    }
    const code='T012.monthly_unit';
    const all=await query(code);
    const option=all.objectOptions.find(o=>o.label.includes(community)&&!o.label.includes('二期'));
    assert.ok(option,'同一房源的两次报价应有共同的筛选项');
    const filters={includeTest:true,fieldCode:code,scopeKind:'evidence',valueSearch:prefix,objectKey:option.id};
    const page=await dataCenter(db,9420611,{action:'fieldRecords',filters,limit:1});
    assert.equal(page.total,2);
    assert.ok(page.objectOptions.some(o=>o.label.includes(community+'二期')),'选中房源后仍可切换其他可见房源');
    const otherPage=await dataCenter(db,9420611,{action:'fieldRecords',filters,limit:1,offset:page.nextOffset});
    const snapshots=[...page.items,...otherPage.items].map(r=>[r.business.date,r.business.monthlyRent,
      r.business.area,r.business.unitRent,r.evidenceUrl]).sort();
    assert.deepEqual(snapshots,[
      ['2025-01-08',3500,35,100,prefix+'winter'],['2025-04-30',3780,36,105,prefix+'spring']
    ]);
    const boundary=await query(code,{objectKey:option.id,dateFrom:'2025-04-30',dateTo:'2025-04-30'});
    assert.deepEqual(boundary.items.map(r=>r.evidenceUrl),[prefix+'spring']);
    assert.equal((await query(code,{objectKey:option.id,dateTo:'2025-01-07'})).total,0);
    assert.equal((await query(code,{objectKey:option.id,datesUnknown:true})).total,0);
  } finally {
    try {for (const id of ids) await db.prepare('DELETE FROM map_rental_observations WHERE id=? AND url LIKE ?').bind(id,prefix+'%').run();}
    finally {await db._close();}
  }
});
