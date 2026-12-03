// Collection guidance is independent of the Word field definitions and of project evidence.
// A table shares one procedure unless a field needs a different source or measurement.
import { FIELD_BY_CODE } from './_feasibility-field-catalog.js';

function guidance(sources, method, evidence) {
  return Object.freeze({ sources: Object.freeze(sources.split(' ')), method, evidence });
}

const byEntity = {
  T001: guidance('project', '从立项或委托材料提取本次研究的范围、目标和命名，以最新确认版本为准。', '立项批复、委托任务书或业主确认纪要，注明页码。'),
  T002: guidance('project', '逐处房源查产权证、权属清单和实测面积，同栋不同权属单独记录。', '不动产权证、产权附图、测绘报告及对应房号。'),
  T003: guidance('public project', '查适用的政策原文，再用本项目资料逐条核对适用条件。', '发文机关原文、条款、适用日期及项目核对表。'),
  T004: guidance('survey project', '按结构、消防等专业查验项目鉴定或检测意见，记录机构、日期及适用房源。', '专业机构签章的报告及结论页，现场问题另附位置和照片。'),
  T005: guidance('project', '按房源和户型逐行查设计方案、面积表及改造清单，注明图纸版本。', '设计图纸、分户型指标表和方案确认页。'),
  T006: guidance('project', '按阶段读取已确认的进度计划，核对前置条件、责任方和交付物。', '进度计划及确认纪要，注明版本和日期。'),
  T007: guidance('public survey', '检索地图和设施名录，再核对位置、营业状态和调查日期。', '地图点位及查询日、现场记录或运营方确认。'),
  T008: guidance('public', '按行政区和统计年份查统计公报或主管部门公布的数据，核对单位和统计口径。', '统计公报或年鉴原表、发布单位、年份及表号。'),
  T009: guidance('survey', '按目标客群汇总问卷、访谈或获授权的需求登记，记录调查时段和有效样本数。', '匿名问卷汇总、访谈记录或授权登记汇总表。'),
  T010: guidance('public survey', '先查周边同类项目的公开房源，再向运营方核实供应状态和可租时间。', '带日期的挂牌记录、项目地址和运营方核实记录。'),
  T011: guidance('public survey computed', '按区位、产品及供应时间比对竞品，记录入选理由及可能影响。', '竞品清单、位置图、调查记录及筛选说明。'),
  T012: guidance('public survey', '按竞品、户型、观察日逐笔登记报价，分清挂牌、优惠与实际成交。', '带日期的房源报价或获授权的匿名成交记录，附面积和费用口径。'),
  T013: guidance('survey', '以同一调查范围和时段的有效样本分组，记录分组口径及样本数。', '调查底表、有效样本统计及分组说明。'),
  T014: guidance('public survey', '按同区域、同产品、同统计口径查各期租金，标明均价、中位数或指数。', '官方发布或获授权数据库的序列、观察期及样本说明。'),
  T015: guidance('project survey computed', '结合目标客群、可比租金和项目条件拟定产品定位，并记录采用理由。', '需求调查、价格对比表及项目定位或定价确认记录。'),
  T016: guidance('survey project computed', '把项目与同一竞品的区位、装修、配套逐项对照，再记录修正方向和幅度。', '双方同口径的条件记录、现场资料和修正依据。'),
  T017: guidance('computed survey', '引用已核实的竞品报价及修正权重计算比较租金，逐个样本保留引用。', '竞品调查编号、修正表、权重及计算底稿。'),
  T018: guidance('project', '查已确认的运营、招租和服务方案，核对收费条件及适用对象。', '运营方案、招租规则、收费或服务标准及版本。'),
  T020: guidance('project', '读取协议正文及补充协议，区分草案与已签版本，核对主体和生效条件。', '协议版本、签章页及对应条款。'),
  T021: guidance('project', '逐项查协议中的责任人、费用承担、交付标准和责任边界。', '合同责任条款、分工附件和变更协议。'),
  T022: guidance('project', '按收费项读取协议中的付款人、收款人、含税口径、分成基数和结算周期。', '协议价款条款、付款计划及结算附件。'),
  T023: guidance('project', '按终止原因查合同约定，记录承担方、补偿规则和争议解决条款。', '提前终止、违约补偿及争议解决条款。'),
  T024: guidance('project', '从协议提取交还条件、接收方、到期权属和续期安排，核对期限单位。', '交还或续期条款及交割清单附件。'),
  T025: guidance('project computed', '依估算底稿核对含税口径、数量和单价。按批复总价计列的条目直接核对批复金额。', '估算书、工程量清单、询价单或总价批复，注明计价日期。'),
  T026: guidance('project', '按资金来源和到位期间核对筹措金额，区分计划和已落实资金。', '资金筹措表、出资批复或资金承诺函。'),
  T027: guidance('project', '从融资文件提取金额、利率、期限和还款方式，注明已签约或意向阶段。', '贷款合同、授信通知或融资意向书及日期。'),
  T028: guidance('project', '核对建设与运营时间表及财务评价假设，起止月份使用同一时间口径。', '建设和运营计划、财务测算参数确认表。'),
  T029: guidance('project', '查约定或经确认的租金调整幅度与周期，记录首次生效时间。', '调租条款、定价文件或财务假设确认表。'),
  T030: guidance('project survey', '按起止期间核对爬坡期及稳定期出租率，区分项目预测假设与历史实际。', '经确认的分期出租假设、支持假设的历史台账或竞品调查。'),
  T031: guidance('public project', '查有效税费文件并请财务复核项目主体、税基及优惠条件。', '主管部门文件原文、适用条款与财务核对底稿。'),
  T032: guidance('computed', '按确认后的租金、面积、出租率、运营月数及合同计算，核对同年度收入成本。', '年度经营测算明细、输入版本及对应期间。'),
  T033: guidance('computed', '从年度收入、成本和经核对的税费参数推算税费及利润。', '年度税费利润表及对应版本的收入成本明细。'),
  T034: guidance('computed', '按贷款期逐期计算支取、利息和偿还，以期初余额加新增减归还核对期末余额。', '贷款条件及按期借款还本付息明细。'),
  T035: guidance('computed', '选定评价口径，按期汇总净现金流、累计额和期末回收。', '评价现金流量表、期末回收依据及模型版本。'),
  T036: guidance('computed', '按月归集经营、投资、筹资现金，逐月衔接期初与期末资金余额。', '逐月资金平衡表及对应现金流明细。'),
  T037: guidance('computed', '从同一版本的逐期测算归集全周期结果，回收期按相应现金流表求得。', '逐期明细、累计结果表、评价口径和模型版本。'),
  T038: guidance('computed', '保持其余条件一致，从基准情景逐项变动参数，记录对应的指标变化。', '基准输入、变动幅度及同版本情景结果对比表。'),
  T039: guidance('project computed', '在相同年份、范围和税费口径下，将改造前经营情况与改造后预测值对照。', '改造前经营台账、同期预测表及差额计算底稿。'),
  T040: guidance('computed', '从同版本的评价现金流及门槛条件核对指标，保留评价口径。', '财务评价表、现金流量表、折现或门槛参数及模型版本。'),
  T041: guidance('project public survey computed', '把项目内外部条件分别归入优势、劣势、机会和威胁，逐项核对事实。', '房源资料、公开政策市场资料及现场调查对应条目。'),
  T042: guidance('project survey computed', '按风险事项核对发生条件、影响和责任方，明确措施及触发条件。', '项目风险登记表、专业核查意见和责任分工。'),
  T043: guidance('project survey computed', '用项目方案核对盘活面积和新增房源，再结合调查分析受益对象及改善程度。', '房源清单、改造方案、受益对象调查及计算说明。'),
  T044: guidance('project computed', '汇总已核实的项目、市场、测算和风险结论，单列待解决事项和下一步。', '各章节采用依据、财务评价版本及研究审议记录。')
};

const byField = new Map();
function specify(codes, sources, method, evidence) {
  const entry = guidance(sources, method, evidence);
  for (const code of codes.split(' ')) {
    if (!FIELD_BY_CODE.has(code)) throw new Error('未登记的调查字段 ' + code);
    byField.set(code, entry);
  }
}

specify('T002.current_use T002.occupancy_state T002.condition_notes', 'project survey', '逐处对照业主现状台账并现场查勘，记录观察日及实际占用情况。', '房源现状表、查勘记录及对应位置照片。');
specify('T002.remaining_years', 'project computed', '按权属文件的届满日期和研究基准日计算剩余期限。', '权属期限页、基准日期及期限计算表。');
specify('T002.usable_ratio_before T005.usable_ratio_after', 'project computed', '分别按改造前后同一房源的套内面积与建筑面积计算，核对分子和分母口径。', '同阶段面积明细、测绘或设计版本及比例计算表。');
specify('T003.policy_basis', 'public', '查发布机关原文并定位文件条款，核对效力和适用地区。', '官方原文、文号、条款及查询日期。');
specify('T007.distance_m T007.distance_basis T007.travel_minutes T007.travel_mode T011.distance_m T011.distance_basis', 'public survey', '固定起终点和出行方式，注明直线或路网距离、路线及查询时段，必要时实地复核。', '标有起终点的地图路线、查询日或实测记录。');
specify('T007.workforce_count', 'survey', '向企业或园区取得获授权的在岗人数，核对地点、时点和覆盖范围。', '企业或园区确认的匿名汇总表及调查日期。');
specify('T009.target_share_min T009.target_share_max T013.group_ratio', 'survey computed', '用目标分组的有效样本数和调查总体计算占比，区间估计须留估算依据。', '有效样本汇总、分组分母及比例计算底稿。');
specify('T009.rent_min T009.rent_max', 'survey', '从目标租户调查提取可承受月租区间，并核对人数、单位及是否含附加费用。', '租住意愿问卷、有效样本数及租金预算分组表。');
specify('T012.occupancy_rate T012.occupancy_basis', 'survey', '向运营方查同一时点已出租及可出租套数，核对出租率分母及暂不可租房源。', '获授权运营台账或运营方确认的匿名调查记录，注明时点和分母。');
specify('T012.monthly_total T012.monthly_unit', 'public survey', '先辨认挂牌或成交，再核对总价、面积及计租周期；实际成交向运营方或授权数据库核实。', '挂牌快照或匿名成交凭证、观察日期、面积及费用口径。');
specify('T014.total_change T014.annual_change', 'computed public survey', '从同一统计序列的起止期计算变动，区分累计、同比与年化口径。', '租金原始序列、比较区间及计算底稿。');
specify('T015.proposed_rent T015.pricing_ratio', 'project survey computed', '按户型结合可比样本、项目条件和适用定价依据计算建议值，记录项目确认情况。', '分户型租金比较表、定价依据和确认记录。');
specify('T025.unit_price', 'project survey', '查合同、询价或造价资料核对单价，注明含税口径、计量单位和估算时点。', '询价比价表、工程预算或合同单价页。');
specify('T039.baseline_income T039.baseline_cost T039.baseline_tax', 'project', '向财务或运营方获取改造前同期间的实际经营明细，注明权属范围和含税口径。', '改造前会计账、租赁台账或财务确认的历史汇总。');
specify('T039.proposed_net T039.incremental_net', 'computed', '从改造后测算提取同口径净收益，增量取改造后与基准情景之差。', '预测结果、基准表和同期间对照底稿。');
specify('T028.discount T040.hurdle_rate', 'project', '向财务确认本次评价采用的比率及适用口径，记录批准来源和版本。', '财务评价参数确认表或投资决策标准。');
specify('T043.added_supply T043.activated_area', 'project computed', '从改造前后房源清单核对实际纳入的房源，按本字段的套数或面积口径汇总。', '逐处房源清单、方案指标和汇总底表。');

export function fieldCollection(code) {
  const field = FIELD_BY_CODE.get(code);
  return field && (byField.get(code) || byEntity[field.entityId]);
}
