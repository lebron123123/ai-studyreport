const test = require('node:test');
const assert = require('node:assert/strict');
const {collect} = require('../gaibao-section-data-evidence.js');

const catalog = import('../functions/api/_feasibility-field-catalog.js').then(module => module.FIELD_CATALOG);
const scope = {userId:'A',projectId:'P',researchId:'S',runId:'R',epoch:1};
const header = '序号   项目名称   地铁口   面积 （㎡）   户型   平均租金（元 / 月）   平均租金（元 / ㎡ / 月）   说明   备注';
const quotes = [
  header,
  '1   甲小区   北门站 500 米   100-120   3-4 房   -   55-60   整体租赁  个别楼栋目前出租率 90% 。',
  '2   乙花园   东门站 400 米   50   2 房   2400   48   普通装修',
  '3   丙公寓   西门站 700 米   65   三房   3380   52   带空调  竞品概况'
].join('  ');
const evaluation = '租金评估  指标   乙花园   丙公寓  权重   60%   40%  面积 （平方米）   50   65' +
  '  基准价格 （元 / 月）   2400   3380  楼龄调整   200   100  交通配套   -100   -200  调整后租金价格   2500   3280';
const read = async (text, header='[第12页]') => collect({catalog:await catalog,scope,materials:[{
  fileName:'项目调研.pdf',sourceType:'project_upload',content:header+'\n'+text
}]});
const cells = (data, code) => data.byCode[code].evidence;

test('项目调研原件的口径和比较理由逐项保留，示例和不完整的日期不算数据', async () => {
  const result = await read([
    '配套对租赁的影响：步行可达地铁，适合跨区通勤租户。',
    '意向征询日期：2026年9月4日',
    '需求调查方法及范围：对周边园区职工进行问卷调查，覆盖两个园区。',
    '对比样本选择理由：同片区且户型相近。',
    '与竞品相比的优劣势：通勤距离更短，但缺少独立阳台。',
    '意向征询日期：2026年9月',
    '意向征询日期：2026年2月30日',
    '对比样本选择理由：示例：同片区。'
  ].join('\n'));
  for (const code of ['T007.influence_note','T009.survey_date','T009.survey_method','T011.compare_reason','T015.product_edge']) {
    const [row, duplicate] = cells(result,code);
    assert.ok(row,code);
    assert.equal(duplicate,undefined,code);
    assert.match(row.location,/第12页.*第\d+行/,code);
    assert.equal(row.status,'candidate',code);
  }
  assert.equal(cells(result,'T009.survey_date')[0].value,'2026-09-04');
  assert.equal(cells(result,'T007.survey_date').length,0);
});

test('上传市场调研 PDF 保留竞品分行报价和原件位置，页码、地铁距离、价格和日期不会串列', async () => {
  const result = await read(quotes);
  assert.deepEqual(cells(result,'T012.monthly_unit').map(row => [row.scopeLabel,row.value,row.unit,row.status]),
    [['乙花园',48,'元/m2/月','candidate'],['丙公寓',52,'元/m2/月','candidate']]);
  const [first, second] = cells(result,'T012.monthly_total');
  assert.equal(first.recordKey,cells(result,'T012.room_area')[0].recordKey);
  assert.notEqual(first.recordKey,second.recordKey);
  assert.match(first.location,/第12页.*第2行/);
  assert.match(first.excerpt,/乙花园.*2400/);
  assert.doesNotMatch(first.excerpt,/丙公寓/);
  const [occupancy] = cells(result,'T012.occupancy_rate');
  assert.equal(occupancy.value,90);
  assert.match(occupancy.scopeLabel,/甲小区.*备注范围/);
  for (const code of ['T011.distance_m','T012.observed_date','T012.area_basis','T012.occupancy_basis','T014.market_rent','T015.proposed_rent'])
    assert.equal(cells(result,code).length,0);
  assert.equal(cells(await read(quotes,'无页码'),'T012.monthly_unit').length,0);
  assert.equal(cells(await read(quotes.replace('3380   52','3380   72')),'T012.monthly_unit').length,1);
});

const roomListHeader = '序  号   地铁站   项目   公寓地址   距 地铁口 （米）   房间号   格局 / 户型（一室一厅 / loft）' +
  '   建筑 面积   配套情况（家具家电情况）   楼层   阳台   电梯   月租金（年租）   管理费   网费   平均 单价' +
  '   水费（元 /m3）   电费（元 / °）';
const roomList = [roomListHeader,
  '1   北门站   甲公寓   北街甲号   500m   301   一室一厅   25   床、桌椅、衣柜  空调   3   有   有   1500   200   50   70   5   1.2',
  '2   西门站   乙公寓   西街乙号   450m   202   loft   18.5  3  床、桌椅、衣柜   2   无   有   1000-  1200   80   无   66   5   1.3',
  '3   西门站   乙公寓   西街乙号   450m   203   开间   23  床、桌椅、衣柜   2   无   有   1150   100   无   54   5   1.3'
].join('  ');
const fullCostNote = '平均单价为含租金 / 管理费 / 网费的全费用标准，单位为元 / 平方米 / 月。';

test('房间调查清单按房间保存报价，拆分含费均价、实际月租、建筑面积与租期', async () => {
  const result = await read(roomList + '  ' + fullCostNote);
  assert.deepEqual(cells(result,'T012.monthly_unit').map(row => [row.scopeLabel,row.value,row.unit,row.status]),
    [['甲公寓 · 301房',60,'元/m2/月','candidate'],['乙公寓 · 203房',50,'元/m2/月','candidate']]);
  assert.deepEqual(cells(result,'T012.room_area').map(row => row.value),[25,23]);
  assert.deepEqual(cells(result,'T012.monthly_total').map(row => row.value),[1500,1150]);
  assert.deepEqual(cells(result,'T012.management_fee').map(row => row.value),[200,80,100]);
  assert.deepEqual(cells(result,'T012.quote_term').map(row => row.value),[12,12,12]);
  assert.equal(cells(result,'T012.sample_ref').length,3);
  assert.equal(cells(result,'T012.discount_note').length,3);
  const [rent] = cells(result,'T012.monthly_unit');
  assert.equal(rent.recordKey,cells(result,'T012.room_area')[0].recordKey);
  assert.match(rent.location,/第12页.*第1行.*月租金÷建筑面积/);
  assert.match(rent.excerpt,/1500.*全费用标准/);
  assert.doesNotMatch(rent.excerpt,/乙公寓/);
  for (const code of ['T011.distance_m','T012.observed_date','T012.price_kind','T012.other_fixed_fees','T014.market_rent'])
    assert.equal(cells(result,code).length,0);
});

test('未说明平均单价含费的口径或房间列表缺列时，保留直接报价，禁止自动换算或错位', async () => {
  const result = await read(roomList);
  assert.deepEqual(cells(result,'T012.monthly_total').map(row => row.value),[1500,1150]);
  assert.equal(cells(result,'T012.monthly_unit').length,0);
  assert.equal(cells(result,'T012.management_fee').length,0);
  const brokenHeader = await read(roomList.replace('网费   平均 单价','平均 单价   网费') + '  ' + fullCostNote);
  assert.equal(cells(brokenHeader,'T012.monthly_total').length,0);
  const brokenRows = await read(roomList.replace('2   西门站','4   西门站') + '  ' + fullCostNote);
  assert.equal(cells(brokenRows,'T012.monthly_total').length,0);
});

test('同一原件的互相对应报价与评估页可以归入定价样本，重名冲突不自动配对', async () => {
  const result = await read(quotes+'\n[第13页]\n'+evaluation);
  assert.deepEqual(cells(result,'T015.pricing_samples').map(row=>row.value),['乙花园 · 2房 · 50m2 · 2400元/月','丙公寓 · 三房 · 65m2 · 3380元/月']);
  assert.match(cells(result,'T015.pricing_samples')[0].location,/第13页.*第12页/);
  assert.equal(cells(await read(quotes+'\n[第13页]\n'+evaluation.replace('2400','2500')),'T015.pricing_samples').length,0);
  assert.equal(cells(await read(quotes+'\n[第13页]\n'+quotes+'\n[第14页]\n'+evaluation),'T015.pricing_samples').length,0);
});

test('原件中的竞品权重和按月租金调整可追溯，两次合计校验阻止价格单位和调整值错位', async () => {
  const result = await read(evaluation);
  assert.deepEqual(cells(result,'T017.comparison_weight').map(row => [row.scopeLabel,row.value,row.unit]),
    [['乙花园',60,'%'],['丙公寓',40,'%']]);
  assert.deepEqual(cells(result,'T016.adjustment_value').map(row => [row.scopeLabel,row.value]),
    [['乙花园 / 楼龄调整',200],['丙公寓 / 楼龄调整',100],['乙花园 / 交通配套',-100],['丙公寓 / 交通配套',-200]]);
  assert.deepEqual([...new Set(cells(result,'T016.adjustment_unit').map(row => row.value))],['元/套/月']);
  assert.equal(cells(result,'T017.compare_rent').length,0);
  assert.equal(cells(await read(evaluation.replace('60%','90%')),'T017.comparison_weight').length,0);
  assert.equal(cells(await read(evaluation.replace('3280','3320')),'T016.adjustment_value').length,0);
});

test('原件的参考租金和已运营批次只按各自口径读取，项目定价与未核口径分开', async () => {
  const withBenchmark = evaluation + '  建议市场租金   2812  选取甲小区  60 平方米的三房户型作为主力户型，市场平均租金约 46.87 元 / 平方米 / 月。';
  const result = await read(withBenchmark+'\n'+quotes.replace('个别楼栋目前出租率','3 栋 125 套已纳社会主体出租保租 房并已出租，个别楼栋目前出租率'));
  const [benchmark] = cells(result,'T015.reference_rent');
  assert.equal(benchmark.value,46.87);
  assert.match(benchmark.scopeLabel,/甲小区.*60㎡参考户型/);
  assert.equal(cells(result,'T015.pricing_basis').length,1);
  assert.equal(cells(await read(withBenchmark.replace('46.87','40.87')),'T015.reference_rent').length,0);
  assert.equal(cells(result,'T015.proposed_rent').length,0);
  assert.equal(cells(result,'T017.compare_rent').length,0);
  const [supply] = cells(result,'T010.total_units');
  assert.deepEqual([supply.value,supply.unit],[125,'套']);
  assert.match(supply.scopeLabel,/仅备注所列运营批次/);
});

test('竞品修正月租只用同口径、同面积的原始报价换算单价',async () => {
  const suffix = '  建议市场租金   2812  选取甲小区  65 平方米的三房户型作为主力户型，市场平均租金约 43.26 元 / 平方米 / 月。';
  const result = await read(quotes+'\n[第13页]\n'+evaluation+suffix);
  const [matched] = cells(result,'T017.compare_rent');
  assert.deepEqual(cells(result,'T017.compare_rent').map(row=>[row.scopeLabel,row.value,row.unit,row.status]),
    [['丙公寓',50.46,'元/m2/月','candidate']]);
  assert.match(matched.location,/第13页.*第12页/);
  const changedArea = evaluation.replace('交通配套   -100   -200','交通配套   -100   -190  面积调整   0   -10');
  assert.equal(cells(await read(quotes+'\n[第13页]\n'+changedArea+suffix),'T017.compare_rent').length,0);
  assert.equal(cells(await read(evaluation+suffix),'T017.compare_rent').length,0);
});

test('项目定位原文中的目标和配置只用于待确认，不替代客群调查或已核配租条件',async () => {
  const content = '（二）产品定位与改造内容\n保持合作房源室内整体格局不变，拟通过室内整体翻新、配置家私家电等改造方式，为核心区人才提供高品质的市场主体组织配租的保障性租赁住房。\n按市场租金9折标准对外出租。\n（三）改造工期\n为其他租户提供社会主体组织配租的保障性租赁住房。';
  const result = collect({catalog:await catalog,scope,materials:[{fileName:'项目立项请示.doc',sourceType:'project_upload',content}]});
  assert.deepEqual(cells(result,'T015.primary_customer').map(row=>[row.value,row.status]),[['核心区人才','candidate']]);
  assert.match(cells(result,'T015.unit_strategy')[0].value,/家私家电/);
  assert.equal(cells(result,'T015.pricing_ratio')[0].value,90);
  assert.equal(cells(result,'T009.demand_evidence').length,0);
  assert.equal(cells(result,'T018.tenant_eligibility').length,0);
});
