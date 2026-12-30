/*!
 * 사말 계산서 — engine.js
 * 결정론적 비용편익 계산 엔진 (LLM 없이 브라우저에서 100% 동작)
 *
 * 단위 규칙
 *  - 금액(총액·초기비용·연간비용): 만 원
 *  - 단가(유가·전력단가): 원/L, 원/kWh  → 계산 시 ÷10000 하여 만 원으로 환산
 *  - 할인율·감가율·상승률: %
 *  - 기간: 년
 *
 * 도구(공개 API) : calc_tco, calc_npv, calc_payback, calc_sensitivity, evaluate, validate_claims
 */
(function (root) {
  'use strict';
  const S = (root.Samal = root.Samal || {});

  const NEUTRAL_TONE_WON = 15; // |TCO 차이| ≤ 15만 원이면 '차이 미미(박빙)'

  function sum(arr) { return arr.reduce(function (s, x) { return s + x; }, 0); }
  function roundTo(x, d) { const p = Math.pow(10, d); return Math.round((x + (x >= 0 ? 1 : -1) * 1e-12) * p) / p; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function fmt(x, d) {
    if (d === undefined) d = 1;
    if (x === null || x === undefined || !isFinite(x)) return '—';
    return Number(x).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  S.fmt = fmt;

  /* ---------------------------------------------------------------
   * 모델 → 옵션별 현금흐름 배열
   * model = { years, A:{upfront, ops:[N], residual}, B:{...}, derived:{...} }
   * cf[t] = 그 해 순비용(만 원), t=0 초기투자, t=N 에는 잔존가치 차감
   * ------------------------------------------------------------- */
  function seriesOf(opt, years) {
    const s = [opt.upfront].concat(opt.ops.slice());
    s[years] = s[years] - opt.residual;
    return s;
  }

  /* ---------------- calc_tco() : 총소유비용 ----------------
   * TCO = 초기투자 + Σ(연간 운영비) − 잔존가치
   * tcoDiff = TCO_A − TCO_B  ( > 0 이면 B(전환·구매)가 유리 )
   */
  function calc_tco(model) {
    const N = model.years;
    const A = model.A, B = model.B;
    const tcoA = A.upfront + sum(A.ops) - A.residual;
    const tcoB = B.upfront + sum(B.ops) - B.residual;
    return {
      years: N,
      tcoA: roundTo(tcoA, 1), tcoB: roundTo(tcoB, 1),
      tcoDiff: roundTo(tcoA - tcoB, 1), tcoDiffAbs: roundTo(Math.abs(tcoA - tcoB), 1),
      upfrontA: roundTo(A.upfront, 1), upfrontB: roundTo(B.upfront, 1),
      upfrontDiff: roundTo(B.upfront - A.upfront, 1),
      opsTotalA: roundTo(sum(A.ops), 1), opsTotalB: roundTo(sum(B.ops), 1),
      opsSaving: roundTo(sum(A.ops) - sum(B.ops), 1),
      residualA: roundTo(A.residual, 1), residualB: roundTo(B.residual, 1),
      residualDiff: roundTo(B.residual - A.residual, 1),
      seriesA: seriesOf(A, N).map(function (x) { return roundTo(x, 1); }),
      seriesB: seriesOf(B, N).map(function (x) { return roundTo(x, 1); })
    };
  }

  /* ---------------- calc_npv() : 순현재가치·B/C ----------------
   * NPV = PV(비용_A) − PV(비용_B)  ( > 0 이면 B가 유리 )
   * PV(옵션) = 초기투자 + Σ_t 운영비_t/(1+r)^t − 잔존가치/(1+r)^N
   * BCR = PV(운영 절감 + 잔존가치 차이) / (초기 추가투자)   — 초기 추가투자가 양(+)일 때
   */
  function calc_npv(model, discountRatePct) {
    const N = model.years, r = (discountRatePct || 0) / 100;
    const A = model.A, B = model.B;
    let pvOpsA = 0, pvOpsB = 0, pvSavings = 0;
    for (let t = 1; t <= N; t++) {
      const d = Math.pow(1 + r, t);
      pvOpsA += A.ops[t - 1] / d;
      pvOpsB += B.ops[t - 1] / d;
      pvSavings += (A.ops[t - 1] - B.ops[t - 1]) / d;
    }
    const dN = Math.pow(1 + r, N);
    const pvResA = A.residual / dN, pvResB = B.residual / dN;
    const pvA = A.upfront + pvOpsA - pvResA;
    const pvB = B.upfront + pvOpsB - pvResB;
    const npv = pvA - pvB;
    const pvExtra = B.upfront - A.upfront;
    const pvBenefits = pvSavings + (pvResB - pvResA);
    let bcr = null;
    if (pvExtra > 0) bcr = pvBenefits / pvExtra;
    return {
      discountRate: discountRatePct,
      pvA: roundTo(pvA, 1), pvB: roundTo(pvB, 1),
      npv: roundTo(npv, 1), npvAbs: roundTo(Math.abs(npv), 1),
      pvSavings: roundTo(pvSavings, 1),
      pvExtra: roundTo(pvExtra, 1),
      pvBenefits: roundTo(pvBenefits, 1),
      bcr: bcr === null ? null : roundTo(bcr, 2),
      bcrImmediate: pvExtra <= 0
    };
  }

  /* ---------------- calc_payback() : 회수기간(손익분기) ----------------
   * 초기 추가투자(초기투자_B − 초기투자_A)를 운영비 절감으로 회수하는 데 걸리는 년 수.
   * 잔존가치는 회수 기간에 포함하지 않는다(보수적). 보유기간 내 미회수 시 마지막 해 절감액으로 추정.
   */
  function calc_payback(model) {
    const N = model.years, A = model.A, B = model.B;
    const extra = B.upfront - A.upfront;
    const cum = [roundTo(A.upfront - B.upfront, 1)]; // t=0 누적 순이익(−초기 추가투자)
    if (extra <= 0) {
      for (let t = 1; t <= N; t++) cum.push(roundTo(cum[t - 1] + (A.ops[t - 1] - B.ops[t - 1]), 1));
      return { paybackYears: 0, paybackMonths: 0, recovered: true, paybackEstimate: 0, extraUpfront: roundTo(extra, 1), cumulative: cum };
    }
    let c = -extra, pb = null, pbAt = null;
    for (let t = 1; t <= N; t++) {
      const sav = A.ops[t - 1] - B.ops[t - 1];
      if (pb === null && c + sav >= 0 && sav > 0) {
        pbAt = (t - 1) + (-c) / sav;
        pb = pbAt;
      }
      c += sav;
      cum.push(roundTo(c, 1));
    }
    let est = null;
    if (pb === null) {
      const lastSaving = A.ops[N - 1] - B.ops[N - 1];
      if (lastSaving > 0) est = N + (-c) / lastSaving;
    }
    return {
      paybackYears: pb === null ? null : roundTo(pb, 1),
      paybackMonths: pb === null ? null : roundTo(pb * 12, 1),
      recovered: pb !== null,
      paybackEstimate: est === null ? null : roundTo(est, 1),
      extraUpfront: roundTo(extra, 1),
      cumulative: cum
    };
  }

  /* ---------------- 판정 ----------------
   * 헤드라인 판정 = 보유기간 총소유비용(TCO)이 더 낮은 쪽.
   * NPV(할인 반영) 부호가 다르면 '박빙' 경고를 함께 표시한다.
   */
  function verdictOf(tco, npvR, template) {
    const diff = tco.tcoDiff; // >0 : B 유리
    const npv = npvR.npv;     // >0 : B 유리
    const opts = { A: template ? template.optionA.name : '유지', B: template ? template.optionB.name : '전환' };
    if (Math.abs(diff) <= NEUTRAL_TONE_WON) {
      return {
        code: 'even', tone: 'even', word: '박빙',
        title: '두 선택의 차이가 거의 없습니다',
        headline: '총비용 차이 ' + fmt(Math.abs(diff), 1) + '만 원 (오차 범위 ±15만 원)',
        sub: '가정이 조금만 달라져도 결론이 바뀔 수 있습니다. 감도 분석을 확인하세요.',
        consistent: (diff >= 0) === (npv >= 0)
      };
    }
    if (diff > 0) {
      return {
        code: 'buy', tone: 'buy', word: '사라',
        title: opts.B + ' 쪽이 ' + fmt(diff, 1) + '만 원 유리합니다',
        headline: tco.years + '년 총소유비용(TCO) 기준 ' + fmt(diff, 1) + '만 원 절감',
        sub: npv >= 0
          ? '할인율 ' + fmt(npvR.discountRate, 1) + '%를 반영한 NPV도 +' + fmt(npv, 1) + '만 원으로 같은 방향입니다.'
          : '단, 할인율 ' + fmt(npvR.discountRate, 1) + '%를 반영한 NPV는 −' + fmt(Math.abs(npv), 1) + '만 원으로 유지 쪽 우위 — 초기 지출 부담이 커 박빙입니다.',
        consistent: npv >= 0
      };
    }
    return {
      code: 'keep', tone: 'keep', word: '말라',
      title: opts.A + ' 쪽이 ' + fmt(Math.abs(diff), 1) + '만 원 유리합니다',
      headline: tco.years + '년 총소유비용(TCO) 기준 ' + fmt(Math.abs(diff), 1) + '만 원 절감',
      sub: npv < 0
        ? '할인율 ' + fmt(npvR.discountRate, 1) + '%를 반영한 NPV도 −' + fmt(Math.abs(npv), 1) + '만 원으로 같은 방향입니다.'
        : '단, 할인율 ' + fmt(npvR.discountRate, 1) + '%를 반영한 NPV는 +' + fmt(npv, 1) + '만 원으로 전환 쪽 우위 — 장기 절감이 크니 박빙입니다.',
      consistent: npv < 0
    };
  }

  /* 내부: 특정 가정값 하나를 바꿔 TCO 차이·NPV만 빠르게 계산 */
  function quickEval(template, a) {
    const model = template.model(a);
    const tcoA = model.A.upfront + sum(model.A.ops) - model.A.residual;
    const tcoB = model.B.upfront + sum(model.B.ops) - model.B.residual;
    const r = (a.discountRate || 0) / 100, N = model.years;
    let pvA = model.A.upfront, pvB = model.B.upfront, pvS = 0;
    for (let t = 1; t <= N; t++) {
      const d = Math.pow(1 + r, t);
      pvA += model.A.ops[t - 1] / d; pvB += model.B.ops[t - 1] / d;
      pvS += (model.A.ops[t - 1] - model.B.ops[t - 1]) / d;
    }
    pvA -= model.A.residual / Math.pow(1 + r, N);
    pvB -= model.B.residual / Math.pow(1 + r, N);
    return { tcoDiff: tcoA - tcoB, npv: pvA - pvB, tcoA: tcoA, tcoB: tcoB };
  }

  function findRoot(template, a, field) {
    const f = function (v) { const b = Object.assign({}, a); b[field.key] = v; return quickEval(template, b).tcoDiff; };
    const lo = field.min, hi = field.max;
    const samples = 120, xs = [], ys = [];
    for (let i = 0; i <= samples; i++) { const x = lo + (hi - lo) * i / samples; xs.push(x); ys.push(f(x)); }
    for (let i = 0; i < samples; i++) {
      if (ys[i] === 0) return xs[i];
      if ((ys[i] < 0 && ys[i + 1] > 0) || (ys[i] > 0 && ys[i + 1] < 0)) {
        let a0 = xs[i], b0 = xs[i + 1], fa = ys[i];
        for (let k = 0; k < 60; k++) {
          const m = (a0 + b0) / 2, fm = f(m);
          if ((fa < 0) === (fm < 0)) { a0 = m; fa = fm; } else { b0 = m; }
        }
        return (a0 + b0) / 2;
      }
    }
    return null;
  }

  /* ---------------- calc_sensitivity() : ±20% 감도 분석 + 손익분기 ----------------
   * 각 민감 가정을 −20% / +20% 바꿨을 때 TCO 차이(만 원)가 어떻게 움직이는지 계산.
   * breakEven = TCO 차이가 0이 되는 가정값(슬라이더 범위 내에 있을 때만).
   */
  function calc_sensitivity(template, a, base) {
    const pct = 0.2;
    const rows = [];
    template.fields.forEach(function (field) {
      if (!field.sens) return;
      const cur = a[field.key];
      const isStep = field.sensStep !== undefined;
      const loVal = isStep ? clamp(cur - field.sensStep, field.min, field.max) : clamp(cur * (1 - pct), field.min, field.max);
      const hiVal = isStep ? clamp(cur + field.sensStep, field.min, field.max) : clamp(cur * (1 + pct), field.min, field.max);
      const loR = quickEval(template, Object.assign({}, a, { [field.key]: loVal }));
      const hiR = quickEval(template, Object.assign({}, a, { [field.key]: hiVal }));
      const root = findRoot(template, a, field);
      const changePct = root === null ? null : (root - cur) / Math.abs(cur) * 100;
      rows.push({
        key: field.key, label: field.label, unit: field.unit, group: field.group,
        current: cur, min: field.min, max: field.max,
        lowVal: roundTo(loVal, field.decimals !== undefined ? field.decimals : 1),
        highVal: roundTo(hiVal, field.decimals !== undefined ? field.decimals : 1),
        tcoDiffLow: roundTo(loR.tcoDiff, 1), tcoDiffHigh: roundTo(hiR.tcoDiff, 1),
        npvLow: roundTo(loR.npv, 1), npvHigh: roundTo(hiR.npv, 1),
        swing: roundTo(Math.abs(hiR.tcoDiff - loR.tcoDiff), 1),
        breakEven: root === null ? null : roundTo(root, field.decimals !== undefined ? field.decimals : 1),
        changePct: changePct === null ? null : roundTo(changePct, 1),
        direction: root === null ? null : (root < cur ? 'below' : 'above'),
        flipsAt20: (function () {
          const baseSign = base.tcoDiff >= 0;
          const sPct = field.toneOnly ? null : null;
          const thr = NEUTRAL_TONE_WON;
          const toneOf = function (d) { return Math.abs(d) <= thr ? 'even' : (d > 0 ? 'buy' : 'keep'); };
          const t0 = toneOf(base.tcoDiff);
          return toneOf(loR.tcoDiff) !== t0 || toneOf(hiR.tcoDiff) !== t0;
        })()
      });
    });
    rows.sort(function (x, y) { return y.swing - x.swing; });
    const flips = rows.filter(function (r) { return r.breakEven !== null; })
      .sort(function (x, y) { return Math.abs(x.changePct) - Math.abs(y.changePct); });
    return {
      pct: 20,
      rows: rows,
      flip: flips.length ? flips[0] : null,
      flip20: rows.filter(function (r) { return r.flipsAt20; }),
      robust: rows.every(function (r) { return !r.flipsAt20; })
    };
  }

  /* ---------------- citations : 인용 검증 대상 숫자 사전 ----------------
   * AI 해설에 등장한 모든 수치를 이 사전과 1:1 대조한다.
   * unitFamily 로 단위까지 맞춰야 통과.
   */
  function buildCitations(template, a, res) {
    const c = [];
    const push = function (key, label, value, unit, family) {
      if (value === null || value === undefined || !isFinite(value)) return;
      c.push({ key: key, label: label, value: value, unit: unit, family: family });
    };
    // 입력 가정값
    template.fields.forEach(function (f) {
      push('input.' + f.key, '가정: ' + f.label, a[f.key], f.unit, fieldFamily(f));
    });
    if (res.derived) {
      Object.keys(res.derived).forEach(function (k) {
        const d = res.derived[k];
        if (d && typeof d.value === 'number') {
          push('derived.' + k, d.label, d.value, d.unit, d.family);
          if (d.family === 'wonMonth') push('derived.' + k + '.won', d.label, d.value, '원', 'won'); // "123,000원" 표기 호환
        }
      });
    }
    push('tco.A', 'calc_tco → TCO_A', res.tcoA, '만원', 'man');
    push('tco.B', 'calc_tco → TCO_B', res.tcoB, '만원', 'man');
    push('tco.diffAbs', 'calc_tco → |TCO_A−TCO_B|', res.tcoDiffAbs, '만원', 'man');
    push('tco.upfrontA', 'calc_tco → 초기투자_A', res.upfrontA, '만원', 'man');
    push('tco.upfrontB', 'calc_tco → 초기투자_B', res.upfrontB, '만원', 'man');
    push('tco.upfrontDiff', 'calc_tco → 초기 추가비용', Math.abs(res.upfrontDiff), '만원', 'man');
    push('tco.opsTotalA', 'calc_tco → 운영비합계_A', res.opsTotalA, '만원', 'man');
    push('tco.opsTotalB', 'calc_tco → 운영비합계_B', res.opsTotalB, '만원', 'man');
    push('tco.opsSaving', 'calc_tco → 운영비 절감', Math.abs(res.opsSaving), '만원', 'man');
    push('tco.residualA', 'calc_tco → 잔존가치_A', res.residualA, '만원', 'man');
    push('tco.residualB', 'calc_tco → 잔존가치_B', res.residualB, '만원', 'man');
    push('tco.residualDiff', 'calc_tco → 잔존가치 차이', Math.abs(res.residualDiff), '만원', 'man');
    push('npv.npvAbs', 'calc_npv → |NPV|', res.npvAbs, '만원', 'man');
    push('npv.pvA', 'calc_npv → PV_A', res.pvA, '만원', 'man');
    push('npv.pvB', 'calc_npv → PV_B', res.pvB, '만원', 'man');
    push('npv.pvSavings', 'calc_npv → 절감액 현재가치', Math.abs(res.pvSavings), '만원', 'man');
    push('npv.pvExtra', 'calc_npv → 추가투자 현재가치', res.pvExtra, '만원', 'man');
    push('npv.pvBenefits', 'calc_npv → 편익 현재가치', res.pvBenefits, '만원', 'man');
    if (res.bcr !== null) push('npv.bcr', 'calc_npv → B/C 비율', res.bcr, '배', 'ratio');
    push('payback.years', 'calc_payback → 회수기간', res.paybackYears, '년', 'year');
    push('payback.months', 'calc_payback → 회수기간(개월)', res.paybackMonths, '개월', 'month');
    push('payback.estimate', 'calc_payback → 추정 회수기간', res.paybackEstimate, '년', 'year');
    push('common.years', '보유·비교 기간', a.years || (template.yearsKey ? a[template.yearsKey] : null), '년', 'year');
    push('common.discountRate', '할인율', a.discountRate, '%', 'pct');
    push('sens.pct', 'calc_sensitivity → 변동폭', 20, '%', 'pct');
    // 감도 분석
    (res.sensitivity ? res.sensitivity.rows : []).forEach(function (r) {
      const fam = fieldFamilyByUnit(r.unit);
      push('sens.' + r.key + '.breakEven', 'calc_sensitivity → ' + r.label + ' 손익분기', r.breakEven, r.unit, fam);
      push('sens.' + r.key + '.changePct', 'calc_sensitivity → ' + r.label + ' 필요 변화율', r.changePct === null ? null : Math.abs(r.changePct), '%', 'pct');
      push('sens.' + r.key + '.lowVal', 'calc_sensitivity → ' + r.label + ' −20%', r.lowVal, r.unit, fam);
      push('sens.' + r.key + '.highVal', 'calc_sensitivity → ' + r.label + ' +20%', r.highVal, r.unit, fam);
      push('sens.' + r.key + '.lowDiff', 'calc_sensitivity → ' + r.label + ' −20% TCO 차이', Math.abs(r.tcoDiffLow), '만원', 'man');
      push('sens.' + r.key + '.highDiff', 'calc_sensitivity → ' + r.label + ' +20% TCO 차이', Math.abs(r.tcoDiffHigh), '만원', 'man');
      push('sens.' + r.key + '.swing', 'calc_sensitivity → ' + r.label + ' 변동폭', r.swing, '만원', 'man');
    });
    return c;
  }

  function fieldFamily(f) {
    const u = f.unit || '';
    if (u === '만원') return 'man';
    if (u === '%') return 'pct';
    if (u === '년') return 'year';
    if (u === '개월') return 'month';
    if (u.indexOf('km/L') >= 0) return 'kmpl';
    if (u.indexOf('km/kWh') >= 0) return 'kmkwh';
    if (u.indexOf('원/kWh') >= 0) return 'wonKwh';
    if (u.indexOf('원/L') >= 0) return 'wonL';
    if (u.indexOf('원/월') >= 0) return 'wonMonth';
    if (u.indexOf('km') >= 0) return 'km';
    if (u.indexOf('kWh') >= 0) return 'kwh';
    if (u.indexOf('회선') >= 0) return 'lines';
    return 'num';
  }
  function fieldFamilyByUnit(u) { return fieldFamily({ unit: u }); }

  /* ---------------- validate_claims() : 수치 인용 1:1 대조 ---------------- */
  const UNIT_PATTERNS = [
    ['만원', /^\s*만\s*원/], ['원/kWh', /^\s*원\s*\/\s*kWh/], ['원/L', /^\s*원\s*\/\s*L/], ['원/월', /^\s*원\s*\/\s*월/],
    ['km/kWh', /^\s*km\s*\/\s*kWh/i], ['km/L', /^\s*km\s*\/\s*L/i],
    ['kWh', /^\s*kWh/i], ['km', /^\s*km/i], ['%', /^\s*%/], ['년', /^\s*년/], ['개월', /^\s*개월/],
    ['회선', /^\s*회선/], ['배', /^\s*배/], ['원', /^\s*원/]
  ];
  const UNIT_TO_FAMILY = { '만원': 'man', '원/kWh': 'wonKwh', '원/L': 'wonL', '원/월': 'wonMonth', 'km/kWh': 'kmkwh', 'km/L': 'kmpl', 'kWh': 'kwh', 'km': 'km', '%': 'pct', '년': 'year', '개월': 'month', '회선': 'lines', '배': 'ratio', '원': 'won' };

  function validate_claims(text, citations) {
    const claims = [];
    const re = /-?\d[\d,]*(?:\.\d+)?/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const raw = m[0];
      const after = text.slice(re.lastIndex);
      let unit = null, unitLen = 0;
      for (let i = 0; i < UNIT_PATTERNS.length; i++) {
        const um = after.match(UNIT_PATTERNS[i][1]);
        if (um) { unit = UNIT_PATTERNS[i][0]; unitLen = um[0].length; break; }
      }
      const value = parseFloat(raw.replace(/,/g, ''));
      if (!isFinite(value)) continue;
      // 단위 없는 작은 정수(1~10)는 서술형 수사·목록 번호로 보고 검증 대상에서 제외
      if (!unit && Number.isInteger(value) && Math.abs(value) <= 10) continue;
      const family = unit ? UNIT_TO_FAMILY[unit] : null;
      let matched = null;
      if (family) {
        for (let i = 0; i < citations.length; i++) {
          const c = citations[i];
          if (c.family !== family) continue;
          let cv = c.value;
          let tv = value;
          if (family === 'man' && unit === '원') { tv = value / 10000; }      // 원 → 만원 환산
          if (family === 'won' && unit === '만원') { cv = c.value; }
          const tol = Math.max(0.05, Math.abs(cv) * 0.006) + 1e-9;
          if (Math.abs(cv - tv) <= tol) { matched = c; break; }
        }
      }
      claims.push({
        raw: raw, unit: unit, unitText: unit ? after.slice(0, unitLen) : '', value: value,
        start: m.index, end: m.index + raw.length + unitLen,
        verified: !!matched, source: matched ? matched.key : null, sourceLabel: matched ? matched.label : null
      });
      re.lastIndex = m.index + raw.length; // 단위는 다음 검색에서 무시되도록 숫자 끝에서 재개
    }
    const total = claims.length;
    const verified = claims.filter(function (c) { return c.verified; }).length;
    return { claims: claims, total: total, verified: verified, unverified: total - verified, rate: total ? verified / total : 1 };
  }

  /* ---------------- evaluate() : 전체 파이프라인 ---------------- */
  function evaluate(template, a) {
    const model = template.model(a);
    const tco = calc_tco(model);
    const npvR = calc_npv(model, a.discountRate);
    const pb = calc_payback(model);
    const verdict = verdictOf(tco, npvR, template);
    const res = Object.assign({}, tco, npvR, pb, { verdict: verdict, derived: model.derived || {}, assumptions: a });
    res.sensitivity = calc_sensitivity(template, a, res);
    res.citations = buildCitations(template, a, res);
    return res;
  }

  S.engine = {
    NEUTRAL_TONE_WON: NEUTRAL_TONE_WON,
    fmt: fmt,
    calc_tco: calc_tco,
    calc_npv: calc_npv,
    calc_payback: calc_payback,
    calc_sensitivity: calc_sensitivity,
    validate_claims: validate_claims,
    evaluate: evaluate,
    quickEval: quickEval,
    sum: sum, roundTo: roundTo, clamp: clamp,
    _seriesOf: seriesOf
  };
})(typeof window !== 'undefined' ? window : globalThis);
