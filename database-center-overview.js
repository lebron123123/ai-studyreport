/* The dashboard shows the server's saved-data counts and links to the matching queries. */
(function (root) {
  'use strict';

  const digits = new Intl.NumberFormat('zh-CN');
  const percent = new Intl.NumberFormat('zh-CN', {style:'percent', maximumFractionDigits:1});
  const palette = ['#246a9e', '#51a0c6', '#13817f', '#5b76ad', '#bc783d', '#7d6aa6'];
  const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
  const datePattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
  const number = value => digits.format(value);
  const boundCharts = new WeakSet();

  function panel(title, note, content) {
    return `<section class="dc-overview-panel"><div class="dc-overview-panel-title">
      <h4>${title}</h4><p>${note}</p></div>${content}</section>`;
  }

  function chartMark(label, total, route, value = '') {
    const formatted = `${number(total)} 条`;
    return `data-dc-chart-mark data-label="${escape(label)}" data-total="${formatted}"
      data-route="${route || ''}" data-route-value="${escape(value)}"
      aria-label="${escape(label)}，${formatted}" aria-pressed="false"`;
  }

  function interactiveChart(content, hint) {
    return `<div data-dc-chart>${content}<div class="dc-overview-chart-detail">
      <span data-dc-chart-hint>${hint}</span>
      <span data-dc-chart-reading hidden><span></span> <strong></strong></span>
      <button type="button" data-dc-chart-drill hidden>查看明细</button>
    </div></div>`;
  }

  function showChartMark(chart, preview) {
    const selected = chart.querySelector('[data-dc-chart-mark][aria-pressed="true"]');
    const mark = preview || selected;
    const hint = chart.querySelector('[data-dc-chart-hint]');
    const reading = chart.querySelector('[data-dc-chart-reading]');
    const drill = chart.querySelector('[data-dc-chart-drill]');
    hint.hidden = Boolean(mark);
    reading.hidden = !mark;
    if (mark) {
      reading.firstElementChild.textContent = mark.dataset.label;
      reading.lastElementChild.textContent = mark.dataset.total;
    }
    drill.hidden = !selected?.dataset.route;
    if (!drill.hidden) {
      drill.dataset.dcAction = `overview-${selected.dataset.route}`;
      drill.dataset.value = selected.dataset.routeValue;
      drill.textContent = mark === selected ? '查看明细' : '查看已选明细';
      drill.setAttribute('aria-label', `查看${selected.dataset.label}的明细`);
    }
  }

  function bindInteractions(container) {
    if (boundCharts.has(container)) return;
    boundCharts.add(container);
    const findMark = event => event.target.closest?.('[data-dc-chart-mark]');
    function preview(event) {
      const mark = findMark(event);
      if (mark && event.pointerType !== 'touch' && !mark.contains(event.relatedTarget)) {
        showChartMark(mark.closest('[data-dc-chart]'), mark);
      }
    }
    function clearPreview(event) {
      const mark = findMark(event);
      if (mark && event.pointerType !== 'touch' && !mark.contains(event.relatedTarget)) {
        const chart = mark.closest('[data-dc-chart]');
        const keyboardMark = chart.querySelector('[data-dc-chart-mark]:focus-visible');
        showChartMark(chart, event.type === 'focusout' && mark === keyboardMark ? null : keyboardMark);
      }
    }
    container.addEventListener('pointerover', preview);
    container.addEventListener('focusin', preview);
    container.addEventListener('pointerout', clearPreview);
    container.addEventListener('focusout', clearPreview);
    container.addEventListener('click', event => {
      const mark = findMark(event);
      if (!mark) return;
      const chart = mark.closest('[data-dc-chart]');
      chart.querySelector('[data-dc-chart-mark][aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      mark.setAttribute('aria-pressed', 'true');
      showChartMark(chart, mark);
    });
  }

  function inventoryChart(ledger, research, web, rental) {
    const rows = [
      {label:'项目台账字段', total:ledger, action:'category', key:'project-register'},
      {label:'已存可研字段', total:research},
      {label:'已存网页资料', total:web, action:'web'},
      {label:'共享租金样本', total:rental, action:'shared-rent'}
    ];
    const peak = Math.max(1, ...rows.map(row => row.total));
    const bars = rows.map(({label,total,action,key}, index) => {
      const bar = `<strong>${number(total)}</strong>
        <span class="dc-overview-bar-slot" aria-hidden="true"><span class="dc-overview-bar-fill"
          style="--bar-height:${100 * total / peak}%;--chart-color:${palette[index]}"></span></span>
        <span class="dc-overview-bar-name">${label}</span>`;
      return `<li><button type="button" class="dc-overview-bar" ${chartMark(label, total, action, key)}>${bar}</button></li>`;
    }).join('');
    const content = rows.some(row => row.total > 0) ? interactiveChart(
      `<ul class="dc-overview-bars">${bars}</ul>`, '选择柱子查看数量和明细。')
      : '<p class="dc-overview-empty">暂无已存数据。</p>';
    return panel('各类已存数据量', '按记录条数对比，分开看字段取值、网页和租金样本。', content);
  }

  function catalogChart(categories) {
    const rows = categories.filter(row => count(row.fieldCount) && row.fieldCount > 0);
    const total = rows.reduce((sum,row) => sum + row.fieldCount, 0);
    const title = '字段目录构成';
    const note = '各业务分类占全部标准字段的比例。';
    if (!total) return panel(title, note, '<p class="dc-overview-empty">暂无字段分类。</p>');

    let start = 0;
    const slices = rows.map(({fieldCount},index) => {
      const end = start + fieldCount;
      const slice = `${palette[index % palette.length]} ${100 * start / total}% ${100 * end / total}%`;
      start = end;
      return slice;
    });
    const legend = rows.map(({label,fieldCount},index) => `<li>
      <span class="dc-overview-swatch" aria-hidden="true" style="--chart-color:${palette[index % palette.length]}"></span>
      <span>${escape(label)}</span><strong>${number(fieldCount)}</strong><small>${percent.format(fieldCount / total)}</small>
    </li>`).join('');
    return panel(title, note, `<div class="dc-overview-pie-layout">
      <div class="dc-overview-pie-disc" style="--pie-slices:${slices.join(',')}">
        <span class="dc-overview-pie-total"><strong>${number(total)}</strong><span>个标准字段</span></span>
      </div><ul class="dc-overview-pie-legend">${legend}</ul></div>`);
  }

  async function readLegacyRentalTrend(total, request, signal) {
    // A running server may still have the previous overview handler cached.
    // Keep the number of detail requests bounded until that handler is updated.
    if (!count(total) || total > 300) return null;
    const filters = {fieldCode:'T012.monthly_unit',scopeKind:'evidence',sharedRentalOnly:true};
    const days = new Map();
    const months = new Map();
    const seen = new Set();
    let undatedCount = 0;
    for (let offset = 0; offset < total; offset += 50) {
      const limit = 50;
      const page = await request({action:'fieldRecords',filters,offset,limit},{signal});
      if (!page?.ok || page.total !== total || !Array.isArray(page.items) ||
          page.items.length !== Math.min(limit,total-offset)) return null;
      for (const row of page.items) {
        if (!row.rowKey || seen.has(row.rowKey)) return null;
        seen.add(row.rowKey);
        const date = row.business?.date;
        if (typeof date !== 'string' || !datePattern.test(date)) {
          undatedCount++;
          continue;
        }
        const month = date.slice(0,7);
        days.set(date,(days.get(date) || 0) + 1);
        months.set(month,(months.get(month) || 0) + 1);
      }
    }
    return {months:Array.from(months,([month,count]) => ({month,count})),
      days:months.size === 1 ? Array.from(days,([date,count]) => ({date,count})) : [],undatedCount};
  }

  function rentalTrendContent(trend) {
    if (trend === undefined) {
      return '<p class="dc-overview-empty" role="status">正在读取采集趋势…</p>';
    }
    if (!Array.isArray(trend?.months) || !count(trend.undatedCount)) {
      return '<p class="dc-overview-empty" role="status">暂时无法读取采集趋势，请刷新数据后重试。</p>';
    }
    const months = trend.months.filter(row => typeof row?.month === 'string' &&
      monthPattern.test(row.month) && count(row.count) && row.count > 0);
    const days = (Array.isArray(trend.days) ? trend.days : []).filter(row => typeof row?.date === 'string' &&
      datePattern.test(row.date) && count(row.count) && row.count > 0);
    const undated = trend.undatedCount ? `<p class="dc-overview-chart-note">
      ${number(trend.undatedCount)} 条样本缺少采集日期。</p>` : '';
    if (!months.length) return `<p class="dc-overview-empty">暂无带采集日期的样本。</p>${undated}`;

    const daily = months.length === 1 && days.length > 0;
    const unit = daily ? '日' : '月';
    const rows = (daily ? days.map(({date,count}) => ({period:date,count}))
      : months.map(({month,count}) => ({period:month,count}))).sort((a,b) => a.period.localeCompare(b.period));
    const timeIndex = daily ? date => Date.parse(`${date}T00:00:00Z`) / 86400000
      : month => Number(month.slice(0,4)) * 12 + Number(month.slice(5));
    const first = timeIndex(rows[0].period);
    const span = timeIndex(rows.at(-1).period) - first;
    const peak = rows.reduce((max,row) => Math.max(max,row.count),0);
    const step = Math.ceil(peak / 3);
    const top = Math.ceil(peak / step) * step;
    const axisWidth = Math.max(daily ? 42 : 36, number(top).length * 7 + 8);
    const right = daily ? 311 : 325;
    const y = value => 113 - 97 * value / top;
    const points = rows.map(row => ({...row, x:span ? axisWidth +
      (right - axisWidth) * (timeIndex(row.period) - first) / span : 180, y:y(row.count)}));
    const ticks = Array.from({length:top / step + 1}, (_, index) => index * step);
    const middle = points.find((point,index) => index > 0 && index < points.length - 1 &&
      Math.abs(point.x - (axisWidth + right) / 2) < 36);
    const labels = span ? [points[0], middle, points.at(-1)].filter(Boolean) : points;
    const graph = `<svg class="dc-overview-trend" viewBox="0 0 354 144" role="img" aria-label="按${unit}查看共享租金样本数量">
      ${ticks.map(value => `<path class="dc-overview-gridline" d="M${axisWidth} ${y(value)}H${right}"></path>
        <text class="dc-overview-axis-label" x="${axisWidth - 6}" y="${y(value) + 4}" text-anchor="end">${number(value)}</text>`).join('')}
      ${span ? `<polyline class="dc-overview-line" points="${points.map(point => `${point.x},${point.y}`).join(' ')}"></polyline>` : ''}
      ${points.map(point => `<circle class="dc-overview-point" cx="${point.x}" cy="${point.y}" r="4">
        <title>${point.period}：${number(point.count)} 条</title></circle>`).join('')}
      ${labels.map(point => `<text class="dc-overview-axis-label" x="${point.x}" y="135" text-anchor="middle">${point.period}</text>`).join('')}
    </svg>`;
    const markers = points.map((point,index) => {
      const left = points[index - 1]?.x ?? -Infinity;
      const right = points[index + 1]?.x ?? Infinity;
      const width = Math.min(point.x - left, right - point.x, 354) / 354 * 100;
      return `<button type="button" class="dc-overview-trend-mark"
        style="--point-x:${point.x / 354 * 100}%;--point-y:${point.y / 144 * 100}%;--point-width:${width}%"
        ${chartMark(point.period, point.count, 'shared-rent', point.period)}></button>`;
    }).join('');
    const plot = interactiveChart(`<div class="dc-overview-trend-frame">
      <div class="dc-overview-trend-plot">${graph}${markers}</div>
    </div>`, `选择数据点查看该${unit}的数量和明细。`);
    const periods = `<details class="dc-overview-annual dc-overview-chart-note"><summary>查看各${unit}数量</summary>
      <ul class="dc-overview-periods dc-overview-trend-periods">${rows.map(({period,count}) =>
        `<li><button type="button" data-dc-action="overview-shared-rent" data-value="${period}"
          aria-label="查看${period}的明细，${number(count)} 条"><span>${period}</span><strong>${number(count)} 条</strong></button></li>`).join('')}</ul></details>`;
    const periodNote = daily ? '目前只有一个月有记录，按实际采集日展示。'
      : '按月展示，只标出有采集记录的月份。';
    return `${plot}<p class="dc-overview-chart-note">${periodNote}</p>${undated}${periods}`;
  }

  function rentalTrendChart(trend) {
    return panel('共享租金样本采集趋势', '按实际采集日期统计样本条数。',
      `<div data-dc-overview-trend${trend === undefined ? ' aria-busy="true"' : ''}>${rentalTrendContent(trend)}</div>`);
  }

  function updateTrend(container, trend) {
    const region = container.querySelector('[data-dc-overview-trend]');
    if (region) {
      region.innerHTML = rentalTrendContent(trend);
      region.removeAttribute('aria-busy');
    }
  }

  function render(result) {
    const {projectCount, fieldValueCount, fieldDefinitionCount, savedWebSourceCount,
      sharedRentalCount, rentalTrend, projectDistricts, categories, business} = result;
    if (![projectCount, fieldValueCount, fieldDefinitionCount, savedWebSourceCount, sharedRentalCount].every(count) ||
        !Array.isArray(projectDistricts) || !Array.isArray(categories) || !Array.isArray(business)) {
      throw new Error('总览数据返回异常，请重新读取。');
    }

    function card(label, total, unit, note, key) {
      return `<button type="button" class="dc-overview-card" data-dc-action="overview-${key}">
        <span class="dc-overview-label">${label}</span>
        <span class="dc-overview-value">${number(total)} <small>${unit}</small></span>
        <span class="dc-overview-card-note">${note}</span><span class="dc-overview-arrow" aria-hidden="true">›</span>
      </button>`;
    }

    function chart(title, rows, empty, key, note) {
      const peak = Math.max(1, ...rows.map(row => row.count));
      return panel(title, note,
        rows.length ? `<ul class="dc-overview-chart">${rows.map(row => `<li>
          <button type="button" data-dc-action="overview-${key}" data-value="${escape(row.key)}">
            <span>${escape(row.label)}</span>
            <span class="dc-overview-track" aria-hidden="true"><span style="width:${100 * row.count / peak}%"></span></span>
            <strong>${number(row.count)}</strong>
          </button>
        </li>`).join('')}</ul>` : `<p class="dc-overview-empty">${empty}</p>`);
    }

    const fieldRows = categories.map(row =>
      ({key:row.id, label:row.label, count:row.valueCount}));
    const ledger = fieldRows.find(row => row.key === 'project-register')?.count || 0;
    const districtRows = projectDistricts.filter(row => row.count > 0);
    const businessCards = business.map(group => {
      const years = group.periods.map(({year,count:total}) => ({label:year+' 年', total, key:year}));
      if (group.undatedCount > 0) years.push({label:'日期待补',total:group.undatedCount,key:'undated'});
      function yearButton(label,total,key) {
        return `<button type="button" data-dc-action="overview-business" data-value="${escape(JSON.stringify([group.id,key]))}">
          <span>${label}</span><strong>${number(total)} 条</strong></button>`;
      }
      return `<section class="dc-overview-business"><h5>${escape(group.label)}</h5>
        ${yearButton('全部',group.count,'')}
        ${years.length ? `<div class="dc-overview-periods">${years.map(({label,total,key}) =>
          yearButton(escape(label),total,key)).join('')}</div>` : ''}</section>`;
    });

    return `<div class="dc-overview">
      <div class="dc-overview-kpis" aria-label="数据库主要数量">
        ${card('可查看项目',projectCount,'个','打开项目台账','projects')}
        ${card('已存字段数据',fieldValueCount,'条','打开取值及出处','records')}
        ${card('字段目录',fieldDefinitionCount,'个','打开字段标准','catalog')}
        ${card('已存网页资料',savedWebSourceCount,'条','打开检索和引用记录','web')}
        ${card('共享竞品租金样本',sharedRentalCount,'条','打开可折算月单价的样本','shared-rent')}
      </div>
      <div class="dc-overview-visuals">
        ${inventoryChart(ledger, fieldValueCount - ledger, savedWebSourceCount, sharedRentalCount)}
        ${rentalTrendChart(rentalTrend)}
        ${catalogChart(categories)}
      </div>
      <div class="dc-overview-charts">
        ${chart('已存字段按业务分类',fieldValueCount ? fieldRows : [],'暂无已存字段数据','category','项目台账和可研取值分别计数。点分类看明细。')}
        ${chart('项目按行政区分布',districtRows,'暂无可查看项目','district','多区项目分别计入各区。')}
      </div>
      <section class="dc-overview-panel"><div class="dc-overview-panel-title">
        <h4>业务台账按年份查询</h4><p>按调查日、政策发布日期或统计年度归类。</p></div>
        <div class="dc-overview-business-grid">${businessCards.join('')}</div>
      </section>
      <p class="dc-overview-footnote">按当前账号的查看权限统计，已排除系统测试记录。一个字段在多个房源或项目有值时会计为多条。业务台账按笔统计，其中的字段也会计入已存字段数据。</p>
    </div>`;
  }

  root.DatabaseCenterOverview = Object.freeze({render,bindInteractions,updateTrend,readLegacyRentalTrend});
})(window);
