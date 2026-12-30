/*!
 * 사말 계산서 — agent.js
 * 에이전트 루프: 의도 파악 → 가정 JSON 구조화 → 도구 호출(calc_tco·calc_npv·calc_payback·calc_sensitivity)
 *                → 해설 생성(데모 규칙 또는 LLM) → 수치 인용 1:1 검증(validate_claims)
 *
 * 원칙: LLM은 질문·해설만. 모든 숫자는 결정론적 엔진(engine.js)의 출력에서만 인용한다.
 */
(function (root) {
  'use strict';
  const S = (root.Samal = root.Samal || {});
  const E = S.engine, T = S.templates, P = S.providers;
  const fmt = E.fmt;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------------- 1) 의도 파악 (내장 규칙 파서, LLM 불필요) ---------------- */
  function parseIntent(sentence) {
    const s = String(sentence || '');
    const hits = [];
    let best = null;
    T.list.forEach(function (tpl) {
      let n = 0;
      (tpl.parseHints.template || []).forEach(function (kw) { if (s.indexOf(kw) >= 0) n++; });
      if (n > 0) hits.push({ id: tpl.id, hits: n });
      if (!best || n > best.hits) best = { id: tpl.id, hits: n };
    });
    let templateId = best && best.hits > 0 ? best.id : null;
    let variantId = null;
    if (templateId === 'appliance') {
      const tpl = T.byId.appliance;
      for (let i = 0; i < tpl.variants.length; i++) {
        const v = tpl.variants[i];
        if (s.indexOf(v.label) >= 0 || s.indexOf(v.id) >= 0) { variantId = v.id; break; }
      }
      if (!variantId) variantId = 'ac';
    }
    const hints = {};
    if (templateId === 'appliance') {
      const mY = s.match(/(\d{1,2})\s*년/);
      if (mY) { const y = +mY[1]; if (y >= 3 && y <= 12) hints.years = y; }
      if (/많이|자주|하루\s*종일|매일/.test(s)) hints.usage = 'high';
      else if (/적게|가끔/.test(s)) hints.usage = 'low';
    } else {
      const mY = s.match(/(\d{1,2})\s*년/);
      if (mY) { const y = +mY[1]; if (y >= 1 && y <= 12) hints.years = y; }
      const mK = s.match(/(?:하루|매일|1일)[^\d]{0,8}(\d{1,3})\s*(?:km|킬로)/i);
      if (mK) { const k = +mK[1]; if (k >= 5 && k <= 200) hints.dailyKm = k; }
      const mL = s.match(/(\d{1,2})\s*(?:명|회선|인)/);
      if (mL) { const l = +mL[1]; if (l >= 1 && l <= 5) hints.lines = l; }
      if (/무제한/.test(s)) hints.tier = 'heavy';
      else if (/가벼움|저렴|5GB|알뜰(?:로|폰)?\s*저/.test(s)) hints.tier = 'light';
      if (/급속\s*위주/.test(s)) hints.elecPrice = 380;
      else if (/완속\s*위주|집에서\s*충전|집\s*충전/.test(s)) hints.elecPrice = 190;
      else if (/혼합/.test(s)) hints.elecPrice = 250;
      if (/1인|혼자|싱글/.test(s)) hints.lines = 1;
    }
    return { templateId: templateId, variantId: variantId, hints: hints, hits: hits };
  }

  function applyHints(tpl, a, hints, sources) {
    const applied = [];
    const set = function (key, val, label) {
      const f = T.field(tpl, key); if (!f) return;
      const v = E.clamp(val, f.min, f.max);
      if (v !== a[key]) { a[key] = v; sources[key] = '사용자 입력'; applied.push(label || f.label); }
      else { sources[key] = '사용자 입력'; }
    };
    if (hints.years !== undefined) set('years', hints.years);
    if (hints.dailyKm !== undefined) set('dailyKm', hints.dailyKm);
    if (hints.lines !== undefined) set('lines', hints.lines);
    if (hints.elecPrice !== undefined) set('elecPrice', hints.elecPrice, '충전 방식');
    if (hints.tier === 'heavy') { set('carrierPlan', 78000); set('mvnoPlan', 45000); applied.push('무제한 요금제'); }
    if (hints.tier === 'light') { set('carrierPlan', 36000); set('mvnoPlan', 12000); applied.push('가벼운 요금제'); }
    if (hints.usage === 'high') {
      const v = tpl.variants.find(function (x) { return x.def.oldKwh === a.oldKwh; });
      set('oldKwh', Math.round(a.oldKwh * 1.35 / 10) * 10, '사용량 많음');
    }
    if (hints.usage === 'low') set('oldKwh', Math.round(a.oldKwh * 0.75 / 10) * 10, '사용량 적음');
    return applied;
  }

  /* ---------------- 2) 가정 JSON ---------------- */
  function buildAssumptionJSON(tpl, a, sources) {
    const items = tpl.fields.map(function (f) {
      return { key: f.key, label: f.label, value: a[f.key], unit: f.unit, group: f.group, source: (sources && sources[f.key]) || '기준값' };
    });
    return { template: tpl.id, templateName: tpl.name, assumptions: items };
  }

  /* ---------------- 3) LLM에 보내는 facts (키·개인정보 없음) ---------------- */
  function buildFacts(tpl, a, res) {
    const citations = res.citations.filter(function (c) {
      return /^(tco\.|npv\.|payback\.|derived\.|sens\.[^.]+\.(breakEven|changePct)|input\.|common\.)/.test(c.key);
    }).map(function (c) { return { key: c.key, value: c.value, unit: c.unit }; });
    return {
      service: '사말 계산서 (생활 비용편익 에이전트)',
      template: tpl.name,
      optionA: tpl.optionA.name, optionB: tpl.optionB.name,
      assumptions: tpl.fields.map(function (f) { return { key: f.key, label: f.label, value: a[f.key], unit: f.unit }; }),
      result: {
        years: res.years, tcoA: res.tcoA, tcoB: res.tcoB, tcoDiff: res.tcoDiff, tcoDiffAbs: res.tcoDiffAbs,
        upfrontA: res.upfrontA, upfrontB: res.upfrontB, upfrontDiff: res.upfrontDiff,
        opsTotalA: res.opsTotalA, opsTotalB: res.opsTotalB, opsSaving: res.opsSaving,
        residualA: res.residualA, residualB: res.residualB, residualDiff: res.residualDiff,
        discountRate: res.discountRate, pvA: res.pvA, pvB: res.pvB, npv: res.npv, npvAbs: res.npvAbs,
        bcr: res.bcr, paybackYears: res.paybackYears, paybackMonths: res.paybackMonths, paybackEstimate: res.paybackEstimate,
        verdict: { code: res.verdict.code, word: res.verdict.word, title: res.verdict.title, sub: res.verdict.sub, consistent: res.verdict.consistent }
      },
      derived: Object.keys(res.derived).reduce(function (o, k) { o[k] = { label: res.derived[k].label, value: res.derived[k].value, unit: res.derived[k].unit }; return o; }, {}),
      sensitivity: {
        pct: res.sensitivity.pct,
        rows: res.sensitivity.rows.map(function (r) {
          return { key: r.key, label: r.label, unit: r.unit, current: r.current, lowVal: r.lowVal, highVal: r.highVal, tcoDiffLow: r.tcoDiffLow, tcoDiffHigh: r.tcoDiffHigh, swing: r.swing, breakEven: r.breakEven, changePct: r.changePct, direction: r.direction, flipsAt20: r.flipsAt20 };
        }),
        flip: res.sensitivity.flip,
        flip20Labels: res.sensitivity.flip20.map(function (r) { return r.label; })
      },
      citable: citations
    };
  }

  const LLM_SYSTEM_PROMPT = [
    '너는 생활 비용편익 계산 서비스 "사말 계산서"의 해설자다.',
    '규칙:',
    '1. 아래 facts에 있는 숫자만 인용한다. 새로운 숫자를 계산하거나 지어내지 않는다.',
    '2. 모든 숫자 뒤에는 반드시 단위를 붙인다(예: 2,552.9만 원, 5.5년, 18.6%, 하루 64.2km, 2,398원/L, 123,000원, 36,042원/월). 숫자와 단위 사이에 다른 말을 넣지 않는다.',
    '3. 출력은 JSON 객체 하나만: {"summary": "...", "bullets": ["...", "...", "..."], "caveat": "...", "flip": "...", "checks": ["...", "...", "..."]}',
    '4. summary에는 판정 단어(사라/말라/박빙)와 핵심 금액 2개를 넣는다. bullets는 3개, checks는 3개(실제 확인사항: 견적·요금표·가정값·손익분기점).',
    '5. caveat에는 NPV(할인율 반영) 해석을 넣는다. flip에는 결론을 뒤집는 가정과 손익분기 값을 넣는다.',
    '6. 한국어 존댓말로 짧고 명확하게. 과장·보증 표현 금지. "회계·법률 자문이 아니다"라는 점을 checks 중 하나에 포함한다.',
    '7. facts.result.verdict.word 를 그대로 판정 단어로 사용한다.'
  ].join('\n');

  function blocksFromDemo(ex) {
    const b = [{ kind: 'summary', text: ex.summary }];
    ex.bullets.forEach(function (t) { b.push({ kind: 'bullet', text: t }); });
    b.push({ kind: 'caveat', text: ex.caveat });
    b.push({ kind: 'flip', text: ex.flip });
    ex.checks.forEach(function (t) { b.push({ kind: 'check', text: t }); });
    return b;
  }
  function blocksFromLLM(obj) {
    const b = [{ kind: 'summary', text: String(obj.summary || '') }];
    (Array.isArray(obj.bullets) ? obj.bullets : []).forEach(function (t) { b.push({ kind: 'bullet', text: String(t) }); });
    if (obj.caveat) b.push({ kind: 'caveat', text: String(obj.caveat) });
    if (obj.flip) b.push({ kind: 'flip', text: String(obj.flip) });
    (Array.isArray(obj.checks) ? obj.checks : []).forEach(function (t) { b.push({ kind: 'check', text: String(t) }); });
    return b;
  }

  function validateBlocks(blocks, citations) {
    let total = 0, verified = 0;
    const out = blocks.map(function (b) {
      const v = E.validate_claims(b.text, citations);
      total += v.total; verified += v.verified;
      return { kind: b.kind, text: b.text, claims: v.claims, total: v.total, verified: v.verified };
    });
    return { blocks: out, total: total, verified: verified, unverified: total - verified, rate: total ? verified / total : 1 };
  }

  /* ---------------- 4) 에이전트 파이프라인 ---------------- */
  async function runAgent(opts) {
    const tpl = opts.template, a = opts.assumptions, sources = opts.sources || {};
    const settings = opts.settings || P.loadSettings();
    const trace = [];
    const delay = opts.stepDelayMs === undefined ? 0 : opts.stepDelayMs;
    const emit = async function (item) {
      trace.push(item);
      if (opts.onTrace) opts.onTrace(trace.slice());
      if (delay > 0) await sleep(delay);
    };
    const live = settings.mode === 'openrouter' || settings.mode === 'gemini';
    const providerLabel = P.activeProviderLabel(settings);

    // (1) 의도 파악 — 내장 규칙 파서
    const intent = parseIntent(opts.sentence || '');
    const hintLabels = [];
    if (a.years) hintLabels.push('기간 ' + a.years + '년');
    if (tpl.id === 'ev') hintLabels.push('하루 ' + a.dailyKm + 'km');
    if (tpl.id === 'appliance') hintLabels.push('연 ' + fmt(a.oldKwh, 0) + 'kWh');
    if (tpl.id === 'telecom') hintLabels.push(a.lines + '회선');
    await emit({
      name: 'parse_intent', kind: 'parse', title: '의도 파악 · 가정 힌트 추출',
      detail: '템플릿 ' + tpl.name + ' · ' + hintLabels.join(' · '),
      meta: 'parse_intent(문장) → ' + tpl.id
    });

    // (2) 가정 JSON 구조화
    const aJson = buildAssumptionJSON(tpl, a, sources);
    const userInputs = aJson.assumptions.filter(function (x) { return x.source === '사용자 입력'; }).length;
    await emit({
      name: 'structure_assumptions', kind: 'parse', title: '가정 JSON 구조화',
      detail: '가정 ' + aJson.assumptions.length + '개 · 사용자 입력 ' + userInputs + '개 · 기준값 ' + (aJson.assumptions.length - userInputs) + '개',
      meta: 'build_assumption_json() → ' + aJson.assumptions.length + ' keys'
    });

    // (3) 결정론적 도구 호출
    const res = E.evaluate(tpl, a);
    res.assumptionJSON = aJson;
    await emit({
      name: 'calc_tco', kind: 'tool', title: 'calc_tco( ) — 총소유비용',
      detail: 'A ' + fmt(res.tcoA) + '만 원 · B ' + fmt(res.tcoB) + '만 원 · 차이 ' + (res.tcoDiff > 0 ? '+' : '−') + fmt(res.tcoDiffAbs) + '만 원',
      meta: 'calc_tco({years:' + res.years + ', …})'
    });
    await emit({
      name: 'calc_npv', kind: 'tool', title: 'calc_npv( ) — 순현재가치 · B/C',
      detail: 'NPV ' + (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만 원 (할인율 ' + fmt(a.discountRate, 1) + '%) · B/C ' + (res.bcr === null ? '—' : fmt(res.bcr, 2)),
      meta: 'calc_npv(cashflows, r=' + fmt(a.discountRate, 1) + '%)'
    });
    await emit({
      name: 'calc_payback', kind: 'tool', title: 'calc_payback( ) — 회수기간',
      detail: res.paybackYears !== null ? '회수기간 ' + fmt(res.paybackYears, 1) + '년' + (res.paybackYears < 1 ? ' (약 ' + fmt(res.paybackMonths, 1) + '개월)' : '') : '보유기간 ' + res.years + '년 내 미회수' + (res.paybackEstimate !== null ? ' · 추정 ' + fmt(res.paybackEstimate, 1) + '년' : ''),
      meta: 'calc_payback(cashflows)'
    });
    const flipRow = res.sensitivity.flip;
    await emit({
      name: 'calc_sensitivity', kind: 'tool', title: 'calc_sensitivity( ) — ±20% 감도·손익분기',
      detail: '민감 가정 ' + res.sensitivity.rows.length + '개 · 결론 뒤집는 가정: ' + (flipRow ? flipRow.label + ' ' + T.beText(flipRow) + (flipRow.direction === 'below' ? ' 이하' : ' 이상') : '없음'),
      meta: 'calc_sensitivity(±20%, breakEven)'
    });

    // (4) 해설 생성
    let mode = 'demo';
    let notice = null;
    let ex, blocks, llmMeta = '';
    if (live) {
      const facts = buildFacts(tpl, a, res);
      const userMsg = 'facts (JSON):\n' + JSON.stringify(facts) + '\n\n위 facts만 사용해 규칙대로 JSON 하나만 출력하세요.';
      try {
        const t0 = Date.now();
        const r1 = await P.chat(settings, LLM_SYSTEM_PROMPT, userMsg);
        let obj = P.parseJSONLoose(r1.text);
        if (!obj || !obj.summary) throw new Error('LLM 응답을 JSON으로 해석하지 못했습니다.');
        let blocksRaw = blocksFromLLM(obj);
        let val = validateBlocks(blocksRaw, res.citations);
        let retried = false;
        if (val.unverified > 0) {
          retried = true;
          const badTokens = [];
          val.blocks.forEach(function (b) { b.claims.forEach(function (c) { if (!c.verified) badTokens.push(c.raw + (c.unit || '')); }); });
          const retryMsg = userMsg + '\n\n이전 응답에서 facts에 없는 숫자가 발견되었습니다: ' + badTokens.join(', ') + '. 이 숫자들을 facts에 있는 숫자로만 바꿔 JSON만 다시 출력하세요.';
          const r2 = await P.chat(settings, LLM_SYSTEM_PROMPT, retryMsg);
          const obj2 = P.parseJSONLoose(r2.text);
          if (obj2 && obj2.summary) { blocksRaw = blocksFromLLM(obj2); val = validateBlocks(blocksRaw, res.citations); llmMeta = ' · 재생성 1회'; }
        }
        if (val.unverified > 0) {
          mode = 'llm-fallback';
          notice = 'LLM 해설에서 facts에 없는 수치 ' + val.unverified + '건이 남아 내장 데모 해설로 대체했습니다.';
          ex = tpl.explain(res, a);
          blocks = blocksFromDemo(ex);
        } else {
          mode = 'llm';
          blocks = blocksRaw;
          llmMeta = ' · ' + providerLabel + ' · ' + ((Date.now() - t0) / 1000).toFixed(1) + 's' + (retried ? ' · 재생성 1회' : '');
        }
      } catch (e) {
        mode = 'llm-fallback';
        notice = 'LLM 호출 실패(' + (e && e.message ? e.message : e) + ') — 내장 데모 해설로 대체했습니다.';
        ex = tpl.explain(res, a);
        blocks = blocksFromDemo(ex);
      }
      await emit({
        name: 'llm_explain', kind: 'llm', title: 'llm_explain( ) — 해설 생성',
        detail: (mode === 'llm' ? 'LLM 해설 생성' : '내장 데모 해설로 대체') + llmMeta,
        meta: mode === 'llm' ? 'llm_explain(facts)' : 'demo_explain(facts)'
      });
    } else {
      ex = tpl.explain(res, a);
      blocks = blocksFromDemo(ex);
      await emit({
        name: 'llm_explain', kind: 'llm', title: 'demo_explain( ) — 내장 규칙 해설',
        detail: '외부 LLM 호출 없음 · 문장 ' + blocks.length + '개를 계산 JSON에서 생성',
        meta: 'demo_explain(facts)'
      });
    }

    // (5) 수치 인용 검증
    const validation = validateBlocks(blocks, res.citations);
    await emit({
      name: 'validate_claims', kind: 'validate', title: 'validate_claims( ) — 수치 1:1 대조',
      detail: '검증 ' + validation.verified + '/' + validation.total + ' (' + Math.round(validation.rate * 100) + '%) · 미검증 ' + validation.unverified + '건',
      meta: 'validate_claims(text, calc)'
    });

    return {
      result: res, validation: validation, mode: mode, notice: notice, trace: trace,
      providerLabel: providerLabel, sentence: opts.sentence || '',
      factsSize: live ? JSON.stringify(buildFacts(tpl, a, res)).length : 0
    };
  }

  /* 텍스트의 수치를 검증 배지 span으로 감싼 HTML */
  function claimSpansHtml(text, claims, blockId) {
    let html = '', pos = 0;
    claims.forEach(function (c, i) {
      if (c.start < pos) return;
      html += escapeHtml(text.slice(pos, c.start));
      const cls = c.verified ? 'claim ok' : 'claim bad';
      const title = c.verified ? ('검증 ✓ 출처: ' + c.sourceLabel) : '근거 없음 ✗ — 계산 JSON에서 이 수치를 찾지 못했습니다';
      html += '<span class="' + cls + '" data-block="' + blockId + '" data-i="' + i + '" title="' + escapeHtml(title) + '">' + escapeHtml(text.slice(c.start, c.end)) +
        '<sup class="ck">' + (c.verified ? '✓' : '✗') + '</sup></span>';
      pos = c.end;
    });
    html += escapeHtml(text.slice(pos));
    return html;
  }

  S.agent = {
    parseIntent: parseIntent, applyHints: applyHints, buildAssumptionJSON: buildAssumptionJSON,
    buildFacts: buildFacts, runAgent: runAgent, claimSpansHtml: claimSpansHtml,
    validateBlocks: validateBlocks,
    escapeHtml: escapeHtml, LLM_SYSTEM_PROMPT: LLM_SYSTEM_PROMPT
  };
})(typeof window !== 'undefined' ? window : globalThis);
