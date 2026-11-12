// 사기 수법 사전(fraud-patterns.json)과 키워드 대조로 계산하는 간이 점검.
// 문맥은 이해하지 못한다. 정식 판정은 이 도구를 쓰는 AI 에이전트가 판례를 읽고 내린다.
'use strict';
const patterns = require('./fraud-patterns.json');

const LEVELS = ['high', 'suspect', 'caution', 'low', 'unknown'];
const FRAUD_TITLE = /사기|편취|유사수신|전기통신금융|전자금융거래|공갈|횡령|배임|방문판매|자본시장|특정경제범죄|보증금|대여금|손해배상|부당이득/;
const isFraudTitle = (title) => FRAUD_TITLE.test(String(title || ''));

function matchPatterns(text) {
  const haystack = String(text || '').toLowerCase().replace(/\s+/g, ' ');
  const compact = haystack.replace(/ /g, '');
  const hit = (keyword) => {
    const needle = keyword.toLowerCase();
    // 띄어쓰기 차이("안전 계좌"/"안전계좌")는 여러 단어 키워드에서만 무시한다.
    // 한 단어 키워드까지 공백을 무시하면 "넣었고 수익이"가 "고수익"으로 잡힌다.
    return haystack.includes(needle) || (needle.includes(' ') && compact.includes(needle.replace(/ /g, '')));
  };
  const types = patterns.types
    .map((type) => ({ type, hits: type.keywords.filter(hit) }))
    .filter((entry) => entry.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);
  const signals = patterns.universalSignals
    .map((signal) => ({ signal, hits: signal.keywords.filter(hit) }))
    .filter((entry) => entry.hits.length > 0);
  return { types, signals };
}

function check(text) {
  const { types, signals } = matchPatterns(text);
  const signalScore = signals.reduce((sum, entry) => sum + entry.signal.weight, 0);
  const typeScore = types.length ? Math.min(types[0].hits.length, 4) * 2 : 0;
  const score = Math.min(95, signalScore * 7 + typeScore * 5);
  let level = 'unknown';
  if (signals.length || types.length) level = score >= 60 ? 'high' : score >= 35 ? 'suspect' : 'caution';
  const top = types.slice(0, 3);
  return {
    level,
    score: level === 'unknown' ? null : score,
    headline: {
      high: '알려진 사기 수법의 위험 신호가 여러 개 겹칩니다.',
      suspect: '사기 수법과 겹치는 신호가 있습니다. 돈을 보내기 전에 확인이 필요합니다.',
      caution: '일부 표현이 알려진 수법과 겹칩니다. 아래 확인 사항을 점검해 보세요.',
      unknown: '입력하신 내용에서 알려진 수법의 키워드를 찾지 못했습니다.',
    }[level],
    matchedTypes: top.map(({ type, hits }) => ({ id: type.id, name: type.name, summary: type.summary, redFlags: type.redFlags, actions: type.actions, matchedKeywords: hits })),
    matchedSignals: signals.map(({ signal, hits }) => ({ label: signal.label, matchedKeywords: hits })),
    searchQueries: [...new Set(top.slice(0, 2).flatMap(({ type }) => type.caseQueries))].slice(0, 4),
  };
}

function publicPatterns() {
  return {
    types: patterns.types.map(({ id, name, summary, redFlags, actions, caseQueries }) => ({ id, name, summary, redFlags, actions, caseQueries })),
    universalSignals: patterns.universalSignals.map(({ id, label }) => ({ id, label })),
    emergency: patterns.emergency,
  };
}

module.exports = { LEVELS, isFraudTitle, check, publicPatterns, emergency: patterns.emergency };
