/*!
 * 사말 계산서 — templates.js
 * 3개 생활 결정 템플릿(전기차·가전·통신)의 가정 정의, 결정론적 모델, 데모 해설 생성기
 *
 * 모든 수치는 "참고 기준값(2026년, 가정)"이며 화면에서 수정할 수 있다.
 * 회계·법률·세무 자문이 아니며, 계약 전 실제 견적·요금표를 확인해야 한다.
 */
(function (root) {
  'use strict';
  const S = (root.Samal = root.Samal || {});
  const E = S.engine;
  const fmt = E.fmt;

  const UNIT_TEXT = {
    '만원': '만 원', '%': '%', '년': '년', '개월': '개월', 'km/일': 'km', 'km/L': 'km/L', 'km/kWh': 'km/kWh',
    '원/L': '원/L', '원/kWh': '원/kWh', 'kWh': 'kWh', '회선': '회선', '원/월': '원/월'
  };
  function unitText(u) { return UNIT_TEXT[u] || u || ''; }
  function beText(row) {
    const d = row.unit === '%' || row.unit === 'km/일' || row.unit === 'km/L' || row.unit === 'km/kWh' ? 1 : 0;
    return fmt(row.breakEven, d) + unitText(row.unit);
  }
  function sensRow(res, key) {
    return res.sensitivity.rows.find(function (r) { return r.key === key; }) || null;
  }
  function buildFlip(res) {
    const s = res.sensitivity, f = s.flip;
    const names20 = s.flip20.map(function (r) { return r.label; });
    let t;
    if (f) {
      t = '결론을 뒤집는 가정은 ' + f.label + '입니다. ' + beText(f) + (f.direction === 'below' ? ' 이하가 되면' : ' 이상이 되면') +
        ' 결론이 역전됩니다(현재 대비 ' + fmt(Math.abs(f.changePct), 1) + '% ' + (f.changePct < 0 ? '하락' : '상승') + ').';
    } else {
      t = '슬라이더 범위 안에서는 가정 하나만으로 결론이 뒤집히지 않습니다 — 판정이 견고합니다.';
    }
    const others = names20.filter(function (n) { return !(f && n === f.label); });
    if (others.length) t += ' ±20% 변동만으로 판정이 바뀌는 다른 가정: ' + others.join(', ') + '.';
    else if (!f) t += ' 어떤 가정을 ±20% 바꿔도 판정은 유지됩니다.';
    else t += ' 그 밖의 가정은 ±20% 바꿔도 판정이 유지됩니다.';
    return t;
  }

  /* ============================================================
   * ① 전기차 vs 휘발유차
   * ============================================================
   * A(유지) : 기존 휘발유차 계속 운행 — 초기투자는 현재 시장가치(매도하지 않는 기회비용)
   * B(구매) : 전기차 신차 구매 — 초기투자 = 구매가 − 보조금 + 취득세 등
   * 연간비용 : 연료(주행÷연비×단가) + 정비 + 보험·세금
   * 잔존가치 : 초기 가치 × (1−연 감가율)^보유기간
   */
  const evFields = [
    { key: 'years', label: '보유 기간', unit: '년', group: 'common', def: 5, min: 2, max: 12, step: 1, decimals: 0, sens: false, note: '몇 년 더 탈지' },
    { key: 'dailyKm', label: '하루 주행거리', unit: 'km/일', group: 'common', def: 40, min: 10, max: 150, step: 5, decimals: 1, sens: true, note: '연 주행거리 = 하루 주행거리 × 365' },
    { key: 'fuelPrice', label: '휘발유 가격', unit: '원/L', group: 'common', def: 1700, min: 1100, max: 2600, step: 10, decimals: 0, sens: true, note: '2026년 국내 평균 가정' },
    { key: 'elecPrice', label: '전력 단가', unit: '원/kWh', group: 'common', def: 250, min: 150, max: 450, step: 5, decimals: 0, sens: true, note: '완속·급속 혼합 가정' },
    { key: 'discountRate', label: '할인율', unit: '%', group: 'common', def: 5.0, min: 0, max: 10, step: 0.5, decimals: 1, sens: false, note: 'NPV 계산에만 사용' },
    { key: 'oldValue', label: '기존차 현재 시장가치', unit: '만원', group: 'A', def: 1200, min: 400, max: 3000, step: 50, decimals: 0, sens: true, note: '매도하지 않는 기회비용' },
    { key: 'oldKmpl', label: '기존차 연비', unit: 'km/L', group: 'A', def: 12.0, min: 7, max: 20, step: 0.5, decimals: 1, sens: true, note: '복합연비 가정' },
    { key: 'oldMaint', label: '기존차 연 정비비', unit: '만원', group: 'A', def: 60, min: 20, max: 200, step: 5, decimals: 0, sens: true, note: '1년차 기준' },
    { key: 'maintGrowth', label: '정비비 상승률', unit: '%', group: 'A', def: 8, min: 0, max: 15, step: 1, decimals: 0, sens: false, note: '노후차 정비비 연 상승' },
    { key: 'oldIns', label: '기존차 보험·세금', unit: '만원', group: 'A', def: 120, min: 50, max: 300, step: 5, decimals: 0, sens: true, note: '보험료 + 자동차세' },
    { key: 'oldDep', label: '기존차 연 감가율', unit: '%', group: 'A', def: 12, min: 5, max: 25, step: 0.5, decimals: 1, sens: true, note: '중고 시세 하락률' },
    { key: 'evPrice', label: '전기차 구매가', unit: '만원', group: 'B', def: 4100, min: 2500, max: 8000, step: 50, decimals: 0, sens: true, note: '보조금 차감 전 차량 가격' },
    { key: 'evSubsidy', label: '구매 보조금', unit: '만원', group: 'B', def: 550, min: 0, max: 1500, step: 10, decimals: 0, sens: true, note: '국비+지방비 가정' },
    { key: 'evTaxFee', label: '취득세 등 초기비용', unit: '만원', group: 'B', def: 140, min: 0, max: 300, step: 5, decimals: 0, sens: false, note: '취득세·등록비' },
    { key: 'evEff', label: '전기차 전비', unit: 'km/kWh', group: 'B', def: 5.5, min: 3.5, max: 8.0, step: 0.1, decimals: 1, sens: true, note: '복합 전비 가정' },
    { key: 'evMaint', label: '전기차 연 정비비', unit: '만원', group: 'B', def: 25, min: 5, max: 100, step: 5, decimals: 0, sens: false, note: '엔진 오일 등 없음' },
    { key: 'evIns', label: '전기차 보험·세금', unit: '만원', group: 'B', def: 130, min: 50, max: 300, step: 5, decimals: 0, sens: true, note: '보험료 + 자동차세' },
    { key: 'evDep', label: '전기차 연 감가율', unit: '%', group: 'B', def: 15, min: 5, max: 30, step: 0.5, decimals: 1, sens: true, note: '중고 시세 하락률' }
  ];

  const evTemplate = {
    id: 'ev', order: 1, name: '전기차 vs 휘발유차', short: '전기차', icon: '🚗', accent: '#2563EB', accentSoft: '#EAF1FF',
    tagline: '기존 휘발유차를 계속 탈까, 전기차로 바꿀까',
    optionA: { name: '기존 휘발유차 유지', short: '휘발유차 유지', icon: '⛽' },
    optionB: { name: '전기차 신차 구매', short: '전기차 구매', icon: '⚡' },
    fields: evFields,
    examples: [
      '수원 사는 2인 가구예요. 아반떼를 계속 탈지 전기차로 바꿀지 고민이에요. 하루 40km 출퇴근하고 5년 더 탈 생각이에요.'
    ],
    parseHints: {
      template: ['전기차', 'EV', '아반떼', '휘발유', '자동차', '차 바꿀', '차 교체'],
      year: /(\d+)\s*년/, daily: /(?:하루|매일|1일)[^\d]{0,6}(\d+)\s*(?:km|킬로)/i
    },
    getQuestions: function () {
      return [
        {
          id: 'q_years', field: 'years', text: '몇 년 더 탈 계획인가요?', sub: '보유 기간이 길수록 전기차의 연료비 절감이 누적됩니다.',
          options: [{ label: '3년', value: 3 }, { label: '5년', value: 5 }, { label: '7년', value: 7 }, { label: '10년', value: 10 }], unit: '년'
        },
        {
          id: 'q_daily', field: 'dailyKm', text: '하루 평균 주행거리는 몇 km인가요?', sub: '출퇴근·장거리 비중을 포함한 평균입니다.',
          options: [
            { label: '하루 20km', value: 20, sub: '연 7,300km' }, { label: '하루 40km', value: 40, sub: '연 14,600km' },
            { label: '하루 60km', value: 60, sub: '연 21,900km' }, { label: '하루 100km', value: 100, sub: '연 36,500km' }
          ], unit: 'km', custom: true
        },
        {
          id: 'q_charge', field: 'elecPrice', text: '주로 어디서 충전하나요?', sub: '충전 방식에 따라 전력 단가가 달라집니다.',
          options: [
            { label: '집 완속 위주', value: 190, sub: '190원/kWh 가정' },
            { label: '완속·급속 혼합', value: 250, sub: '250원/kWh 가정' },
            { label: '급속 위주', value: 380, sub: '380원/kWh 가정' }
          ], unit: '원/kWh'
        }
      ];
    },
    model: function (a) {
      const N = Math.round(a.years);
      const km = a.dailyKm * 365;
      const fuelYear = km / a.oldKmpl * a.fuelPrice / 10000;           // 만원/년
      const elecYear = km / a.evEff * a.elecPrice / 10000;              // 만원/년
      const opsA = [], opsB = [];
      for (let t = 1; t <= N; t++) {
        opsA.push(fuelYear + a.oldMaint * Math.pow(1 + a.maintGrowth / 100, t - 1) + a.oldIns);
        opsB.push(elecYear + a.evMaint + a.evIns);
      }
      const upfrontA = a.oldValue;
      const upfrontB = a.evPrice - a.evSubsidy + a.evTaxFee;
      const residualA = a.oldValue * Math.pow(1 - a.oldDep / 100, N);
      const residualB = a.evPrice * Math.pow(1 - a.evDep / 100, N);
      return {
        years: N, A: { upfront: upfrontA, ops: opsA, residual: residualA }, B: { upfront: upfrontB, ops: opsB, residual: residualB },
        derived: {
          kmPerYear: { value: Math.round(km), label: '연 주행거리', unit: 'km', family: 'km' },
          fuelYearA: { value: Math.round(fuelYear * 10) / 10, label: '기존차 연료비(년)', unit: '만원', family: 'man' },
          elecYearB: { value: Math.round(elecYear * 10) / 10, label: '전기차 충전비(년)', unit: '만원', family: 'man' }
        }
      };
    },
    explain: function (res, a) {
      const N = Math.round(a.years), v = res.verdict;
      const A = res.tcoA, B = res.tcoB, gap = res.tcoDiffAbs;
      let summary;
      if (v.code === 'buy') summary = N + '년 총소유비용(TCO)은 전기차 구매 ' + fmt(B) + '만 원, 기존 휘발유차 유지 ' + fmt(A) + '만 원입니다. 지금 조건에서는 ‘사라’ — 전기차가 ' + fmt(gap) + '만 원 유리합니다.';
      else if (v.code === 'keep') summary = N + '년 총소유비용(TCO)은 기존 휘발유차 유지 ' + fmt(A) + '만 원, 전기차 구매 ' + fmt(B) + '만 원입니다. 지금 조건에서는 ‘말라’ — 기존차 유지가 ' + fmt(gap) + '만 원 유리합니다.';
      else summary = N + '년 총소유비용(TCO)은 기존차 ' + fmt(A) + '만 원, 전기차 ' + fmt(B) + '만 원으로 차이가 ' + fmt(gap) + '만 원에 불과합니다. 지금 조건은 ‘박빙’입니다.';

      const bullets = [];
      const upDiff = res.upfrontDiff;
      bullets.push('전기차는 초기 투자가 ' + fmt(Math.abs(upDiff)) + '만 원 ' + (upDiff >= 0 ? '더 듭니다' : '덜 듭니다') + '(기존차 현재가치 ' + fmt(a.oldValue, 0) + '만 원을 매도하지 않는 기회비용으로 반영).');
      const opSav = res.opsSaving;
      bullets.push('대신 ' + N + '년간 연료·정비·보험에서 ' + fmt(Math.abs(opSav)) + '만 원을 ' + (opSav >= 0 ? '아낍니다' : '더 씁니다') + '(운영비 ' + fmt(res.opsTotalA) + '만 원 → ' + fmt(res.opsTotalB) + '만 원).');
      if (res.residualDiff >= 0) bullets.push(N + '년 뒤 잔존가치는 전기차 ' + fmt(res.residualB) + '만 원, 기존차 ' + fmt(res.residualA) + '만 원으로 전기차가 ' + fmt(res.residualDiff) + '만 원 더 높습니다.');
      else bullets.push(N + '년 뒤 잔존가치는 전기차 ' + fmt(res.residualB) + '만 원, 기존차 ' + fmt(res.residualA) + '만 원으로 기존차가 ' + fmt(Math.abs(res.residualDiff)) + '만 원 더 높습니다.');

      const caveat = '할인율 ' + fmt(a.discountRate, 1) + '%를 반영한 순현재가치(NPV)는 ' + (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만 원입니다. ' +
        (v.consistent ? '시간가치를 반영해도 같은 방향입니다.' : '시간가치를 반영하면 부호가 달라져, 초기 지출이 큰 이 결정은 박빙으로 보아야 합니다.');

      const flip = buildFlip(res);
      const checks = [
        '구매가·보조금·취득세는 차종·지역·시점에 따라 달라집니다. 계약 전 견적서로 확인하세요.',
        '보험료 ' + fmt(a.evIns, 0) + '만 원, 감가율 ' + fmt(a.evDep, 0) + '%는 가정값입니다. ' + N + '년 뒤 실제 중고 시세를 확인하세요.',
        (function () {
          const parts = [];
          const dk = sensRow(res, 'dailyKm'), fp = sensRow(res, 'fuelPrice');
          if (dk && dk.breakEven !== null) parts.push('하루 ' + fmt(dk.breakEven, 1) + 'km');
          if (fp && fp.breakEven !== null) parts.push('휘발유 ' + fmt(fp.breakEven, 0) + '원/L');
          if (!parts.length) return '실제 주행거리와 유가가 가정과 달라지면 결론도 달라집니다.';
          return parts.join(', ') + '가 손익분기점입니다. 실제 주행·유가가 이 값을 넘으면 결론이 바뀝니다.';
        })()
      ];
      return { summary: summary, bullets: bullets, caveat: caveat, flip: flip, checks: checks };
    }
  };

  /* ============================================================
   * ② 고효율 가전 교체 (에어컨 · 건조기 · 냉장고)
   * ============================================================ */
  const appFields = [
    { key: 'years', label: '사용 기간', unit: '년', group: 'common', def: 8, min: 3, max: 12, step: 1, decimals: 0, sens: false, note: '새 가전을 쓸 기간' },
    { key: 'elecRate', label: '전기요금 단가', unit: '원/kWh', group: 'common', def: 200, min: 100, max: 400, step: 5, decimals: 0, sens: true, note: '주택용 누진 구간 평균 가정' },
    { key: 'discountRate', label: '할인율', unit: '%', group: 'common', def: 5.0, min: 0, max: 10, step: 0.5, decimals: 1, sens: false, note: 'NPV 계산에만 사용' },
    { key: 'oldKwh', label: '기존 가전 연간 사용량', unit: 'kWh', group: 'A', def: 1800, min: 100, max: 4000, step: 20, decimals: 0, sens: true, note: '노후 가전 연간 전력량' },
    { key: 'repairOld', label: '기존 가전 연 수리·관리비', unit: '만원', group: 'A', def: 12, min: 0, max: 60, step: 1, decimals: 0, sens: true, note: '1년차 기준' },
    { key: 'repairGrowth', label: '수리비 상승률', unit: '%', group: 'A', def: 10, min: 0, max: 20, step: 1, decimals: 0, sens: false, note: '노후 가전 수리비 연 상승' },
    { key: 'price', label: '신제품 가격', unit: '만원', group: 'B', def: 190, min: 30, max: 600, step: 5, decimals: 0, sens: true, note: '보조금 차감 전' },
    { key: 'subsidy', label: '구매 보조금·환급', unit: '만원', group: 'B', def: 20, min: 0, max: 100, step: 5, decimals: 0, sens: true, note: '지자체·판매처 지원 가정' },
    { key: 'install', label: '설치·철거비', unit: '만원', group: 'B', def: 10, min: 0, max: 50, step: 1, decimals: 0, sens: false, note: '설치·폐가전 수거 포함' },
    { key: 'newKwh', label: '신제품 연간 사용량', unit: 'kWh', group: 'B', def: 820, min: 50, max: 4000, step: 10, decimals: 0, sens: true, note: '고효율(1등급) 가정' },
    { key: 'repairNew', label: '신제품 연 관리비', unit: '만원', group: 'B', def: 2, min: 0, max: 30, step: 1, decimals: 0, sens: true, note: '필터 청소 등' },
    { key: 'dep', label: '신제품 연 감가율', unit: '%', group: 'B', def: 15, min: 5, max: 30, step: 0.5, decimals: 1, sens: true, note: '중고 시세 하락률' }
  ];

  const appTemplate = {
    id: 'appliance', order: 2, name: '고효율 가전 교체', short: '가전', icon: '❄️', accent: '#0D9488', accentSoft: '#E6F7F4',
    tagline: '노후 가전을 계속 쓸까, 고효율 신제품으로 바꿀까',
    optionA: { name: '기존 가전 계속 사용', short: '기존 가전 유지', icon: '🔌' },
    optionB: { name: '고효율 신제품 교체', short: '신제품 교체', icon: '✨' },
    fields: appFields,
    variants: [
      { id: 'ac', label: '에어컨', icon: '❄️', def: { years: 8, oldKwh: 1800, newKwh: 820, price: 190, subsidy: 20, install: 10, repairOld: 12, repairNew: 2, repairGrowth: 10, dep: 15 } },
      { id: 'dryer', label: '건조기', icon: '🧺', def: { years: 8, oldKwh: 440, newKwh: 210, price: 110, subsidy: 0, install: 5, repairOld: 3, repairNew: 1, repairGrowth: 8, dep: 15 } },
      { id: 'fridge', label: '냉장고', icon: '🧊', def: { years: 10, oldKwh: 700, newKwh: 350, price: 160, subsidy: 10, install: 3, repairOld: 5, repairNew: 1, repairGrowth: 8, dep: 15 } }
    ],
    examples: [
      '2017년산 에어컨이 전기요금을 너무 많이 먹어요. 고효율 인버터 에어컨으로 바꿀지 고민이에요.'
    ],
    parseHints: { template: ['에어컨', '건조기', '냉장고', '가전', '제습기', '인버터'], variant: { '에어컨': 'ac', '건조기': 'dryer', '냉장고': 'fridge' }, year: /(\d+)\s*년/ },
    getQuestions: function (variantId) {
      const v = this.variants.find(function (x) { return x.id === variantId; }) || this.variants[0];
      const k = v.def.oldKwh;
      const r10 = function (x) { return Math.round(x / 10) * 10; };
      return [
        {
          id: 'q_years', field: 'years', text: '새 가전을 몇 년 쓸 계획인가요?', sub: '에어컨·건조기 8년, 냉장고 10년을 기본 가정으로 둡니다.',
          options: [{ label: '5년', value: 5 }, { label: '8년', value: 8 }, { label: '10년', value: 10 }, { label: '12년', value: 12 }], unit: '년'
        },
        {
          id: 'q_usage', field: 'oldKwh', text: '기존 가전을 평소 얼마나 쓰나요?', sub: '사용량에 맞춰 기존 가전의 연간 전력량을 조정합니다.',
          options: [
            { label: '적게 씀', value: r10(k * 0.75), sub: '월 5시간 이하 가정' },
            { label: '보통', value: k, sub: '기본 가정' },
            { label: '많이 씀', value: r10(k * 1.35), sub: '매일 장시간 가동' }
          ], unit: 'kWh'
        },
        {
          id: 'q_rate', field: 'elecRate', text: '전기요금 단가를 어느 수준으로 볼까요?', sub: '주택용 누진 구간의 평균 단가입니다.',
          options: [
            { label: '저렴하게', value: 150, sub: '150원/kWh 가정' },
            { label: '보통', value: 200, sub: '200원/kWh 가정' },
            { label: '높게', value: 250, sub: '250원/kWh 가정' }
          ], unit: '원/kWh'
        }
      ];
    },
    model: function (a) {
      const N = Math.round(a.years);
      const oldYear = a.oldKwh * a.elecRate / 10000;
      const newYear = a.newKwh * a.elecRate / 10000;
      const opsA = [], opsB = [];
      for (let t = 1; t <= N; t++) {
        opsA.push(oldYear + a.repairOld * Math.pow(1 + a.repairGrowth / 100, t - 1));
        opsB.push(newYear + a.repairNew);
      }
      const upfrontA = 0;
      const upfrontB = a.price - a.subsidy + a.install;
      const residualA = 0;
      const residualB = a.price * Math.pow(1 - a.dep / 100, N);
      const elecSaveYear = oldYear - newYear;
      const elecSaveTotal = elecSaveYear * N;
      const repairSaveTotal = E.sum(opsA) - E.sum(opsB) - elecSaveTotal;
      return {
        years: N, A: { upfront: upfrontA, ops: opsA, residual: residualA }, B: { upfront: upfrontB, ops: opsB, residual: residualB },
        derived: {
          elecYearOld: { value: Math.round(oldYear * 10) / 10, label: '기존 가전 연 전기요금', unit: '만원', family: 'man' },
          elecYearNew: { value: Math.round(newYear * 10) / 10, label: '신제품 연 전기요금', unit: '만원', family: 'man' },
          elecSaveYear: { value: Math.round(elecSaveYear * 10) / 10, label: '연간 전기요금 절감', unit: '만원', family: 'man' },
          elecSaveTotal: { value: Math.round(elecSaveTotal * 10) / 10, label: '기간 전기요금 절감', unit: '만원', family: 'man' },
          repairSaveTotal: { value: Math.round(repairSaveTotal * 10) / 10, label: '기간 수리·관리비 절감', unit: '만원', family: 'man' },
          kwhSavingYear: { value: Math.round((a.oldKwh - a.newKwh)), label: '연간 절감 전력량', unit: 'kWh', family: 'kwh' }
        }
      };
    },
    explain: function (res, a) {
      const N = Math.round(a.years), v = res.verdict, d = res.derived;
      const A = res.tcoA, B = res.tcoB, gap = res.tcoDiffAbs;
      let summary;
      if (v.code === 'buy') summary = N + '년 총소유비용(TCO)은 고효율 신제품 교체 ' + fmt(B) + '만 원, 기존 가전 유지 ' + fmt(A) + '만 원입니다. 지금 조건에서는 ‘사라’ — 신제품 교체가 ' + fmt(gap) + '만 원 유리합니다.';
      else if (v.code === 'keep') summary = N + '년 총소유비용(TCO)은 기존 가전 유지 ' + fmt(A) + '만 원, 신제품 교체 ' + fmt(B) + '만 원입니다. 지금 조건에서는 ‘말라’ — 기존 가전 유지가 ' + fmt(gap) + '만 원 유리합니다.';
      else summary = N + '년 총소유비용(TCO)은 기존 가전 ' + fmt(A) + '만 원, 신제품 ' + fmt(B) + '만 원으로 차이가 ' + fmt(gap) + '만 원에 불과합니다. 지금 조건은 ‘박빙’입니다.';

      const bullets = [];
      bullets.push('신제품은 초기 비용(구매가 − 보조금 + 설치비)이 ' + fmt(res.upfrontB, 0) + '만 원 듭니다.');
      bullets.push('전기요금은 연간 ' + fmt(d.elecSaveYear.value) + '만 원, ' + N + '년간 ' + fmt(d.elecSaveTotal.value) + '만 원을 아낍니다(연간 ' + fmt(d.kwhSavingYear.value, 0) + 'kWh 절감 가정).');
      bullets.push('수리·관리비 절감은 기간 중 ' + fmt(Math.abs(d.repairSaveTotal.value)) + '만 원, ' + N + '년 뒤 잔존가치는 ' + fmt(res.residualB) + '만 원으로 반영했습니다.');
      if (res.paybackYears !== null) bullets.push('초기 비용 회수기간은 ' + fmt(res.paybackYears, 1) + '년(약 ' + fmt(res.paybackMonths, 0) + '개월)입니다.');
      else if (res.paybackEstimate !== null) bullets.push('보유기간 ' + N + '년 안에는 초기 비용을 회수하지 못합니다(추정 ' + fmt(res.paybackEstimate, 1) + '년).');

      const caveat = '할인율 ' + fmt(a.discountRate, 1) + '%를 반영한 순현재가치(NPV)는 ' + (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만 원입니다. ' +
        (v.consistent ? '시간가치를 반영해도 같은 방향입니다.' : '시간가치를 반영하면 부호가 달라져 박빙으로 보아야 합니다.');

      const flip = buildFlip(res);

      const checks = [
        '실제 전력 사용량은 모델·설치 환경·사용 습관에 따라 크게 다릅니다.',
        '보조금·환급 제도는 지자체·판매처·시점에 따라 달라집니다. 구매 전 신청 조건을 확인하세요.',
        (function () {
          const er = sensRow(res, 'elecRate');
          if (er && er.breakEven !== null) return '전기요금 ' + beText(er) + (er.direction === 'below' ? ' 이하' : ' 이상') + '가 손익분기점입니다. 실제 요금이 이 값과 다르면 결론이 바뀝니다.';
          return '전기요금 단가가 가정과 달라지면 회수기간이 크게 달라집니다.';
        })()
      ];
      return { summary: summary, bullets: bullets, caveat: caveat, flip: flip, checks: checks };
    }
  };

  /* ============================================================
   * ③ 알뜰폰 vs 통신 3사 결합 요금제
   * ============================================================ */
  const telFields = [
    { key: 'years', label: '비교 기간(약정)', unit: '년', group: 'common', def: 2, min: 1, max: 5, step: 1, decimals: 0, sens: false, note: '약정 주기 24개월 가정' },
    { key: 'lines', label: '함께 결합할 회선 수', unit: '회선', group: 'common', def: 2, min: 1, max: 5, step: 1, decimals: 0, sens: true, sensStep: 1, note: '휴대폰 회선 수' },
    { key: 'carrierPlan', label: '3사 월 요금제', unit: '원/월', group: 'A', def: 55000, min: 25000, max: 120000, step: 1000, decimals: 0, sens: true, note: '회선당 5G 요금제' },
    { key: 'bundleDiscount', label: '3사 결합 할인', unit: '원/월', group: 'A', def: 35000, min: 0, max: 100000, step: 1000, decimals: 0, sens: true, note: '인터넷·TV·가족 결합 합계' },
    { key: 'discountRate', label: '할인율', unit: '%', group: 'common', def: 5.0, min: 0, max: 10, step: 0.5, decimals: 1, sens: false, note: 'NPV 계산에만 사용' },
    { key: 'internetFee', label: '인터넷 월 요금', unit: '원/월', group: 'common', def: 33000, min: 0, max: 80000, step: 1000, decimals: 0, sens: false, note: '양쪽 동일하게 유지' },
    { key: 'tvFee', label: 'TV 월 요금', unit: '원/월', group: 'common', def: 15000, min: 0, max: 60000, step: 1000, decimals: 0, sens: false, note: '양쪽 동일하게 유지' },
    { key: 'mvnoPlan', label: '알뜰폰 월 요금제', unit: '원/월', group: 'B', def: 28000, min: 8000, max: 80000, step: 1000, decimals: 0, sens: true, note: '회선당 정상가(프로모션 종료 후)' },
    { key: 'promoDiscount', label: '알뜰폰 프로모션 할인', unit: '원/월', group: 'B', def: 5000, min: 0, max: 30000, step: 1000, decimals: 0, sens: true, note: '회선당·프로모션 기간 한정' },
    { key: 'promoMonths', label: '프로모션 기간', unit: '개월', group: 'B', def: 6, min: 0, max: 24, step: 1, decimals: 0, sens: false, note: '할인 적용 개월' },
    { key: 'switchCost', label: '초기 전환비용', unit: '만원', group: 'B', def: 1, min: 0, max: 20, step: 0.5, decimals: 1, sens: false, note: '유심비 등' }
  ];

  const telTemplate = {
    id: 'telecom', order: 3, name: '알뜰폰 vs 통신 3사 결합', short: '통신', icon: '📱', accent: '#7C3AED', accentSoft: '#F1EBFF',
    tagline: '통신 3사 결합 요금제를 계속 쓸까, 알뜰폰으로 바꿀까',
    optionA: { name: '통신 3사 결합 유지', short: '3사 결합 유지', icon: '🏢' },
    optionB: { name: '알뜰폰 전환', short: '알뜰폰 전환', icon: '📶' },
    fields: telFields,
    examples: [
      '가족 2명이 통신 3사 결합 요금제를 쓰는데, 알뜰폰으로 바꾸면 한 달에 얼마나 아낄까요?'
    ],
    parseHints: { template: ['알뜰폰', 'MVNO', '통신', '요금제', '결합'], lines: /(\d+)\s*(?:명|회선|인)/, year: /(\d+)\s*년/ },
    getQuestions: function () {
      return [
        {
          id: 'q_lines', field: 'lines', text: '함께 결합할 휴대폰 회선은 몇 개인가요?', sub: '가족 결합 인원수입니다.',
          options: [{ label: '1회선', value: 1 }, { label: '2회선', value: 2 }, { label: '3회선', value: 3 }, { label: '4회선', value: 4 }], unit: '회선'
        },
        {
          id: 'q_tier', text: '주로 쓰는 요금제 수준은 어느 쪽인가요?', sub: '3사와 알뜰폰의 해당 요금제를 함께 설정합니다.', setField: true,
          options: [
            { label: '가벼움 (5GB)', set: { carrierPlan: 36000, mvnoPlan: 12000 }, sub: '3사 3.6만 · 알뜰 1.2만' },
            { label: '표준 (15GB)', set: { carrierPlan: 55000, mvnoPlan: 28000 }, sub: '3사 5.5만 · 알뜰 2.8만' },
            { label: '무제한', set: { carrierPlan: 78000, mvnoPlan: 45000 }, sub: '3사 7.8만 · 알뜰 4.5만' }
          ], unit: '원/월'
        },
        {
          id: 'q_bundle', text: '인터넷·TV도 3사 결합에 묶여 있나요?', sub: '결합 할인과 인터넷·TV 요금을 함께 설정합니다.', setFields: true,
          options: [
            { label: '인터넷·TV 포함', set: { internetFee: 33000, tvFee: 15000, bundleDiscount: 35000 }, sub: '결합 할인 3.5만 원 가정' },
            { label: '인터넷만 결합', set: { internetFee: 33000, tvFee: 0, bundleDiscount: 20000 }, sub: '결합 할인 2만 원 가정' },
            { label: '모바일만', set: { internetFee: 0, tvFee: 0, bundleDiscount: 15000 }, sub: '인터넷·TV는 별도 가입' }
          ], unit: '원/월'
        }
      ];
    },
    model: function (a) {
      const N = Math.round(a.years);
      const monthlyA = a.lines * a.carrierPlan + a.internetFee + a.tvFee - a.bundleDiscount;
      const monthlyB = a.lines * a.mvnoPlan + a.internetFee + a.tvFee;
      const opsA = [], opsB = [];
      for (let t = 1; t <= N; t++) {
        opsA.push(monthlyA * 12 / 10000);
        const promoMonthsThisYear = Math.max(0, Math.min(12, a.promoMonths - 12 * (t - 1)));
        opsB.push((monthlyB * 12 - a.promoDiscount * a.lines * promoMonthsThisYear) / 10000);
      }
      return {
        years: N, A: { upfront: 0, ops: opsA, residual: 0 }, B: { upfront: a.switchCost, ops: opsB, residual: 0 },
        derived: {
          monthlyA: { value: Math.round(monthlyA), label: '3사 월요금 합계', unit: '원/월', family: 'wonMonth' },
          monthlyB: { value: Math.round(monthlyB), label: '알뜰폰 월요금 합계', unit: '원/월', family: 'wonMonth' },
          monthlySaving: { value: Math.round(monthlyA - monthlyB), label: '월 절감액(프로모션 전)', unit: '원/월', family: 'wonMonth' },
          promoTotal: { value: Math.round(a.promoDiscount * a.lines * a.promoMonths / 10000 * 10) / 10, label: '프로모션 할인 합계', unit: '만원', family: 'man' }
        }
      };
    },
    explain: function (res, a) {
      const N = Math.round(a.years), v = res.verdict, d = res.derived;
      const A = res.tcoA, B = res.tcoB, gap = res.tcoDiffAbs;
      let summary;
      if (v.code === 'buy') summary = N + '년 총지출은 통신 3사 결합 ' + fmt(A) + '만 원, 알뜰폰 전환 ' + fmt(B) + '만 원입니다. 지금 조건에서는 ‘사라’ — 알뜰폰 전환이 ' + fmt(gap) + '만 원 유리합니다.';
      else if (v.code === 'keep') summary = N + '년 총지출은 통신 3사 결합 ' + fmt(A) + '만 원, 알뜰폰 전환 ' + fmt(B) + '만 원입니다. 지금 조건에서는 ‘말라’ — 3사 결합 유지가 ' + fmt(gap) + '만 원 유리합니다.';
      else summary = N + '년 총지출은 3사 결합 ' + fmt(A) + '만 원, 알뜰폰 ' + fmt(B) + '만 원으로 차이가 ' + fmt(gap) + '만 원에 불과합니다. 지금 조건은 ‘박빙’입니다.';

      const bullets = [];
      bullets.push('통신 3사 결합은 월 ' + fmt(d.monthlyA.value, 0) + '원(' + a.lines + '회선 기준), 알뜰폰은 월 ' + fmt(d.monthlyB.value, 0) + '원입니다.');
      bullets.push('월 절감액은 ' + fmt(d.monthlySaving.value, 0) + '원이고, 알뜰폰 프로모션 할인은 기간 중 ' + fmt(d.promoTotal.value) + '만 원으로 반영했습니다.');
      bullets.push('초기 전환비용은 ' + fmt(a.switchCost, 1) + '만 원이며, ' + (res.paybackYears !== null ? (res.paybackYears < 1 ? '첫 달 절감액으로 즉시 회수됩니다(약 ' + fmt(res.paybackMonths, 1) + '개월).' : '회수기간은 ' + fmt(res.paybackYears, 1) + '년입니다.') : '보유기간 안에 회수되지 않습니다.'));

      const caveat = '할인율 ' + fmt(a.discountRate, 1) + '%를 반영한 순현재가치(NPV)는 ' + (res.npv >= 0 ? '+' : '−') + fmt(res.npvAbs) + '만 원입니다. ' +
        (v.consistent ? '시간가치를 반영해도 같은 방향입니다.' : '시간가치를 반영하면 부호가 달라져 박빙으로 보아야 합니다.');

      const flip = buildFlip(res);

      const checks = [
        '알뜰폰 프로모션은 ' + fmt(a.promoMonths, 0) + '개월 뒤 끝나고 정상가로 오릅니다. 종료 후 월요금을 꼭 확인하세요.',
        '데이터 품질·속도 제한·고객센터·로밍 같은 비금전 요소는 계산에 포함하지 않았습니다.',
        '약정 할인·사은품·결합 조건은 통신사·판매점마다 다릅니다. 가입 전 약관을 확인하세요.'
      ];
      return { summary: summary, bullets: bullets, caveat: caveat, flip: flip, checks: checks };
    }
  };

  const TEMPLATES = [evTemplate, appTemplate, telTemplate];
  const byId = {}; TEMPLATES.forEach(function (t) { byId[t.id] = t; });

  function defaults(template, variantId) {
    const a = {}; const f = {};
    template.fields.forEach(function (x) { a[x.key] = x.def; });
    if (template.variants) {
      const v = template.variants.find(function (x) { return x.id === variantId; }) || template.variants[0];
      Object.keys(v.def).forEach(function (k) { a[k] = v.def[k]; });
    }
    return a;
  }
  function applyVariant(template, a, variantId) {
    const v = template.variants.find(function (x) { return x.id === variantId; });
    if (!v) return a;
    const b = Object.assign({}, a);
    Object.keys(v.def).forEach(function (k) { b[k] = v.def[k]; });
    return b;
  }
  function field(template, key) { return template.fields.find(function (f) { return f.key === key; }); }

  S.templates = { list: TEMPLATES, byId: byId, defaults: defaults, applyVariant: applyVariant, field: field, beText: beText, unitText: unitText };
})(typeof window !== 'undefined' ? window : globalThis);
