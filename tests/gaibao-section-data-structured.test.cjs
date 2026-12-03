const {test, before}=require('node:test');
const assert=require('node:assert/strict');
const {collect}=require('../gaibao-section-data-evidence.js');

let catalog;
before(async()=>{ ({FIELD_CATALOG:catalog}=await import('../functions/api/_feasibility-field-catalog.js')); });

const scope = {userId:'test',projectId:'P',researchId:'S',runId:'R',epoch:1};
const material = (fileName, content) => ({fileName, content, sourceType:'project_upload'});
const read = (...materials) => collect({catalog, scope, standardVersion:'test-v1', materials}).byCode;
const values = (data, code) => data[code].evidence.map(item=>item.value);

const draft = `合作协议
甲方：某市资产管理中心
乙方：某住房运营有限公司
2025年4月6日，甲方与某某集团签署《住房项目合作框架协议》，本协议另行约定实施事宜。
第一条【合作房源】
本次合作房源指附件一所列甲方拥有合法权属的21套存量居住房屋，总建筑面积约2100.25平方米，全部为住宅用途。
2.1 甲方应在本协议生效后5天内将合作房源按现状交付乙方，乙方接管房源后的管理责任由乙方承担。因交付前存在的权属瑕疵产生的责任，由甲方承担。
2.2 乙方负责合作房源改造投资，全权负责认定申报、施工和竣工验收。甲方授权乙方以乙方名义办理项目相关审批、申报、续期手续，并配合项目实施。项目相关全部投入支出由乙方承担。
2.3 乙方统筹项目运营管理，可委托乙方集团内其他主体运营。未经甲方书面同意，乙方不得委托集团外第三方运营。
3.1 本协议首期合作期限为12年，自取得项目认定书且合作房源正式投入运营之日起算。合作期限届满，如双方均有意继续开展合作的，本协议自动顺延，顺延期限与本协议原合作期限相同。若任一方不愿继续合作的，应于本协议期限届满前6个月向对方书面提出。
3.2 认定书即将到期的，乙方应在到期前8个月提交续期申请。
3.3 因不可抗力或政府征收导致项目无法继续履行的，本协议可提前终止，双方互不承担违约责任。双方应完成清算：乙方形成附合的改造资本性投入按合作期限直线折旧核算剩余净值，由甲方按剩余净值对乙方予以补偿，涉及政府征收补偿的，改造附着物对应的补偿款项归属乙方。
3.5 合作期限届满或本协议提前终止后，乙方应在30日内将合作房源、运营管理资料及固定装修和不可拆除设施一并移交甲方。
4.1 甲方将名下闲置房源在约定时限内提供乙方作为保障性租赁住房使用。
4.2 甲方每年可使用的临时用房权利上限为年度累计建筑面积不超过【 】平方米、房源平均租金不超过【 】元/平方米/月。
5.1 合作期限内，乙方有权对合作房源进行投资改造，并享有合作房源实际收到的全部租金及其他收入。
第七条【争议解决】
双方通过友好协商解决争议，协商不成的向人民法院提起诉讼。
9.1 本协议须同时满足以下全部三项条件方可生效：
（1）双方法定代表人签字并加盖公章；
（2）项目取得《保障性租赁住房项目认定书》；
（3）乙方有权决策机构审议通过。`;

test('协议条款作为带原文的候选分别归入实施草案、框架协议、交付和续期',()=>{
  const data=read(material('示范区住房盘活项目合作协议（草案）.doc',draft));
  for(const [code,expected] of Object.entries({
    'T020.owner_name':'某市资产管理中心','T020.investor_name':'某住房运营有限公司',
    'T020.signed_date':'2025-04-06','T020.effective_terms':/决策机构审议通过/,
    'T020.open_terms':'年度累计建筑面积、房源平均租金上限未填写',
    'T021.due_value':5,'T021.operate_right':/不得委托集团外第三方/,
    'T024.handover_due':30,'T024.notice_value':6,'T024.renewal_term':12,
    'T023.comp_rule':/直线折旧核算剩余净值/,'T023.dispute_resolution':/人民法院/,
    'T002.current_use':'住宅','T002.proposed_use':'保障性租赁住房',
    'T002.existing_gfa':2100.25,'T002.rights_holder':'某市资产管理中心',
    'T002.rights_limits':/授权乙方以乙方名义办理项目相关审批、申报、续期手续/
  })) {
    const [item]=data[code].evidence;
    assert.equal(data[code].status,'candidate',code);
    assert.match(item.location,/提取文本第/);
    if (expected instanceof RegExp) assert.match(item.value,expected,code);
    else assert.equal(item.value,expected,code);
  }
  const [signed]=data['T020.signed_date'].evidence;
  const [openTerms]=data['T020.open_terms'].evidence;
  assert.equal(openTerms.uploadMatch,'excerpt');
  assert.match(openTerms.location,/提取文本第15行/);
  assert.notEqual(openTerms.rowKey.split(':')[0],'15');
  const stage = data['T020.agreement_status'].evidence;
  assert.equal(stage.find(item=>item.recordKey===signed.recordKey).value,'已签署框架协议');
  assert.ok(stage.some(item=>item.value==='实施草案' && item.recordKey!==signed.recordKey));
  assert.equal(data['T022.fixed_price'].status,'missing');
  assert.equal(data['T024.return_standard'].status,'missing');
  assert.match(data['T002.existing_gfa'].evidence[0].scopeLabel,/改造前.+约数/);
  assert.match(data['T002.rights_holder'].evidence[0].scopeLabel,/待权证核实/);
  assert.match(data['T002.rights_limits'].evidence[0].scopeLabel,/以签署生效为准/);
  assert.equal(data['T005.planned_gfa'].status,'missing');
});

test('立项请示逐阶段留原文，项目总套数不变成某一户型套数',()=>{
  const name='关于某社区房源改造项目投资立项的请示';
  const data=read(material(name+'.doc',`${name}
根据集团与某单位签订的《存量住房项目合作框架协议》，拟将其提供的闲置居住房屋改造为保障性租赁住房，并启动建设准备。
结合片区保障性租赁住房供给缺口，保持原有格局，拟通过室内翻新、配置家电等改造方式，为片区人才提供保障性租赁住房。
项目名称	用途	辖区	改造面（㎡）	面积比例	套数	某楼群	住宅	罗湖区	2040	100%	21	合计	2040	100%	21
通过改造后本项目可提供21套保租房。
房源改造交付标准为可实现拎包入住，部分房源进行简单翻新及增配家具家电即可满足拎包入住标准。其余房源较为老旧，拟按照室内全部翻新、配置家具家电的方式，以拎包入住状态对外出租。
预计2027年2月28日取得保障性租赁住房认定书，2027年3月启动改造，2027年6月正式投入运营。
拟于2027年2月31日完成改造。
合作期内房源租金在覆盖运营单位改造成本、运营管理成本及合理利润基础上，剩余收益由双方按比例分配，具体以最终协议为准。
产权方有临时用房需求的，按该房产的市场租金在产权方收益分成里予以扣除。
集团财务收益标准为：中资产类型项目内部收益率IRR>8%。由此倒算收益分成比例上限为87.8%。`));
  assert.match(values(data,'T001.project_goal')[0],/为片区人才提供/);
  assert.match(values(data,'T001.background')[0],/合作框架协议.+闲置居住房屋改造/);
  assert.match(values(data,'T001.necessity')[0],/供给缺口.+翻新/);
  assert.deepEqual(values(data,'T005.planned_units'),[21]);
  assert.deepEqual(values(data,'T043.added_supply'),[21]);
  assert.deepEqual(values(data,'T043.activated_area'),[2040]);
  assert.match(data['T043.activated_area'].evidence[0].excerpt,/改造面.+合计\s+2040/);
  assert.match(values(data,'T043.quality_benefit')[0],/简单翻新.+其余房源.+全部翻新/);
  assert.match(data['T043.quality_benefit'].evidence[0].scopeLabel,/预期改善/);
  assert.match(values(data,'T005.equipment')[0],/增配或配置家具家电/);
  assert.match(data['T005.equipment'].evidence[0].scopeLabel,/数量待清单核实/);
  assert.equal(data['T005.planned_gfa'].status,'missing');
  assert.match(data['T005.planned_units'].evidence[0].scopeLabel,/项目合计/);
  assert.deepEqual(values(data,'T006.planned_finish'),['2027年2月28日']);
  assert.deepEqual(values(data,'T006.planned_start'),['2027年3月','2027年6月']);
  assert.equal(new Set(data['T006.stage_name'].evidence.map(x=>x.recordKey)).size,3);
  assert.match(values(data,'T022.share_base')[0],/覆盖.+改造成本.+运营管理成本/);
  assert.match(values(data,'T022.settlement_adjustment')[0],/按该房产的市场租金/);
  assert.equal(data['T022.share_rate'].status,'missing');
  assert.deepEqual(values(data,'T040.hurdle_rate'),[8]);
  assert.match(data['T040.hurdle_rate'].evidence[0].excerpt,/IRR>8%/);
});

test('原件房源清单中的栋和房号能追溯到一套；只写小区名的地址不变成房号',()=>{
  const data=read(material('合作房源清单.xlsx',`[工作表 合作房源清单]
合作房源清单,,,,,
序号,详细地址,所在区域,房屋面积(㎡),房屋类型,房型
1,东湖楼1栋501,罗湖区,78.5,住房,2房
2,东湖楼小区,罗湖区,75.5,住房,2房
3,南湖居2栋A单元F1205A,罗湖区,84.3,住房,3房
4,南湖居2栋（风华楼）502,罗湖区,85.3,住房,3房`));
  assert.deepEqual(values(data,'T002.asset_scope'),['东湖楼1栋501','南湖居2栋A单元F1205A','南湖居2栋(风华楼)502']);
  assert.deepEqual(values(data,'T002.address'),['东湖楼1栋501','东湖楼小区','南湖居2栋A单元F1205A','南湖居2栋(风华楼)502']);
  assert.equal(data['T002.asset_scope'].evidence[0].recordKey,data['T002.address'].evidence[0].recordKey);
});

test('只读立项请示明写的纳保风险、措施和提请事项，风险等级及最终结论留空',()=>{
  const name='关于某社区房源改造项目投资立项的请示';
  const clauses=`本项目房源位于片区核心区，市场支撑条件较足，改造投入成本相对较低，风险主要集中在前期“纳保”风险。
问题描述：一是根据《关于发展保障性租赁住房的意见》（正式文件），当地以小户型为主，占比原则不低于80%。本次第一批合作的21套房源以大户型为主，不符合保租房户型面积要求；二是《某市保障性租赁住房项目认定办法（征求意见稿）》规定房源规模不少于十套。
应对措施：考虑拆分成本，且纳保有利于增加某区保租房筹集，增加民生供给，某住房公司拟协调区住建局，争取统一批次整体纳保。`;
  const data=read(material(name+'.doc',`${name}
本批房源均为居住用途，根据《某市保障性租赁住房项目认定办法（试行）》，产权明晰居住存量房屋项目在可提供合法权属资料的情况下，可申请认定为保障性租赁住房。
五、风险及对策\n${clauses}\n六、提请审议事项\n同意对闲置房屋改造项目投资立项，由某住房公司开展可行性研究等前期工作。`));
  assert.deepEqual(values(data,'T042.risk_category'),['政策与项目认定']);
  assert.match(values(data,'T042.risk_item')[0],/纳保|认定风险/);
  assert.match(values(data,'T042.mitigation')[0],/争取统一批次/);
  assert.deepEqual(values(data,'T042.risk_owner'),['某住房公司']);
  assert.equal(new Set(['risk_category','risk_item','mitigation','risk_owner'].map(code=>data['T042.'+code].evidence[0].recordKey)).size,1);
  assert.match(values(data,'T041.threats')[0],/不符合保租房户型面积要求/);
  assert.match(values(data,'T044.next_steps')[0],/开展可行性研究/);
  assert.equal(data['T003.check_item'].evidence.length,3);
  const draftRule=data['T003.check_item'].evidence.find(x=>/征求意见稿/.test(x.value));
  assert.match(draftRule.scopeLabel,/是否适用待核/);
  assert.match(values(data,'T003.check_result')[0],/不符合保租房户型面积要求/);
  assert.notEqual(data['T003.check_result'].evidence[0].recordKey,draftRule.recordKey);
  assert.match(values(data,'T003.pending_condition')[0],/争取统一批次/);
  assert.match(values(data,'T043.social_benefit')[0],/有利于增加.+保租房筹集/);
  assert.match(data['T043.social_benefit'].evidence[0].scopeLabel,/预期效益/);
  assert.equal(data['T042.likelihood'].status,'missing');
  assert.equal(data['T044.overall_conclusion'].status,'missing');
  const unrelated=read(material(name+'.doc',`${name}\n五、材料引用\n${clauses}`));
  assert.equal(unrelated['T042.risk_item'].status,'missing');
});

test('PDF 的建成、装修与空置情况同属该处查勘房源，不借给另外的项目',()=>{
  const content=`[第4页]
东湖公苑现状  园内个别私人房源已出租。 建筑现状  情况  现状建筑于 2005 年建成并投入使用  现场配置情况  1. 现场情况：所有户型均已完成精装修，未配置家具和家电。 2. 因房屋长期空置，现场部分房源有一定损坏，如门把手损坏。
[第5页]
其余房源分布情况  剩余房源小区建成时间在 10-15 年以上。`;
  const data=read(material('某片区存量盘活项目研究报告.pdf',content));
  assert.deepEqual(values(data,'T002.completion_period'),['2005年']);
  assert.match(values(data,'T002.condition_notes')[0],/精装修.+未配置家具和家电.+房源有一定损坏/);
  assert.deepEqual(values(data,'T002.occupancy_state'),['房屋长期空置']);
  const codes=['T002.completion_period','T002.condition_notes','T002.occupancy_state'];
  for(const code of codes) {
    assert.equal(data[code].evidence[0].scopeLabel,'东湖公苑');
    assert.match(data[code].evidence[0].location,/第4页/);
  }
  assert.equal(new Set(codes.map(code=>data[code].evidence[0].recordKey)).size,1);
  assert.equal(read(material('参考示例.pdf',content))['T002.completion_period'].status,'missing');
});

test('文件名、示例和投运日期均不能替代协议或明确的字段口径',()=>{
  const unqualified=read(material('普通项目合作协议（草案）.doc',draft.replace('合作协议\n','项目情况说明\n')));
  const sample=read(material('普通项目合作协议示例.doc',draft));
  const titleOnly=read(material('关于某住房项目投资立项的请示.doc','介绍性材料\n改造后本项目可提供21套保租房。'));
  for(const data of [unqualified,sample]) {
    for(const code of ['T020.signed_date','T020.owner_name','T024.handover_due']) assert.equal(data[code].status,'missing',code);
  }
  assert.equal(titleOnly['T005.planned_units'].status,'missing');
});

test('连排 PDF 只读本项目的合作楼层、建筑面积、权属和本期改造套数',()=>{
  const data=read(material('某工业厂房改造保障性租赁住房项目研究报告.pdf',`[第5页]
1.2 项目本体情况  Ø 项目 区位：某工业大楼位于深圳市建设区海景大道88号，东X-001宗地，土地使用年限为 50 年，至 2064 年 5 月 19 日止  Ø 土地用途：用地性质为 M1 类普通工业用地，用途为工业厂房，为 1–14F 厂房；  Ø 项目权属：产权单位为某产业园管理有限公司，单一产权人所有；项目于 2023 年 9 月完成新建并竣工。  Ø 合作范围：合作标的为 7–14F 塔楼建筑面积 8,812.50 ㎡，标准层面积1100平方米，原设计用途为办公；预计标准层为18套/层，预计改造后总计144套。
[第24页]
7–14层（共8层）  4.1 项目改造范围  Ø 改造面积：8812.50 ㎡  Ø 预计改造套数：144套（其中一居室120套；二居室24套）
[第25页]
Ø 预计改造套数：300套
5.1 竞品数据  Ø 改造房源建筑面积：9999 ㎡  Ø 预计改造套数：500套`));
  const expected={
    'T002.address':['深圳市建设区海景大道88号'],'T002.district_name':['建设区'],
    'T002.asset_scope':['7–14F'],'T002.rights_holder':['某产业园管理有限公司'],
    'T002.planned_use':['办公'],'T002.existing_gfa':[8812.5],
    'T002.original_land_term':[50],'T002.rights_end':['2064-05-19'],'T002.completion_period':['2023年9月'],
    'T005.unit_type':['一居室','二居室'],'T005.planned_units':[120,24],'T043.added_supply':[144]
  };
  for (const [code,expectedValues] of Object.entries(expected)) {
    assert.equal(data[code].status,'candidate',code);
    assert.deepEqual(values(data,code),expectedValues,code);
  }
  assert.match(data['T002.existing_gfa'].evidence[0].excerpt,/建筑面积 8,812.50 ㎡/);
  assert.equal(data['T002.address'].evidence[0].uploadMatch,'excerpt');
  assert.equal(data['T002.rights_holder'].evidence[0].uploadMatch,'excerpt');
  assert.match(data['T005.planned_units'].evidence[0].location,/第24页/);
  assert.equal(data['T005.planned_units'].evidence[0].recordKey,data['T005.unit_type'].evidence[0].recordKey);
  const spaced=read(material('某物业项目研究报告.pdf',`[第5页]
1.2 项目本体情况  Ø 项目 区位：某工业大楼位于建设区海景大道 88 号`));
  assert.deepEqual(values(spaced,'T002.address'),['建设区海景大道 88 号']);
  assert.deepEqual(values(spaced,'T002.district_name'),['建设区']);
  for(const code of ['T002.current_use','T002.remaining_years','T005.planned_gfa','T005.lettable_area','T043.activated_area']) {
    assert.equal(data[code].status,'missing',code);
  }
});

const lease=`某物业项目租赁运营协议草案
第一章 项目概况
1.3 用地情况：本项目位于东X-002宗地范围内，用地性质为工业用地，土地年限为50年（2020年7月15日-2070年7月14日），占地面积2400平方米。
1.4 物业基本情况：本项目合作物业已于2023年9月完成竣工验收，竣工后未投入使用。本项目计容建筑面积为26420平方米，包括一栋厂房（其中2-6F厂房层高5.4米，7-14F厂房层高4.5米）。
1.5 租赁运营范围：本次租赁运营范围为本项目第7至14楼建筑面积约为8812.5平方米（具体以不动产证、政府主管部门的测绘报告为准）。
3.1 租赁运营模式：本项目采用“优先抵扣乙方改造投入+约定净收益分配”的包租模式。乙方改造投入总额由甲乙双方共同认可的具有造价审核资质的第三方机构审核确认。
3.2 租赁运营期期限：依据保障性租赁住房认定书5年有效期政策的要求，本项目首期租赁运营期期限设定为12年，自项目按取得的保障性租赁住房认定书完成改造及验收并正式投入运营之日起计算。租赁运营期满后，甲乙双方可协商续期，同等条件下乙方享有优先续租权。
4.1 运营年度净收益定义：本协议所称“运营年度净收益”=租赁标的全年总租金收入−乙方聘请的第三方运营成本-税费。
前款“税费”中，房产税、城镇土地使用税由甲方承担（乙方代缴的，从应付甲方租金中扣除）；增值税及附加、印花税等运营相关税费由乙方承担。
4.2 租金计算方式：
（1）租赁运营期第1年：本项目运营年度净收益的70%用于抵扣乙方改造投入；运营年度净收益的30%用于向甲方支付的租金；
（2）租赁运营期第2年：本项目运营年度净收益优先抵扣乙方剩余全部改造投入，抵扣后运营年度净收益剩余部分的50%用于向甲方支付租金，50%归乙方所有。
（3）租赁运营期第3年至第12年：乙方改造投入全部抵扣后，本项目运营年度净收益的60%作为乙方向甲方支付的租金，其余40%归乙方所有。
4.3 结算与支付`;

test('编号租赁材料分别读土地日期、竣工时间、合作楼层、起算和净收益规则',()=>{
  const data=read(material('某物业项目租赁运营协议草案.docx',lease));
  assert.deepEqual(values(data,'T002.asset_scope'),['第7至14楼']);
  assert.deepEqual(values(data,'T002.original_land_term'),[50]);
  assert.deepEqual(values(data,'T002.rights_end'),['2070-07-14']);
  assert.deepEqual(values(data,'T002.completion_period'),['2023年9月']);
  assert.deepEqual(values(data,'T002.occupancy_state'),['竣工后未投入使用']);
  assert.deepEqual(values(data,'T002.floor_height'),[5.4,4.5]);
  assert.deepEqual(data['T002.floor_height'].evidence.map(row=>[row.uploadMatch,row.scopeLabel.match(/\d+-\d+F/)?.[0]]),
    [['excerpt','2-6F'],['excerpt','7-14F']]);
  assert.deepEqual(values(data,'T020.first_term'),[12]);
  assert.match(values(data,'T020.term_trigger')[0],/完成改造及验收并正式投入运营/);
  assert.match(values(data,'T020.commercial_mode')[0],/抵扣乙方改造投入.+约定净收益分配.+包租模式/);
  assert.match(values(data,'T024.renewal_terms')[0],/可协商续期/);
  assert.match(values(data,'T022.share_base')[0],/总租金收入.+第三方运营成本.+税费/);
  assert.match(values(data,'T022.tax_basis')[0],/房产税.+甲方承担.+增值税.+乙方承担/);
  assert.match(values(data,'T022.settlement_adjustment')[0],/乙方代缴.+应付甲方租金中扣除/);
  assert.deepEqual(values(data,'T022.charge_item'),['按运营年度净收益支付产权方租金']);
  for(const code of ['T002.existing_gfa','T022.share_rate']) {
    assert.deepEqual(values(data,code),[],code);
    assert.match(data[code].unresolved[0].location,/提取文本第/);
  }
  for(const code of ['T002.address','T002.planned_use','T005.planned_gfa','T022.fixed_price']) {
    assert.deepEqual(values(data,code),[],code);
  }
  const exact=lease.replace('约为8812.5平方米（具体以不动产证、政府主管部门的测绘报告为准）','为8812.5平方米');
  assert.deepEqual(values(read(material('某物业项目租赁运营协议草案.docx',exact)),'T002.existing_gfa'),[8812.5]);
});

test('从双方明确的编号租赁协议读取完整交付、返还及争议条款，保留工作日',()=>{
  const contract=lease
    .replace('某物业项目租赁运营协议草案','房屋租赁及委托运营管理协议\n甲方：某资产管理有限公司\n乙方：某住房运营有限公司')
    .replace('乙方承担。','乙方承担。乙方收到结算通知后【5】个工作日内提供资料。')+`
5.2.2 保证金争议由双方协商，协商不成时可以起诉。
6.1.2 甲方交付的物业应符合以下条件：

（1）交付时应完成原租户腾退；

（2）物业的水、电等配套设施可正常使用。

6.1.3 双方现场办理交付手续。
6.2.1 租赁运营期满或协议提前终止后【15】个工作日内，乙方应将租赁物业返还甲方，双方签署《物业返还确认书》。
6.2.2 返还时，物业固定附着物及固定装修归甲方所有。
7.4.3 政府征收导致物业被征收的，征收补偿款中针对物业本身的补偿归甲方，针对乙方装修与运营损失的补偿归乙方。
第九章 争议解决
9.1 双方应当协商，协商不成的可向物业所在地人民法院提起诉讼。`;
  const readLease = content => read(material('某房屋租赁运营协议（律师修订）.docx',content));
  const data=readLease(contract);
  assert.deepEqual(values(data,'T020.agreement_name'),['房屋租赁及委托运营管理协议']);
  assert.deepEqual(values(data,'T020.agreement_status'),[]);
  assert.deepEqual(values(data,'T020.signed_date'),[]);
  assert.match(values(data,'T021.delivery_standard')[0],/完成原租户腾退[;；]物业的水、电等配套设施可正常使用/);
  assert.match(values(data,'T022.tax_basis')[0],/由甲方承担.+由乙方承担$/);
  assert.doesNotMatch(data['T022.tax_basis'].evidence[0].excerpt,/结算通知/);
  assert.match(values(data,'T023.dispute_resolution')[0],/物业所在地人民法院/);
  assert.match(values(data,'T023.taking_rights')[0],/归甲方.+归乙方/);
  assert.deepEqual(values(data,'T024.handover_due'),[15]);
  assert.equal(data['T024.handover_due'].evidence[0].unit,'工作日');
  assert.match(data['T024.handover_due'].evidence[0].scopeLabel,/签署状态待核/);
  assert.match(values(data,'T024.handover_trigger')[0],/运营期满或协议提前终止后/);
  assert.match(values(data,'T024.end_ownership')[0],/归甲方所有/);
  for (const code of ['T020.agreement_name','T021.delivery_standard','T022.tax_basis','T023.dispute_resolution','T023.taking_rights','T024.handover_due','T024.handover_trigger','T024.end_ownership']) {
    assert.equal(data[code].status,'candidate',code);
    assert.equal(data[code].evidence[0].uploadMatch,'excerpt',code);
  }
  const noGeneralDispute=readLease(contract.replace('第九章 争议解决','第九章 保证金争议解决'));
  assert.deepEqual(values(noGeneralDispute,'T023.dispute_resolution'),[]);
  const noSecondParty=readLease(contract.replace('乙方：某住房运营有限公司','乙方：待填写'));
  assert.deepEqual(values(noSecondParty,'T024.handover_due'),[]);
  assert.deepEqual(values(readLease(contract.replace('【15】','【】')),'T024.handover_due'),[]);
  const draftLease=readLease(contract.replace('房屋租赁及委托运营管理协议','房屋租赁及委托运营管理协议（草案）'));
  assert.deepEqual(values(draftLease,'T020.agreement_status'),['实施草案']);
  assert.equal(draftLease['T024.handover_due'].status,'candidate');
  assert.match(draftLease['T024.handover_due'].evidence[0].scopeLabel,/租赁运营协议草案/);
});

test('旧 Word 没有协议标题仍按连续编号取数，认定有效期不覆盖合作首期',()=>{
  const unnamed=lease.replace('某物业项目租赁运营协议草案\n','甲方：某业主\n\n乙方：某运营单位\n\n')
    .replace('3.1 租赁运营模式：本项目采用','第二章 改造分工\n第三章 运营约定及租金支付\n3.1 租赁运营模式：本项目 采用')
    .replace('设定为12年，自项目按取得的','为12年，取得')
    .replace('之日起计算。租赁运营期满后，甲乙双方可协商续期，','之日起开始计算。租赁运营期满，可续期，')
    .replace('4.1 运营年度净收益定义','3.4 运营年度净收益定义')
    .replace('4.2 租金计算方式','3.5 租金计算方式')
    .replace(/（([123])）/g,'3.5.$1 ');
  const data=read(material('某项目材料.docx',unnamed));
  assert.deepEqual(values(data,'T020.first_term'),[12]);
  assert.match(values(data,'T020.term_trigger')[0],/^取得.+正式投入运营之日起开始计算$/);
  assert.match(values(data,'T020.commercial_mode')[0],/约定净收益分配/);
  assert.match(values(data,'T024.renewal_terms')[0],/可续期/);
  assert.deepEqual(values(data,'T022.share_rate'),[]);
  assert.match(data['T022.share_rate'].unresolved[0].location,/提取文本第/);
  const noStart=unnamed.replace(/取得[^。]+之日起开始计算/,'开工安排另议');
  assert.deepEqual(values(read(material('某项目材料.docx',noStart)),'T020.first_term'),[12]);
  assert.deepEqual(values(read(material('某项目材料.docx',noStart)),'T020.term_trigger'),[]);
});

test('案例、跨页和不一致的套数只保留能核实的材料，模糊限定不变成可计算的数',()=>{
  const building=`[第5页]
项目本体情况
Ø 土地用途：用地性质为M1普通工业用地。
Ø 合作范围：合作标的为第7至14层，建筑面积8812.5平方米（最终以测绘为准）。
[第6页]
Ø 项目权属：非本页楼栋有限公司，单一产权人所有。
4.1 项目改造范围  Ø 预计改造套数：144套（其中一居室120套；二居室25套）
4.2 参考方案  Ø 预计改造套数：999套`;
  const data=read(material('某旧楼改造研究报告.pdf',building));
  assert.deepEqual(values(data,'T002.asset_scope'),['第7至14层']);
  for(const code of ['T002.existing_gfa','T005.planned_units']) {
    assert.deepEqual(values(data,code),[],code);
    assert.match(data[code].unresolved[0].location,/第[56]页/);
  }
  for(const code of ['T002.planned_use','T002.rights_holder','T043.added_supply']) assert.deepEqual(values(data,code),[]);
  assert.deepEqual(values(read(material('住房运营项目案例示例.docx',lease)),'T020.first_term'),[]);
  const special=read(material('某物业项目租赁运营协议草案.docx',lease.replace('2070年7月14日','2070年2月31日')));
  assert.deepEqual(values(special,'T002.rights_end'),[]);
});
