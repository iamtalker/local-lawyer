// MCP 서버를 실제로 띄워, 법률 질문 하나에 답하는 시나리오에서 도구 응답이 몇 바이트인지 잰다.
// AI의 실제 토큰 수는 알 수 없으므로 응답 바이트를 대리 지표로 쓴다. 응답 본문은 출력하지 않는다.
// 사용법: node scripts/measure-mcp.js ["검색어1,검색어2,검색어3"] ["find 단어"]
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');
const queries = (process.argv[2] || '전세사기 보증금 편취,임대차보증금 편취 기망,보증금 반환 능력 사기').split(',').map((value) => value.trim()).filter(Boolean);
const findTerms = process.argv[3] || '기망,변제';
const child = spawn(process.execPath, [path.join(root, 'mcp-server.js')], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
let buffer = '';
let nextId = 1;
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    waiting.get(message.id)?.({ message, bytes: Buffer.byteLength(line) });
  }
});
const rpc = (method, params) => new Promise((resolve) => {
  const id = nextId++;
  waiting.set(id, resolve);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
});
let total = 0;
async function call(label, name, args) {
  const { message, bytes } = await rpc('tools/call', { name, arguments: args });
  const text = message.result?.content?.[0]?.text || '';
  total += bytes;
  console.log(`${String(bytes).padStart(8)} B | ${label}${message.result?.isError ? ` | 오류: ${text.slice(0, 120)}` : ''}`);
  return text;
}

(async () => {
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'measure-mcp', version: '1' } });
  const list = await rpc('tools/list', {});
  console.log(`${String(list.bytes).padStart(8)} B | 도구 목록 (세션마다 드는 고정 비용, 합계 제외)`);
  const found = await call(`판례 검색 ${queries.length}개 검색어`, 'search_cases', { queries, limit: 10 });
  const ids = [...found.matchAll(/^(\d{4,8}) \|/gm)].map((match) => match[1]).slice(0, 6);
  for (const id of ids) await call(`판례 ${id} 요약 보기`, 'get_case', { id });
  for (const id of ids.slice(0, 3)) await call(`판례 ${id} find "${findTerms}"`, 'get_case', { id, find: findTerms });
  const laws = await call('법령 검색 "형법"', 'search_laws', { q: '형법', limit: 10 });
  const lawId = (laws.match(/^(\d{4,8}) \|[^\n]*\| 형법$/m) || laws.match(/^(\d{4,8}) \|/m))?.[1];
  if (lawId) await call(`법령 ${lawId} 제347조`, 'get_law', { id: lawId, articles: '347' });
  await call('기록 검색 "사기"', 'get_research_history', { q: '사기', limit: 10 });
  console.log(`${String(total).padStart(8)} B | 합계`);
  child.kill();
})().catch((error) => {
  console.error(error.message);
  child.kill();
  process.exit(1);
});
