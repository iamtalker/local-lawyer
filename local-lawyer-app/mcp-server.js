#!/usr/bin/env node
// Local Lawyer MCP bridge. Uses the existing localhost HTTP API; no credentials
// or personal records are written to stdout (stdio is reserved for MCP JSON-RPC).
//
// 응답은 AI의 컨텍스트에 그대로 쌓이므로 JSON 대신 줄 단위 평문으로, 필요한 부분만 돌려준다.
// 판례는 기본이 요약 보기(brief)이고 find·sections·offset으로 필요한 대목만 더 읽는다.
'use strict';

const readline = require('node:readline');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = __dirname;
const baseUrl = process.env.LOCAL_LAWYER_URL || 'http://localhost:4173';
let startup = null;

async function ensureApi() {
  try {
    const response = await fetch(`${baseUrl}/api/status`);
    if (response.ok) return;
  } catch {}
  if (!startup) {
    startup = new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'server.js'), '--no-browser'], {
        cwd: root, detached: true, stdio: 'ignore', windowsHide: true
      });
      child.once('error', reject);
      child.unref();
      const startedAt = Date.now();
      const poll = async () => {
        try {
          const response = await fetch(`${baseUrl}/api/status`);
          if (response.ok) return resolve();
        } catch {}
        if (Date.now() - startedAt > 15000) return reject(new Error('로컬 변호사 검색 API를 시작하지 못했습니다.'));
        setTimeout(poll, 250);
      };
      poll();
    }).finally(() => { startup = null; });
  }
  await startup;
}

async function api(pathname, options = {}) {
  await ensureApi();
  const response = await fetch(new URL(pathname, baseUrl), options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `API 요청 실패 (${response.status})`);
  return body;
}

const str = { type: 'string' };
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const source = (extra) => ({ type: 'array', items: { type: 'object', properties: { title: str, date: str, sourceUrl: str, ...extra } } });
const FRAUD_LEVELS = ['high', 'suspect', 'caution', 'low', 'unknown'];

const tools = [
  { name: 'search_cases', description: '판례 검색. queries에 서로 다른 쟁점 검색어(명사 2~3개씩)를 한 번에 넣으면 검색어별 전체 건수와 중복 제거된 후보 목록을 돌려준다.', inputSchema: { type: 'object', properties: { queries: { type: 'array', items: str, maxItems: 6 }, limit: { ...int(1, 30), description: '검색어당 반환 건수, 기본 10' }, page: int(1, 1000), scope: { type: 'string', enum: ['1', '2'], description: '1 사건명, 2 본문(기본)' }, from: { ...str, description: 'YYYY-MM-DD, to와 함께' }, to: str, caseType: { ...str, description: '민사, 형사 등' } }, required: ['queries'] } },
  { name: 'get_case', description: '판례 읽기. 기본은 요약 보기(판시사항·판결요지·주문, 약 2,500자). 쟁점 대목은 find에 단어를 넣어 주변 문단만 읽고, 그래도 부족할 때만 sections나 offset으로 더 읽는다. 전문은 수만 자이므로 한 번에 읽지 않는다.', inputSchema: { type: 'object', properties: { id: str, find: { ...str, description: '쉼표로 구분한 단어. 본문에서 그 단어 주변만 반환' }, sections: { ...str, description: '쉼표 구분: order,holding,summary,facts,sentencing,reasoning,law' }, offset: { ...int(0, 10000000), description: '본문을 이 글자 위치부터 이어 읽기' }, maxChars: { ...int(200, 60000), description: '반환 글자 수 상한' } }, required: ['id'] } },
  { name: 'search_laws', description: '현행법령 검색.', inputSchema: { type: 'object', properties: { q: str, limit: int(1, 30), page: int(1, 1000), scope: { type: 'string', enum: ['1', '2'], description: '1 법령명(기본), 2 본문' } }, required: ['q'] } },
  { name: 'get_law', description: '법령 조문 읽기. articles에 조문 번호("347,347의2")를 넣거나 find에 단어를 넣어 해당 조문만 읽는다. 둘 다 없으면 조문 목차만 돌려준다.', inputSchema: { type: 'object', properties: { id: str, articles: str, find: str, maxChars: int(200, 60000) }, required: ['id'] } },
  { name: 'check_fraud', description: '"이거 사기인가요?" 질문의 출발점. 상황 설명을 사기 수법 사전과 대조하고 관련 판례 후보를 찾아 준다. 판정은 하지 않으며 quickCheck는 키워드 일치로 계산한 참고값이다.', inputSchema: { type: 'object', properties: { text: { ...str, description: '사용자가 설명한 상황' }, queries: { type: 'array', items: str, maxItems: 5, description: '직접 정한 판례 검색어. 생략하면 사전의 기본 검색어' }, limit: int(1, 10) }, required: ['text'] } },
  { name: 'get_research_history', description: '저장된 질문·답변 기록. q로 검색해 목록을 보고, id를 주면 그 기록의 답변과 근거를 읽는다. 새로 조사하기 전에 같은 쟁점의 기록이 있는지 확인한다.', inputSchema: { type: 'object', properties: { q: str, id: str, limit: int(1, 50) } } },
  { name: 'save_research_answer', description: '법률·사기 판정 답변을 마치기 직전에 호출해 기록한다. title은 질문 복사가 아닌 쟁점 요약. 사기 판정이면 fraudLevel을 넣는다. 확인하지 않은 근거는 넣지 않는다.', inputSchema: { type: 'object', properties: { title: str, question: { ...str, description: '사용자 질문 원문' }, answer: str, fraudLevel: { type: 'string', enum: FRAUD_LEVELS }, statutes: { type: 'array', items: { type: 'object', properties: { name: str, article: str, excerpt: str, sourceUrl: str } } }, cases: source({ court: str, number: str, holding: str }), news: source({ publisher: str, excerpt: str }) }, required: ['title', 'question', 'answer'] } }
];

const caseLine = (item) => `${item.id} | ${[item.court, item.date, item.number].filter(Boolean).join(' ')} | ${item.title}${item.type ? ` [${item.type}]` : ''}`;
const withQuery = (pathname, params) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => query.append(key, String(item)));
    else if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  return `${pathname}?${query}`;
};

async function callTool(name, args) {
  if (name === 'search_cases') {
    const queries = [...new Set((Array.isArray(args.queries) ? args.queries : [args.queries || args.q]).map((value) => String(value || '').trim()).filter(Boolean))];
    if (!queries.length) throw new Error('queries에 검색어를 하나 이상 넣어 주세요.');
    const data = await api(withQuery('/api/cases', { q: queries, compact: 1, limit: args.limit || 10, page: args.page, scope: args.scope, from: args.from, to: args.to, caseType: args.caseType }));
    const summary = data.queries || [{ q: data.query, total: data.total, returned: data.items.length }];
    const lines = summary.map((entry, index) => `검색 ${index + 1} "${entry.q}": 전체 ${entry.total ?? '?'}건, 반환 ${entry.returned}건`);
    if (data.queries) lines.push(`중복 제거 ${data.uniqueCount}건 (끝 숫자는 걸린 검색 번호)`);
    return [...lines, ...data.items.map((item) => caseLine(item) + (item.hits ? ` | ${item.hits.join(',')}` : ''))].join('\n');
  }
  if (name === 'get_case') {
    const data = await api(withQuery(`/api/cases/${encodeURIComponent(args.id)}`, { view: 'brief', find: args.find, sections: args.sections, offset: args.offset, maxChars: args.maxChars }));
    const notes = [`본문 ${data.contentLength}자`, `구간: ${data.availableSections.join(', ') || '없음'}`, `보기: ${data.mode}`];
    if (data.matches) notes.push(`일치: ${Object.entries(data.matches).map(([term, count]) => `${term} ${count}회`).join(', ')}`, `대목 ${data.shownPassages}/${data.totalPassages}개 표시`);
    if (data.nextOffset) notes.push(`이어 읽기 offset=${data.nextOffset}`);
    return `${caseLine(data)}\n${data.sourceUrl}\n${notes.join(' · ')}\n---\n${data.content || '(해당 내용 없음)'}`;
  }
  if (name === 'search_laws') {
    const data = await api(withQuery('/api/laws', { q: args.q, compact: 1, limit: args.limit || 10, page: args.page, scope: args.scope }));
    return [`"${data.query}": 전체 ${data.total ?? '?'}건, 반환 ${data.items.length}건`, ...data.items.map((item) => `${item.id} | ${item.lawType} | 시행 ${item.effective} | ${item.title}`)].join('\n');
  }
  if (name === 'get_law') {
    const data = await api(withQuery(`/api/laws/${encodeURIComponent(args.id)}`, { view: 'compact', articles: args.articles, find: args.find, maxChars: args.maxChars }));
    const notes = [`조문 ${data.articleCount}개`, `보기: ${data.mode === 'toc' ? '목차(articles나 find로 조문을 지정하세요)' : data.mode}`];
    if (data.missing?.length) notes.push(`없는 조문: ${data.missing.join(', ')}`);
    if (data.truncated) notes.push('잘림: maxChars를 늘리거나 범위를 좁히세요');
    return `${data.id} | ${data.title} | ${data.lawType} | 시행 ${data.effective}\n${data.sourceUrl}\n${notes.join(' · ')}\n---\n${data.content || '(해당 조문 없음)'}`;
  }
  if (name === 'check_fraud') {
    const data = await api('/api/fraud/evidence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: args.text, queries: args.queries, limit: args.limit }) });
    const lines = [`간이 점검(키워드 일치 참고값): ${data.quickCheck.level}${data.quickCheck.score === null ? '' : ` ${data.quickCheck.score}점`}`];
    if (data.notice) lines.push(data.notice);
    if (data.matchedSignals.length) lines.push(`걸린 위험 신호: ${data.matchedSignals.map((signal) => signal.label).join(' / ')}`);
    for (const type of data.matchedTypes) lines.push(`닮은 수법 [${type.id}] ${type.name}: ${type.summary}`, `  확인할 점: ${type.redFlags.join(' / ')}`, `  대응: ${type.actions.join(' / ')}`);
    if (!data.matchedTypes.length) lines.push('수법 사전에서 일치하는 유형 없음');
    lines.push(...data.searches.map((entry, index) => `검색 ${index + 1} "${entry.q}": 전체 ${entry.total}건, 반환 ${entry.returned}건`), `후보 ${data.candidateCount}건 중 상위 ${data.cases.length}건:`);
    for (const item of data.cases) lines.push(caseLine(item), ...(item.excerpt ? [`  ${item.excerpt.replace(/\n+/g, ' ')}`] : []));
    lines.push(`신고·상담: ${data.emergency.map((item) => `${item.label} ${item.contact}`).join(' / ')}`);
    return lines.join('\n');
  }
  if (name === 'get_research_history') {
    if (args.id) {
      const record = await api(`/api/research-history/${encodeURIComponent(args.id)}`);
      const sources = [
        ...(record.statutes || []).map((item) => `법령: ${[item.name, item.article].filter(Boolean).join(' ')}`),
        ...(record.cases || []).map((item) => `판례: ${[item.court, item.date, item.number, item.title].filter(Boolean).join(' ')}`),
        ...(record.news || []).map((item) => `뉴스: ${[item.publisher, item.date, item.title].filter(Boolean).join(' ')}`)
      ];
      return [`${record.title}${record.fraudLevel ? ` [사기 판정: ${record.fraudLevel}]` : ''} (${String(record.updatedAt || record.createdAt).slice(0, 10)})`, `질문: ${record.question}`, '---', record.answer, '---', ...sources].join('\n');
    }
    const data = await api(withQuery('/api/research-history', { compact: 1, q: args.q, limit: args.limit || 10 }));
    return [`기록 ${data.total}건 중 ${data.items.length}건`, ...data.items.map((item) => `${item.id} | ${item.date}${item.fraudLevel ? ` | 사기 판정 ${item.fraudLevel}` : ''} | ${item.title} | ${item.question}`)].join('\n');
  }
  if (name === 'save_research_answer') {
    if (!String(args.title || '').trim() || String(args.title).trim() === String(args.question || '').trim()) throw new Error('title에는 질문 문장이 아니라 쟁점 요약을 입력해야 합니다.');
    const result = await api('/api/research-history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ statutes: [], cases: [], news: [], ...args }) });
    return `저장됨 id=${result.id} updated=${result.updated ?? false} duplicate=${result.duplicate ?? false}`;
  }
  throw new Error(`알 수 없는 도구: ${name}`);
}

function reply(id, result, error) {
  const message = error
    ? { jsonrpc: '2.0', id, error: { code: -32000, message: String(error.message || error) } }
    : { jsonrpc: '2.0', id, result };
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', async line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  const { id, method, params = {} } = message;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'initialize') return reply(id, { protocolVersion: params.protocolVersion || '2024-11-05', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'local-lawyer', version: '1.1.0' } });
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools });
  if (method === 'tools/call') {
    try {
      // 같은 내용을 structuredContent로 한 번 더 싣지 않는다(컨텍스트가 두 배로 든다).
      return reply(id, { content: [{ type: 'text', text: await callTool(params.name, params.arguments || {}) }] });
    } catch (error) { return reply(id, { isError: true, content: [{ type: 'text', text: String(error.message || error) }] }); }
  }
  if (id !== undefined) return reply(id, null, new Error(`지원하지 않는 MCP 메서드: ${method}`));
});
