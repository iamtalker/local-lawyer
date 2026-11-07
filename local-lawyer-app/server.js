const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');

const root = __dirname;
const envPath = path.join(root, '.env');
try {
  const envFile = fs.readFileSync(envPath, 'utf8');
  for (const line of envFile.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
} catch {}

const port = Number(process.env.PORT || 4173);
let oc = process.env.MOLEG_OC || '';
const dataDir = path.join(root, 'data');
const casesDir = path.join(dataDir, 'cases');
const researchHistoryDir = path.join(dataDir, 'research-history');
const legacyViewedDir = path.join(dataDir, 'viewed');
const invalidDir = path.join(dataDir, 'quarantine', 'invalid-case-responses');
const caseCategories = ['민사','형사','행정','특허','가사','선거','헌법재판','헌법','기타'];
const browserSessions = new Map();
let browserShutdownTimer=null;
let browserSessionUsed=false;
const mimeTypes = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};

function send(res, status, body, type='application/json; charset=utf-8') {
  res.writeHead(status, {'Content-Type':type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
function findValue(data, keys) {
  if (!data || typeof data !== 'object') return '';
  for (const key of keys) if (data[key] !== undefined && data[key] !== null) return data[key];
  for (const child of Object.values(data)) { const value = findValue(child, keys); if (value !== '') return value; }
  return '';
}
function findRows(data, preferred=['prec','Prec','판례','precList','PrecList','precInfo']) {
  const visit = value => {
    if (!value || typeof value !== 'object') return null;
    for (const key of preferred) if (Array.isArray(value[key])) return value[key];
    for (const child of Object.values(value)) { const rows = visit(child); if (rows) return rows; }
    return null;
  };
  return visit(data) || [];
}
function normalize(row) {
  const id = String(findValue(row,['판례정보일련번호','판례일련번호','precSeq','ID','id']) || '');
  const dateRaw = String(findValue(row,['선고일자','선고일','precDate']) || '');
  const date = /^\d{8}$/.test(dateRaw) ? `${dateRaw.slice(0,4)}. ${dateRaw.slice(4,6)}. ${dateRaw.slice(6,8)}.` : dateRaw;
  return {
    id,
    title:String(findValue(row,['사건명','판례명','사건명칭','title']) || '사건명 정보 없음'),
    number:String(findValue(row,['사건번호','사건번호명','caseNo']) || ''),
    date,
    court:String(findValue(row,['법원명','법원','court']) || ''),
    decision:String(findValue(row,['선고','판결유형','decision']) || ''),
    type:String(findValue(row,['사건종류명','사건종류','caseType']) || ''),
    summary:String(findValue(row,['판결요지','판시사항','요지','summary']) || ''),
    content:String(findValue(row,['판례내용','판례본문','판결내용','content']) || ''),
    sourceUrl:id ? `https://www.law.go.kr/precInfoP.do?precSeq=${encodeURIComponent(id)}` : 'https://www.law.go.kr/LSW/precInfoP.do'
  };
}
function normalizeLaw(row) {
  const displayDate=value=>/^\d{8}$/.test(String(value||''))?`${String(value).slice(0,4)}. ${String(value).slice(4,6)}. ${String(value).slice(6,8)}.`:String(value||'');
  const displayText=value=>{
    if(value===undefined||value===null)return '';
    if(typeof value==='string'||typeof value==='number')return String(value);
    if(typeof value==='object')return String(value.content??value['#text']??value.name??'');
    return '';
  };
  const id=String(findValue(row,['법령ID','법령 id','lawId','ID','id'])||'');
  const mst=String(findValue(row,['법령일련번호','법령 마스터 번호','MST','lsi_seq'])||'');
  const title=displayText(findValue(row,['법령명한글','법령명_한글','법령명','법령명한자','title']))||'법령명 정보 없음';
  const promulgated=displayDate(findValue(row,['공포일자','공포일']));
  const effective=displayDate(findValue(row,['시행일자','시행일']));
  return {id,mst,title,abbreviation:displayText(findValue(row,['법령약칭명','법령명약칭'])),lawType:displayText(findValue(row,['법령구분명','법종구분'])),ministry:displayText(findValue(row,['소관부처명','소관부처'])),promulgated,promulgationNumber:displayText(findValue(row,['공포번호'])),effective,revision:displayText(findValue(row,['제개정구분명','제개정구분'])),sourceUrl:id?`https://www.law.go.kr/법령/${encodeURIComponent(title)}`:'https://www.law.go.kr/'};
}
function lawContent(data) {
  const contentKeys=['조문내용','항내용','호내용','목내용','부칙내용','별표내용'];
  const lines=[];
  const walk=(value,seen=new Set())=>{
    if(!value||typeof value!=='object'||seen.has(value))return;
    seen.add(value);
    if(Array.isArray(value)){for(const item of value)walk(item,seen);return;}
    const no=value['조문번호'],title=value['조문제목'];
    if(no||title){const raw=String(no||'');const article=/^\d{6}$/.test(raw)?Number(raw.slice(0,4)):Number(raw.replace(/^0+/,''));const sub=/^\d{6}$/.test(raw)?Number(raw.slice(4)):0;lines.push(`\n제${article||''}조${sub?`의${sub}`:''}${title?` (${title})`:''}`);}
    let foundText=false;
    for(const key of contentKeys){const text=value[key];if(typeof text==='string'&&text.trim()){const normalized=text.trim().replace(/^제\s*\d+조(?:의\s*\d+)?\s*(?:\([^)]*\))?\s*/,'');lines.push(normalized||text.trim());foundText=true;}}
    for(const [key,child] of Object.entries(value)) if(!contentKeys.includes(key)) walk(child,seen);
  };
  walk(data);
  return lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
function hasLawData(record) { return Boolean(record&&record.title&&record.title!=='법령명 정보 없음'&&record.content); }
function hasCaseData(record) {
  return Boolean(record && (record.title && record.title!=='사건명 정보 없음' || record.court || record.number || record.date || record.type || record.summary || record.content));
}
function caseCategory(record) {
  const type=String(record?.type||'').trim();
  const known=new Set(['민사','형사','행정','특허','가사','선거','헌법재판','헌법']);
  return known.has(type)?type:'기타';
}
function casePath(id, record) {
  return path.join(casesDir,caseCategory(record),`${id}.json`);
}
function enrichCaseDocument(saved) {
  const record=saved.record;
  const category=caseCategory(record);
  return {...saved,schemaVersion:2,documentType:'case',classification:{collection:'cases',caseType:record.type||'미분류',category}};
}
function migrateLegacyCases() {
  if(!fs.existsSync(legacyViewedDir)) return;
  let moved=0,quarantined=0;
  for(const entry of fs.readdirSync(legacyViewedDir,{withFileTypes:true})) {
    if(!entry.isFile()||!entry.name.endsWith('.json')) continue;
    const oldPath=path.join(legacyViewedDir,entry.name);
    try {
      const saved=JSON.parse(fs.readFileSync(oldPath,'utf8'));
      if(hasCaseData(saved.record)) {
        const destination=casePath(saved.record.id||path.basename(entry.name,'.json'),saved.record);
        fs.mkdirSync(path.dirname(destination),{recursive:true});
        if(!fs.existsSync(destination)) { fs.writeFileSync(destination,JSON.stringify(enrichCaseDocument(saved),null,2),'utf8'); fs.unlinkSync(oldPath); moved++; }
        else {
          fs.mkdirSync(path.join(dataDir,'quarantine','duplicate-case-files'),{recursive:true});
          const duplicate=path.join(dataDir,'quarantine','duplicate-case-files',entry.name);
          if(!fs.existsSync(duplicate)) fs.renameSync(oldPath,duplicate);
        }
      } else {
        fs.mkdirSync(invalidDir,{recursive:true});
        const destination=path.join(invalidDir,entry.name);
        if(!fs.existsSync(destination)) { fs.renameSync(oldPath,destination); quarantined++; }
      }
    } catch {}
  }
  if(moved||quarantined) console.log(`Data organization: ${moved} case files classified; ${quarantined} invalid API responses quarantined.`);
  try { if(fs.readdirSync(legacyViewedDir).length===0) fs.rmdirSync(legacyViewedDir); } catch {}
}
function tokenizeExpression(expression) {
  const raw = expression.match(/"(?:\\.|[^"\\])*"|AND|OR|NOT|[&|!()]|[^\s&|!()]+/g) || [];
  const tokens = raw.map(token => {
    if (token === '&' || token === 'AND') return {type:'AND'};
    if (token === '|' || token === 'OR') return {type:'OR'};
    if (token === '!' || token === 'NOT') return {type:'NOT'};
    if (token === '(' || token === ')') return {type:token};
    return {type:'TERM', value:token.startsWith('"') ? token.slice(1,-1).replace(/\\"/g,'"') : token};
  });
  const expanded = [];
  for (const token of tokens) {
    const prev = expanded[expanded.length-1];
    const endsValue = prev && (prev.type==='TERM' || prev.type===')');
    const startsValue = token.type==='TERM' || token.type==='(' || token.type==='NOT';
    if (endsValue && startsValue) expanded.push({type:'AND'});
    expanded.push(token);
  }
  return expanded;
}
function parseExpression(expression) {
  const tokens = tokenizeExpression(expression);
  if (!tokens.some(token=>token.type==='TERM')) throw new Error('검색어를 하나 이상 입력해 주세요.');
  const output=[]; const operators=[]; const precedence={OR:1,AND:2,NOT:3}; let expectOperand=true; let depth=0;
  for (const token of tokens) {
    if (token.type==='TERM') {
      if (!expectOperand) throw new Error('검색어 사이에 AND, OR 또는 NOT 조건을 확인해 주세요.');
      output.push(token); expectOperand=false;
    } else if (token.type==='(') {
      if (!expectOperand) throw new Error('괄호 앞에 연산자를 입력해 주세요.');
      operators.push(token); depth++; expectOperand=true;
    } else if (token.type===')') {
      if (expectOperand || depth===0) throw new Error('괄호 안의 검색 조건을 확인해 주세요.');
      while(operators.length && operators[operators.length-1].type!=='(') output.push(operators.pop());
      operators.pop(); depth--; expectOperand=false;
    } else {
      if (token.type==='NOT') {
        if (!expectOperand) throw new Error('NOT 조건은 제외할 검색어 앞에 입력해 주세요.');
        operators.push(token);
      } else {
        if (expectOperand) throw new Error('연산자 앞뒤의 검색어를 확인해 주세요.');
        while(operators.length && operators[operators.length-1].type!=='(' && precedence[operators[operators.length-1].type]>=precedence[token.type]) output.push(operators.pop());
        operators.push(token); expectOperand=true;
      }
    }
  }
  if (expectOperand || depth!==0) throw new Error('검색식의 끝이나 괄호가 올바르지 않습니다.');
  while(operators.length) { const op=operators.pop(); if(op.type==='(') throw new Error('괄호가 닫히지 않았습니다.'); output.push(op); }
  const terms=[...new Set(output.filter(token=>token.type==='TERM').map(token=>token.value.trim()).filter(Boolean))];
  if (!terms.length || terms.length>5) throw new Error('AND·OR·NOT 검색은 서로 다른 검색어 1~5개까지 지원합니다.');
  return {rpn:output,terms};
}
function evaluateExpression(rpn, matchedTerms) {
  const stack=[];
  for(const token of rpn) {
    if(token.type==='TERM') stack.push(matchedTerms.has(token.value));
    else if(token.type==='NOT') { if(!stack.length) throw new Error('NOT 검색식을 확인해 주세요.'); stack.push(!stack.pop()); }
    else { if(stack.length<2) throw new Error('검색식을 확인해 주세요.'); const right=stack.pop(),left=stack.pop(); stack.push(token.type==='AND' ? left&&right : left||right); }
  }
  return stack.length===1 && stack[0];
}
function astFromRpn(rpn) {
  const stack=[];
  for(const token of rpn) {
    if(token.type==='TERM') stack.push({type:'TERM',value:token.value});
    else if(token.type==='NOT') stack.push({type:'NOT',child:stack.pop()});
    else { const right=stack.pop(),left=stack.pop(); stack.push({type:token.type,left,right}); }
  }
  return stack[0];
}
function collectPositiveTerms(node, positive=true, output=new Set()) {
  if(!node)return output;
  if(node.type==='TERM' && positive)output.add(node.value);
  else if(node.type==='NOT')collectPositiveTerms(node.child,!positive,output);
  else if(node.left){collectPositiveTerms(node.left,positive,output);collectPositiveTerms(node.right,positive,output);}
  return output;
}
function hasNegationInsideOr(node, negated=false) {
  if(!node)return false;
  if(node.type==='NOT')return hasNegationInsideOr(node.child,!negated);
  if(node.type==='OR' && (containsNot(node.left)||containsNot(node.right)))return true;
  return Boolean(node.left && (hasNegationInsideOr(node.left,negated)||hasNegationInsideOr(node.right,negated)));
}
function containsNot(node) { return Boolean(node && (node.type==='NOT'||containsNot(node.left)||containsNot(node.right)||containsNot(node.child))); }
function validDate(value) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0,10)===value;
}
function compactDate(value) { return value.replaceAll('-',''); }
async function requestLawApi(credential, {query='',page=1,from='',to='',detailId='',display=100,scope=2,target='prec'}) {
  const detail=Boolean(detailId);
  const params = detail
    ? new URLSearchParams({OC:credential,target,type:'JSON',ID:detailId})
    : new URLSearchParams({OC:credential,target,type:'JSON',search:String(scope),display:String(display),page:String(page),sort:target==='eflaw'?'efdes':'ddes'});
  if(query && !detail) params.set('query',query);
  if(target==='eflaw'&&!detail) params.set('nw','3');
  if(from && to && !detail) params.set('prncYd',`${compactDate(from)}~${compactDate(to)}`);
  const endpoint=detail?'lawService.do':'lawSearch.do';
  const response=await fetch(`https://www.law.go.kr/DRF/${endpoint}?${params}`,{headers:{'Accept':'application/json'},signal:AbortSignal.timeout(20000)});
  if(!response.ok) throw new Error(`법제처 API 응답 오류 (${response.status})`);
  return response.json();
}
async function readBody(req, maxBytes=4096) {
  let raw='';
  for await(const chunk of req) { raw+=chunk; if(Buffer.byteLength(raw)>maxBytes) throw new Error('요청 데이터가 너무 큽니다.'); }
  return JSON.parse(raw || '{}');
}
function localOrigin(req) {
  const origin=req.headers.origin;
  if(!origin) return false;
  try { const url=new URL(origin); return ['localhost','127.0.0.1'].includes(url.hostname) && Number(url.port)===port; }
  catch { return false; }
}
function localClient(req) {
  const address=req.socket.remoteAddress||'';
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);
}
function httpsUrl(value) {
  try { const url=new URL(String(value||'')); return url.protocol==='https:'?url.href:''; } catch { return ''; }
}
function stopServerWhenUnused(delay=8000) {
  if(!browserSessionUsed||browserSessions.size||browserShutdownTimer) return;
  browserShutdownTimer=setTimeout(()=>{
    if(browserSessions.size) return;
    console.log('No browser tabs remain; stopping the local server.');
    server.close(()=>process.exit(0));
    server.closeAllConnections?.();
    setTimeout(()=>process.exit(0),2000);
  },delay);
  browserShutdownTimer.unref();
}
async function saveCredential(candidate) {
  let current=''; try { current=fs.readFileSync(envPath,'utf8'); } catch {}
  const line=`MOLEG_OC=${candidate}`;
  const updated=/^\s*MOLEG_OC\s*=.*$/m.test(current)
    ? current.replace(/^\s*MOLEG_OC\s*=.*$/m,line)
    : `${current.trimEnd()}${current.trim()?'\n':''}${line}\n`;
  fs.writeFileSync(envPath,updated,{encoding:'utf8',mode:0o600});
  process.env.MOLEG_OC=candidate;
  oc=candidate;
}
function buildAdvancedExpression(url) {
  const split=url.searchParams.getAll;
  const all=(split.call(url.searchParams,'all')||[]).flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim()).filter(Boolean);
  const any=(split.call(url.searchParams,'any')||[]).flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim()).filter(Boolean);
  const excluded=(split.call(url.searchParams,'exclude')||[]).flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim()).filter(Boolean);
  const quote=value=>`"${value.replaceAll('"','\\"')}"`;
  const parts=[];
  if(all.length) parts.push(all.map(quote).join(' AND '));
  if(any.length) parts.push(`(${any.map(quote).join(' OR ')})`);
  if(excluded.length) parts.push(excluded.map(term=>`NOT ${quote(term)}`).join(' AND '));
  return parts.join(' AND ');
}
async function searchBoolean(expression, from, to, scope) {
  const {rpn,terms}=parseExpression(expression);
  const ast=astFromRpn(rpn);
  if(hasNegationInsideOr(ast))throw new Error('NOT 제외어는 AND 조건으로 사용해 주세요. OR 조건 안에서는 제외할 수 없습니다.');
  const positiveTerms=[...collectPositiveTerms(ast)];
  if(!positiveTerms.length) throw new Error('NOT 조건만으로는 검색할 수 없습니다. 포함할 검색어도 입력해 주세요.');
  const termRows=new Map();
  for(let index=0;index<terms.length;index++) {
    const term=terms[index];
    const data=await requestLawApi(oc,{query:term,page:1,from,to,scope});
    const rows=findRows(data).map(normalize).filter(row=>row.id);
    termRows.set(term,new Map(rows.map(row=>[row.id,row])));
    if(index<terms.length-1) await new Promise(resolve=>setTimeout(resolve,250));
  }
  const candidateIds=new Set();
  for(const term of positiveTerms) for(const id of termRows.get(term).keys()) candidateIds.add(id);
  const matching=[];
  for(const id of candidateIds) {
    const hits=new Set(terms.filter(term=>termRows.get(term).has(id)));
    if(evaluateExpression(rpn,hits)) {
      const firstTerm=terms.find(term=>termRows.get(term).has(id));
      matching.push(termRows.get(firstTerm).get(id));
    }
  }
  matching.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  return {items:matching,total:null,page:1,pageSize:100,hasMore:false,query:expression,logicSearch:true};
}
async function handleApi(req,res,url) {
  if(url.pathname==='/api/control/shutdown' && req.method==='POST') {
    if(!localOrigin(req)) return send(res,403,{error:'로컬 관리 페이지에서만 서버를 종료할 수 있습니다.'});
    send(res,200,{ok:true});
    setTimeout(()=>{
      server.close(()=>process.exit(0));
      server.closeAllConnections?.();
      setTimeout(()=>process.exit(0),1500).unref();
    },100).unref();
    return;
  }
  if(url.pathname==='/api/session/start' && req.method==='POST') {
    if(!localOrigin(req)) return send(res,403,{error:'로컬 사이트에서만 서버 사용 세션을 열 수 있습니다.'});
    const id=require('node:crypto').randomUUID();browserSessions.set(id,Date.now());browserSessionUsed=true;clearTimeout(browserShutdownTimer);
    return send(res,200,{sessionId:id});
  }
  if(url.pathname==='/api/session/heartbeat' && req.method==='POST') {
    if(!localOrigin(req)) return send(res,403,{error:'로컬 사이트에서만 서버 사용 세션을 갱신할 수 있습니다.'});
    let body;try{body=await readBody(req);}catch(error){return send(res,400,{error:error.message});}
    const id=String(body.sessionId||'');
    if(!id) return send(res,400,{error:'브라우저 세션을 확인해 주세요.'});
    // Accepting a heartbeat for an existing page also covers retries after a
    // brief browser suspension without treating inactivity as a closed tab.
    browserSessions.set(id,Date.now());browserSessionUsed=true;clearTimeout(browserShutdownTimer);browserShutdownTimer=null;return send(res,200,{ok:true});
  }
  if(url.pathname==='/api/session/end' && req.method==='POST') {
    if(!localOrigin(req)) return send(res,403,{error:'로컬 사이트에서만 서버 사용 세션을 종료할 수 있습니다.'});
    let body;try{body=await readBody(req);}catch(error){return send(res,400,{error:error.message});}
    browserSessions.delete(String(body.sessionId||''));stopServerWhenUnused();return send(res,200,{ok:true});
  }
  if(url.pathname==='/api/research-history' && req.method==='GET') {
    let items=[];
    try {
      items=fs.readdirSync(researchHistoryDir).filter(name=>name.endsWith('.json')).map(name=>{
        try { return JSON.parse(fs.readFileSync(path.join(researchHistoryDir,name),'utf8')); } catch { return null; }
      }).filter(Boolean).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,500);
    } catch {}
    return send(res,200,{items,total:items.length});
  }
  const historyMatch=url.pathname.match(/^\/api\/research-history\/([a-f0-9-]{36})$/i);
  if(historyMatch && req.method==='GET') {
    try { return send(res,200,JSON.parse(fs.readFileSync(path.join(researchHistoryDir,`${historyMatch[1]}.json`),'utf8'))); }
    catch { return send(res,404,{error:'리서치 기록을 찾을 수 없습니다.'}); }
  }
  if(url.pathname==='/api/research-history' && req.method==='POST') {
    if(!localClient(req)) return send(res,403,{error:'이 컴퓨터에서만 리서치 기록을 저장할 수 있습니다.'});
    let body;try { body=await readBody(req,96*1024); } catch(error) { return send(res,400,{error:error.message||'기록 형식을 확인해 주세요.'}); }
    const question=String(body.question||'').trim(),answer=String(body.answer||'').trim();
    if(!question||!answer||question.length>10000||answer.length>30000) return send(res,400,{error:'질문과 답변을 확인해 주세요. 질문은 10,000자, 답변은 30,000자까지 저장할 수 있습니다.'});
    const statutes=Array.isArray(body.statutes)?body.statutes.slice(0,20).map(item=>({name:String(item.name||'').slice(0,200),article:String(item.article||'').slice(0,120),excerpt:String(item.excerpt||'').slice(0,8000),sourceUrl:httpsUrl(item.sourceUrl)})):[];
    const precedents=Array.isArray(body.cases)?body.cases.slice(0,30).map(item=>({title:String(item.title||'').slice(0,300),court:String(item.court||'').slice(0,120),number:String(item.number||'').slice(0,120),date:String(item.date||'').slice(0,40),holding:String(item.holding||'').slice(0,3000),sourceUrl:httpsUrl(item.sourceUrl)})):[];
    const id=require('node:crypto').randomUUID();
    const record={id,createdAt:new Date().toISOString(),question,answer,statutes,cases:precedents};
    try { fs.mkdirSync(researchHistoryDir,{recursive:true});fs.writeFileSync(path.join(researchHistoryDir,`${id}.json`),JSON.stringify(record,null,2),'utf8'); }
    catch { return send(res,500,{error:'리서치 기록을 로컬에 저장하지 못했습니다.'}); }
    return send(res,201,record);
  }
  if(url.pathname==='/api/status' && req.method==='GET') return send(res,200,{configured:Boolean(oc),source:'법제처 판례·현행법령 Open API'});
  if(url.pathname==='/api/settings' && req.method==='POST') {
    if(!localOrigin(req)) return send(res,403,{error:'로컬 사이트에서만 API 설정을 변경할 수 있습니다.'});
    let body; try { body=await readBody(req); } catch(error) { return send(res,400,{error:error.message||'입력 형식을 확인해 주세요.'}); }
    const candidate=String(body.oc||'').trim();
    if(!candidate || candidate.length>200 || /[\r\n]/.test(candidate)) return send(res,400,{error:'OC 인증값을 확인해 주세요.'});
    let sample;
    try { sample=await requestLawApi(candidate,{query:'임대차',page:1,display:1}); }
    catch { return send(res,400,{error:'법제처 API에서 인증값을 확인하지 못했습니다. OC 값과 API 승인 상태를 확인해 주세요.'}); }
    const shape=Boolean(findValue(sample,['totalCnt','총건수','totalCount'])!=='' || findRows(sample).length || findValue(sample,['PrecSearch','precSearch','판례검색결과'])!=='');
    if(!shape) return send(res,400,{error:'인증값을 확인하지 못했습니다. OC 값과 판례 API 신청 상태를 확인해 주세요.'});
    try { await saveCredential(candidate); }
    catch { return send(res,500,{error:'인증 확인은 성공했지만 로컬 설정 파일에 저장하지 못했습니다.'}); }
    return send(res,200,{configured:true,message:'OC 인증값을 이 컴퓨터의 .env 파일에 저장했습니다.'});
  }
  if(url.pathname==='/api/laws' && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에서 법제처 OC 인증값을 저장해 주세요.'});
    const query=(url.searchParams.get('q')||'').trim().slice(0,200);
    const scope=url.searchParams.get('scope')||'1';
    const lawType=(url.searchParams.get('lawType')||'').trim();
    if(!['1','2'].includes(scope)) return send(res,400,{error:'검색 범위를 확인해 주세요.'});
    const page=Math.max(1,Math.min(1000,Number(url.searchParams.get('page')||1)));
    try {
      const data=await requestLawApi(oc,{query,page,scope:Number(scope),target:'eflaw'});
      const rows=findRows(data,['law','Law','법령','lawList','LawList','eflaw','Eflaw']).map(normalizeLaw).filter(row=>row.id&&(!lawType||(lawType==='기타'? !['법률','대통령령','총리령','부령'].some(label=>row.lawType.includes(label)):row.lawType.includes(lawType))));
      const count=Number(findValue(data,['totalCnt','총건수','totalCount'])||0);
      return send(res,200,{items:rows,total:count||null,page,pageSize:100,hasMore:count?page*100<count:rows.length===100,query,collection:'current-laws',source:'법제처 국가법령정보센터 현행법령 Open API'});
    } catch(error) {
      const reason=error.name==='TimeoutError'?'법제처 법령 API 응답 시간이 초과되었습니다.':'법제처 법령 API 응답을 읽지 못했습니다. 현행법령 API 신청 상태를 확인해 주세요.';
      return send(res,502,{error:reason});
    }
  }
  const lawMatch=url.pathname.match(/^\/api\/laws\/(\d+)$/);
  if(lawMatch && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에 인증값이 필요합니다.'});
    const id=lawMatch[1],savedPath=path.join(dataDir,'laws','current',`${id}.json`);
    try {
      const cached=JSON.parse(fs.readFileSync(savedPath,'utf8'));
      if(hasLawData(cached.record)) {
        const metadata=normalizeLaw(cached.raw);
        const record={...cached.record,...metadata,content:lawContent(cached.raw)};
        const normalized={...cached,record,schemaVersion:2,documentType:'law',classification:{collection:'laws',status:'current',lawType:record.lawType||'미분류'}};
        if(JSON.stringify(normalized)!==JSON.stringify(cached)) fs.writeFileSync(savedPath,JSON.stringify(normalized,null,2),'utf8');
        return send(res,200,{...record,savedAt:cached.savedAt,cached:true});
      }
    } catch {}
    try {
      const raw=await requestLawApi(oc,{detailId:id,target:'eflaw'});
      const law=normalizeLaw(raw);
      const record={...law,content:lawContent(raw)};
      if(!record.id) record.id=id;
      if(!hasLawData(record)) return send(res,502,{error:'법제처 응답에 현행 법령 본문이 없어 저장하지 않았습니다.'});
      const saved={schemaVersion:2,documentType:'law',classification:{collection:'laws',status:'current',lawType:record.lawType||'미분류'},savedAt:new Date().toISOString(),source:'법제처 국가법령정보센터 현행법령 Open API',record,raw};
      fs.mkdirSync(path.dirname(savedPath),{recursive:true});
      fs.writeFileSync(savedPath,JSON.stringify(saved,null,2),'utf8');
      return send(res,200,{...record,savedAt:saved.savedAt});
    } catch { return send(res,502,{error:'현행 법령 본문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}); }
  }
  if(url.pathname==='/api/cases' && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에서 법제처 OC 인증값을 저장해 주세요.'});
    const from=url.searchParams.get('from')||'',to=url.searchParams.get('to')||'';
    const scope=url.searchParams.get('scope')||'2';
    const caseType=(url.searchParams.get('caseType')||'').trim();
    if(!['1','2'].includes(scope)) return send(res,400,{error:'검색 범위를 확인해 주세요.'});
    if(Boolean(from)!==Boolean(to)) return send(res,400,{error:'기간 검색은 시작일과 종료일을 모두 입력해 주세요.'});
    if((from&&!validDate(from))||(to&&!validDate(to))||(from&&from>to)) return send(res,400,{error:'검색 기간을 확인해 주세요.'});
    let query=(url.searchParams.get('q')||'').trim().slice(0,200);
    const advanced=buildAdvancedExpression(url);
    if(query&&advanced)query=`(${query}) AND (${advanced})`;
    else if(!query)query=advanced;
    const page=Math.max(1,Math.min(1000,Number(url.searchParams.get('page')||1)));
    if(query && /\b(?:AND|OR|NOT)\b|[&|!()]/.test(query)) {
      if(page>1) return send(res,400,{error:'AND/OR/NOT 검색은 최대 100건씩 검색어 후보를 조합합니다. 날짜 범위를 좁혀 주세요.'});
      try { const result=await searchBoolean(query,from,to,Number(scope)); if(caseType)result.items=result.items.filter(row=>row.type===caseType); return send(res,200,{...result,source:'법제처 국가법령정보센터 Open API'}); }
      catch(error) { return send(res,400,{error:error.message||'논리 검색식을 확인해 주세요.'}); }
    }
    try {
      const data=await requestLawApi(oc,{query,page,from,to,scope:Number(scope)});
      const rows=findRows(data).map(normalize).filter(row=>row.id&&(!caseType||row.type===caseType));
      const count=Number(findValue(data,['totalCnt','총건수','totalCount'])||0);
      return send(res,200,{items:rows,total:count||null,page,pageSize:100,hasMore:count?page*100<count:rows.length===100,query,source:'법제처 국가법령정보센터 Open API'});
    } catch(error) {
      const reason=error.name==='TimeoutError'?'법제처 API 응답 시간이 초과되었습니다.':'법제처 API 응답을 읽지 못했습니다. 인증값과 이용 신청 상태를 확인해 주세요.';
      return send(res,502,{error:reason});
    }
  }
  const detailMatch=url.pathname.match(/^\/api\/cases\/(\d+)$/);
  if(detailMatch && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에 인증값이 필요합니다.'});
    const id=detailMatch[1];
    const savedPaths=caseCategories.map(category=>path.join(casesDir,category,`${id}.json`));
    const legacyPath=path.join(legacyViewedDir,`${id}.json`);
    for(const cachedPath of savedPaths) try {
      const cached=JSON.parse(fs.readFileSync(cachedPath,'utf8'));
      if(hasCaseData(cached.record)) return send(res,200,{...cached.record,savedAt:cached.savedAt,cached:true,storageCategory:cached.classification?.category||caseCategory(cached.record)});
    } catch {}
    try {
      const cached=JSON.parse(fs.readFileSync(legacyPath,'utf8'));
      if(hasCaseData(cached.record)) return send(res,200,{...cached.record,savedAt:cached.savedAt,cached:true,storageCategory:caseCategory(cached.record)});
    } catch {}
    try {
      const raw=await requestLawApi(oc,{detailId:id});
      const record=normalize(raw);
      if(!record.id) record.id=id;
      if(!hasCaseData(record)) return send(res,502,{error:'법제처 응답에 판례 정보가 없어 저장하지 않았습니다. 잠시 후 다시 시도해 주세요.'});
      const saved=enrichCaseDocument({savedAt:new Date().toISOString(),source:'법제처 국가법령정보센터 Open API',record,raw});
      const destination=casePath(id,record);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      fs.writeFileSync(destination,JSON.stringify(saved,null,2),'utf8');
      return send(res,200,{...record,savedAt:saved.savedAt,storageCategory:saved.classification.category});
    } catch(error) { return send(res,502,{error:'판례 본문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}); }
  }
  return send(res,404,{error:'API 경로를 찾을 수 없습니다.'});
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')) return handleApi(req,res,url);
  if(url.pathname==='/') {
    return fs.readFile(path.join(root,'local lawyer.html'),(error,content)=>{
      if(error) return send(res,404,{error:'파일을 찾을 수 없습니다.'});
      send(res,200,content,mimeTypes['.html']);
    });
  }
  let requested;
  try { requested=decodeURIComponent(url.pathname); }
  catch { return send(res,400,{error:'잘못된 경로입니다.'}); }
  if(requested.split('/').some(part=>part.startsWith('.')) || requested.startsWith('/data/') || requested==='/data') return send(res,404,{error:'파일을 찾을 수 없습니다.'});
  const file=path.resolve(root,`.${requested}`);
  if(!file.startsWith(root+path.sep) && file!==root) return send(res,403,{error:'접근할 수 없습니다.'});
  fs.readFile(file,(error,content)=>{
    if(error) return send(res,404,{error:'파일을 찾을 수 없습니다.'});
    send(res,200,content,mimeTypes[path.extname(file)]||'application/octet-stream');
  });
});
migrateLegacyCases();
for(const directory of [path.join(dataDir,'laws','current'),path.join(dataDir,'laws','history')]) fs.mkdirSync(directory,{recursive:true});
if(process.argv.includes('--migrate-only')) process.exit(0);
function openBrowser() {
  if(process.argv.includes('--no-browser')) return;
  const url=`http://localhost:${port}`;
  const command=process.platform==='win32'?'cmd.exe':process.platform==='darwin'?'open':'xdg-open';
  const args=process.platform==='win32'?['/d','/s','/c',`start "" "${url}"`]:[url];
  try { const child=spawn(command,args,{detached:true,stdio:'ignore',windowsHide:true}); child.unref(); }
  catch(error) { console.error(`Could not open browser automatically: ${error.message}`); }
}
server.on('error',error=>{console.error(error.code==='EADDRINUSE'?`Port ${port} is already in use. Stop the existing local server and try again.`:error.message);process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>{console.log(`Local Lawyer is ready at http://localhost:${port}`);openBrowser();});
