/*!
 * 사말 계산서 — providers.js
 * 선택적 LLM 연결(OpenRouter / Google Gemini). API 키는 사용자가 설정 창에서 직접 입력하며
 * 브라우저 localStorage에만 저장된다. 서버·저장소에 어떤 키도 하드코딩하지 않는다.
 * 키가 없으면 앱은 '데모(내장 규칙) 모드'로 100% 동작한다.
 */
(function (root) {
  'use strict';
  const S = (root.Samal = root.Samal || {});
  const SETTINGS_KEY = 'samal.settings.v1';

  const DEFAULTS = {
    mode: 'demo', // 'demo' | 'openrouter' | 'gemini'
    openrouter: { key: '', model: 'openai/gpt-4o-mini' },
    gemini: { key: '', model: 'gemini-2.0-flash' },
    dataSharing: { sendAssumptions: true }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function loadSettings() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return clone(DEFAULTS);
      const s = JSON.parse(raw);
      const out = clone(DEFAULTS);
      out.mode = s.mode === 'openrouter' || s.mode === 'gemini' ? s.mode : 'demo';
      if (s.openrouter) { out.openrouter.key = s.openrouter.key || ''; out.openrouter.model = s.openrouter.model || DEFAULTS.openrouter.model; }
      if (s.gemini) { out.gemini.key = s.gemini.key || ''; out.gemini.model = s.gemini.model || DEFAULTS.gemini.model; }
      return out;
    } catch (e) { return clone(DEFAULTS); }
  }
  function saveSettings(s) {
    try { root.localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) { /* 저장 불가 환경 */ }
  }
  function maskKey(k) {
    if (!k) return '';
    if (k.length <= 8) return '••••';
    return k.slice(0, 4) + '••••' + k.slice(-4);
  }
  function activeProviderLabel(settings) {
    if (settings.mode === 'openrouter') return 'OpenRouter · ' + settings.openrouter.model;
    if (settings.mode === 'gemini') return 'Gemini · ' + settings.gemini.model;
    return '데모 모드 (내장 규칙)';
  }

  async function postJSON(url, headers, body) {
    const res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* non-json */ }
    if (!res.ok) {
      const msg = json && json.error ? (json.error.message || JSON.stringify(json.error)) : (text || '').slice(0, 200);
      throw new Error('HTTP ' + res.status + ' — ' + msg);
    }
    return json;
  }

  async function callOpenRouter(settings, system, user) {
    const cfg = settings.openrouter;
    if (!cfg.key) throw new Error('OpenRouter API 키가 설정되어 있지 않습니다.');
    const body = {
      model: cfg.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.2,
      response_format: { type: 'json_object' }
    };
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + cfg.key,
      'X-Title': 'Samal Calculator'
    };
    const json = await postJSON('https://openrouter.ai/api/v1/chat/completions', headers, body);
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (!content) throw new Error('OpenRouter 응답에 내용이 없습니다.');
    return { text: content, model: json.model || cfg.model };
  }

  async function callGemini(settings, system, user) {
    const cfg = settings.gemini;
    if (!cfg.key) throw new Error('Gemini API 키가 설정되어 있지 않습니다.');
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(cfg.model) + ':generateContent';
    const body = {
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    };
    // 키는 URL이 아닌 헤더로만 전송한다 (로그·히스토리에 남지 않도록)
    const json = await postJSON(url, { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key }, body);
    const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
    const content = parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';
    if (!content) throw new Error('Gemini 응답에 내용이 없습니다.');
    return { text: content, model: cfg.model };
  }

  async function chat(settings, system, user) {
    if (settings.mode === 'openrouter') return callOpenRouter(settings, system, user);
    if (settings.mode === 'gemini') return callGemini(settings, system, user);
    throw new Error('데모 모드에서는 외부 LLM을 호출하지 않습니다.');
  }

  async function testConnection(settings) {
    const t0 = Date.now();
    try {
      const r = await chat(settings, 'You are a connection tester. Reply with JSON only: {"ok": true, "pong": "사말"}', '연결 테스트: JSON {"ok": true} 로만 답하세요.');
      const parsed = parseJSONLoose(r.text);
      return { ok: !!(parsed && parsed.ok), latencyMs: Date.now() - t0, model: r.model, sample: r.text.slice(0, 120) };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - t0, error: String(e && e.message ? e.message : e) };
    }
  }

  function parseJSONLoose(text) {
    if (!text) return null;
    let t = String(text).trim();
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    try { return JSON.parse(t); } catch (e) { /* try substring */ }
    const i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i >= 0 && j > i) { try { return JSON.parse(t.slice(i, j + 1)); } catch (e2) { return null; } }
    return null;
  }

  S.providers = {
    SETTINGS_KEY: SETTINGS_KEY, DEFAULTS: DEFAULTS,
    loadSettings: loadSettings, saveSettings: saveSettings, maskKey: maskKey,
    activeProviderLabel: activeProviderLabel,
    chat: chat, testConnection: testConnection, parseJSONLoose: parseJSONLoose
  };
})(typeof window !== 'undefined' ? window : globalThis);
