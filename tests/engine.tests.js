/*!
 * 사말 계산서 — 계산 엔진 검증 테스트 (브라우저에서 test.html 로 실행)
 * 각 테스트는 손계산·수식·경계값으로 결정론적 엔진을 검증한다.
 */
(function (root) {
  'use strict';
  const S = root.Samal, E = S.engine, T = S.templates;
  const cases = [];
  function test(name, fn) { cases.push({ name: name, fn: fn }); }
  function approx(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 0.15 : tol); }
  function evalTpl(id, overrides, variant) {
    const tpl = T.byId[id];
    const a = Object.assign(T.defaults(tpl, variant), overrides || {});
    return { tpl: tpl, a: a, res: E.evaluate(tpl, a) };
  }
  function explainText(tpl, res, a) {
    const ex = tpl.explain(res, a);
    return [ex.summary].concat(ex.bullets, [ex.caveat, ex.flip]).concat(ex.checks).join(' ');
  }

  test('① calc_tco: 전기차 기본 시나리오 손계산 일치 (TCO_A 2,552.9 / TCO_B 2,977.6)', function () {
    const r = evalTpl('ev').res;
    const ok = approx(r.tcoA, 2552.9, 0.2) && approx(r.tcoB, 2977.6, 0.2) && approx(r.tcoDiff, -424.7, 0.2);
    return { pass: ok, detail: 'tcoA=' + r.tcoA + ', tcoB=' + r.tcoB + ', diff=' + r.tcoDiff };
  });

  test('② calc_tco: 직접 계산식과 일치 (초기 + Σ운영 − 잔존)', function () {
    const { a, res, tpl } = evalTpl('ev');
    const opsA = []; let m = a.oldMaint, f = a.dailyKm * 365 / a.oldKmpl * a.fuelPrice / 10000;
    for (let t = 0; t < a.years; t++) { opsA.push(f + m + a.oldIns); m = m * (1 + a.maintGrowth / 100); }
    const tcoA = a.oldValue + opsA.reduce(function (s, x) { return s + x; }, 0) - a.oldValue * Math.pow(1 - a.oldDep / 100, a.years);
    return { pass: approx(tcoA, res.tcoA, 0.05), detail: '손계산 ' + tcoA.toFixed(2) + ' vs 엔진 ' + res.tcoA };
  });

  test('③ calc_npv: 할인율 0%면 NPV = TCO 차이', function () {
    const r = evalTpl('ev', { discountRate: 0 }).res;
    return { pass: approx(r.npv, r.tcoDiff, 0.2), detail: 'npv=' + r.npv + ', tcoDiff=' + r.tcoDiff };
  });

  test('④ calc_npv: 할인계수 직접 합산과 일치', function () {
    const { a, res } = evalTpl('ev');
    const r = a.discountRate / 100;
    let pvA = res.seriesA[0], pvB = res.seriesB[0];
    for (let t = 1; t < res.seriesA.length; t++) { pvA += res.seriesA[t] / Math.pow(1 + r, t); pvB += res.seriesB[t] / Math.pow(1 + r, t); }
    const ok = approx(pvA - pvB, res.npv, 0.2) && approx(pvA, res.pvA, 0.2);
    return { pass: ok, detail: '직접 ' + (pvA - pvB).toFixed(1) + ' vs 엔진 ' + res.npv };
  });

  test('⑤ calc_payback: 에어컨 기본 시나리오 회수기간 5.5년', function () {
    const r = evalTpl('appliance', null, 'ac').res;
    return { pass: approx(r.paybackYears, 5.5, 0.15) && r.recovered === true, detail: 'payback=' + r.paybackYears + '년' };
  });

  test('⑥ calc_payback: 전기차는 5년 내 미회수, 추정 회수기간 > 보유기간', function () {
    const r = evalTpl('ev').res;
    return { pass: r.paybackYears === null && r.recovered === false && r.paybackEstimate > 10, detail: 'estimate=' + r.paybackEstimate + '년' };
  });

  test('⑦ calc_sensitivity: 손익분기값을 대입하면 TCO 차이 ≈ 0', function () {
    const { tpl, a, res } = evalTpl('ev');
    const row = res.sensitivity.rows.find(function (x) { return x.key === 'evPrice'; });
    const b = Object.assign({}, a); b.evPrice = row.breakEven;
    const d = E.quickEval(tpl, b).tcoDiff;
    return { pass: row.breakEven !== null && Math.abs(d) < 0.6, detail: 'breakEven=' + row.breakEven + '만 원 → tcoDiff=' + d.toFixed(2) };
  });

  test('⑧ calc_sensitivity: 변동폭 내림차순 정렬, flip은 가장 작은 변화율', function () {
    const { res } = evalTpl('ev');
    const rows = res.sensitivity.rows;
    let sorted = true; for (let i = 1; i < rows.length; i++) if (rows[i - 1].swing < rows[i].swing) sorted = false;
    const roots = rows.filter(function (r) { return r.breakEven !== null; });
    const best = roots.slice().sort(function (x, y) { return Math.abs(x.changePct) - Math.abs(y.changePct); })[0];
    return { pass: sorted && res.sensitivity.flip && res.sensitivity.flip.key === best.key && res.sensitivity.flip.key === 'evPrice', detail: 'flip=' + (res.sensitivity.flip && res.sensitivity.flip.key) + ', 변화율=' + (res.sensitivity.flip && res.sensitivity.flip.changePct) + '%' };
  });

  test('⑨ 판정 3상태: 전기차=말라 · 에어컨=사라 · 건조기=말라 · 냉장고=박빙 · 통신=사라', function () {
    const codes = [evalTpl('ev').res.verdict.code, evalTpl('appliance', null, 'ac').res.verdict.code, evalTpl('appliance', null, 'dryer').res.verdict.code, evalTpl('appliance', null, 'fridge').res.verdict.code, evalTpl('telecom').res.verdict.code];
    return { pass: codes.join(',') === 'keep,buy,keep,even,buy', detail: codes.join(', ') };
  });

  test('⑩ 인용 검증: 5개 기본 시나리오 데모 해설 검증률 100%', function () {
    const list = [evalTpl('ev'), evalTpl('appliance', null, 'ac'), evalTpl('appliance', null, 'dryer'), evalTpl('appliance', null, 'fridge'), evalTpl('telecom')];
    let total = 0, bad = 0, details = [];
    list.forEach(function (x) {
      const txt = explainText(x.tpl, x.res, x.a);
      const v = E.validate_claims(txt, x.res.citations);
      total += v.total; bad += v.unverified;
      if (v.unverified) details.push(x.tpl.id + ':' + v.claims.filter(function (c) { return !c.verified; }).map(function (c) { return c.raw + (c.unit || ''); }).join('|'));
    });
    return { pass: bad === 0 && total > 40, detail: '검증 ' + (total - bad) + '/' + total + (details.length ? ' · 실패: ' + details.join(' ; ') : '') };
  });

  test('⑪ 인용 검증: 사전에 없는 숫자는 환각으로 걸러낸다', function () {
    const { res } = evalTpl('ev');
    const v = E.validate_claims('전기차가 9,999만 원 유리합니다.', res.citations);
    return { pass: v.unverified === 1 && v.verified === 0, detail: 'unverified=' + v.unverified };
  });

  test('⑫ 결정론성: 같은 입력을 두 번 계산하면 같은 결과', function () {
    const a = evalTpl('telecom').res, b = evalTpl('telecom').res;
    const strip = function (r) { return JSON.stringify({ t: r.tcoDiff, n: r.npv, p: r.paybackYears, s: r.sensitivity.rows.map(function (x) { return [x.key, x.swing, x.breakEven]; }) }); };
    return { pass: strip(a) === strip(b), detail: '동일' };
  });

  test('⑬ 경계값: 보조금 0·할인율 0·회선 1에서도 유한한 결과', function () {
    const r1 = evalTpl('ev', { evSubsidy: 0, discountRate: 0 }).res;
    const r2 = evalTpl('telecom', { lines: 1 }).res;
    const finite = [r1.tcoDiff, r1.npv, r2.tcoDiff, r2.npv].every(function (x) { return isFinite(x); });
    return { pass: finite && r2.tcoDiff < 0 && r2.verdict.code === 'keep', detail: '회선 1개 diff=' + r2.tcoDiff + ', verdict=' + r2.verdict.code };
  });

  test('⑭ 통신: 프로모션 반영 — 1년차 운영비 < 2년차 운영비 (할인 종료)', function () {
    const r = evalTpl('telecom', { promoMonths: 6, promoDiscount: 5000 }).res;
    const s = r.seriesB;
    return { pass: s[1] < s[2], detail: '1년차 ' + s[1] + ' vs 2년차 ' + s[2] };
  });

  root.runSamalTests = function () {
    return cases.map(function (c) {
      try { const r = c.fn(); return { name: c.name, pass: r.pass !== false, detail: r.detail || '' }; }
      catch (e) { return { name: c.name, pass: false, detail: String(e && e.message ? e.message : e) }; }
    });
  };
  root.SAMAL_TESTS = cases.map(function (c) { return c.name; });
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      const results = root.runSamalTests();
      const box = document.getElementById('results');
      if (box) {
        results.forEach(function (r) {
          const div = document.createElement('div');
          div.className = 'test ' + (r.pass ? 'pass' : 'fail');
          div.textContent = (r.pass ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail;
          box.appendChild(div);
        });
        const sum = document.getElementById('summary');
        const ok = results.filter(function (r) { return r.pass; }).length;
        if (sum) sum.textContent = ok + ' / ' + results.length + ' 통과';
      }
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
