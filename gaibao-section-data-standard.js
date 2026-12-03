// Published data requirements for the housing-conversion report. An outline may reorder
// sections. Only a known chapter + title identifies a rule; a display position never does.
(function (root, factory) {
  const standard = factory();
  if (typeof module === 'object' && module.exports) module.exports = standard;
  else root.GaibaoSectionDataStandard = standard;
})(globalThis, function () {
  'use strict';

  const version = 'gaibao-housing-data-v2';
  const catalogVersion = 'gaibao-337-v1';
  const sourceLabels = Object.freeze({
    public: '公开资料', project: '项目专属资料', survey: '调查与授权数据', computed: '计算与判断'
  });
  const sections = [];
  const byChapter = new Map();
  function words(text) {
    return Object.freeze(text ? text.split(' ') : []);
  }
  // Applies to a signed fixed-amount line only. Keep the amount and its tax basis;
  // the quantity and unit price are neither inferred nor required for such a line.
  const fixedPriceException = Object.freeze({
    entityId: 'T025',
    basisCode: 'T025.estimate_basis',
    basisMarkers: Object.freeze(['按批复总额计列', '按批复总价计列', '按总额批复', '总价包干', '固定总价包干']),
    required: words('T025.item_name T025.estimate_basis T025.price_tax_basis T025.investment'),
    waived: words('T025.quantity T025.quantity_unit T025.unit_price')
  });
  // Required and optional are catalog codes. Supporting evidence names material which the
  // catalog cannot fully represent. Neither a field list nor a source class supplies its value.
  function addChapter(chapter, rows) {
    const byTitle = new Map();
    byChapter.set(chapter, byTitle);
    for (const [id, title, question, required, optional, sources, gapRule, evidence = [], aliases = [], rowFilters = []] of rows) {
      const section = Object.freeze({
        id, chapter, title, aliases: Object.freeze(aliases), question, required: words(required),
        optional: words(optional), sources: words(sources), gapRule, supportingEvidence: Object.freeze(evidence),
        rowFilters: Object.freeze(rowFilters),
        fixedPriceException: id === '8.1' ? fixedPriceException : null
      });
      sections.push(section);
      for (const key of [title, ...aliases]) {
        if (byTitle.has(key)) throw new Error('取数标准存在重复小节名称 ' + chapter + ' / ' + key);
        byTitle.set(key, section);
      }
    }
  }

  addChapter('项目总论', [
    ['1.1', '编制依据与编制说明', '哪些有效的政策文件和项目专属文件构成本报告的依据？',
      'T003.policy_basis', 'T002.title_basis T004.report_title T004.report_date T020.agreement_name',
      'public project', '只列核实的文件名称、文号、发文机关和日期。项目批复单独取原件，未核实的信息留缺。',
      ['政策原文与现行效力、发文信息', '项目批复及授权文件清单']],
    ['1.2', '项目背景', '为何提出改造，现有资产和保障任务之间有什么关系？',
      'T001.background T001.project_goal T002.asset_name T002.current_use T002.occupancy_state',
      'T001.necessity T008.housing_target', 'project public',
      '现状以业主资料和运营台账为准，区域住房目标必须注明所属区域及年度。'],
    ['1.3', '项目本体情况、改造情况与政策符合性', '每处房源在哪里、归谁、现状多大，准备改什么，符合哪些改造条件？',
      'T002.asset_name T002.address T002.rights_holder T002.title_basis T002.current_use T002.existing_gfa T005.work_scope T005.planned_units T003.policy_basis T003.check_result',
      'T002.existing_units T002.planned_use T002.rights_limits T002.condition_notes T002.interior_area_before T004.technical_result T005.unit_type T005.planned_gfa T005.lettable_area T005.area_basis T003.pending_condition',
      'project public survey', '逐处核对权属、用途和面积。现状建筑面积、套内面积、改造后建筑面积、可出租面积分别保留；套数分现状和改造后。缺哪项注明哪项，不能互换。',
      [], ['项目概况（区位、现状、定位、改造规模与内容）']],
    ['1.4', '合作模式及合作期限', '谁和谁合作，期限从哪一天或哪件事起算？',
      'T020.owner_name T020.commercial_mode T020.agreement_status T020.first_term T020.term_trigger',
      'T020.investor_name T020.operator_name T021.operate_right T024.renewal_terms',
      'project', '以已签协议或获确认的条款为准，草案、续期选项和已生效期限分别说明。'],
    ['1.5', '改造目标、投资估算与经济效益', '改造要交付多少套，需要投入多少，预计产生什么收益？',
      'T001.project_goal T005.planned_units T025.item_name T025.investment T026.fund_amount T040.evaluation_view T040.evaluation_result',
      'T037.total_net_profit T040.standard_irr T040.standard_payback', 'computed project',
      '采用同一版改造方案、已核投资及财务测算。分项和合计不得重复加总，收益需注明评价主体。'],
    ['1.6', '可行性与必要性概述', '需求、合规、技术、运营和财务各自支持什么结论？',
      'T001.necessity T003.check_result T004.technical_result T018.operation_mode T040.evaluation_result',
      'T009.demand_evidence T044.unresolved_items', 'computed project survey public',
      '汇总前文已核结果，任一关键前提未落实就明确列为条件。'],
    ['1.7', '问题、建议与结论', '哪些问题会影响决策，还需谁去解决？',
      'T044.overall_conclusion T044.unresolved_items T044.next_steps', 'T042.risk_item T042.risk_owner',
      'computed project', '建议对应已查明的问题；材料未提供责任人或期限时注明待定。']
  ]);

  addChapter('项目建设必要性', [
    ['2.1', '政策与国有资产管理要求', '项目适用哪些住房和国资管理要求，谁有权审批？',
      'T003.check_item T003.policy_basis T003.check_result T002.rights_holder', 'T002.title_basis T003.pending_condition',
      'public project', '区分一般政策与本企业授权权限。公开政策不能证明本项目已获批准。',
      ['企业授权清单及本项目审批权限']],
    ['2.2', '项目改造与经济效益必要性', '维持现状和实施改造相比，资产净收益会怎样变化？',
      'T039.comparison_year T039.comparison_basis T039.baseline_income T039.baseline_cost T039.proposed_net T039.incremental_net',
      'T002.occupancy_state T039.baseline_net T039.baseline_tax T025.investment', 'project computed',
      '对齐年度、评价主体和含税口径，历史空置损失与未来算例分开。'],
    ['2.3', '社会效益与国企责任', '企业承担什么保障任务，拟提供多少住房给哪些群体？',
      'T008.housing_target T001.project_goal T005.planned_units T009.customer_group', 'T043.social_benefit T043.added_supply',
      'public project', '全区筹集任务与单个项目可贡献的套数分列，不能把全区任务算给本项目。',
      ['公司实际承担的保障任务文件']]
  ]);

  addChapter('项目市场分析', [
    ['3.1', '宏观经济环境', '所在区域经济规模、产业和居民收入近年怎样变化？',
      'T008.region_name T008.stat_year T008.gdp T008.industry_structure T008.disposable_income',
      'T008.gdp_growth T008.stat_basis_limits', 'public',
      '采用同一区域和年度的权威统计，辖区调整或统计口径变动需注明；财政数据单列出处。',
      ['同口径的地方财政收支统计']],
    ['3.2', '需求分析：人口、就业与租赁市场基础', '本地有多少居住、就业人口，哪些指标支持租住需求？',
      'T008.region_name T008.stat_year T008.residents T008.employed T008.disposable_income',
      'T008.net_migration T008.housing_use_type T008.housing_use_share T009.demand_evidence',
      'public survey', '按区、街道分别标地理层级，常住人口和就业人口不能直接当作租客数。',
      [], ['人口、就业与租赁市场基础']],
    ['3.3', '需求分析：职住关系与产业分析', '岗位集中在哪里，目标房源与就业点之间怎样通勤？',
      'T007.facility_name T007.workforce_count T007.fact_basis T007.travel_mode T007.travel_minutes',
      'T007.survey_date T007.distance_basis T008.industry_structure T008.employed T008.residents',
      'survey public computed', '标明房源、时间及统计范围；职住比需要同范围就业和居住数据，不能用区域人数与单一园区人数相除。',
      [], ['职住关系与租赁需求分析']],
    ['3.4', '需求分析：目标客群画像', '哪些人最可能入住，租金预算和户型偏好来自什么调查？',
      'T009.customer_group T009.demand_evidence T009.survey_method T009.sample_count T009.rent_min T009.rent_max',
      'T009.customer_source T009.survey_date T009.rental_preferences T013.group_label T013.group_ratio',
      'survey project', '区分调查样本和全部人口。没有问卷、访谈或授权记录时不编造偏好占比。',
      [], ['目标客群画像']],
    ['3.5', '供给分析：住房租赁供给分析', '市场上已有和即将入市的有哪些房源，各有多少套？',
      'T010.property_name T010.housing_form T010.total_units T010.supply_state',
      'T010.property_address T010.available_period T008.delivered_rental_units T010.quality_services',
      'public survey', '分物业、房源类别及在营或拟入市状态去重，总套数不等于可租套数。',
      ['实时可租套数或空置清单（如用于比较）'], ['住房租赁供给分析']],
    ['3.6', '供给分析：竞品与租金水平分析', '同区域、同户型的可比房源实际按什么口径出租，挂牌或成交证据有哪些？',
      'T012.sample_ref T012.observed_date T012.price_kind T012.room_type T012.monthly_unit T012.area_basis',
      'T012.room_area T012.monthly_total T012.quote_term T012.discount_note T012.management_fee T012.other_fixed_fees T012.occupancy_rate T012.occupancy_basis T011.compare_reason T014.market_rent T016.adjustment_value',
      'survey public computed', '每个样本分别核日期、户型、面积口径和租金单位。挂牌与成交、每套月租与每平方米月租、实际出租率与测算假设分列。缺成交样本只说明挂牌水平。',
      [], ['竞品与租金水平分析']],
    ['3.7', '供需态势与市场结论', '在同一个区域和时点，现有及新增供应能否覆盖有效需求？',
      'T009.demand_evidence T010.total_units T010.supply_state T010.available_period',
      'T008.stat_basis_limits T014.stat_period T014.annual_change T012.occupancy_rate', 'computed survey public',
      '需求与供给先对齐范围和基准期。缺换算依据时只作定性分析，不编造供需缺口和覆盖倍数。'],
    ['3.8', '产品定位分析', '根据市场调查，哪些产品方向值得进一步论证？',
      'T009.rental_preferences T015.primary_customer T015.positioning T015.product_edge',
      'T011.compare_reason T005.work_scope T015.unit_strategy', 'computed project survey',
      '市场判断与已批设计分列，暂无竞品调查的差异化卖点应待核。']
  ]);

  addChapter('项目条件和SWOT分析', [
    ['4.1', '项目条件', '各房源在区位、权属、结构、消防和管线方面具备什么条件？',
      'T002.asset_name T002.address T002.title_basis T002.current_use T004.discipline T004.technical_result',
      'T004.professional_body T004.report_title T004.observed_issue T004.remedy_condition T007.facility_name T007.distance_basis',
      'project survey public', '检测结论按房源和专业对应原报告，地图记录用于区位分析，不能证明结构或消防通过。'],
    ['4.2', 'SWOT综合分析', '项目内部强弱项与外部机会、威胁分别有哪些依据？',
      'T041.strengths T041.weaknesses T041.opportunities T041.threats',
      'T004.observed_issue T009.demand_evidence T011.supply_impact T003.pending_condition', 'computed project survey public',
      '各项对应前文已核事实，内部短板与外部威胁分开，证据不足留待复核。',
      [], ['SWOT分析（优势/劣势/机会/威胁）']]
  ]);

  addChapter('项目策划定位', [
    ['5.1', '客群定位', '哪些是优先服务的客群，哪些证据说明他们有需求和支付能力？',
      'T015.primary_customer T009.customer_group T009.demand_evidence T009.rent_min T009.rent_max',
      'T009.target_share_min T009.target_share_max T018.tenant_eligibility', 'computed survey project',
      '目标占比是策划值，样本占比是调查值；入住资格和预算分别核实。'],
    ['5.2', '产品及竞争定位', '各处房源配置什么户型和服务，与竞品有何差异？',
      'T005.unit_type T005.planned_units T005.unit_gfa T005.finish_standard T015.unit_strategy T015.product_edge',
      'T005.equipment T010.quality_services T009.rental_preferences T025.investment', 'project computed survey',
      '按房源和户型列明，不用单套面积代替整栋面积；未获确认的设计单列为建议。'],
    ['5.3', '价格定位', '每处房源的不同户型应如何定价，比较样本、预算及约束是什么？',
      'T005.unit_type T015.pricing_samples T015.reference_rent T015.proposed_rent T015.pricing_basis',
      'T015.pricing_ratio T016.adjustment_unit T016.adjustment_value T017.comparison_weight T009.rent_max T003.policy_basis',
      'survey computed project public', '逐房源、逐户型对应样本、面积和租金单位。政策上限、市场参考及方案定价分别记录，缺样本不套用其他房源价格。']
  ]);

  addChapter('改造运营方案', [
    ['6.1', '改造实施计划及效果', '从现状到改造完成，要实施哪些工程、交付多少套？',
      'T002.existing_gfa T005.work_scope T005.planned_units T005.unit_type T005.finish_standard',
      'T005.planned_gfa T005.lettable_area T025.item_name T025.quantity T025.quantity_unit T004.remedy_condition',
      'project survey public', '每处房源对照图纸、勘察和工程清单。不以改造后建筑面积推算全部分项工程量。'],
    ['6.2', '项目管理与实施进度计划', '腾退、审批、采购、施工和交付如何衔接，由谁负责？',
      'T006.stage_name T006.planned_start T006.planned_finish T006.responsible_party T006.prerequisite',
      'T006.deliverable T028.buildStartMonth T028.buildEndMonth', 'project computed',
      '未确定的节点注明前置条件，不能用合同预计日期代替实际获批日期。'],
    ['6.3', '运营方案', '谁组织招租、收款、维修与安全管理，服务和费用怎样安排？',
      'T018.operation_mode T018.tenant_eligibility T018.letting_plan T018.maintenance_plan T018.safety_plan',
      'T018.rent_collection T018.tenant_services T018.cost_pricing T018.unitCost T030.occupancy_rate',
      'project computed', '区分合同约定、运营目标和测算假设；人员与服务配置缺明细时索取运营方案。',
      ['运营组织及岗位配置方案']]
  ]);

  addChapter('项目合作模式', [
    ['7.1', '合作模式', '产权方、投资方与运营方如何分配经营权、投入和收益？',
      'T020.agreement_status T020.owner_name T020.investor_name T020.operator_name T020.commercial_mode T021.operate_right',
      'T020.first_term T021.cost_bearing T021.liability_boundary T022.share_base T022.share_rate',
      'project public', '以该项目有效协议为准。多方身份重合需有文件支持，不能引入其他项目合同事实。'],
    ['7.2', '合作核心条款', '哪些条款决定收付、维修、违约补偿以及结束后的移交？',
      'T020.agreement_name T020.agreement_status T020.effective_terms T021.liability_boundary T022.charge_item T023.comp_rule T024.handover_trigger',
      'T020.open_terms T022.settlement_cycle T022.share_base T022.share_rate T024.renewal_terms',
      'project public', '逐项记录条款和版本，区分未约定、待协商和明确不适用，不能把行业惯例视作已签承诺。']
  ]);

  addChapter('投资估算与资金筹措', [
    ['8.1', '投资估算', '每项工程按多少工程量、什么单价和税费计入投资，怎样核对总投资？',
      'T025.item_name T025.quantity T025.quantity_unit T025.unit_price T025.investment T025.estimate_basis T025.price_tax_basis',
      'T025.cost_bearer T025.payment_month T025.accounting_type T005.work_scope', 'computed project public survey',
      '工程量计价逐项核实数量、单位和单价。只有同一项费用的已确认依据明确写明按批复总额计列或总价包干，且已核金额和含税口径，才免填该项的工程量、单位和单价。金额按所属房源和同一口径汇总，不能用建筑面积、套数或总额倒推工程量。'],
    ['8.2', '资金筹措', '资金由谁提供、何时到位，借款和还款条件是什么？',
      'T026.source_type T026.fund_amount T026.fund_period', 'T027.loan_amount T027.loan_rate T027.loan_years T027.repayment_method T027.loan_conditions T036.cash_balance',
      'project public computed', '先核资金来源和金额。有借款才核实利率、期限及还款计划，授信意向和已落实资金分列。']
  ]);

  addChapter('财务评价', [
    ['9.1', '财务评价基础数据和假设', '租金、出租率、成本、税率及评价期分别取什么值？',
      'T015.proposed_rent T030.occupancy_rate T030.period_start T030.period_end T028.op_start_month T028.operateEndMonth T028.discount T031.tax_basis',
      'T018.cost_pricing T029.rentRate T029.rentSpan T027.loan_rate T031.tax_value T031.tax_unit',
      'project survey public computed', '按房源、户型和期间标出假设与出处。区分市场观察值与测算采用值，成本与税率注明计费基数和单位。'],
    ['9.2', '盈利能力分析', '在已确认的假设下，利润、现金流与回报指标是多少？',
      'T032.rent_income T032.cost_total T033.profit_net T035.standard_cashflow T040.evaluation_view T040.standard_irr T040.standard_npv T040.standard_payback',
      'T037.total_net_profit T040.hurdle_rate T035.period_label T040.time_method', 'computed',
      '按已确认测算版本和评价主体取数。未形成有效内部收益率或评价期内未回收，按模型原结论说明，不补零。'],
    ['9.3', '财务评价', '各方回报、偿债能力和资金余额能否满足评价要求？',
      'T040.evaluation_view T040.evaluation_result T040.hurdle_rate T036.cash_balance',
      'T034.debt_service T034.loan_end T036.funding_month T037.total_net_profit T040.break_even_rate', 'computed',
      '核对评价主体、资金峰值缺口及可持续性；无贷款不作偿债能力数值推论。'],
    ['9.4', '不确定性分析', '租金、出租率、成本等变化会使收益或回收期怎样变化？',
      'T038.changed_factor T038.change_type T038.change_value T038.decision_effect',
      'T038.scenario_irr T038.scenario_npv T038.scenario_payback T040.break_even_rate', 'computed',
      '情景结果需来自同一基准模型。没有跑过的压力情景不能由正文估算。']
  ]);

  addChapter('社会效益评价', [
    ['10.1', '社会效益评价', '项目新增多少保障房，盘活多少面积，对租户和社区有什么影响？',
      'T043.added_supply T043.activated_area T043.social_benefit T009.customer_group',
      'T043.quality_benefit T012.monthly_unit T015.proposed_rent T007.travel_minutes', 'computed project survey',
      '住房套数与受益人数分别核实。租金减负、通勤改善如无同口径前后数据，只描述可证实的影响。']
  ]);

  function riskFilter(title) {
    const values = [title, title.replace(/风险$/, '')];
    // T042 calls the investment-return category “财务” in the published dictionary.
    if (title === '投资收益风险') values.push('财务', '财务风险');
    return Object.freeze({ code: 'T042.risk_category', values: Object.freeze(values) });
  }
  // A different risk's ledger entry does not substantiate this risk. Other tables in a
  // risk section remain independently scoped to the project's evidence.
  const riskFields = 'T042.risk_category T042.risk_item T042.mitigation';
  const riskDetails = 'T042.likelihood T042.impact_level T042.risk_owner T042.trigger_condition';
  const risks = [
    ['11.1', '市场风险', '新增竞品、去化和租金变动会怎样影响本项目？', 'T010.supply_state T012.price_kind T038.decision_effect',
      'computed survey project', '情景出租率不同于实际出租率，缺市场数据时不能给出具体概率。'],
    ['11.2', '工程风险', '结构、消防或隐蔽工程会引起哪些费用或延期风险？', 'T004.observed_issue T004.remedy_condition T006.prerequisite',
      'project survey', '以本房源的检测和工程复核为准，未检测不能断言安全。'],
    ['11.3', '投资收益风险', '收入下滑、成本上涨或融资变化时能否维持资金平衡？', 'T038.changed_factor T038.decision_effect T036.cash_balance T034.debt_service',
      'computed project', '风险程度采用已计算情景，缺压力结果需标注待测。'],
    ['11.4', '舆情风险', '哪些投诉、扰民或配租争议需要跟踪，如何处理？', 'T018.safety_plan T018.tenant_services',
      'survey project', '区分真实投诉与预判事项，未取得投诉记录不能写零投诉。', ['居民意见、投诉记录或访谈纪要']],
    ['11.5', '政策风险', '用途、准入、租金和税费是否受政策变化或审批影响？', 'T003.policy_basis T003.check_result T003.pending_condition T031.tax_relief',
      'public project', '核对政策现行效力和本项目审批状态，政策允许不代表已经认定。'],
    ['11.6', '合作风险', '哪些权利限制、履约或退出条款可能产生损失？', 'T002.rights_limits T020.open_terms T023.comp_rule T024.closeout_terms',
      'project public survey', '依本项目协议及尽调判定；待协商的补偿、退出条件不按已落实处理。']
  ];
  addChapter('项目风险分析及对策', risks.map(([id, title, question, inputs, sources, gapRule, evidence]) =>
    [id, title, question, riskFields, riskDetails + ' ' + inputs, sources, gapRule, evidence, [title + '与对策'], [riskFilter(title)]]));

  addChapter('项目研究结论及建议', [
    ['12.1', '项目可行性结论', '综合合规、技术、经营和财务，项目在什么条件下可行？',
      'T003.check_result T004.technical_result T040.evaluation_result T044.overall_conclusion T044.unresolved_items',
      'T042.risk_item T018.operation_mode T001.necessity', 'computed',
      '关键前提未核实应形成有条件结论，不能用总评替代尚缺的专项结论。'],
    ['12.2', '项目下一步工作建议', '哪些问题待解决，各自由谁、何时、交付什么来关闭？',
      'T044.unresolved_items T044.next_steps T006.responsible_party T006.deliverable',
      'T006.planned_finish T006.prerequisite T042.risk_owner', 'computed project',
      '行动按待批、待调查、待测算事项对应责任和成果。未明确的责任人和承诺日期标为待定。']
  ]);

  function legacyFindSection(chapter, title) {
    if (typeof chapter !== 'string' || typeof title !== 'string') return null;
    return byChapter.get(chapter.trim())?.get(title.trim()) || null;
  }
  // Keep the published v1 rules intact for old packets and historical evidence. A new
  // standard changes future requirements, never a stored report, value or decision.
  const legacyStandard = Object.freeze({version: 'gaibao-housing-data-v1', catalogVersion, sourceLabels,
    sections: Object.freeze(sections), findSection: legacyFindSection});
  const conditions = Object.freeze(Object.fromEntries([
    ['rights_term', '权属有期限限制', '权证或已核授权规定了土地或房屋使用期限，需核对合作期是否越界。'],
    ['area_efficiency', '比较改造前后得房率', '本项目需要比较套内面积和得房率；改造前后必须对应同一房源、同一面积口径。'],
    ['technical_report', '采用专业检测报告', '需要或已经采用结构、消防等专业检查或鉴定报告，核对报告名称、日期和机构。'],
    ['technical_rectification', '存在需整改的问题', '本房源检查已发现问题，必须记录问题及整改、使用要求；未检查不等于没有问题。'],
    ['furnished_units', '交付含家具家电', '交付方案包含家具或家电，需列明配置。'],
    ['prerequisite_steps', '存在实施前置事项', '审批、腾退、授权等事项是后续阶段开始的前提。'],
    ['commute_time', '分析通勤时间', '报告使用到达时间分析通勤，应同时记录出行方式、调查日期和路线依据。'],
    ['employee_counts', '使用企业人数判断需求', '需求分析引用具体企业工作人数，须有同一时期的真实统计或授权调查。'],
    ['population_profile', '采用人群分组调查', '采用年龄、学历、收入等分组数据，需保留区域、时间、来源和分组方式；人数与占比按实际资料填写。'],
    ['housing_targets', '引用住房筹集目标', '引用政府或公司明确的筹集任务数量，应同时核对区域、年度和任务文件。'],
    ['customer_sample', '采用问卷或访谈样本', '需求结论使用问卷、访谈或意向登记样本，需核实有效样本数量和调查范围。'],
    ['customer_budget', '采用租客预算区间', '客群定位或定价引用租客预算上下限，须有实际调查，不能用方案租金反推。'],
    ['customer_lease_term', '分析意向租期', '招租或产品方案使用意向租期，需保留租期调查结果。'],
    ['customer_share', '设置客群占比计划', '策划方案设置各类租户比例，应保留计划区间并与调查样本占比分开。'],
    ['future_supply', '纳入未来住房供应', '供给比较包含未开业、建设中或拟入市房源，应记录供应状态和入市时间。'],
    ['market_comparison', '采用市场比较法定价', '用可比房源修正得到市场参考租金，需要逐样本保留比较内容、本项目和竞品条件、修正说明与结果。'],
    ['weighted_rent_comparison', '对比较样本设置权重', '采用加权比较租金，权重对应每条样本且合计为1；没有设置权重时不能填造。'],
    ['rent_discount', '采用市场租金折扣', '方案租金在已核市场参考租金上使用折扣，需记录比例及政策或决策依据。'],
    ['operation_per_unit', '按套数计运营费', '运营成本采用每套每月费用，应核对套数、运营月份、费用范围和含税口径。'],
    ['operation_revenue_rate', '按收入比例计运营费', '运营管理费按收入比例计算，应明确计费收入及费用范围；同一费用不得再按套数重复计取。'],
    ['agreement_signed', '合作协议已经签署', '本项目合作协议已经签署，应记录实际签署日期；草案不能填成已签。'],
    ['agreement_condition', '协议有生效前提', '协议生效取决于审批、交付等条件，应记录原条款和当前落实情况。'],
    ['contract_payments', '协议约定付款或分成', '合作协议涉及付款、租金或分成，需核对付款项目、双方、税费、起算和结算。'],
    ['owner_fixed_rent', '向产权方支付固定租金', '运营或投资方向产权方支付固定租金，需核对单价、计租数量和各期支出。'],
    ['profit_share', '向产权方分配收益', '协议约定按收益分成，需核对可分配收益、比例、各期分成及敏感性方案。'],
    ['termination_compensation', '涉及提前终止补偿', '协议或已确认方案存在提前终止补偿，应明确触发情形、范围、计算办法与收付单位。'],
    ['renewal', '存在续期安排', '协议或已确认方案规定续期选择，需记录条件和年限；未确认续期不得计入已落实期限。'],
    ['amortization', '费用按年摊销', '测算采用装修等费用摊销，需核对会计处理、摊销年限和各年摊销额。'],
    ['loans', '资金方案包含借款', '已确认资金方案使用借款，需核对实际融资条件、借还款计划和现金流；零提款期间可填经核实的0。'],
    ['rent_escalation', '租金按周期调整', '已确认租金调整幅度不为0并按约定周期执行，需核对周期及起算规则。'],
    ['tax_relief', '采用税费减免', '测算实际采用减免优惠，应核对适用政策与本项目符合条件的证据。'],
    ['loss_carryforward', '弥补以前年度亏损', '所得税计算使用以前年度亏损抵扣，应核对真实余额、适用年限和计算口径。'],
    ['exit_settlement', '现金流含期末结算', '财务评价包含期末交还、处置或补偿收支，应保留协议及计算依据，不能默认有残值。'],
    ['equity_funding', '投入资本金', '已确认资金方案使用资本金，应保留投入主体、金额和到位期间。'],
    ['risk_followup', '设置风险跟踪触发事项', '明确了风险发生条件或复核时间，应与责任单位、应对措施对应。'],
    ['unresolved_items', '存在待补或待落实事项', '确有待补资料、待批或未落实事项，应如实列明；未核对不能认定为没有事项。']
  ].map(([id, label, description]) => [id, Object.freeze({id, label, description})])));

  // The catalog is a data dictionary. This section map defines which facts the report
  // needs, rather than treating every dictionary column as compulsory in every report.
  const additions = {
    '1.3': {required: 'T001.study_name T001.short_name T002.district_name T002.asset_scope T002.proposed_use T002.completion_period T002.existing_layout T002.floor_height',
      optional: 'T002.rights_end T002.remaining_years T002.original_land_term T002.usable_ratio_before'},
    '1.4': {optional: 'T002.rights_end T002.remaining_years T020.signed_date T024.renewal_term',
      evidence: ['合作方企业登记、授权及履约能力资料（法定代表人、实缴资本等尚未列入337字段）']},
    '1.5': {optional: 'T005.interior_area_after T005.usable_ratio_after T037.total_deco'},
    '3.1': {required: 'T008.stat_basis_limits', evidence: ['同区域、同年度的社会消费和产业规划原文（337字段未单列）']},
    '3.2': {required: 'T008.stat_basis_limits', optional: 'T013.survey_region T013.survey_period T013.source_note T013.group_metric T013.group_label T013.group_count T013.group_ratio'},
    '3.3': {required: 'T007.facility_type T007.distance_m T007.distance_basis T007.survey_date T007.influence_note',
      optional: 'T007.facility_state T013.survey_region T013.survey_period T013.source_note T013.group_metric T013.group_label T013.group_count T013.group_ratio'},
    '3.4': {required: 'T009.customer_source T009.survey_date T009.rental_preferences',
      optional: 'T009.expected_term T013.survey_region T013.survey_period T013.source_note T013.group_metric T013.group_count'},
    '3.5': {required: 'T010.property_address', optional: 'T011.competitor_ref T011.distance_m T011.distance_basis',
      evidence: ['新房及二手住宅售价、变化趋势的原始调查或授权统计（337字段未单列，不能用租金替代）']},
    '3.6': {required: 'T012.room_area T011.competitor_ref T011.distance_m T011.distance_basis T011.compare_reason T014.rent_region T014.housing_form T014.stat_period T014.market_rent T014.statistic_kind T014.sample_basis',
      optional: 'T014.total_change T014.annual_change T016.sample_ref T016.comparison_item T016.project_condition T016.sample_condition T016.rent_effect T016.adjustment_unit T017.compare_rent T017.competitor_quote_ref T017.comparison_weight'},
    '3.7': {optional: 'T011.supply_impact T014.rent_region T014.housing_form T014.statistic_kind T014.sample_basis'},
    '4.1': {required: 'T002.district_name T002.asset_scope T002.planned_use T002.proposed_use T002.completion_period T002.existing_layout T002.floor_height T002.condition_notes T002.rights_limits',
      optional: 'T004.report_date T007.facility_type T007.distance_m T007.influence_note T007.facility_state T007.survey_date'},
    '5.1': {optional: 'T009.expected_term'},
    '5.3': {required: 'T005.lettable_area T005.area_basis',
      optional: 'T016.sample_ref T016.comparison_item T016.project_condition T016.sample_condition T016.rent_effect T017.compare_rent T017.competitor_quote_ref'},
    '6.1': {optional: 'T005.interior_area_after T005.usable_ratio_after T005.equipment T002.interior_area_before T002.usable_ratio_before'},
    '6.3': {required: 'T018.rent_collection T018.tenant_services T018.cost_pricing', optional: 'T018.management_fee_rate'},
    '7.1': {required: 'T021.responsible_party T021.obligation_name T021.obligation_text T021.cost_bearing'},
    '7.2': {required: 'T021.responsible_party T021.obligation_name T021.obligation_text T021.delivery_standard T024.handover_receiver T024.end_ownership T024.return_standard T024.closeout_terms',
      optional: 'T020.signed_date T021.due_value T022.payer T022.payee T022.fixed_price T022.quantity_basis T022.tax_basis T022.charge_start T022.pay_lag_days T022.settlement_adjustment T023.termination_cause T023.liability_party T023.comp_scope T023.comp_party T023.taking_rights T023.dispute_resolution T024.renewal_term T024.notice_value T024.handover_due T002.rights_end T002.remaining_years'},
    '8.1': {optional: 'T025.amort_years T037.total_deco'},
    '8.2': {optional: 'T027.loan_end_month T036.funding_month T036.operation_cash T036.investment_cash T036.equity_received T036.debt_received T036.debt_payment'},
    '9.1': {required: 'T031.tax_name T031.tax_duty T031.tax_conclusion T031.tax_value T031.tax_unit T018.cost_pricing T028.buildStartMonth T028.buildEndMonth T029.rentRate',
      optional: 'T018.unitCost T018.management_fee_rate T025.accounting_type T025.amort_years T027.loan_end_month T031.tax_relief T022.fixed_price T022.quantity_basis T022.share_base T022.share_rate'},
    '9.2': {required: 'T032.period_label T032.operation_cost T032.annual_occupancy T032.year_rent T032.op_months T033.period_label T033.indirect_taxes T033.profit_total T033.income_tax_due T035.period_label T035.cumulative_net_cashflow T035.evaluation_view T035.standard_tax T040.time_method',
      optional: 'T032.collect_cost T032.deco_amort T032.interest_cost T032.owner_share T032.other_annual_cost T033.vat_due T033.vat_surcharge T033.stamp_tax T033.loss_offset T033.tax_base T035.terminal_net T037.total_rent T037.total_cost T037.total_vat_etc T037.total_deco T037.payback_year'},
    '9.3': {required: 'T036.funding_month T036.operation_cash T036.investment_cash',
      optional: 'T034.debt_month T034.loan_begin T034.loan_draw T034.loan_interest T034.loan_repay T036.equity_received T036.debt_received T036.debt_payment T037.payback_year T035.cumulative_net_cashflow T035.evaluation_view T035.terminal_net'},
    '9.4': {optional: 'T038.scenario_owner_share T038.scenario_investor_profit'},
    '11.3': {optional: 'T038.scenario_owner_share T038.scenario_investor_profit'},
    '11.6': {optional: 'T023.termination_cause T023.liability_party T023.comp_scope T023.comp_party T023.taking_rights T023.dispute_resolution T024.handover_receiver T024.end_ownership T024.return_standard T024.renewal_term T024.notice_value T024.handover_due'}
  };
  const conditionalGroups = {
    rights_term: 'T002.rights_end T002.remaining_years',
    area_efficiency: 'T002.interior_area_before T002.usable_ratio_before T005.interior_area_after T005.usable_ratio_after',
    technical_report: 'T004.report_title T004.report_date T004.professional_body',
    technical_rectification: 'T004.observed_issue T004.remedy_condition',
    furnished_units: 'T005.equipment', prerequisite_steps: 'T006.prerequisite',
    commute_time: 'T007.travel_mode T007.travel_minutes', employee_counts: 'T007.workforce_count',
    population_profile: 'T013.survey_region T013.survey_period T013.source_note T013.group_metric T013.group_label',
    housing_targets: 'T008.housing_target', customer_sample: 'T009.sample_count',
    customer_budget: 'T009.rent_min T009.rent_max', customer_lease_term: 'T009.expected_term',
    customer_share: 'T009.target_share_min T009.target_share_max',
    future_supply: 'T010.supply_state T010.available_period',
    market_comparison: 'T016.sample_ref T016.comparison_item T016.project_condition T016.sample_condition T016.rent_effect T016.adjustment_value T016.adjustment_unit T017.compare_rent T017.competitor_quote_ref',
    weighted_rent_comparison: 'T017.comparison_weight', rent_discount: 'T015.pricing_ratio',
    operation_per_unit: 'T018.unitCost', operation_revenue_rate: 'T018.management_fee_rate',
    agreement_signed: 'T020.signed_date', agreement_condition: 'T020.effective_terms',
    contract_payments: 'T022.charge_item T022.payer T022.payee T022.tax_basis T022.charge_start T022.settlement_cycle',
    owner_fixed_rent: 'T022.fixed_price T022.quantity_basis T032.collect_cost',
    profit_share: 'T022.share_base T022.share_rate T032.owner_share T038.scenario_owner_share',
    termination_compensation: 'T023.termination_cause T023.comp_scope T023.comp_rule T023.comp_party',
    renewal: 'T024.renewal_terms T024.renewal_term',
    amortization: 'T025.accounting_type T025.amort_years T032.deco_amort',
    loans: 'T027.loan_years T027.loan_conditions T027.loan_amount T027.loan_rate T027.repayment_method T027.loan_end_month T034.debt_month T034.loan_begin T034.loan_draw T034.loan_interest T034.loan_repay T034.debt_service T034.loan_end T032.interest_cost T036.debt_received T036.debt_payment',
    rent_escalation: 'T029.rentSpan', tax_relief: 'T031.tax_relief', loss_carryforward: 'T033.loss_offset',
    exit_settlement: 'T035.terminal_net', equity_funding: 'T036.equity_received',
    risk_followup: 'T042.trigger_condition', unresolved_items: 'T044.unresolved_items'
  };
  const conditionByCode = new Map();
  for (const [conditionId, codes] of Object.entries(conditionalGroups)) {
    for (const code of words(codes)) {
      if (conditionByCode.has(code) || !conditions[conditionId]) throw new Error('重复或未知取数条件 ' + code);
      conditionByCode.set(code, conditionId);
    }
  }
  // These two indicators are useful context, not universally available prerequisites.
  const supplementaryOnly = new Set(words('T008.industry_structure T008.employed'));
  const currentSections = Object.freeze(sections.map(old => {
    const addition = additions[old.id] || {};
    const required = new Set([...old.required, ...words(addition.required)]);
    const optional = new Set([...old.optional, ...words(addition.optional)]);
    const all = new Set([...required, ...optional]);
    const conditional = [];
    for (const code of all) {
      const conditionId = conditionByCode.get(code);
      if (conditionId) {
        required.delete(code); optional.add(code);
        conditional.push(Object.freeze({code, conditionId, condition: conditions[conditionId].description,
          requiredWhen: true, unknownPolicy: 'needs_confirmation'}));
      } else if (supplementaryOnly.has(code)) { required.delete(code); optional.add(code); }
    }
    for (const code of required) optional.delete(code);
    return Object.freeze({...old, required: Object.freeze([...required]), optional: Object.freeze([...optional]),
      conditional: Object.freeze(conditional), supplementary: Object.freeze([...optional].filter(code => !conditionByCode.has(code))),
      supportingEvidence: Object.freeze([...old.supportingEvidence, ...(addition.evidence || [])])});
  }));
  const currentLookup = new Map();
  const usages = new Map();
  for (const section of currentSections) {
    if (!currentLookup.has(section.chapter)) currentLookup.set(section.chapter, new Map());
    for (const title of [section.title, ...section.aliases]) currentLookup.get(section.chapter).set(title, section);
    const conditionalByCode = new Map(section.conditional.map(item => [item.code, item]));
    for (const code of [...section.required, ...section.optional]) {
      const condition = conditionalByCode.get(code);
      const level = section.required.includes(code) ? 'required' : condition ? 'conditional' : 'supplementary';
      if (!usages.has(code)) usages.set(code, []);
      usages.get(code).push(Object.freeze({sectionId: section.id, id: section.id, chapter: section.chapter,
        title: section.title, level, purpose: section.question,
        ...(condition ? {conditionId: condition.conditionId, condition: condition.condition} : {})}));
    }
  }
  for (const [code, values] of usages) usages.set(code, Object.freeze(values));
  const noUsage = Object.freeze([]);
  function fieldUsage(code) { return usages.get(code) || noUsage; }
  function conditionApplicable(conditionId, decisions) {
    if (!Object.hasOwn(conditions, conditionId) || !decisions || !Object.hasOwn(decisions, conditionId)) return null;
    return typeof decisions[conditionId] === 'boolean' ? decisions[conditionId] : null;
  }
  function findSection(chapter, title) {
    if (typeof chapter !== 'string' || typeof title !== 'string') return null;
    return currentLookup.get(chapter.trim())?.get(title.trim()) || null;
  }

  const sourceRules = Object.freeze({
    public: Object.freeze({method: '查官方原文或获授权的公开统计，核对文件效力、数据年份和统计口径。出处与数据能按固定规则逐项核实的可自动确认；其他候选保留核对。',
      evidenceRequirements: words('发布机构 原文标题 原文网址或留存文件 发布或调查日期 获取日期'),
      scopeRequirements: words('国家/城市/区/街道层级 适用或统计期间 指标定义 单位及含税口径 修订版本或现行效力')}),
    project: Object.freeze({method: '从本项目权证、合同、台账、图纸、批复或经业务和财务确认的材料取数，保留原文位置和确认人。网上资料不能替代本项目事实。',
      evidenceRequirements: words('本项目原件或确认记录 文件版本 页码/条款/表格位置 提供方 确认人及确认日期'),
      scopeRequirements: words('所属项目及房源/户型 生效或测算期间 面积/数量/金额口径 单位及含税口径 草案/已签/已批准状态')}),
    survey: Object.freeze({method: '采用现场调查、授权数据库、真实报价或专业检测；网页可提供线索，需核实调查对象、日期及能否代表本项目。',
      evidenceRequirements: words('调查或检测主体 原始记录/授权来源/可访问网址 调查日期 采集方式 样本编号或报告编号'),
      scopeRequirements: words('调查区域及目标房源/户型 样本范围与有效数量 挂牌/成交/实测类型 面积与租金单位 调查时点及可比条件')}),
    computed: Object.freeze({method: '由已确认的输入、固定公式或明确分析规则形成，保留输入来源和版本；文字判断说明依据，财务数值只能采用对应测算结果。',
      evidenceRequirements: words('输入字段及来源版本 公式或分析规则 计算/测算版本 计算期间 确认记录'),
      scopeRequirements: words('评价主体 项目及房源/户型 基准情景及期间 单位/税费/面积口径 同口径勾稽')})
  });
  const entitySources = {
    T001: 'project', T002: 'project', T003: 'project computed', T004: 'survey project', T005: 'project',
    T006: 'project', T007: 'survey public', T008: 'public', T009: 'survey project', T010: 'survey public',
    T011: 'survey computed', T012: 'survey public', T013: 'survey public', T014: 'public survey',
    T015: 'computed survey project', T016: 'computed survey project', T017: 'computed survey', T018: 'project computed',
    T020: 'project', T021: 'project', T022: 'project', T023: 'project', T024: 'project',
    T025: 'computed project survey', T026: 'project', T027: 'project', T028: 'project',
    T029: 'project computed', T030: 'project computed', T031: 'computed project',
    T032: 'computed', T033: 'computed', T034: 'computed project', T035: 'computed', T036: 'computed',
    T037: 'computed', T038: 'computed', T039: 'computed project', T040: 'computed project',
    T041: 'computed project survey', T042: 'computed project survey', T043: 'computed project', T044: 'computed project'
  };
  const sourceOverrides = {
    'T003.policy_basis': 'public', 'T003.check_result': 'computed project',
    'T002.usable_ratio_before': 'computed project', 'T005.usable_ratio_after': 'computed project',
    'T007.influence_note': 'computed survey', 'T007.workforce_count': 'survey',
    'T007.distance_m': 'survey computed', 'T007.distance_basis': 'survey computed', 'T007.survey_date': 'survey',
    'T007.travel_mode': 'survey', 'T007.travel_minutes': 'survey computed', 'T011.supply_impact': 'computed survey',
    'T012.monthly_unit': 'survey computed', 'T012.price_kind': 'survey public',
    'T012.occupancy_rate': 'survey', 'T012.occupancy_basis': 'survey',
    'T014.total_change': 'computed public survey', 'T014.annual_change': 'computed public survey',
    'T015.proposed_rent': 'computed project', 'T031.tax_basis': 'public',
    'T031.tax_name': 'public project', 'T031.tax_duty': 'public project',
    'T042.risk_owner': 'project', 'T039.baseline_income': 'project',
    'T039.baseline_cost': 'project', 'T039.baseline_tax': 'project', 'T040.hurdle_rate': 'project'
  };
  // Public listings can provide a quoted price to review, never a verified
  // transaction, private occupancy figure or the project's adopted rent.
  const publicListingFields = new Set(words('T012.sample_ref T012.observed_date T012.price_kind T012.room_type T012.room_area T012.area_basis T012.monthly_unit T012.monthly_total T012.quote_term T012.discount_note T012.management_fee T012.other_fixed_fees'));
  const listingLeadMethod = '仅查公开挂牌报价线索，保留原网址、房源/户型、价格日期、租期、面积口径及管理费/服务费等包含范围；网页发布日期不能直接当作实际调查日期。需人工核对，不代表已核实的成交价或实际出租率，不直接作为本项目测算租金。';
  const policies = new Map();
  for (const code of usages.keys()) {
    const sources = words(sourceOverrides[code] || entitySources[code.split('.')[0]]);
    const collect = key => Object.freeze([...new Set(sources.flatMap(source => sourceRules[source][key]))]);
    const webLeadAllowed = publicListingFields.has(code);
    policies.set(code, Object.freeze({code, sources, primarySource: sources[0], onlineCanReplaceProjectFact: false, webLeadAllowed,
      method: sources.map(source => sourceLabels[source] + '：' + sourceRules[source].method).join('\n') + (webLeadAllowed ? '\n网页线索：' + listingLeadMethod : ''),
      evidenceRequirements: collect('evidenceRequirements'), scopeRequirements: collect('scopeRequirements'),
      rules: Object.freeze(sources.map(source => sourceRules[source]))}));
  }
  function sourcePolicy(code) { return policies.get(code) || null; }
  function resolveVersion(requested) {
    if (requested === 'gaibao-housing-data-v1' || requested === 'v1') return legacyStandard;
    if (requested === version || requested === 'v2') return standard;
    return null;
  }
  const standard = Object.freeze({version, catalogVersion, sourceLabels, sourceRules, sections: currentSections,
    conditions, conditionApplicable, findSection, fieldUsage, sourcePolicy, resolveVersion,
    compatibleVersions: words('gaibao-housing-data-v1 gaibao-housing-data-v2'),
    compatibility: Object.freeze({optionalIncludesConditional: true,
      conditionDecisionScope: 'researchId/runId/standardVersion', unknownConditionPolicy: 'needs_confirmation',
      note: '旧版optional保留条件字段供读取；新版必须结合conditional和已确认适用条件判断，不能仅凭required齐全认定完成。'})});
  return standard;
});
