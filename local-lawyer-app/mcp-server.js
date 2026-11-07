#!/usr/bin/env node
// Local Lawyer MCP bridge. Uses the existing localhost HTTP API; no credentials
// or personal records are written to stdout (stdio is reserved for MCP JSON-RPC).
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

const tools = [
  { name: 'search_cases', description: '로컬 법제처 판례 검색. 법률 질문에 답할 때 서로 다른 쟁점 검색어로 반복 호출하고, total과 반환 후보 수를 기록하세요.', inputSchema: { type: 'object', properties: { q: { type: 'string', description: '판례 검색어' }, page: { type: 'integer', minimum: 1, default: 1 }, limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 }, scope: { type: 'string', enum: ['1', '2'], description: '1 제목, 2 본문' } }, required: ['q'] } },
  { name: 'search_laws', description: '로컬 법제처 현행법령 검색. 답변에 적용되는 조문과 시행 중인 법령을 확인하세요.', inputSchema: { type: 'object', properties: { q: { type: 'string', description: '법령명 또는 조문 검색어' }, page: { type: 'integer', minimum: 1, default: 1 }, limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 }, scope: { type: 'string', enum: ['1', '2'], description: '1 법령명, 2 본문' } }, required: ['q'] } },
  { name: 'get_case', description: '판례 원문과 필요한 구간을 조회합니다. 인용하기 전에 사건번호, 법원, 선고일, 주문 및 쟁점 판단을 확인하세요.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, sections: { type: 'string', description: '쉼표 구분: order,holding,summary,facts,sentencing,reasoning,law' } }, required: ['id'] } },
  { name: 'get_law', description: '법령 상세와 조문 원문을 조회합니다.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'save_research_answer', description: '법률 리서치 답변을 마무리하기 직전에 반드시 호출해 질문, 요약 제목, 최종 답변, 확인한 법령·판례·뉴스를 로컬 기록에 저장합니다. 성공 응답의 id와 updated를 확인하고 사용자에게 기록됐다고 말하세요. title은 질문 문장 복사가 아니라 쟁점 요약이어야 합니다.', inputSchema: { type: 'object', properties: { title: { type: 'string', description: '질문을 복사하지 않은 간결한 쟁점 요약 제목' }, question: { type: 'string' }, answer: { type: 'string' }, statutes: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, article: { type: 'string' }, excerpt: { type: 'string' }, sourceUrl: { type: 'string' } }, required: ['name', 'article', 'excerpt', 'sourceUrl'] } }, cases: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, court: { type: 'string' }, number: { type: 'string' }, date: { type: 'string' }, holding: { type: 'string' }, sourceUrl: { type: 'string' } }, required: ['title', 'court', 'number', 'date', 'holding', 'sourceUrl'] } }, news: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, publisher: { type: 'string' }, date: { type: 'string' }, excerpt: { type: 'string' }, sourceUrl: { type: 'string' } }, required: ['title', 'publisher', 'date', 'excerpt', 'sourceUrl'] } } }, required: ['title', 'question', 'answer', 'statutes', 'cases', 'news'] } },
  { name: 'get_research_history', description: '최근 로컬 리서치 기록을 검색합니다.', inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } } } }
];

async function callTool(name, args) {
  if (name === 'search_cases' || name === 'search_laws') {
    const query = new URLSearchParams({ q: args.q, page: String(args.page || 1), limit: String(args.limit || 10) });
    if (args.scope) query.set('scope', args.scope);
    return api(`/api/${name === 'search_cases' ? 'cases' : 'laws'}?${query}`);
  }
  if (name === 'get_case') return api(`/api/cases/${encodeURIComponent(args.id)}${args.sections ? `?sections=${encodeURIComponent(args.sections)}` : ''}`);
  if (name === 'get_law') return api(`/api/laws/${encodeURIComponent(args.id)}`);
  if (name === 'save_research_answer') {
    if (!String(args.title || '').trim() || args.title.trim() === args.question.trim()) throw new Error('title에는 질문 문장이 아니라 쟁점 요약을 입력해야 합니다.');
    const result = await api('/api/research-history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
    return { ok: result.ok ?? true, id: result.id, updated: result.updated ?? false, duplicate: result.duplicate ?? false, title: result.title || args.title };
  }
  if (name === 'get_research_history') {
    const query = new URLSearchParams({ limit: String(args.limit || 10) });
    if (args.q) query.set('q', args.q);
    return api(`/api/research-history?${query}`);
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
  if (method === 'initialize') return reply(id, { protocolVersion: params.protocolVersion || '2024-11-05', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'local-lawyer', version: '1.0.0' } });
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools });
  if (method === 'tools/call') {
    try {
      const result = await callTool(params.name, params.arguments || {});
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
    } catch (error) { return reply(id, { isError: true, content: [{ type: 'text', text: String(error.message || error) }] }); }
  }
  if (id !== undefined) return reply(id, null, new Error(`지원하지 않는 MCP 메서드: ${method}`));
});
