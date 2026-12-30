/*!
 * 사말 계산서 — ui.js
 * 화면 전환 · 가정 카드 · 판정/TCO/감도/AI해설/트레이스/JSON 렌더링 · 설정 모달
 */
(function (root) {
  'use strict';
  const S = root.Samal, E = S.engine, T = S.templates, P = S.providers, A = S.agent;
  const fmt = E.fmt;
  const $ = function (sel) { return document.querySelector(sel); };
  const $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  const esc = A.escapeHtml;

  const UNIT_SHORT = { '만원': '만원', '%': '%', '년': '년', 'km/일': 'km', 'km/L': 'km/L', 'km/kWh': 'km/kWh', '원/L': '원/L', '원/kWh': '원/kWh', 'kWh': 'kWh', '회선': '회선', '원/월': '원', '개월': '개월' };
  const UNIT_DEC = { '%': 1, 'km/일': 1, 'km/L': 1, 'km/kWh': 1, '만원': 0, 'kWh': 0, '원/L': 0, '원/kWh': 0, '원/월': 0, '회선': 0, '년': 0, '개월': 0 };
  function fval(x, unit) { return fmt(x, UNIT_DEC[unit] === undefined ? 1 : UNIT_DEC[unit]); }
  function ftrim(x) { return String(Math.round(x * 100) / 100); }
  function ushort(unit) { return UNIT_SHORT[unit] || unit || ''; }

  const state = {
    screen: 'home',
    templateId: 'ev', variantId: null,
    a: {}, sources: {},
    sentence: '', intent: null,
    answers: {},
    result: null, run: null,
    trace: [], traceRendered: 0,
    settings: P.loadSettings(),
    jsonTab: 'assump',
    running: false, stale: false,
    showAllAssumptions: false
  };

  function tpl() { return T.byId[state.templateId]; }
  function variantId() { return state.variantId; }

  /* ============================================================
   * 초기화
   * ============================================================ */
  function init() {
    resetForTemplate('ev', null);
    renderTopbar();
    renderHome();
    bindEvents();
    A.applyHints; // noop reference
    setScreen('home');
    updateModePill();
  }

  function resetForTemplate(id, vId) {
    const t = T.byId[id];
    state.templateId = id;
    state.variantId = t.variants ? (vId && t.variants.some(function (v) { return v.id === vId; }) ? vId : t.variants[0].id) : null;
    state.a = T.defaults(t, state.variantId);
    state.sources = {};
    t.fields.forEach(function (f) { state.sources[f.key] = '기준값'; });
    state.answers = {};
    state.stale = false;
    document.body.setAttribute('data-tpl', id);
  }

  /* ============================================================
   * 상단 바 · 홈
   * ============================================================ */
  function renderTopbar() {
    const nav = $('#tplTabs');
    nav.innerHTML = T.list.map(function (t) {
      return '<button class="tpl-tab" data-tpl="' + t.id + '"><span class="t-ic">' + t.icon + '</span>' + t.short + '</button>';
    }).join('');
    nav.addEventListener('click', function (e) {
      const b = e.target.closest('.tpl-tab'); if (!b || state.running) return;
      const id = b.dataset.tpl;
      if (state.screen === 'workspace') { switchTemplateInline(id); }
      else { startInterview(id, ''); }
    });
  }
  function updateTopbarTabs() {
    $$('#tplTabs .tpl-tab').forEach(function (b) { b.classList.toggle('on', b.dataset.tpl === state.templateId); });
  }
  function updateModePill() {
    const pill = $('#modePill'); const text = $('#modePillText');
    const live = state.settings.mode !== 'demo';
    pill.classList.toggle('live', live);
    pill.classList.toggle('demo', !live);
    text.textContent = live ? P.activeProviderLabel(state.settings) : '데모 모드 · 내장 규칙';
  }

  function renderHome() {
    const cards = T.list.map(function (t) {
      return '<button class="tpl-card" data-tpl="' + t.id + '" style="--tc:' + t.accent + ';--tc-soft:' + t.accentSoft + '">' +
        '<span class="tc-ic">' + t.icon + '</span>' +
        '<span class="tc-body"><b>' + t.name + '</b><small>' + t.tagline + '</small></span>' +
        '<span class="tc-go">시작 →</span></button>';
    }).join('');
    $('#tplCards').innerHTML = cards;
    $('#exampleChips').innerHTML = T.list.map(function (t) {
      return '<button class="chip" data-tpl="' + t.id + '">' + t.icon + ' ' + t.short + ' 고민 예시</button>';
    }).join('');
  }

  /* ============================================================
   * 화면 전환
   * ============================================================ */
  function setScreen(name) {
    state.screen = name;
    ['home', 'interview', 'workspace'].forEach(function (s) { $('#screen' + s[0].toUpperCase() + s.slice(1)).classList.toggle('hidden', s !== name); });
    updateTopbarTabs();
    window.scrollTo(0, 0);
  }

  /* ============================================================
   * 인터뷰
   * ============================================================ */
  function startInterview(templateId, sentence) {
    const t = T.byId[templateId];
    const intent = A.parseIntent(sentence || '');
    const vId = (templateId === 'appliance' && intent.templateId === 'appliance') ? intent.variantId : null;
    resetForTemplate(templateId, vId);
    if (sentence) {
      intent.templateId = templateId;
      A.applyHints(t, state.a, intent.hints, state.sources);
    }
    state.sentence = sentence || '';
    state.intent = intent;
    renderInterview();
    setScreen('interview');
  }

  function renderInterview() {
    const t = tpl();
    $('#ivTplBadge').textContent = t.icon + ' ' + t.name + (t.variants ? ' · ' + t.variants.find(function (v) { return v.id === state.variantId; }).label : '');
    $('#ivQuote').textContent = state.sentence ? '“' + state.sentence + '”' : '입력한 문장 없이 ' + t.short + ' 템플릿의 기본 가정으로 시작합니다.';
    const qs = t.getQuestions(state.variantId);
    $('#ivQuestions').innerHTML = qs.map(function (q, qi) {
      const opts = q.options.map(function (o, oi) {
        const curVal = q.field ? state.a[q.field] : null;
        const isDefault = (q.field && o.value === curVal);
        const on = state.answers[q.id] !== undefined && state.answers[q.id] === (o.value !== undefined ? o.value : o.label);
        return '<button class="q-opt' + (on ? ' on' : '') + '" data-q="' + qi + '" data-o="' + oi + '">' +
          '<span class="q-left"><span class="radio"></span><b>' + o.label + '</b></span>' +
          '<span class="q-right">' + (o.sub ? '<small>' + o.sub + '</small>' : '') + '</span></button>';
      }).join('');
      const custom = q.custom ? '<div class="q-custom">직접 입력 <input type="number" id="custom-' + q.id + '" min="' + (T.field(t, q.field).min) + '" max="' + (T.field(t, q.field).max) + '" step="1" value="' + state.a[q.field] + '"> km</div>' : '';
      return '<div class="q-card' + (state.answers[q.id] !== undefined ? ' answered' : '') + '" data-q="' + qi + '">' +
        '<span class="q-num">Q' + (qi + 1) + '</span><h3>' + q.text + '</h3><p class="q-sub">' + (q.sub || '') + '</p>' +
        '<div class="q-options">' + opts + '</div>' + custom +
        '<p class="q-default-note">' + (q.field ? '현재 기본값: ' + ftrim(state.a[q.field]) + ushort(T.field(t, q.field).unit) : '선택하지 않으면 기준값을 씁니다.') + '</p></div>';
    }).join('');
    updateInterviewProgress();
  }

  function updateInterviewProgress() {
    const t = tpl();
    const qs = t.getQuestions(state.variantId);
    const n = qs.filter(function (q) { return state.answers[q.id] !== undefined; }).length;
    $('#ivProgress').textContent = n + ' / 3 답변' + (n === 0 ? ' · 기본값으로 바로 계산해도 됩니다' : '');
  }

  function onInterviewClick(e) {
    const b = e.target.closest('.q-opt'); if (!b) return;
    const t = tpl(); const qs = t.getQuestions(state.variantId);
    const q = qs[+b.dataset.q], o = q.options[+b.dataset.o];
    if (q.setFields || q.setField) {
      Object.keys(o.set).forEach(function (k) { state.a[k] = o.set[k]; state.sources[k] = '사용자 입력'; });
      state.answers[q.id] = o.label;
    } else if (q.field) {
      state.a[q.field] = o.value; state.sources[q.field] = '사용자 입력';
      state.answers[q.id] = o.value;
    }
    renderInterview();
  }

  function onInterviewInput(e) {
    const t = tpl(); const qs = t.getQuestions(state.variantId);
    const q2 = qs[1];
    if (e.target.id === 'custom-' + q2.id) {
      const v = parseFloat(e.target.value);
      if (isFinite(v)) {
        const f = T.field(t, q2.field);
        state.a[q2.field] = E.clamp(v, f.min, f.max); state.sources[q2.field] = '사용자 입력';
        state.answers[q2.id] = state.a[q2.field];
        updateInterviewProgress();
        $$('#ivQuestions .q-card')[1].classList.add('answered');
      }
    }
  }

  /* ============================================================
   * 워크스페이스 실행
   * ============================================================ */
  async function runFromInterview() {
    if (state.running) return;
    await enterWorkspace(true);
  }

  async function enterWorkspace(animated) {
    state.running = true; state.trace = []; state.traceRendered = 0;
    $('#traceList').innerHTML = '';
    setScreen('workspace');
    renderWorkspaceHeader();
    const banner = $('#runBanner');
    banner.classList.toggle('hidden', !animated);
    $('#wsGrid').style.opacity = animated ? '.45' : '1';
    renderAssumptions(); // interactive shell right away
    try {
      const run = await A.runAgent({
        template: tpl(), assumptions: state.a, sources: state.sources, sentence: state.sentence,
        settings: state.settings, stepDelayMs: animated ? 360 : 0,
        onTrace: function (trace) { state.trace = trace; appendTrace(trace); renderJSON(); }
      });
      state.run = run; state.result = run.result; state.stale = false;
      state.trace = run.trace;
      renderAll();
      if (run.notice) showToast(run.notice, 4200);
    } catch (err) {
      console.error(err); showToast('실행 중 오류: ' + err.message, 4000);
    } finally {
      state.running = false;
      banner.classList.add('hidden');
      $('#wsGrid').style.opacity = '1';
    }
  }

  async function switchTemplateInline(id) {
    if (state.running) return;
    resetForTemplate(id, null);
    state.sentence = '';
    await enterWorkspace(false);
  }

  function renderWorkspaceHeader() {
    const t = tpl();
    const vi = t.variants ? ' · ' + t.variants.find(function (v) { return v.id === state.variantId; }).label : '';
    $('#wsTplPill').textContent = t.icon + ' ' + t.name + vi;
    $('#wsQuote').textContent = state.sentence || t.tagline;
  }

  /* ============================================================
   * 렌더: 전체
   * ============================================================ */
  function renderAll() {
    renderWorkspaceHeader();
    renderAssumptions();
    renderVerdict();
    renderTCO();
    renderChart();
    renderSensitivity();
    renderAI();
    renderTraceFull();
    renderJSON();
  }

  /* ---------- 가정 카드 ---------- */
  function sourceBadge(key) {
    const src = state.sources[key] || '기준값';
    const user = src === '사용자 입력';
    return '<span class="src ' + (user ? 'user' : 'base') + '">' + (user ? '사용자 입력' : '기준값') + '</span>';
  }
  function assumptionRow(f) {
    const v = state.a[f.key];
    const user = state.sources[f.key] === '사용자 입력';
    const stepAttr = ' step="' + f.step + '"';
    const numInput = '<input type="number" data-key="' + f.key + '" min="' + f.min + '" max="' + f.max + '"' + stepAttr + ' value="' + v + '">';
    const rangeInput = f.sens ? '<input type="range" data-key="' + f.key + '" min="' + f.min + '" max="' + f.max + '" step="' + (f.sensStep !== undefined ? f.step : f.step) + '" value="' + v + '">' : '';
    return '<div class="as-row' + (user ? ' changed' : '') + '" data-row="' + f.key + '">' +
      '<div class="as-top"><label for="num-' + f.key + '">' + f.label + '</label>' + sourceBadge(f.key) + '</div>' +
      '<div class="as-ctl">' + rangeInput + '<div class="as-num">' + numInput + '<span>' + ushort(f.unit) + '</span></div></div>' +
      (f.sens ? '' : '<span class="as-note">' + (f.note || '') + '</span>') + '</div>';
  }
  function renderAssumptions() {
    const t = tpl();
    const vt = $('#variantTabs');
    if (t.variants) {
      vt.classList.remove('hidden');
      vt.innerHTML = t.variants.map(function (v) {
        return '<button class="variant-tab' + (v.id === state.variantId ? ' on' : '') + '" data-variant="' + v.id + '">' + v.icon + ' ' + v.label + '</button>';
      }).join('');
    } else { vt.classList.add('hidden'); vt.innerHTML = ''; }
    const sens = t.fields.filter(function (f) { return f.sens; });
    const rest = t.fields.filter(function (f) { return !f.sens; });
    $('#assumptionList').innerHTML = sens.map(assumptionRow).join('');
    $('#assumptionRest').innerHTML = rest.map(assumptionRow).join('');
    $('#assumpCount').textContent = t.fields.length + '개';
    $('#assumpMoreCount').textContent = '(' + rest.length + '개)';
    $('#assumptionList').dataset.owner = 'main';
    $('#assumptionRest').dataset.owner = 'rest';
  }

  function onAssumptionInput(e) {
    const inp = e.target.closest('input[data-key]'); if (!inp) return;
    const key = inp.dataset.key; const t = tpl(); const f = T.field(t, key);
    let v = parseFloat(inp.value);
    if (!isFinite(v)) return;
    v = E.clamp(v, f.min, f.max);
    state.a[key] = v; state.sources[key] = '사용자 입력';
    // 짝 입력·배지·행 스타일 동기화
    const row = inp.closest('.as-row');
    if (row) { row.classList.add('changed'); const badge = row.querySelector('.src'); if (badge) { badge.className = 'src user'; badge.textContent = '사용자 입력'; } }
    $$('input[data-key="' + key + '"]').forEach(function (x) { if (x !== inp) x.value = v; });
    state.recalcQueued = state.recalcQueued || false;
    if (state.recalcQueued) return;
    state.recalcQueued = true;
    requestAnimationFrame(async function () { state.recalcQueued = false; await recalc(); });
  }

  async function recalc() {
    const t = tpl();
    const res = E.evaluate(t, state.a);
    res.assumptionJSON = A.buildAssumptionJSON(t, state.a, state.sources);
    state.result = res;
    renderVerdict(); renderTCO(); renderChart(); renderSensitivity(); renderJSON();

    const live = state.settings.mode !== 'demo';
    if (!live) {
      const run = await A.runAgent({ template: t, assumptions: state.a, sources: state.sources, sentence: state.sentence, settings: state.settings, stepDelayMs: 0 });
      state.run = run; state.result = run.result; state.stale = false; state.trace = run.trace;
      renderAI(); renderTraceFull(); renderJSON();
    } else if (state.run) {
      // 실 LLM 모드: 이전 해설을 유지하되 새 계산 결과와 다시 대조
      const prevBlocks = state.run.validation.blocks.map(function (b) { return { kind: b.kind, text: b.text }; });
      const validation = validateBlocksExported(prevBlocks, res.citations);
      state.run = Object.assign({}, state.run, { result: res, validation: validation });
      state.stale = true;
      state.trace = buildQuickTrace(t, state.a, res, true);
      renderAI(); renderTraceFull();
    }
  }
  function validateBlocksExported(blocks, citations) { return A.validateBlocks(blocks, citations); }

  function buildQuickTrace(t, a, res, llmStale) {
    const items = [];
    items.push({ name: 'structure_assumptions', kind: 'parse', title: '가정 JSON 구조화', detail: '가정 수정 후 재구성 · ' + t.fields.length + '개', meta: 'build_assumption_json()' });
    items.push({ name: 'calc_tco', kind: 'tool', title: 'calc_tco( ) — 총소유비용', detail: 'A ' + fmt(res.tcoA) + '만 원 · B ' + fmt(res.tcoB) + '만 원 · 차이 ' + (res.tcoDiff > 0 ? '+' : '−') + fmt(res.tcoDiffAbs) + '만 원', meta: 'calc_tco({…})' });
    items.push({ name: 'calc_npv', kind: 'tool', title: 'calc_npv( ) — 순현재가치 · B/C', detail: 'NPV ' + (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만 원 (할인율 ' + fmt(a.discountRate, 1) + '%) · B/C ' + (res.bcr === null ? '—' : fmt(res.bcr, 2)), meta: 'calc_npv(cashflows, r=' + fmt(a.discountRate, 1) + '%)' });
    items.push({ name: 'calc_payback', kind: 'tool', title: 'calc_payback( ) — 회수기간', detail: res.paybackYears !== null ? '회수기간 ' + fmt(res.paybackYears, 1) + '년' : '보유기간 내 미회수' + (res.paybackEstimate !== null ? ' · 추정 ' + fmt(res.paybackEstimate, 1) + '년' : ''), meta: 'calc_payback(cashflows)' });
    const f = res.sensitivity.flip;
    items.push({ name: 'calc_sensitivity', kind: 'tool', title: 'calc_sensitivity( ) — ±20% 감도·손익분기', detail: '민감 가정 ' + res.sensitivity.rows.length + '개 · 결론 뒤집는 가정: ' + (f ? f.label + ' ' + T.beText(f) : '없음'), meta: 'calc_sensitivity(±20%)' });
    items.push({ name: 'llm_explain', kind: 'llm', title: 'llm_explain( ) — 해설 유지', detail: llmStale ? '가정이 바뀜 — 이전 LLM 해설을 새 계산과 재대조' : '내장 데모 해설', meta: 'llm_explain(facts)' });
    return items;
  }

  /* ---------- 판정 카드 ---------- */
  function renderVerdict() {
    const res = state.result; if (!res) return;
    const t = tpl(); const v = res.verdict;
    const card = $('#verdictCard');
    card.className = 'verdict tone-' + v.tone;
    $('#verdictKicker').textContent = res.years + '년 ' + (t.id === 'telecom' ? '총지출' : '총소유비용(TCO)') + ' 기준';
    const w = $('#verdictWord'); w.textContent = v.word;
    w.classList.remove('pop'); void w.offsetWidth; w.classList.add('pop');
    $('#verdictTitle').textContent = v.title;
    $('#verdictSub').textContent = v.sub;
    $('#vmDiff').textContent = (res.tcoDiff >= 0 ? '+' : '−') + fmt(res.tcoDiffAbs) + '만';
    $('#vmNpv').textContent = (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만';
    $('#vmNpvSub').textContent = '할인율 ' + fmt(res.discountRate, 1) + '%';
    if (res.paybackYears !== null) {
      $('#vmPayback').textContent = res.paybackYears < 1 ? fmt(res.paybackMonths, 1) + '개월' : fmt(res.paybackYears, 1) + '년';
      $('#vmPaybackSub').textContent = '운영비 절감 회수';
    } else {
      $('#vmPayback').textContent = '기간 내 미회수';
      $('#vmPaybackSub').textContent = res.paybackEstimate !== null ? '추정 ' + fmt(res.paybackEstimate, 1) + '년' : '절감 없음';
    }
    if (res.bcr === null) { $('#vmBcr').textContent = '즉시'; $('#vmBcrSub').textContent = '초기 추가비용 없음'; }
    else if (res.bcr < 0) { $('#vmBcr').textContent = '—'; $('#vmBcrSub').textContent = '편익 없음(비용만 증가)'; }
    else { $('#vmBcr').textContent = res.bcr > 99 ? fmt(res.bcr, 0) + '배' : fmt(res.bcr, 2); $('#vmBcrSub').textContent = res.bcr >= 1 ? '1 이상 = 편익>투자' : '1 미만 = 편익<투자'; }
  }

  /* ---------- TCO ---------- */
  function renderTCO() {
    const res = state.result; if (!res) return;
    const t = tpl();
    $('#tcoUnitHint').textContent = '단위: 만 원 · ' + res.years + '년' + (t.id === 'telecom' ? ' (총지출)' : '');
    const optRows = [
      { key: 'A', opt: t.optionA, up: res.upfrontA, ops: res.opsTotalA, res: res.residualA, tco: res.tcoA },
      { key: 'B', opt: t.optionB, up: res.upfrontB, ops: res.opsTotalB, res: res.residualB, tco: res.tcoB }
    ];
    const maxGross = Math.max(res.upfrontA + res.opsTotalA, res.upfrontB + res.opsTotalB, 1);
    const maxNet = Math.max(res.tcoA, res.tcoB, 1);
    $('#tcoRows').innerHTML = optRows.map(function (r) {
      const gross = r.up + r.ops;
      const upW = r.up / maxGross * 100, opsW = r.ops / maxGross * 100;
      const netW = Math.max(0, r.tco) / maxNet * 100;
      const upLbl = upW > 11 ? '초기 ' + fmt(r.up) : '';
      const opsLbl = opsW > 14 ? '운영 ' + fmt(r.ops) : '';
      return '<div class="tco-row opt-' + r.key + '">' +
        '<div class="tco-line"><span class="opt-badge">' + r.key + '</span>' +
        '<div class="tco-name">' + esc(r.opt.name) + '<small>초기 ' + fmt(r.up) + ' + 운영 ' + fmt(r.ops) + ' − 잔존 ' + fmt(r.res) + '</small></div>' +
        '<div class="tco-total">' + fmt(r.tco) + '<small>만 원</small></div></div>' +
        '<div class="tco-bar-wrap"><div class="tco-bar"><div class="seg up" style="width:' + upW.toFixed(1) + '%">' + upLbl + '</div><div class="seg ops" style="width:' + opsW.toFixed(1) + '%">' + opsLbl + '</div></div></div>' +
        '<div class="tco-net"><span class="net-label">순비용</span><div class="net-track"><div class="net-fill" style="width:' + netW.toFixed(1) + '%"></div></div><span class="net-val">' + fmt(r.tco) + '만</span></div>' +
        '</div>';
    }).join('') + '<div class="tco-legend"><span><i class="lg-up"></i>초기 투자</span><span><i class="lg-ops"></i>운영비 합계</span><span>순비용(TCO' + (t.id === 'telecom' ? '·총지출' : '') + ') = 초기 투자 + 운영비 − 잔존가치</span></div>';
  }

  /* ---------- 누적 순이익 차트 (SVG) ---------- */
  function renderChart() {
    const res = state.result; if (!res) return;
    const N = res.years;
    // 차트는 반올림 전 원시 모델값으로 계산해 판정·TCO 숫자와 정확히 일치시킨다
    const m = tpl().model(state.a);
    const cum = [m.A.upfront - m.B.upfront];
    for (let i = 1; i <= N; i++) cum.push(cum[i - 1] + (m.A.ops[i - 1] - m.B.ops[i - 1]));
    cum[N] += (m.B.residual - m.A.residual);
    const W = 760, H = 148, L = 62, R = 76, T = 12, B = 22;
    const iw = W - L - R, ih = H - T - B;
    let mn = Math.min.apply(null, [0].concat(cum)), mx = Math.max.apply(null, [0].concat(cum));
    if (mx - mn < 1) { mx += 1; mn -= 1; }
    const pad = (mx - mn) * 0.14; mn -= pad; mx += pad;
    const X = function (t) { return L + iw * t / N; };
    const Y = function (v) { return T + ih * (1 - (v - mn) / (mx - mn)); };
    const y0 = Y(0);
    const good = cum[N] >= 0;
    const lineColor = good ? '#0B8F63' : '#CF4430';
    const pts = cum.map(function (v, t) { return X(t).toFixed(1) + ',' + Y(v).toFixed(1); });
    const d = 'M' + pts.join(' L');
    const area = d + ' L' + X(N).toFixed(1) + ',' + y0.toFixed(1) + ' L' + X(0).toFixed(1) + ',' + y0.toFixed(1) + ' Z';
    // y축 눈금 3개
    const ticks = [0, (mn + mx) / 2, mn + pad + (mx - mn - 2 * pad)].filter(function (v, i, a) { return i === 0 || true; });
    let g = '';
    [mx - pad, 0, mn + pad].forEach(function (v) {
      const yy = Y(v).toFixed(1);
      const lab = (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), 0);
      g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (v === 0 ? '#94A3B8' : '#E2E8F2') + '" stroke-width="' + (v === 0 ? 1.4 : 1) + '" ' + (v === 0 ? '' : 'stroke-dasharray="3 4"') + '/>' +
        '<text x="' + (L - 8) + '" y="' + (Number(yy) + 4) + '" text-anchor="end" font-size="10.5" fill="#7A869C">' + lab + '</text>';
    });
    let xlab = '';
    for (let t = 0; t <= N; t++) xlab += '<text x="' + X(t).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10.5" fill="#7A869C">' + (t === N ? t + '년' : t) + '</text>';
    let dots = cum.map(function (v, t) { return '<circle cx="' + X(t).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="' + (t === N ? 4.6 : 3) + '" fill="' + (t === N ? lineColor : '#fff') + '" stroke="' + lineColor + '" stroke-width="2"/>'; }).join('');
    // 손익분기(0선 교차) 표시
    let cross = '';
    for (let t = 1; t <= N; t++) {
      if (cum[t - 1] < 0 && cum[t] >= 0) {
        const f = (0 - cum[t - 1]) / (cum[t] - cum[t - 1]);
        const cx = X(t - 1 + f), cy = y0;
        cross += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="5" fill="none" stroke="#0B8F63" stroke-width="2"/>' +
          '<text x="' + cx.toFixed(1) + '" y="' + (cy - 9) + '" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0B8F63">손익분기</text>';
      }
    }
    const endTxt = (cum[N] >= 0 ? '+' : '−') + fmt(Math.abs(cum[N]), 1) + '만';
    const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="누적 순이익 추이">' +
      '<defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + lineColor + '" stop-opacity=".18"/><stop offset="1" stop-color="' + lineColor + '" stop-opacity="0"/></linearGradient></defs>' +
      g + xlab + '<path d="' + area + '" fill="url(#cg)"/>' + '<path d="' + d + '" fill="none" stroke="' + lineColor + '" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' + dots + cross +
      '<text x="' + (X(N) + 9) + '" y="' + (Y(cum[N]) + 4) + '" font-size="12.5" font-weight="800" fill="' + lineColor + '">' + endTxt + '</text>' +
      '<text x="' + L + '" y="' + (T - 1) + '" font-size="10" fill="#7A869C">B 우위 ↑</text>' +
      '<text x="' + L + '" y="' + (H - B + 2) + '" font-size="10" fill="#7A869C">A 우위 ↓</text>' +
      '</svg>';
    $('#tcoChart').innerHTML = svg;
  }

  /* ---------- 감도 분석 ---------- */
  function renderSensitivity() {
    const res = state.result; if (!res) return;
    const s = res.sensitivity, f = s.flip;
    const fc = $('#flipCard');
    const others20 = s.flip20.filter(function (r) { return !(f && r.key === f.key); }).map(function (r) { return r.label; });
    if (f) {
      fc.className = 'flip-card';
      fc.innerHTML = '<span class="flip-ic">⚡</span>' +
        '<div class="flip-body"><div class="flip-label">결론을 뒤집는 가정</div>' +
        '<div class="flip-text">' + esc(f.label) + ' · ' + T.beText(f) + (f.direction === 'below' ? ' 이하' : ' 이상') + '이면 결론 역전</div>' +
        '<div class="flip-sub">현재 ' + fval(f.current, f.unit) + ushort(f.unit) + '에서 ' + fmt(Math.abs(f.changePct), 1) + '% ' + (f.changePct < 0 ? '낮추면' : '높이면') + ' 역전' +
        (others20.length ? ' · ±20% 변동으로도 바뀌는 다른 가정: ' + esc(others20.join(', ')) : '') + '</div></div>' +
        '<div class="flip-be">' + T.beText(f) + '<small>손익분기점</small></div>';
    } else {
      fc.className = 'flip-card robust';
      fc.innerHTML = '<span class="flip-ic">🛡</span><div class="flip-body"><div class="flip-label">판정 견고</div><div class="flip-text">슬라이더 범위 안에서는 가정 하나만으로 결론이 뒤집히지 않습니다</div>' +
        '<div class="flip-sub">' + (s.flip20.length ? '±20% 변동으로 판정이 바뀌는 가정: ' + esc(s.flip20.map(function (r) { return r.label; }).join(', ')) : '어떤 가정을 ±20% 바꿔도 판정이 유지됩니다.') + '</div></div>';
    }

    // 토네이도
    const rows = s.rows;
    let mn = 0, mx = 0;
    rows.forEach(function (r) { mn = Math.min(mn, r.tcoDiffLow, r.tcoDiffHigh); mx = Math.max(mx, r.tcoDiffLow, r.tcoDiffHigh); });
    const padv = (mx - mn) * 0.08 || 1; mn -= padv; mx += padv;
    const P = function (v) { return (v - mn) / (mx - mn) * 100; };
    const zero = P(0);
    const baseV = res.tcoDiff;
    const tor = rows.map(function (r) {
      const lo = Math.min(r.tcoDiffLow, r.tcoDiffHigh), hi = Math.max(r.tcoDiffLow, r.tcoDiffHigh);
      let bars = '';
      if (lo < 0) bars += '<div class="tor-bar neg" style="left:' + P(lo).toFixed(1) + '%;width:' + (zero - P(lo)).toFixed(1) + '%"></div>';
      if (hi > 0) bars += '<div class="tor-bar pos" style="left:' + zero.toFixed(1) + '%;width:' + (P(hi) - zero).toFixed(1) + '%"></div>';
      const isFlip = f && r.key === f.key;
      return '<div class="tor-row" title="' + esc(r.label) + ': −20% → ' + fmt(r.tcoDiffLow) + '만 원, +20% → ' + fmt(r.tcoDiffHigh) + '만 원">' +
        '<div class="tor-label">' + (isFlip ? '⚡ ' : '') + esc(r.label) + '</div>' +
        '<div class="tor-track">' + bars + '<div class="tor-zero" style="left:' + zero.toFixed(1) + '%"></div>' +
        '<div class="tor-dot" style="left:' + (P(baseV) - 0.2).toFixed(1) + '%"></div></div></div>';
    }).join('');
    $('#tornado').innerHTML = tor;

    // 감도표
    const thead = '<thead><tr><th>가정</th><th>−20%</th><th>기준</th><th>+20%</th><th>손익분기</th></tr></thead>';
    const tbody = '<tbody>' + rows.map(function (r) {
      const cls = function (v) { return v > 0 ? 'pos' : (v < 0 ? 'neg' : ''); };
      const lowNote = r.key === 'lines' ? '−1회선' : fval(r.lowVal, r.unit) + ushort(r.unit);
      const hiNote = r.key === 'lines' ? '+1회선' : fval(r.highVal, r.unit) + ushort(r.unit);
      const be = r.breakEven === null ? '—' : fval(r.breakEven, r.unit) + ushort(r.unit) + (r.direction === 'below' ? ' 이하' : ' 이상');
      return '<tr class="' + (r.flipsAt20 ? 'flip20' : '') + '">' +
        '<td>' + esc(r.label) + '</td>' +
        '<td class="' + cls(r.tcoDiffLow) + '">' + (r.tcoDiffLow > 0 ? '+' : '') + fmt(r.tcoDiffLow) + '<small style="display:block;color:#8A95AA;font-weight:500;font-size:10px">' + lowNote + '</small></td>' +
        '<td class="base">' + (r.current === undefined ? '' : '') + (baseV > 0 ? '+' : '') + fmt(baseV) + '<small style="display:block;color:#8A95AA;font-weight:500;font-size:10px">' + fval(r.current, r.unit) + ushort(r.unit) + '</small></td>' +
        '<td class="' + cls(r.tcoDiffHigh) + '">' + (r.tcoDiffHigh > 0 ? '+' : '') + fmt(r.tcoDiffHigh) + '<small style="display:block;color:#8A95AA;font-weight:500;font-size:10px">' + hiNote + '</small></td>' +
        '<td class="be">' + be + '</td></tr>';
    }).join('') + '</tbody>';
    $('#sensTable').innerHTML = thead + tbody;
  }

  /* ---------- AI 해설 + 인용 검증 ---------- */
  function renderAI() {
    const run = state.run; if (!run) return;
    const val = run.validation;
    const badge = $('#verifyBadge');
    badge.className = 'verified-badge' + (val.unverified > 0 ? ' bad' : '');
    badge.textContent = val.unverified > 0 ? ('⚠ 미검증 ' + val.unverified + '건') : ('✓ 검증 ' + val.verified + '/' + val.total);
    const live = run.mode === 'llm';
    $('#aiModeLine').textContent = live
      ? ('실제 LLM 해설 · ' + run.providerLabel + ' · 수치 ' + val.total + '개 1:1 대조')
      : (run.mode === 'llm-fallback' ? 'LLM 호출 실패 → 내장 데모 해설로 대체' : '데모 규칙 엔진 · 외부 LLM 호출 없음 · 문장 ' + val.blocks.length + '개');
    $('#btnRefreshAI').textContent = live ? '다시 해설 받기 (LLM)' : '해설 새로고침';
    $('#aiStale').classList.toggle('hidden', !state.stale);
    const notice = $('#aiNotice');
    if (run.notice) { notice.textContent = '⚠ ' + run.notice; notice.classList.remove('hidden'); } else { notice.classList.add('hidden'); }
    $('#aiBlocks').innerHTML = val.blocks.map(function (b, bi) {
      return '<div class="ai-block ' + b.kind + '">' + A.claimSpansHtml(b.text, b.claims, bi) + '</div>';
    }).join('');
    $('#claimSource').className = 'claim-source';
    $('#claimSource').innerHTML = '수치에 마우스를 올리면 <b>어느 계산에서 왔는지</b> 보여 줍니다.';
    $('#aiFoot').innerHTML = '모든 숫자는 calc_tco · calc_npv · calc_payback · calc_sensitivity 출력과 1:1 대조했습니다.' +
      (run.mode === 'llm' ? ' AI로 전송한 데이터: 가정·계산 결과(facts) ' + run.factsSize + '바이트 — 이름·연락처·키 없음.' : '') +
      '<br>기준값은 2026년 참고 가정입니다 · 회계·법률 자문이 아닙니다.';
  }

  function onClaimHover(e) {
    const c = e.target.closest('.claim'); if (!c || !state.run) return;
    const bi = +c.dataset.block, ci = +c.dataset.i;
    const block = state.run.validation.blocks[bi]; if (!block) return;
    const claim = block.claims[ci]; if (!claim) return;
    $$('.claim.active').forEach(function (x) { x.classList.remove('active'); });
    c.classList.add('active');
    const box = $('#claimSource');
    if (claim.verified) {
      box.className = 'claim-source ok';
      box.innerHTML = '✓ <b>' + esc(claim.raw + (claim.unit || '')) + '</b> ← ' + esc(claim.sourceLabel) + ' — 계산 JSON에서 일치하는 값을 찾았습니다.';
    } else {
      box.className = 'claim-source bad';
      box.innerHTML = '✗ <b>' + esc(claim.raw + (claim.unit || '')) + '</b> — 계산 JSON에서 찾지 못한 수치입니다. 환각 차단 표시.';
    }
  }

  /* ---------- 트레이스 ---------- */
  function traceIcon(kind) { return kind === 'tool' ? 'ƒ' : kind === 'llm' ? '✦' : kind === 'validate' ? '🛡' : '⌁'; }
  function traceItemHtml(item, i) {
    return '<li class="tr-item kind-' + item.kind + '" style="animation-delay:' + Math.min(i * 30, 200) + 'ms">' +
      '<span class="tr-ic">' + traceIcon(item.kind) + '</span>' +
      '<div><div class="tr-title">' + esc(item.title) + '</div><div class="tr-detail">' + esc(item.detail) + '</div></div>' +
      '<span class="tr-meta">' + esc(item.meta || '') + '</span></li>';
  }
  function appendTrace(trace) {
    const list = $('#traceList');
    for (let i = state.traceRendered; i < trace.length; i++) list.insertAdjacentHTML('beforeend', traceItemHtml(trace[i], i));
    state.traceRendered = trace.length;
    updateTraceHint(trace);
  }
  function renderTraceFull() {
    $('#traceList').innerHTML = state.trace.map(traceItemHtml).join('');
    state.traceRendered = state.trace.length;
    updateTraceHint(state.trace);
  }
  function updateTraceHint(trace) {
    const tools = trace.filter(function (x) { return x.kind === 'tool'; }).length;
    const valid = trace.filter(function (x) { return x.kind === 'validate'; }).length;
    $('#traceHint').textContent = '도구 호출 ' + tools + '건 · 검증 ' + valid + '건';
  }

  /* ---------- JSON ---------- */
  function highlightJSON(obj) {
    let s = JSON.stringify(obj, null, 2);
    s = esc(s);
    return s.replace(/("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, function (m) {
      let cls = 'jn';
      if (/^"/.test(m)) cls = /:$/.test(m) ? 'jk' : 'js';
      else if (/true|false|null/.test(m)) cls = 'jb';
      return '<span class="' + cls + '">' + m + '</span>';
    });
  }
  function calcJSON(res) {
    const f = res.sensitivity.flip;
    return {
      template: state.templateId,
      years: res.years,
      tco: { tcoA: res.tcoA, tcoB: res.tcoB, tcoDiff: res.tcoDiff, upfrontA: res.upfrontA, upfrontB: res.upfrontB, opsTotalA: res.opsTotalA, opsTotalB: res.opsTotalB, residualA: res.residualA, residualB: res.residualB },
      npv: { discountRate: res.discountRate, pvA: res.pvA, pvB: res.pvB, npv: res.npv, bcr: res.bcr },
      payback: { years: res.paybackYears, estimate: res.paybackEstimate, recovered: res.recovered },
      verdict: { word: res.verdict.word, code: res.verdict.code, consistent: res.verdict.consistent },
      sensitivity: {
        pct: res.sensitivity.pct,
        flip: f ? { key: f.key, label: f.label, breakEven: f.breakEven, changePct: f.changePct, direction: f.direction } : null,
        rows: res.sensitivity.rows.slice(0, 6).map(function (r) { return { key: r.key, swing: r.swing, breakEven: r.breakEven, changePct: r.changePct, flipsAt20: r.flipsAt20 }; })
      }
    };
  }
  function renderJSON() {
    const res = state.result; if (!res) return;
    $$('#jsonTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.j === state.jsonTab); });
    if (state.jsonTab === 'assump') {
      const o = { template: state.templateId, variant: state.variantId || undefined, assumptions: {} };
      tpl().fields.forEach(function (f) { o.assumptions[f.key] = state.a[f.key]; });
      $('#jsonView').innerHTML = highlightJSON(o);
    } else {
      $('#jsonView').innerHTML = highlightJSON(calcJSON(res));
    }
  }

  /* ============================================================
   * 설정 모달
   * ============================================================ */
  function openSettings() {
    const s = state.settings;
    $$('input[name="aiMode"]').forEach(function (r) { r.checked = (r.value === s.mode); });
    $('#orModel').value = s.openrouter.model; $('#gmModel').value = s.gemini.model;
    $('#orKey').value = ''; $('#gmKey').value = '';
    $('#orKeySaved').textContent = s.openrouter.key ? '저장됨: ' + P.maskKey(s.openrouter.key) + ' (바꾸려면 새 키 입력)' : '저장된 키 없음';
    $('#gmKeySaved').textContent = s.gemini.key ? '저장됨: ' + P.maskKey(s.gemini.key) + ' (바꾸려면 새 키 입력)' : '저장된 키 없음';
    syncModeBoxes();
    $('#testResult').textContent = ''; $('#testResult').className = 'test-result';
    $('#factsPreview').classList.add('hidden');
    $('#settingsModal').classList.remove('hidden');
  }
  function closeSettings() { $('#settingsModal').classList.add('hidden'); }
  function selectedMode() { const r = document.querySelector('input[name="aiMode"]:checked'); return r ? r.value : 'demo'; }
  function syncModeBoxes() {
    const m = selectedMode();
    $('#boxOpenRouter').classList.toggle('dim', m !== 'openrouter');
    $('#boxGemini').classList.toggle('dim', m !== 'gemini');
  }
  function formSettings() {
    const s = JSON.parse(JSON.stringify(state.settings));
    s.mode = selectedMode();
    s.openrouter.model = $('#orModel').value.trim() || P.DEFAULTS.openrouter.model;
    s.gemini.model = $('#gmModel').value.trim() || P.DEFAULTS.gemini.model;
    if ($('#orKey').value.trim()) s.openrouter.key = $('#orKey').value.trim();
    if ($('#gmKey').value.trim()) s.gemini.key = $('#gmKey').value.trim();
    return s;
  }
  async function testConnection() {
    const s = formSettings();
    const out = $('#testResult');
    if (s.mode === 'demo') { out.className = 'test-result ok'; out.textContent = '데모 모드는 외부 연결이 필요 없습니다 — 바로 작동합니다.'; return; }
    out.className = 'test-result'; out.textContent = '연결 확인 중…';
    const r = await P.testConnection(s);
    if (r.ok) { out.className = 'test-result ok'; out.textContent = '✓ 연결 성공 · ' + (r.model || '') + ' · ' + r.latencyMs + 'ms'; }
    else { out.className = 'test-result fail'; out.textContent = '✗ 연결 실패 — ' + r.error; }
  }
  function previewFacts() {
    const res = state.result || E.evaluate(tpl(), state.a);
    const facts = A.buildFacts(tpl(), state.a, res);
    const box = $('#factsPreview');
    box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) box.textContent = JSON.stringify(facts, null, 2).slice(0, 4000) + (JSON.stringify(facts).length > 4000 ? '\n… (일부)' : '');
  }
  function saveSettings() {
    const s = formSettings();
    if (s.mode !== 'demo') {
      const key = s.mode === 'openrouter' ? s.openrouter.key : s.gemini.key;
      if (!key) { const out = $('#testResult'); out.className = 'test-result fail'; out.textContent = '선택한 제공자의 API 키를 입력해 주세요.'; return; }
    }
    state.settings = s; P.saveSettings(s); updateModePill(); closeSettings();
    showToast(s.mode === 'demo' ? '데모 모드로 설정했습니다.' : 'AI 연결 저장 — ' + P.activeProviderLabel(s), 2600);
    if (state.screen === 'workspace' && state.run) {
      if (s.mode !== 'demo' && state.run.mode !== 'llm') { state.stale = true; renderAI(); }
    }
  }

  /* ============================================================
   * 토스트
   * ============================================================ */
  let toastTimer = null;
  function showToast(msg, ms) {
    const el = $('#toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2400);
  }

  /* ============================================================
   * 이벤트 바인딩
   * ============================================================ */
  function bindEvents() {
    // 홈
    $('#tplCards').addEventListener('click', function (e) {
      const c = e.target.closest('.tpl-card'); if (!c) return;
      startInterview(c.dataset.tpl, '');
    });
    $('#exampleChips').addEventListener('click', function (e) {
      const c = e.target.closest('.chip'); if (!c) return;
      const t = T.byId[c.dataset.tpl];
      const ta = $('#sentenceInput');
      ta.value = t.examples[0];
      document.body.setAttribute('data-tpl', t.id);
      updateTopbarTabsHighlight(t.id);
      ta.focus();
    });
    $('#sentenceInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#btnStart').click(); }
    });
    $('#btnStart').addEventListener('click', function () {
      const sentence = $('#sentenceInput').value.trim();
      const intent = A.parseIntent(sentence);
      const id = intent.templateId || state.templateId || 'ev';
      startInterview(id, sentence);
    });
    $('#brandHome').addEventListener('click', function (e) { e.preventDefault(); if (!state.running) setScreen('home'); });

    // 인터뷰
    $('#btnBackHome').addEventListener('click', function () { if (!state.running) setScreen('home'); });
    $('#ivQuestions').addEventListener('click', onInterviewClick);
    $('#ivQuestions').addEventListener('input', onInterviewInput);
    $('#btnRunAgent').addEventListener('click', runFromInterview);

    // 워크스페이스
    $('#assumptionList').addEventListener('input', onAssumptionInput);
    $('#assumptionRest').addEventListener('input', onAssumptionInput);
    $('#variantTabs').addEventListener('click', function (e) {
      const b = e.target.closest('.variant-tab'); if (!b || state.running) return;
      const t = tpl();
      state.a = T.applyVariant(t, state.a, b.dataset.variant);
      state.variantId = b.dataset.variant;
      const v = t.variants.find(function (x) { return x.id === state.variantId; });
      Object.keys(v.def).forEach(function (k) { state.sources[k] = '기준값'; });
      state.answers = {};
      enterWorkspace(false);
    });
    $('#jsonTabs').addEventListener('click', function (e) {
      const b = e.target.closest('button'); if (!b) return;
      state.jsonTab = b.dataset.j; renderJSON();
    });
    $('#aiBlocks').addEventListener('mouseover', onClaimHover);
    $('#aiBlocks').addEventListener('click', onClaimHover);
    $('#btnRefreshAI').addEventListener('click', async function () {
      if (state.running) return;
      await enterWorkspace(false);
    });
    $('#btnReask').addEventListener('click', function () {
      if (state.running) return;
      state.answers = {};
      renderInterview(); setScreen('interview');
    });
    $('#btnNew').addEventListener('click', function () {
      if (state.running) return;
      resetForTemplate('ev', null); updateTopbarTabs();
      $('#sentenceInput').value = '';
      setScreen('home');
    });
    $('#btnPrint').addEventListener('click', function () { window.print(); });

    // 설정
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnCloseSettings').addEventListener('click', closeSettings);
    $('#btnCancelSettings').addEventListener('click', closeSettings);
    $('#settingsModal').addEventListener('click', function (e) { if (e.target.id === 'settingsModal') closeSettings(); });
    $$('input[name="aiMode"]').forEach(function (r) { r.addEventListener('change', syncModeBoxes); });
    $('#btnTestConn').addEventListener('click', testConnection);
    $('#btnSaveSettings').addEventListener('click', saveSettings);
    $('#btnPreviewFacts').addEventListener('click', previewFacts);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSettings(); });
  }
  function updateTopbarTabsHighlight(id) {
    $$('#tplTabs .tpl-tab').forEach(function (b) { b.classList.toggle('on', b.dataset.tpl === id); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  S.ui = {
    state: state, startInterview: startInterview, enterWorkspace: enterWorkspace, switchTemplateInline: switchTemplateInline,
    openSettings: openSettings, closeSettings: closeSettings, renderAI: renderAI, recalc: recalc, showToast: showToast
  };
})(typeof window !== 'undefined' ? window : globalThis);
