import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import calculator from '../nrcalc.js';
import {readLegacyFinancialConfig,rebuildLegacyFinancialValues} from '../functions/api/_feasibility-legacy-finance.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/nrcalc-reference.json', import.meta.url), 'utf8'));
const params = {...fixture.cases[0].params, buildStartMonth:'2025-01', buildEndMonth:'2025-12',
  operateStartMonth:'2026-03', operateEndMonth:'2028-12', occupancyMode:'monthly-phases',
  rampStartMonth:'2026-03', rampEndMonth:'2027-02', stableStartMonth:'2027-03',
  rampIntervalMonths:6, rampOcc:.5, rampRates:[.5,.7], stableOcc:1, firstDecoLoanPct:80};
const model = calculator.calc(calculator.fromParams(params));
const snapshot = {calcType:'gaibao',confirmedBy:'项目操作者',version:5,params,summary:model.summary};

test('verified financial snapshot yields auditable year, occupancy and financing records', () => {
  const {status,values} = rebuildLegacyFinancialValues(snapshot, {});
  assert.equal(status, 'verified');
  assert.ok(values.every(row => row.location.includes('V5')));
  const rows = code => values.filter(row => row.code===code);
  const byYear = (field,year) => rows(field).find(row => row.rowKey===`finance-year-${year}`)?.value;
  assert.deepEqual(rows('T030.period_start').map(row=>row.value), ['2026-03','2026-09','2027-03']);
  assert.deepEqual(rows('T030.period_end').map(row=>row.value), ['2026-08','2027-02','2028-12']);
  assert.deepEqual(rows('T030.occupancy_rate').map(row=>row.value), [50,70,100]);
  assert.deepEqual(rows('T032.period_label').map(row=>row.value), model.allYears);
  assert.equal(byYear('T032.op_months',2025), 0);
  assert.equal(byYear('T032.op_months',2026), 10);
  assert.equal(byYear('T032.rent_income',2026), model.income[2026].rent);
  assert.equal(byYear('T032.annual_occupancy',2026), 58);
  assert.equal(byYear('T032.annual_occupancy',2025), undefined);
  assert.equal(byYear('T033.indirect_taxes',2026), model.tax[2026].total);
  assert.equal(byYear('T033.income_tax_due',2026), model.profit[2026].incomeTax);
  assert.equal(byYear('T033.profit_net',2026), model.profit[2026].netProfit);
  assert.equal(byYear('T036.debt_received',2025), model.loan[2025].borrow);
  assert.equal(rows('T034.debt_month').length, model.monthlyDebt.length);
  assert.equal(rows('T034.loan_draw')[0].value, model.monthlyDebt[0].borrow);
  for (const code of ['T036.cash_balance','T032.other_annual_cost','T040.standard_payback','T038.scenario_irr']) assert.equal(rows(code).length, 0);
  assert.deepEqual(rows('T035.period_label').map(row=>[row.value,row.unit,row.status,row.rowKey]),
    model.allYears.map(year=>[year,'年','confirmed',`finance-year-${year}`]));
  for (const code of ['T035.evaluation_view','T035.standard_tax','T035.standard_cashflow',
    'T035.cumulative_net_cashflow','T036.investment_cash','T040.time_method']) {
    assert.ok(rows(code).length);
    assert.ok(rows(code).every(row=>row.status==='candidate'));
  }
  assert.equal(byYear('T035.standard_cashflow',2026), model.cf[2026].net);
  assert.equal(byYear('T035.cumulative_net_cashflow',2026), model.cf[2026].cumNet);
  assert.equal(byYear('T036.investment_cash',2026), model.cf[2026].engineering);
  const op = rows('T036.operation_cash').find(row=>row.rowKey==='finance-year-2026');
  assert.equal(op.status, 'confirmed');
  assert.equal(op.unit, '万元');
  assert.ok(Math.abs(op.value - model.cf[2026].net - model.cf[2026].engineering - model.cost[2026].fin) < 0.00015);
  assert.match(rows('T040.time_method')[0].value,/逐月现金流和实际日期计算 XIRR/);
});

test('older annual version describes its actual IRR basis and never uses amortization as investment payments', () => {
  const annualParams={...params,debtModel:'legacy-annual'};
  const summary=calculator.calc(calculator.fromParams(annualParams)).summary;
  const {status,values}=rebuildLegacyFinancialValues({...snapshot,params:annualParams,summary},{});
  assert.equal(status,'verified');
  assert.match(values.find(row=>row.code==='T040.time_method').value,/按年度现金流计算 IRR/);
  assert.ok(!values.some(row=>row.code==='T036.investment_cash'));
  assert.ok(!values.some(row=>row.code==='T040.standard_payback'));
});

test('signed monthly calculation yields a static payback duration only when the saved duration is absent', () => {
  const monthlyParams = {...params, buildStartMonth:'2025-04', operateEndMonth:'2032-12', deco:700, rent:100};
  const {summary} = calculator.calc(calculator.fromParams(monthlyParams));
  const selected = {...snapshot, params:monthlyParams, summary};
  assert.deepEqual(summary.paybackInfo, {year:2028,index:4});
  const {status,values} = rebuildLegacyFinancialValues(selected, {});
  assert.equal(status,'verified');
  const paybacks = values.filter(row=>row.code==='T040.standard_payback');
  assert.deepEqual(paybacks.map(row=>[row.value,row.unit,row.status]), [[3.01,'年','confirmed']]);
  assert.match(paybacks[0].location,/含改造期，2025-04起算，2028-04回正，月内插值；含利息和测算税费，不含借款与还本/);
  const method = values.find(row=>row.code==='T040.time_method');
  assert.equal(method.status,'candidate');
  assert.match(method.value,/静态投资回收期从改造开始按未折现月度净现金流累计/);

  const historical = {...selected, summary:{...summary, paybackInfo:{...summary.paybackInfo,period:3.14}}};
  const existing = rebuildLegacyFinancialValues(historical, {});
  assert.equal(existing.status,'verified');
  assert.ok(!existing.values.some(row=>row.code==='T040.standard_payback'));
});

test('reconciled snapshot exposes the active operating fee and repayment basis without inventing contract terms', () => {
  const make = values => {
    const selected = {...params,...values};
    const summary = calculator.calc(calculator.fromParams(selected)).summary;
    return rebuildLegacyFinancialValues({...snapshot,params:selected,summary},{}).values;
  };
  const code = field => row => row.code === field;
  assert.ok(!make({}).some(code('T018.cost_pricing')));
  const percent = make({operateCostMode:'rent-percent',operateRentPct:15.7,unitCost:800});
  const pricing = percent.find(code('T018.cost_pricing'));
  assert.equal(pricing.value,'测算按租金收入比例计取运营费用（15.7%）');
  assert.equal(pricing.status,'candidate');
  assert.ok(!percent.some(code('T018.management_fee_rate')));
  const flat = make({operateCostMode:'per-unit',operateRentPct:15.7,unitCost:800});
  assert.equal(flat.find(code('T018.cost_pricing')).value,'测算按房源套数及运营月份计取运营费用（800元/套/月）');
  const repay = make({loanTotalYears:5,principalRepayMode:'rent-surplus',principalRepayFinalMonth:60});
  assert.equal(repay.find(code('T027.repayment_method')).value,'按月以租金收入扣除运营费用后的可用余额归还本金');
  assert.equal(repay.find(code('T027.repayment_method')).status,'confirmed');
  assert.equal(repay.find(code('T027.loan_years')).value,5);
  assert.equal(repay.find(code('T027.loan_years')).status,'candidate');
  const settled = make({operateEndMonth:'2032-12',principalRepayMode:'principal-percent',
    principalRepayPct:2.5,principalRepayIntervalMonths:6,principalRepayFinalMonth:60});
  const maturity = settled.find(code('T027.loan_end_month'));
  assert.equal(maturity.value,'2029-12');
  assert.equal(maturity.status,'candidate');
});

test('summary disagreement, missing governance context and unconfirmed calculations produce no derived evidence', () => {
  for (const summary of [{...snapshot.summary,totalNpv:snapshot.summary.totalNpv+1},
    {...snapshot.summary,paybackInfo:{year:2090,index:1}}, {...snapshot.summary,monthlyXirr:undefined}]) {
    assert.deepEqual(rebuildLegacyFinancialValues({...snapshot,summary}, {}), {status:'mismatch',values:[]});
  }
  assert.equal(rebuildLegacyFinancialValues(snapshot, {vatOut:0}).status, 'mismatch');
  assert.deepEqual(rebuildLegacyFinancialValues(snapshot), {status:'unavailable',values:[]});
  assert.deepEqual(rebuildLegacyFinancialValues({...snapshot,confirmedBy:''}, {}), {status:'unavailable',values:[]});
});

test('legacy build uses active, published expert coefficients while clearing obsolete values', async () => {
  const db={prepare(sql){return {bind(key){
    if (sql.includes('FROM configs')) {
      assert.equal(key,'calc_gaibao');
      return {first:async()=>({data:'{"vatOut":0.13,"vatOps":0.08,"incomeTax":0.2}'})};
    }
    assert.equal(key,'coeff_gaibao');
    return {all:async()=>({results:[
      {param_key:'vatOut',published_data:'{"hasExpertOverride":true,"expertValue":0.09,"effectiveDate":"2000-01-01"}'},
      {param_key:'vatOps',published_data:'{"hasExpertOverride":true,"expertValue":0.06,"expiryDate":"2000-01-01"}'},
      {param_key:'incomeTax',published_data:'{"hasExpertOverride":true,"expertValue":0.17,"derived":true}'}
    ]})};
  }};}};
  assert.deepEqual(await readLegacyFinancialConfig(db), {vatOut:.09});
});
