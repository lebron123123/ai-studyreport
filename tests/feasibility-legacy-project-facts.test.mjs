import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyProjectFacts } from '../functions/api/_feasibility-legacy-project-facts.js';

test('旧项目只复用真实登记及已确认点位的地图证据，距离按原单位换算',() => {
  const name='系统测试多房源项目';
  const project={name,analysisSites:[
    {name:'福田区甲楼',district:'福田区',address:'（按项目名称解析）',location:'114.023,22.547',confirmed:true,
      poiDesc:'轨道交通：甲站（约0km）、乙站（约1.2km）、丙站\n其他：不应识别的设施',
      competitors:[{name:'示例公寓',dist:0.2,address:'测试路 1 号',rent:'100'}, {name:'空距离公寓',dist:null,address:'测试路 2 号'}, {name:'推测公寓',dist:'2',rent:'100'}]},
    {name:'乙楼',district:'宝安区',address:'测试路',location:'114.021,22.547',confirmed:true,locationMatch:'conflict'},
    {name:'未确认楼',location:'114.021,22.547',confirmed:false},
    {name:'异常点楼',location:'114.021,98.547',confirmed:true},
  ]};
  const facts=legacyProjectFacts(project,name);
  const matching=code=>facts.filter(r=>r.code===code);
  assert.deepEqual(matching('T007.distance_m').map(r=>[r.value,r.unit]),[[0,'米'],[1200,'米']]);
  assert.deepEqual(matching('T007.facility_name').map(r=>r.value),['甲站','乙站','丙站']);
  assert.deepEqual(matching('T002.asset_name').map(r=>r.value),['福田区甲楼','乙楼']);
  assert.deepEqual(matching('T002.address').map(r=>r.value),['福田区甲楼']);
  assert.deepEqual(matching('T010.property_name').map(r=>r.value),['示例公寓','空距离公寓']);
  assert.deepEqual(matching('T011.distance_m').map(r=>[r.value,r.unit]),[[200,'米']]);
  for (const table of ['T007','T011']) {
    const distances = matching(table+'.distance_m');
    const methods = matching(table+'.distance_basis');
    assert.deepEqual(methods.map(({rowKey,location})=>[rowKey,location]),distances.map(({rowKey,location})=>[rowKey,location]));
    assert.ok(methods.every(({value,status})=>value.includes('高德地图周边搜索返回的约距') && status==='candidate'));
  }
  assert.equal(facts.filter(r=>r.status==='confirmed').length,1);
  assert.ok(!facts.some(r=>r.code.startsWith('T012.') || r.code==='T007.survey_date'));
  assert.ok(!legacyProjectFacts(project,'其他项目').some(r=>r.code==='T001.study_name'));
});

test('设施调查日期只接受与已确认地点匹配的真实地图查询时间',() => {
  const site = {name:'甲楼',location:'114.023,22.547',confirmed:true,poiDesc:'轨道交通：甲站（约0.4km）'};
  const survey = {location:site.location,observedAt:'2026-11-25T17:03:04.000Z'};
  const facts = legacyProjectFacts({analysisSites:[{...site,poiSurvey:survey},
    {...site,location:'114.025,22.547',poiSurvey:survey},{...site,locationMatch:'conflict',poiSurvey:survey},
    {...site,poiSurvey:{...survey,observedAt:'2026-11-25'}},{...site}]});
  const dates = facts.filter(fact=>fact.code==='T007.survey_date');
  assert.deepEqual(dates.map(row=>[row.value,row.scopeLabel,row.status]),[['2026-11-26','甲楼','candidate']]);
  assert.match(dates[0].location,/点位 1.*甲站/);
  assert.ok(!facts.some(row=>row.code==='T007.distance_basis' && row.rowKey.startsWith('map-site-1-')));
  assert.ok(!facts.some(row=>row.code==='T012.observed_date'));
});
