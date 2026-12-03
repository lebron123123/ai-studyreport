import calculator from '../../nrcalc.js';
import { applyPublishedCoefficient } from './_calc-coefficients.js';

const summaryKeys = ['totalIncome', 'totalCost', 'totalTax', 'totalNetProfit', 'totalNpv', 'irr', 'totalEngCost'];
const extraSummaryKeys = ['totalLoan', 'decoTimes', 'totalOperateMonths', 'annualIrr', 'monthlyXirr'];
const monthIndex = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
const monthLabel = index => Math.floor(index / 12) + '-' + String(index % 12 + 1).padStart(2, '0');
const percent = value => Number((value * 100).toFixed(6));
const roundMoney = value => Math.round(value * 10000) / 10000;

export async function readLegacyFinancialConfig(db) {
  const row = await db.prepare('SELECT data FROM configs WHERE key=?').bind('calc_gaibao').first();
  const saved = typeof row?.data === 'string' ? JSON.parse(row.data) : row?.data;
  if (saved != null && (typeof saved !== 'object' || Array.isArray(saved))) throw new Error('测算参数配置无法核对');
  const config = {...saved};
  const published = await db.prepare("SELECT param_key,published_data FROM param_governance WHERE status='published' AND calc_type=?").bind('coeff_gaibao').all();
  const today = new Date().toISOString().slice(0, 10);
  for (const coefficient of published.results || []) {
    const data = typeof coefficient.published_data === 'string' ? JSON.parse(coefficient.published_data) : coefficient.published_data;
    applyPublishedCoefficient(config, coefficient.param_key, data, today);
  }
  for (const key of Object.keys(calculator.defaults)) {
    if (Object.hasOwn(config, key) && !Number.isFinite(config[key])) throw new Error('测算系数无法核对');
  }
  return config;
}

function sameValue(saved, rebuilt) {
  return saved === null ? rebuilt === null : Number.isFinite(saved) && Number.isFinite(rebuilt) && Math.abs(saved - rebuilt) <= 1e-9;
}

function matchesSummary(saved, rebuilt) {
  if (!saved || !summaryKeys.every(key => sameValue(saved[key], rebuilt[key]))) return false;
  if (extraSummaryKeys.some(key => (Object.hasOwn(rebuilt, key) || Object.hasOwn(saved, key)) && !sameValue(saved[key], rebuilt[key]))) return false;
  // The saved calendar year, not its array index, describes the milestone.
  const payback = saved.paybackInfo;
  return payback === null ? rebuilt.paybackInfo === null : Number.isSafeInteger(payback?.year) &&
    payback.year === rebuilt.paybackInfo?.year && (!Object.hasOwn(payback, 'index') || payback.index === rebuilt.paybackInfo.index);
}

function occupancyPeriods(input, result) {
  const periods = [];
  const start = monthIndex(input.dates.operateStartMonth), end = monthIndex(input.dates.operateEndMonth);
  const phase = input.occupancyPhases;
  const rampEnd = phase ? monthIndex(phase.end) : 0;
  for (let month = start; month <= end; month++) {
    const rate = phase ? (month <= rampEnd ? phase.rates[Math.floor((month - start) / phase.interval)] : phase.stable) : result.resiOccupancy[Math.floor(month / 12)];
    const last = periods.at(-1);
    if (last?.rate === rate) last.end = month;
    else periods.push({start:month, end:month, rate});
  }
  return periods;
}

function monthlyStaticPayback(dates, result) {
  const {monthlyCashflow, summary} = result;
  if (!Array.isArray(monthlyCashflow) || !Number.isSafeInteger(summary.paybackInfo?.year)) return null;
  const first = monthIndex(dates.buildStartMonth);
  const total = monthIndex(dates.operateEndMonth) - first + 1;
  if (monthlyCashflow.length !== total || !monthlyCashflow.every((row, i) =>
    row?.date === monthLabel(first + i) + '-01' && Number.isFinite(row.net))) return null;

  let balance = 0;
  for (const [index, row] of monthlyCashflow.entries()) {
    const previous = balance;
    balance = roundMoney(balance + row.net);
    if (previous === 0 && balance > 0) return null;
    if (previous < 0 && balance >= 0) {
      const month = monthLabel(first + index);
      if (Number(month.slice(0, 4)) !== summary.paybackInfo.year) return null;
      const years = Number(((index - previous / row.net) / 12).toFixed(2));
      return {month, years};
    }
  }
  return null;
}

// Keep the stored summary authoritative. Rebuild detail only when the selected snapshot reconciles.
export function rebuildLegacyFinancialValues(snapshot, config) {
  if (!config || snapshot?.calcType !== 'gaibao' || !snapshot.confirmedBy || !Number.isSafeInteger(snapshot.version) || snapshot.version < 1)
    return {status:'unavailable', values:[]};
  let input, result;
  try {
    input = calculator.fromParams(snapshot.params);
    result = calculator.calc(input, config);
  } catch {
    return {status:'unavailable', values:[]};
  }
  if (!matchesSummary(snapshot.summary, result.summary)) return {status:'mismatch', values:[]};

  const values = [];
  const source = '项目已确认财务测算';
  function add(table, rowKey, scopeLabel, fields, status = 'confirmed') {
    const location = '测算快照 V' + snapshot.version + ' · 复算核对一致 · ' + scopeLabel;
    for (const [field, value, unit = '万元'] of fields) {
      if (Number.isFinite(value) || (typeof value === 'string' && value)) values.push({code:table + '.' + field, value, unit, source, location, rowKey, scopeLabel, status});
    }
  }

  // Saved snapshots can retain input values for inactive modes.
  const params = snapshot.params;
  if (Object.hasOwn(params, 'operateCostMode')) {
    const method = params.operateCostMode === 'rent-percent' && Number.isFinite(params.operateRentPct)
      ? '测算按租金收入比例计取运营费用' : params.operateCostMode === 'per-unit' &&
        Number.isFinite(params.unitCost) && params.unitCost >= 0 ? '测算按房源套数及运营月份计取运营费用' : '';
    const amount = params.operateCostMode === 'rent-percent' ? params.operateRentPct + '%' : params.unitCost + '元/套/月';
    if (method) {
      add('T018', 'confirmed-calculation-operating-cost', '所选运营费计费方式；完整费用组成和计费口径待核对',
        [['cost_pricing', method + '（' + amount + '）', '']], 'candidate');
    }
  }

  for (const {start, end, rate} of occupancyPeriods(input, result)) {
    const label = monthLabel(start) + ' 至 ' + monthLabel(end);
    add('T030', 'occupancy-' + monthLabel(start), label + ' · 预计出租率', [
      ['period_start', monthLabel(start), ''], ['period_end', monthLabel(end), ''], ['occupancy_rate', percent(rate), '%']
    ]);
  }

  const hasCosts = Object.fromEntries(['collect', 'eng', 'fin', 'share'].map(key => [key, result.allYears.some(year => result.cost[year]?.[key] > 0)]));
  const cashflowBasis = hasCosts.fin
    ? '现有模型现金流，计入借款利息和测算所得税，未计入借款提款或还本'
    : '现有模型现金流，按模型计入税费，正式现金流评价口径待核对';
  const irrMethod = Array.isArray(result.monthlyCashflow)
    ? '内部收益率按逐月现金流和实际日期计算 XIRR'
    : '内部收益率按年度现金流计算 IRR';
  const canDerivePayback = !Number.isFinite(snapshot.summary.paybackInfo?.period);
  const staticPayback = canDerivePayback ? monthlyStaticPayback(input.dates, result) : null;
  if (staticPayback) {
    const start = input.dates.buildStartMonth;
    const basis = hasCosts.fin ? '含利息和测算税费，不含借款与还本' : '含测算税费，不含借款与还本';
    add('T040', 'confirmed-calculation', '原模型口径，含改造期，' + start + '起算，' + staticPayback.month + '回正，月内插值；' + basis,
      [['standard_payback', staticPayback.years, '年']]);
  }
  const paybackMethod = staticPayback
    ? '静态投资回收期从改造开始按未折现月度净现金流累计至首次回正，跨零月按现金流比例插值。'
    : '按未折现年度累计净现金流首次达到零或转正确定回正年份。';
  add('T040', 'confirmed-calculation', '现有测算方法，正式达标要求待核对', [[
    'time_method', irrMethod + '。净现值按自然年现金流年中折现。' + paybackMethod, ''
  ]], 'candidate');

  for (const year of result.allYears) {
    const income = result.income[year], cost = result.cost[year], tax = result.tax[year], profit = result.profit[year];
    const label = year + '年 · 财务测算值';
    const cf = result.cf[year];
    add('T032', 'finance-year-' + year, label + '（含税；运营费用含模型列示的开办费）', [
      ['period_label', year, '年'], ['rent_income', income.rent], ['operation_cost', cost.op], ['cost_total', cost.total],
      ['annual_occupancy', percent(result.resiOccupancy[year]), '%'], ['year_rent', result.resiRentPrice[year], '元/m2/月'],
      ['op_months', result.monthDict[year], '月'], ['collect_cost', hasCosts.collect ? cost.collect : null],
      ['deco_amort', hasCosts.eng ? cost.eng : null], ['interest_cost', hasCosts.fin ? cost.fin : null],
      ['owner_share', hasCosts.share ? cost.share : null]
    ]);
    add('T033', 'finance-year-' + year, label + '（税款和利润为模型测算口径）', [
      ['period_label', year, '年'], ['indirect_taxes', tax.total], ['profit_total', profit.totalProfit], ['income_tax_due', profit.incomeTax],
      ['profit_net', profit.netProfit], ['vat_due', tax.vat], ['vat_surcharge', tax.surcharge], ['stamp_tax', tax.stamp],
      ['loss_offset', profit.makeup], ['tax_base', profit.taxable]
    ]);
    // The snapshot proves the calendar year even when its cash flow does not meet the formal evaluation basis.
    add('T035', 'finance-year-' + year, year + '年 · 现金流测算年次', [['period_label', year, '年']]);
    add('T035', 'finance-year-' + year, year + '年 · ' + cashflowBasis, [
      ['evaluation_view', cashflowBasis, ''], ['standard_tax', profit.incomeTax],
      ['standard_cashflow', cf.net], ['cumulative_net_cashflow', cf.cumNet]
    ], 'candidate');

    const operation = roundMoney(cf.inflow - cost.collect - cost.op - cost.share - tax.total - profit.incomeTax);
    if (Math.abs(cf.net - roundMoney(operation - cf.engineering - cost.fin)) < 0.00015) {
      add('T036', 'finance-year-' + year, year + '年 · 租金收入扣除运营支出、合作付款和测算税费，工程款和融资现金收支另列', [
        ['funding_month', year, '年'], ['operation_cash', operation]
      ]);
    }
    if (result.monthlyDebt) add('T036', 'finance-year-' + year, year + '年 · 改造工程实际付款计划，前期费用和其他投资未在模型中单列', [
      ['investment_cash', cf.engineering]
    ], 'candidate');
  }

  if (result.summary.totalLoan > 0) {
    const loanYears = params.loanTotalYears;
    if (Number.isSafeInteger(loanYears) && loanYears > 0) {
      add('T027', 'confirmed-calculation', '测算所填贷款期限；资金方案或融资协议期限待核对',
        [['loan_years', loanYears, '年']], 'candidate');
    }
    if (result.monthlyDebt) {
      if (params.principalRepayMode === 'rent-surplus') {
        add('T027', 'confirmed-calculation', '已确认测算的逐月还款计划',
          [['repayment_method', '按月以租金收入扣除运营费用后的可用余额归还本金', '']]);
      } else if (params.principalRepayMode === 'principal-percent' && ['principalRepayIntervalMonths','principalRepayPct','principalRepayFinalMonth']
        .every(key => Object.hasOwn(params, key) && Number.isFinite(params[key]))) {
        add('T027', 'confirmed-calculation', '已确认测算的逐月还款计划', [['repayment_method',
          '每隔' + params.principalRepayIntervalMonths + '个月计划归还借款总额的' + params.principalRepayPct +
          '%，第' + params.principalRepayFinalMonth + '个月计划归还剩余本金', '']]);
      }
      const lastDebtEvent = result.monthlyDebt.findLast(item => item.borrow > 0 || item.repay > 0);
      if (lastDebtEvent?.repay > 0 && lastDebtEvent.end === 0) {
        add('T027', 'confirmed-calculation', '测算计划中最后一期实际列示归还本金；合同到期年月待核对',
          [['loan_end_month', lastDebtEvent.date, '']], 'candidate');
      }
    }
    for (const item of result.monthlyDebt || []) {
      add('T034', 'loan-' + item.date, item.date + ' · 月度借还款计划', [
        ['debt_month', item.date, ''], ['loan_begin', item.begin], ['loan_draw', item.borrow], ['loan_interest', item.interest],
        ['loan_repay', item.repay], ['debt_service', item.payTotal], ['loan_end', item.end]
      ]);
    }
    for (const year of result.allYears) {
      add('T036', 'finance-year-' + year, year + '年 · 年度融资计划', [
        ['debt_received', result.loan[year].borrow], ['debt_payment', result.loan[year].payTotal]
      ]);
    }
  }
  return {status:'verified', values};
}

const financialBasis = [
  ['T028.buildStartMonth','param','buildStartMonth'], ['T028.buildEndMonth','param','buildEndMonth'],
  ['T028.op_start_month','param','operateStartMonth'], ['T028.operateEndMonth','param','operateEndMonth'],
  ['T028.discount','param','discount','%'], ['T029.rentRate','param','rentRate','%'], ['T029.rentSpan','param','rentSpan','年'],
  ['T037.total_rent','summary','totalIncome','万元'], ['T037.total_cost','summary','totalCost','万元'],
  ['T037.total_net_profit','summary','totalNetProfit','万元'], ['T037.total_deco','summary','totalEngCost','万元'],
  ['T037.total_vat_etc','summary','totalTax','万元'],
  ['T040.standard_irr','summary','irr','%'], ['T040.standard_npv','summary','totalNpv','万元'],
  ['T040.standard_payback','payback','period','年'], ['T037.payback_year','payback','year','年']
];

export async function readConfirmedFinancialValues(db, snapshot) {
  if (snapshot?.calcType !== 'gaibao' || !String(snapshot.confirmedBy ?? '').trim() || !Number.isSafeInteger(snapshot.version) || snapshot.version < 1)
    return {values:[], financialDetailsStatus:'no_confirmed_snapshot'};
  const lookup = {param:snapshot.params,summary:snapshot.summary,payback:snapshot.summary?.paybackInfo};
  const source = '项目已确认财务测算', location = '测算快照 V' + snapshot.version;
  const rows = financialBasis.flatMap(([code,group,key,unit='']) => {
    const value = lookup[group]?.[key];
    if (unit ? !Number.isFinite(value) : typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return [];
    return [{code,value,unit,source,location,rowKey:'confirmed-calculation',scopeLabel:'项目合计或统一测算口径',status:'confirmed'}];
  });
  // The old report displays an all-investment label, but the non-residential engine can include interest.
  if (rows.some(row => row.code === 'T040.standard_irr' || row.code === 'T040.standard_npv'))
    rows.push({code:'T040.evaluation_view',value:'原报表标注为全投资，现金流口径待复核',source,location,rowKey:'confirmed-calculation',status:'candidate'});
  if (Number.isFinite(snapshot.summary?.totalLoan) && snapshot.summary.totalLoan > 0) {
    rows.push({code:'T027.loan_amount',value:snapshot.summary.totalLoan,unit:'万元',source,location,rowKey:'confirmed-calculation',status:'confirmed'});
    if (Number.isFinite(snapshot.params?.loanRate))
      rows.push({code:'T027.loan_rate',value:snapshot.params.loanRate,unit:'%',source,location,rowKey:'confirmed-calculation',status:'confirmed'});
  }
  // A model-wide input has no asset or unit-type breakdown. Expose the input for review without treating it as such a breakdown.
  for (const [code,key,unit] of [['T005.lettable_area','area','m2'],['T005.planned_units','units','套'],['T015.proposed_rent','rent','元/m2/月']]) {
    const value=snapshot.params?.[key];
    if (Number.isFinite(value) && value>=0) rows.push({code,value,unit,source,location,rowKey:'confirmed-calculation',
      scopeLabel:'测算总口径，房源或户型明细待核对',status:'candidate'});
  }
  let config;
  try { config = await readLegacyFinancialConfig(db); } catch { /* Existing saved totals are still readable. */ }
  const details = rebuildLegacyFinancialValues(snapshot, config);
  return {values:[...rows, ...details.values], financialDetailsStatus:details.status};
}
