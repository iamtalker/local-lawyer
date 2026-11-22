const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const fraud = require('./fraud');

const root = __dirname;
const version = fs.readFileSync(path.join(root,'VERSION'),'utf8').trim();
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
let researchHistoryCache = null;
let researchHistoryLoad = null;
let researchHistoryVersion = 0;
let researchHistoryMutation = Promise.resolve();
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
function parseCount(data) { const value=findValue(data,['totalCnt','총건수','totalCount']); if(value===''||value===null)return null; const count=Number(String(value).replace(/,/g,'')); return Number.isSafeInteger(count)&&count>=0?count:null; }
function caseRelevance(row,terms) { const title=String(row.title||'').toLocaleLowerCase('ko-KR'),summary=String(row.summary||'').toLocaleLowerCase('ko-KR');let score=0;for(const term of terms){if(title.includes(term))score+=12;if(summary.includes(term))score+=8;}const crimeMentions=(summary.match(/죄명\s*[:：]|[가-힣]+죄/g)||[]).length;if(crimeMentions>=12&&score===0)score-=30;return score; }
function findRows(data, preferred=['prec','Prec','판례','precList','PrecList','precInfo']) {
  const visit = value => {
    if (!value || typeof value !== 'object') return null;
    for (const key of preferred) if (Array.isArray(value[key])) return value[key];
    for (const child of Object.values(value)) { const rows = visit(child); if (rows) return rows; }
    return null;
  };
  return visit(data) || [];
}
function normalize(row,{includeContent=false}={}) {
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
    ...(includeContent?{content:String(findValue(row,['판례내용','판례본문','판결내용','content']) || '')}:{}),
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
    const no=value['조문번호'],title=value['조문제목'],heading=Boolean(no||title)&&value['조문여부']!=='전문';
    if(heading){const raw=String(no||'');const article=/^\d{6}$/.test(raw)?Number(raw.slice(0,4)):Number(raw.replace(/^0+/,''));const sub=/^\d{6}$/.test(raw)?Number(raw.slice(4)):Number(value['조문가지번호']||0);lines.push(`\n제${article||''}조${sub?`의${sub}`:''}${title?` (${title})`:''}`);}
    let foundText=false;
    for(const key of contentKeys){const text=value[key];if(typeof text==='string'&&text.trim()){const normalized=text.trim().replace(/^제\s*\d+조(?:의\s*\d+)?\s*(?:\([^)]*\))?\s*/,'');if(normalized)lines.push(normalized);else if(!heading)lines.push(text.trim());foundText=true;}}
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
function requestedDisplay(url) {
  const value=Number(url.searchParams.get('limit')||100);
  return Number.isFinite(value)?Math.max(1,Math.min(100,Math.floor(value))):100;
}
const caseSectionNames={order:'주문',holding:'판시사항',summary:'판결요지',facts:'범죄사실',sentencing:'양형의 이유',reasoning:'이유',law:'법령의 적용'};
function selectCaseSections(content,requested) {
  const text=String(content||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/p\s*>/gi,'\n').replace(/<[^>]*>/g,'');
  const plainTitles=Object.values(caseSectionNames).join('|');
  const heading=new RegExp(`【([^】]{1,60})】|(?:^|\\n)\\s*(${plainTitles.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')})\\s*(?=\\n|$)`,'g');
  const canonical=title=>title.replace(/\([^)]*\)/g,'').replace(/\s+/g,'');
  const aliasByTitle=new Map(Object.entries(caseSectionNames).map(([key,title])=>[canonical(title),title]));
  const matches=[...text.matchAll(heading)].map(match=>({title:match[1]||match[2],start:match.index,end:match.index+match[0].length}));
  const sections=matches.map((match,index)=>({name:aliasByTitle.get(canonical(match.title))||match.title.trim(),key:canonical(match.title),text:text.slice(match.end,index+1<matches.length?matches[index+1].start:text.length).trim()}));
  const selected=sections.filter(section=>requested.some(key=>canonical(caseSectionNames[key])===section.key||canonical(caseSectionNames[key])===canonical(section.name)));
  return {content:selected.map(section=>`【${section.name}】\n${section.text}`).join('\n\n'),availableSections:[...new Set(sections.map(section=>section.name))],returnedSections:[...new Set(selected.map(section=>section.name))]};
}
function caseDetailResponse(record,url,metadata={}) {
  const requested=(url.searchParams.get('sections')||'').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  if(!requested.length)return {...record,...metadata};
  const selected=selectCaseSections(record.content,requested);
  return {...record,...metadata,content:selected.content,contentMode:'selected-sections',returnedSections:selected.returnedSections,availableSections:selected.availableSections};
}
// AI 에이전트용 압축 응답. 판례 전문은 수만 자, 법령 전문은 수십만 자라서 그대로 주면 컨텍스트를 금방 채운다.
// compact=1(목록), view/find/maxChars/offset(판례 상세), view/articles/find/maxChars(법령 상세)가 있을 때만 적용하고
// 그런 매개변수가 없는 기존 요청(화면)은 예전과 같은 응답을 받는다.
function plainText(value) {
  return String(value||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/p\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
function clampNumber(value,fallback,min,max) { const number=Number(value); return value!==null&&value!==''&&Number.isFinite(number)?Math.max(min,Math.min(max,Math.floor(number))):fallback; }
function shorten(value,max) { const text=String(value||''); return text.length>max?`${text.slice(0,max)}…`:text; }
function splitTerms(value) { return String(value||'').split(/[,\n;]/).map(term=>term.trim()).filter(Boolean).slice(0,8); }
function compactCase(row) { return {id:row.id,title:shorten(row.title,90),number:shorten(row.number,60),date:row.date,court:row.court,type:row.type}; }
function compactLaw(row) { return {id:row.id,title:row.title,lawType:row.lawType,effective:row.effective}; }
function splitCaseSections(text) {
  const heading=/【([^】]{1,60})】/g,matches=[...text.matchAll(heading)];
  return matches.map((match,index)=>({name:match[1].replace(/\s+/g,''),text:text.slice(match.index+match[0].length,index+1<matches.length?matches[index+1].index:text.length).trim()}));
}
// 검색어 주변만 잘라 낸다. 여러 검색어가 함께 나오는 대목을 먼저 고르고, 문서 순서로 다시 정렬한다.
function findPassages(text,terms,maxChars,radius=220) {
  const lower=text.toLocaleLowerCase('ko-KR'),hits=[],matches={};
  for(const term of terms){const needle=term.toLocaleLowerCase('ko-KR');let index=0,count=0;while((index=lower.indexOf(needle,index))>=0){hits.push({index,term});count++;index+=needle.length;}matches[term]=count;}
  hits.sort((a,b)=>a.index-b.index);
  const ranges=[];
  for(const hit of hits){
    let start=Math.max(0,hit.index-radius),end=Math.min(text.length,hit.index+hit.term.length+radius);
    const before=Math.max(text.lastIndexOf('. ',start),text.lastIndexOf('\n',start));if(before>=0&&start-before<90)start=before+1;
    const after=text.indexOf('. ',end);if(after>=0&&after-end<90)end=after+1;
    const last=ranges.at(-1);
    if(last&&start<=last.end+40){last.end=Math.max(last.end,end);last.terms.add(hit.term);}
    else ranges.push({start,end,terms:new Set([hit.term])});
  }
  const chosen=[];let used=0;
  for(const range of [...ranges].sort((a,b)=>b.terms.size-a.terms.size||a.start-b.start)){
    const length=range.end-range.start+12;
    if(used+length>maxChars&&chosen.length)continue;
    chosen.push(range);used+=length;
    if(used>=maxChars)break;
  }
  chosen.sort((a,b)=>a.start-b.start);
  return {matches,totalPassages:ranges.length,shownPassages:chosen.length,content:chosen.map(range=>`[@${range.start}] ${text.slice(range.start,range.end).trim()}`).join('\n…\n').slice(0,maxChars+200)};
}
const CASE_COMPACT_PARAMS=['view','find','maxChars','offset'];
function compactCaseView(record,raw,url) {
  const params=url.searchParams,body=plainText(record.content);
  const holding=plainText(findValue(raw,['판시사항'])),gist=plainText(findValue(raw,['판결요지'])),refs=plainText(findValue(raw,['참조조문']));
  const sections=splitCaseSections(body);
  const sameGist=Boolean(holding&&gist&&gist.slice(0,80)===holding.slice(0,80));
  const head=[holding&&!sameGist&&`【판시사항】\n${holding}`,gist&&`【판결요지】\n${gist}`].filter(Boolean).join('\n\n');
  const base={id:record.id,title:shorten(record.title,160),number:shorten(record.number,80),date:record.date,court:record.court,type:record.type,sourceUrl:record.sourceUrl,contentLength:body.length,availableSections:[...new Set([...(holding?['판시사항']:[]),...(gist?['판결요지']:[]),...sections.map(section=>section.name)])]};
  const terms=splitTerms(params.get('find'));
  const requested=(params.get('sections')||'').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  if(terms.length){
    const found=findPassages(`${head}\n\n${body}`,terms,clampNumber(params.get('maxChars'),3000,200,60000));
    return {...base,mode:'find',...found,truncated:found.shownPassages<found.totalPassages};
  }
  if(params.has('offset')){
    const offset=clampNumber(params.get('offset'),0,0,body.length),maxChars=clampNumber(params.get('maxChars'),6000,200,60000),end=Math.min(body.length,offset+maxChars);
    return {...base,mode:'range',offset,content:body.slice(offset,end),truncated:end<body.length,...(end<body.length?{nextOffset:end}:{})};
  }
  if(requested.length){
    const maxChars=clampNumber(params.get('maxChars'),6000,200,60000),wanted=requested.map(key=>caseSectionNames[key].replace(/\s+/g,''));
    const parts=[wanted.includes('판시사항')&&holding&&`【판시사항】\n${holding}`,wanted.includes('판결요지')&&gist&&`【판결요지】\n${gist}`,...sections.filter(section=>wanted.includes(section.name)).map(section=>`【${section.name}】\n${section.text}`)].filter(Boolean);
    const content=parts.join('\n\n');
    return {...base,mode:'sections',content:content.slice(0,maxChars),truncated:content.length>maxChars};
  }
  // brief: 판시사항·판결요지·참조조문·주문. 요지가 없는 하급심은 이유 앞부분으로 대신한다.
  const maxChars=clampNumber(params.get('maxChars'),2500,200,60000);
  const order=sections.find(section=>section.name==='주문'),reason=sections.find(section=>section.name==='이유');
  const parts=[head,refs&&`【참조조문】\n${shorten(refs,300)}`,order&&`【주문】\n${shorten(order.text,500)}`].filter(Boolean);
  if(!head){const opening=reason?reason.text:body;parts.push(`【이유 앞부분】\n${opening.slice(0,Math.max(400,maxChars-parts.join('').length-20))}`);}
  const content=parts.join('\n\n');
  return {...base,mode:'brief',content:content.slice(0,maxChars),truncated:content.length>maxChars};
}
const LAW_COMPACT_PARAMS=['view','articles','find','maxChars'];
function splitArticles(content) {
  return String(content||'').split(/\n(?=제\d+조(?:의\d+)?(?: \(|\n|$))/).map(part=>part.trim()).filter(Boolean).map(part=>{
    const match=part.match(/^제(\d+)조(?:의(\d+))?/);
    return {key:match?`${match[1]}${match[2]?`의${match[2]}`:''}`:'',heading:part.split('\n')[0],text:part};
  });
}
function compactLawView(record,url) {
  const params=url.searchParams,articles=splitArticles(record.content),maxChars=clampNumber(params.get('maxChars'),6000,200,60000);
  const base={id:record.id,title:record.title,lawType:record.lawType,effective:record.effective,sourceUrl:record.sourceUrl,contentLength:String(record.content||'').length,articleCount:articles.filter(article=>article.key).length};
  const wanted=splitTerms(params.get('articles')).map(value=>value.replace(/[제조\s]/g,''));
  const terms=splitTerms(params.get('find'));
  if(wanted.length){
    const selected=articles.filter(article=>wanted.includes(article.key)),content=selected.map(article=>article.text).join('\n\n');
    return {...base,mode:'articles',missing:wanted.filter(key=>!selected.some(article=>article.key===key)),content:content.slice(0,maxChars),truncated:content.length>maxChars};
  }
  if(terms.length){
    const selected=articles.filter(article=>terms.some(term=>article.text.includes(term))),content=selected.map(article=>article.text).join('\n\n');
    return {...base,mode:'find',matchedArticles:selected.length,content:content.slice(0,maxChars),truncated:content.length>maxChars};
  }
  const toc=articles.filter(article=>article.key).map(article=>article.heading).join('\n');
  return {...base,mode:'toc',content:toc.slice(0,maxChars),truncated:toc.length>maxChars};
}
// 저장된 판례를 읽고, 없으면 법제처에서 받아 저장한다.
async function loadCase(id) {
  for(const cachedPath of [...caseCategories.map(category=>path.join(casesDir,category,`${id}.json`)),path.join(legacyViewedDir,`${id}.json`)]) try {
    const cached=JSON.parse(await fs.promises.readFile(cachedPath,'utf8'));
    if(hasCaseData(cached.record)) return {record:cached.record,raw:cached.raw,savedAt:cached.savedAt,cached:true,storageCategory:cached.classification?.category||caseCategory(cached.record)};
  } catch {}
  const raw=await requestLawApi(oc,{detailId:id});
  const record=normalize(raw,{includeContent:true});
  if(!record.id) record.id=id;
  if(!hasCaseData(record)) throw Object.assign(new Error('법제처 응답에 판례 정보가 없어 저장하지 않았습니다. 잠시 후 다시 시도해 주세요.'),{noCaseData:true});
  const saved=enrichCaseDocument({savedAt:new Date().toISOString(),source:'법제처 국가법령정보센터 Open API',record,raw});
  const destination=casePath(id,record);
  await fs.promises.mkdir(path.dirname(destination),{recursive:true});
  await fs.promises.writeFile(destination,JSON.stringify(saved,null,2),'utf8');
  return {record,raw,savedAt:saved.savedAt,storageCategory:saved.classification.category};
}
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
async function loadResearchHistory() {
  if(researchHistoryCache) return researchHistoryCache;
  if(!researchHistoryLoad) researchHistoryLoad=(async()=>{
    const version=researchHistoryVersion;
    let names=[];try{names=(await fs.promises.readdir(researchHistoryDir)).filter(name=>/^[a-f0-9-]{36}\.json$/i.test(name));}catch{}
    const recent=(await Promise.all(names.map(async name=>{try{return {name,mtime:(await fs.promises.stat(path.join(researchHistoryDir,name))).mtimeMs};}catch{return null;}}))).filter(Boolean).sort((a,b)=>b.mtime-a.mtime).slice(0,500);
    const records=await Promise.all(recent.map(async ({name})=>{try{return JSON.parse(await fs.promises.readFile(path.join(researchHistoryDir,name),'utf8'));}catch{return null;}}));
    researchHistoryLoad=null;
    if(version!==researchHistoryVersion)return loadResearchHistory();
    researchHistoryCache=records.filter(record=>record&&record.id).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    return researchHistoryCache;
  })().catch(error=>{researchHistoryLoad=null;throw error;});
  return researchHistoryLoad;
}
function matchesHistory(record,url) {
  const text=`${record.question||''}\n${record.answer||''}`.toLocaleLowerCase('ko-KR');
  const query=(url.searchParams.get('q')||'').trim();
  if(query){
    try{const {rpn,terms}=parseExpression(query);if(!evaluateExpression(rpn,new Set(terms.filter(term=>text.includes(term.toLocaleLowerCase('ko-KR'))))))return false;}
    catch{return text.includes(query.toLocaleLowerCase('ko-KR'));}
  }
  const all=url.searchParams.getAll('all').flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim().toLocaleLowerCase('ko-KR')).filter(Boolean);
  const any=url.searchParams.getAll('any').flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim().toLocaleLowerCase('ko-KR')).filter(Boolean);
  const excluded=url.searchParams.getAll('exclude').flatMap(value=>value.split(/[\n,;]/)).map(value=>value.trim().toLocaleLowerCase('ko-KR')).filter(Boolean);
  return all.every(term=>text.includes(term))&&(!any.length||any.some(term=>text.includes(term)))&&!excluded.some(term=>text.includes(term));
}
function historySummary(record) {
  const answer=String(record.answer||'').replace(/\s+/g,' ');
  return {id:record.id,createdAt:record.createdAt,updatedAt:record.updatedAt||'',title:record.title||'',fraudLevel:record.fraudLevel||'',question:record.question,answerPreview:answer.slice(0,190)+(answer.length>190?'…':''),statutesCount:record.statutes?.length||0,casesCount:record.cases?.length||0,newsCount:record.news?.length||0};
}
async function withHistoryMutation(action) {
  const previous=researchHistoryMutation;
  let release;researchHistoryMutation=new Promise(resolve=>{release=resolve;});
  await previous;
  try{return await action();}finally{release();}
}
async function writeResearchHistory(record) {
  const file=path.join(researchHistoryDir,`${record.id}.json`),temporary=`${file}.${require('node:crypto').randomUUID()}.tmp`;
  try{await fs.promises.writeFile(temporary,JSON.stringify(record,null,2),'utf8');await fs.promises.rename(temporary,file);}
  catch(error){try{await fs.promises.unlink(temporary);}catch{}throw error;}
}
function questionTokens(value) {
  const ignored=new Set(['대충','뭐','뭔데','질문','알려줘','알려주세요','해주세요','해줘','궁금해','어떻게','어떤','인가','인가요','나요','관련','비슷한','같은','경우','알고','싶어','싶습니다','정도','얼마','좀','대략','대해서']);
  return [...new Set(String(value||'').toLocaleLowerCase('ko-KR').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/).map(token=>token.length>2?token.replace(/(은|는|이가|가|을|를|와|과|에서|으로|로|의|도|만|까지|이|에)$/u,''):token).filter(token=>token&&!ignored.has(token)))];
}
function questionSimilarity(left,right) {
  const a=questionTokens(left),b=questionTokens(right);
  if(!a.length||!b.length)return 0;
  if(a.join('')===b.join(''))return 1;
  const shared=a.filter(token=>b.includes(token)).length;
  return shared>=2?shared/Math.max(a.length,b.length):0;
}
function findRelatedHistory(question,records) {
  let best=null,bestScore=0,tied=false;
  for(const record of records){
    const score=questionSimilarity(question,record.question);
    if(score<.66)continue;
    if(score>bestScore){best=record;bestScore=score;tied=false;}
    else if(score===bestScore)tied=true;
  }
  return tied?null:best;
}
function statuteKey(item) { return `${String(item.name||'').toLocaleLowerCase('ko-KR').trim()}|${String(item.article||'').toLocaleLowerCase('ko-KR').trim()}`; }
function caseKey(item) { return String(item.number||'').trim().toLocaleLowerCase('ko-KR')||String(item.sourceUrl||'').trim().toLocaleLowerCase('ko-KR')||`${item.title||''}|${item.court||''}|${item.date||''}`.toLocaleLowerCase('ko-KR'); }
function newsKey(item) { return String(item.sourceUrl||'').trim().toLocaleLowerCase('ko-KR')||`${item.title||''}|${item.publisher||''}|${item.date||''}`.toLocaleLowerCase('ko-KR'); }
function mergeResearchEvidence(existing,incoming) {
  const statutes=new Map((existing.statutes||[]).map(item=>[statuteKey(item),item]));
  const cases=new Map((existing.cases||[]).map(item=>[caseKey(item),item]));
  const news=new Map((existing.news||[]).map(item=>[newsKey(item),item]));
  let addedStatutes=0,changedStatutes=0,addedCases=0,changedCases=0,addedNews=0,changedNews=0;
  for(const item of incoming.statutes){
    const key=statuteKey(item),previous=statutes.get(key);
    if(!previous){statutes.set(key,item);addedStatutes++;}
    else if(previous.excerpt!==item.excerpt||previous.sourceUrl!==item.sourceUrl){statutes.set(key,item);changedStatutes++;}
  }
  for(const item of incoming.cases){
    const key=caseKey(item),previous=cases.get(key);
    if(!previous){cases.set(key,item);addedCases++;}
    else if(previous.holding!==item.holding||previous.sourceUrl!==item.sourceUrl){cases.set(key,item);changedCases++;}
  }
  for(const item of incoming.news){
    const key=newsKey(item),previous=news.get(key);
    if(!previous){news.set(key,item);addedNews++;}
    else if(previous.title!==item.title||previous.publisher!==item.publisher||previous.date!==item.date||previous.excerpt!==item.excerpt){news.set(key,item);changedNews++;}
  }
  const reasons=[];
  if(addedCases)reasons.push(`판례 ${addedCases}건 추가`);
  if(changedCases)reasons.push(`판례 정보 ${changedCases}건 갱신`);
  if(addedStatutes)reasons.push(`법령 근거 ${addedStatutes}건 추가`);
  if(changedStatutes)reasons.push(`법령 조문 내용 ${changedStatutes}건 변경`);
  if(addedNews)reasons.push(`뉴스 ${addedNews}건 추가`);
  if(changedNews)reasons.push(`뉴스 정보 ${changedNews}건 갱신`);
  return {statutes:[...statutes.values()],cases:[...cases.values()],news:[...news.values()],reasons};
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
async function searchBoolean(expression, from, to, scope, display=100) {
  const {rpn,terms}=parseExpression(expression);
  const ast=astFromRpn(rpn);
  if(hasNegationInsideOr(ast))throw new Error('NOT 제외어는 AND 조건으로 사용해 주세요. OR 조건 안에서는 제외할 수 없습니다.');
  const positiveTerms=[...collectPositiveTerms(ast)];
  if(!positiveTerms.length) throw new Error('NOT 조건만으로는 검색할 수 없습니다. 포함할 검색어도 입력해 주세요.');
  const termRows=new Map();
  const titleTermRows=new Map(),bodyTermRows=new Map();
  for(let index=0;index<terms.length;index++) {
    const term=terms[index];
    const scopes=scope===3?[1,2]:[scope];
    const responses=await Promise.all(scopes.map(value=>requestLawApi(oc,{query:term,page:1,from,to,scope:value})));
    const rowsByScope=responses.map(data=>findRows(data).map(normalize).filter(row=>row.id));
    if(scope===3){titleTermRows.set(term,new Map(rowsByScope[0].map(row=>[row.id,row])));bodyTermRows.set(term,new Map(rowsByScope[1].map(row=>[row.id,row])));}
    const rows=scope===3?[...new Map(rowsByScope.flatMap(group=>group.map(row=>[row.id,row]))).values()]:rowsByScope[0];
    termRows.set(term,new Map(rows.map(row=>[row.id,row])));
    if(index<terms.length-1) await new Promise(resolve=>setTimeout(resolve,250));
  }
  const evaluateRows=rowsByTerm=>{
    const candidateIds=new Set();
    for(const term of positiveTerms)for(const id of rowsByTerm.get(term).keys())candidateIds.add(id);
    const matching=[];
    for(const id of candidateIds){const hits=new Set(terms.filter(term=>rowsByTerm.get(term).has(id)));if(evaluateExpression(rpn,hits)){const firstTerm=terms.find(term=>rowsByTerm.get(term).has(id));matching.push(rowsByTerm.get(firstTerm).get(id));}}
    return matching;
  };
  const matching=scope===3?evaluateRows(titleTermRows):evaluateRows(termRows);
  const bodyMatching=scope===3?evaluateRows(bodyTermRows):[];
  const unique=scope===3?[...new Map([...matching,...bodyMatching].map(row=>[row.id,row])).values()]:matching;
  unique.sort((a,b)=>(scope===3?Number(matching.some(row=>row.id===b.id))-Number(matching.some(row=>row.id===a.id)):0)||String(b.date).localeCompare(String(a.date)));
  return {items:unique.slice(0,display),total:unique.length>display?null:unique.length,...(scope===3?{scopeCounts:{title:matching.length,body:bodyMatching.length,unique:unique.length}}:{}),page:1,pageSize:display,hasMore:false,truncated:unique.length>display,query:expression,logicSearch:true};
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
    try {
      const records=await loadResearchHistory(),matches=records.filter(record=>matchesHistory(record,url));
      const requestedLimit=Number(url.searchParams.get('limit')||500);
      const limit=Number.isFinite(requestedLimit)?Math.max(1,Math.min(500,Math.floor(requestedLimit))):500;
      const items=url.searchParams.get('compact')==='1'?matches.slice(0,limit).map(record=>({id:record.id,date:String(record.updatedAt||record.createdAt).slice(0,10),title:record.title||'',fraudLevel:record.fraudLevel||'',question:shorten(String(record.question||'').replace(/\s+/g,' '),100)})):matches.slice(0,limit).map(historySummary);
      return send(res,200,{items,total:matches.length});
    } catch { return send(res,500,{error:'리서치 기록을 읽지 못했습니다.'}); }
  }
  const historyMatch=url.pathname.match(/^\/api\/research-history\/([a-f0-9-]{36})$/i);
  if(historyMatch && req.method==='GET') {
    try { return send(res,200,JSON.parse(await fs.promises.readFile(path.join(researchHistoryDir,`${historyMatch[1]}.json`),'utf8'))); }
    catch(error) { return send(res,error.code==='ENOENT'?404:500,{error:error.code==='ENOENT'?'리서치 기록을 찾을 수 없습니다.':'리서치 기록을 읽지 못했습니다.'}); }
  }
  if(historyMatch && req.method==='DELETE') {
    if(!localClient(req)) return send(res,403,{error:'이 컴퓨터에서만 리서치 기록을 삭제할 수 있습니다.'});
    try { return await withHistoryMutation(async()=>{await fs.promises.unlink(path.join(researchHistoryDir,`${historyMatch[1]}.json`));researchHistoryVersion++;researchHistoryCache=null;return send(res,200,{ok:true});}); }
    catch(error) { return send(res,error.code==='ENOENT'?404:500,{error:error.code==='ENOENT'?'리서치 기록을 찾을 수 없습니다.':'리서치 기록을 삭제하지 못했습니다.'}); }
  }
  if(url.pathname==='/api/research-history' && req.method==='POST') {
    if(!localClient(req)) return send(res,403,{error:'이 컴퓨터에서만 리서치 기록을 저장할 수 있습니다.'});
    let body;try { body=await readBody(req,96*1024); } catch(error) { return send(res,400,{error:error.message||'기록 형식을 확인해 주세요.'}); }
    const question=String(body.question||''),title=String(body.title||'').trim().slice(0,160),answer=String(body.answer||'').trim();
    const fraudLevel=String(body.fraudLevel||'');
    if(fraudLevel&&!fraud.LEVELS.includes(fraudLevel)) return send(res,400,{error:`fraudLevel은 ${fraud.LEVELS.join(', ')} 중 하나여야 합니다.`});
    if(!question.trim()||!title||title===question.trim()||!answer||question.length>10000||answer.length>30000) return send(res,400,{error:'질문, 질문과 다른 요약 제목, 답변을 확인해 주세요. 질문은 10,000자, 답변은 30,000자까지 저장할 수 있습니다.'});
    const statutes=Array.isArray(body.statutes)?body.statutes.filter(item=>item&&typeof item==='object').slice(0,20).map(item=>({name:String(item.name||'').slice(0,200),article:String(item.article||'').slice(0,120),excerpt:String(item.excerpt||'').slice(0,8000),sourceUrl:httpsUrl(item.sourceUrl)})):[];
    const precedents=Array.isArray(body.cases)?body.cases.filter(item=>item&&typeof item==='object').slice(0,30).map(item=>({title:String(item.title||'').slice(0,300),court:String(item.court||'').slice(0,120),number:String(item.number||'').slice(0,120),date:String(item.date||'').slice(0,40),holding:String(item.holding||'').slice(0,3000),sourceUrl:httpsUrl(item.sourceUrl)})):[];
    const news=Array.isArray(body.news)?body.news.filter(item=>item&&typeof item==='object').slice(0,30).map(item=>({title:String(item.title||'').trim().slice(0,300),publisher:String(item.publisher||'').trim().slice(0,160),date:String(item.date||'').trim().slice(0,40),excerpt:String(item.excerpt||'').trim().slice(0,1200),sourceUrl:httpsUrl(item.sourceUrl)})).filter(item=>item.title&&item.sourceUrl):[];
    return await withHistoryMutation(async()=>{
      try {
        const existing=findRelatedHistory(question,await loadResearchHistory());
        if(existing){
          const evidence=mergeResearchEvidence(existing,{statutes,cases:precedents,news});
          const titleChanged=Boolean(title&&title!==(existing.title||existing.question.trim().slice(0,80)));
          const answerChanged=answer!==existing.answer;
          const levelChanged=Boolean(fraudLevel&&fraudLevel!==existing.fraudLevel);
          if(!evidence.reasons.length&&!titleChanged&&!answerChanged&&!levelChanged)return send(res,200,{ok:true,id:existing.id,duplicate:true,updated:false});
          if(titleChanged)evidence.reasons.push('기록 제목 요약 갱신');
          if(answerChanged)evidence.reasons.push('답변 갱신');
          if(levelChanged)evidence.reasons.push('사기 판정 등급 갱신');
          const variants=[...new Set([...(existing.questionVariants||[]),...(question.trim()===existing.question.trim()?[]:[question])])].slice(-20);
          const updated={...existing,...(fraudLevel?{fraudLevel}:{}),title:title||existing.title||existing.question.trim().slice(0,80),answer,statutes:evidence.statutes,cases:evidence.cases,news:evidence.news,questionVariants:variants,updatedAt:new Date().toISOString(),updateReason:evidence.reasons.join(', ')};
          await writeResearchHistory(updated);
          researchHistoryVersion++;researchHistoryCache=null;
          return send(res,200,{ok:true,id:existing.id,duplicate:true,updated:true,updateReason:updated.updateReason});
        }
        const id=require('node:crypto').randomUUID(),record={id,createdAt:new Date().toISOString(),title:title||question.trim().slice(0,80),...(fraudLevel?{fraudLevel}:{}),question,answer,statutes,cases:precedents,news};
        await fs.promises.mkdir(researchHistoryDir,{recursive:true});
        await writeResearchHistory(record);
        researchHistoryVersion++;researchHistoryCache=null;
        return send(res,201,record);
      }catch{return send(res,500,{error:'리서치 기록을 로컬에 저장하지 못했습니다.'});}
    });
  }
  if(url.pathname==='/api/fraud/patterns' && req.method==='GET') {
    const data=fraud.publicPatterns(),query=(url.searchParams.get('q')||'').trim(),scope=url.searchParams.get('scope')||'2';
    if(!['1','2','3'].includes(scope))return send(res,400,{error:'검색 범위를 확인해 주세요.'});
    if(query){try{const {rpn,terms}=parseExpression(query);data.types=data.types.filter(type=>{const searchable=(scope==='1'?[type.name]:scope==='2'?[type.summary,...type.redFlags,...type.actions,...type.caseQueries]:[type.name,type.summary,...type.redFlags,...type.actions,...type.caseQueries]).join(' ').toLocaleLowerCase('ko-KR');return evaluateExpression(rpn,new Set(terms.filter(term=>searchable.includes(term.toLocaleLowerCase('ko-KR')))));});}catch(error){return send(res,400,{error:error.message||'논리 검색식을 확인해 주세요.'});}}
    return send(res,200,data);
  }
  if(url.pathname==='/api/fraud/evidence' && req.method==='POST') {
    // 상황 설명을 수법 사전과 대조하고 관련 판례를 찾아 한 번에 돌려준다. 판정은 하지 않는다.
    let body;try { body=await readBody(req,24*1024); } catch(error) { return send(res,400,{error:error.message||'요청 형식을 확인해 주세요.'}); }
    const situation=String(body.text||'').trim().slice(0,4000);
    let queries=Array.isArray(body.queries)?body.queries.map(value=>String(value).trim().slice(0,100)).filter(Boolean).slice(0,5):[];
    if(!situation&&!queries.length) return send(res,400,{error:'text(상황 설명) 또는 queries(검색어) 중 하나는 필요합니다.'});
    const check=fraud.check(situation);
    if(!queries.length) queries=check.searchQueries;
    const limit=clampNumber(body.limit??null,5,1,10),excerptChars=clampNumber(body.excerptChars??null,600,0,3000);
    const result={quickCheck:{level:check.level,score:check.score,headline:check.headline,note:'키워드 일치만으로 계산한 참고값'},matchedTypes:check.matchedTypes,matchedSignals:check.matchedSignals,searches:[],candidateCount:0,cases:[],emergency:fraud.emergency};
    if(!oc) return send(res,200,{...result,notice:'법제처 OC 인증값이 없어 판례를 검색하지 못했습니다.'});
    const candidates=new Map();
    for(let index=0;index<queries.length;index++) {
      try {
        const data=await requestLawApi(oc,{query:queries[index],page:1,display:20});
        const rows=findRows(data).map(normalize).filter(row=>row.id);
        result.searches.push({q:queries[index],total:Number(findValue(data,['totalCnt','총건수','totalCount'])||0),returned:rows.length});
        rows.forEach((row,position)=>{const entry=candidates.get(row.id)||{row,score:0};entry.score+=(fraud.isFraudTitle(row.title)?100:0)+(20-position);candidates.set(row.id,entry);});
      } catch { result.searches.push({q:queries[index],total:0,returned:0,error:'검색 실패'}); }
      if(index<queries.length-1) await new Promise(resolve=>setTimeout(resolve,150));
    }
    result.candidateCount=candidates.size;
    for(const {row} of [...candidates.values()].sort((a,b)=>b.score-a.score).slice(0,limit)) try {
      const doc=await loadCase(row.id);
      const brief=excerptChars?compactCaseView(doc.record,doc.raw,new URL(`http://localhost/?view=brief&maxChars=${excerptChars}`)).content:'';
      result.cases.push({...compactCase(doc.record),sourceUrl:doc.record.sourceUrl,...(brief?{excerpt:brief}:{})});
    } catch {}
    return send(res,200,result);
  }
  if(url.pathname==='/api/status' && req.method==='GET') return send(res,200,{configured:Boolean(oc),source:'법제처 판례·현행법령 Open API',version});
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
    if(!['1','2','3'].includes(scope)) return send(res,400,{error:'검색 범위를 확인해 주세요.'});
    const page=Math.max(1,Math.min(1000,Number(url.searchParams.get('page')||1)));
    const display=requestedDisplay(url);
    try {
      const scopes=scope==='3'?[1,2]:[Number(scope)];
      const responses=await Promise.all(scopes.map(value=>requestLawApi(oc,{query,page,scope:value,target:'eflaw',display})));
      const rowsByScope=responses.map(data=>findRows(data,['law','Law','법령','lawList','LawList','eflaw','Eflaw']).map(normalizeLaw).filter(row=>row.id&&(!lawType||(lawType==='기타'? !['법률','대통령령','총리령','부령'].some(label=>row.lawType.includes(label)):row.lawType.includes(lawType)))));
      const rows=scope==='3'?[...new Map(rowsByScope.flatMap(group=>group.map(row=>[row.id,row]))).values()]:rowsByScope[0];
      const count=data=>Number(findValue(data,['totalCnt','총건수','totalCount'])||0);
      const scopeCounts=scope==='3'?{title:count(responses[0]),body:count(responses[1]),unique:rows.length}:null;
      const total=scopeCounts?null:count(responses[0]);
      const list={items:url.searchParams.get('compact')==='1'?rows.map(compactLaw):rows,total:total||null,...(scopeCounts?{scopeCounts}:{}),page,pageSize:display,hasMore:scopeCounts?rows.length>=display:total?page*display<total:rows.length===display,query};
      return send(res,200,url.searchParams.get('compact')==='1'?list:{...list,collection:'current-laws',source:'법제처 국가법령정보센터 현행법령 Open API'});
    } catch(error) {
      const reason=error.name==='TimeoutError'?'법제처 법령 API 응답 시간이 초과되었습니다.':'법제처 법령 API 응답을 읽지 못했습니다. 현행법령 API 신청 상태를 확인해 주세요.';
      return send(res,502,{error:reason});
    }
  }
  const lawMatch=url.pathname.match(/^\/api\/laws\/(\d+)$/);
  if(lawMatch && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에 인증값이 필요합니다.'});
    const id=lawMatch[1],savedPath=path.join(dataDir,'laws','current',`${id}.json`);
    const lawCompact=LAW_COMPACT_PARAMS.some(key=>url.searchParams.has(key));
    try {
      const cached=JSON.parse(fs.readFileSync(savedPath,'utf8'));
      if(hasLawData(cached.record)) {
        const metadata=normalizeLaw(cached.raw);
        const record={...cached.record,...metadata,content:lawContent(cached.raw)};
        const normalized={...cached,record,schemaVersion:2,documentType:'law',classification:{collection:'laws',status:'current',lawType:record.lawType||'미분류'}};
        if(JSON.stringify(normalized)!==JSON.stringify(cached)) fs.writeFileSync(savedPath,JSON.stringify(normalized,null,2),'utf8');
        return send(res,200,lawCompact?compactLawView(record,url):{...record,savedAt:cached.savedAt,cached:true});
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
      return send(res,200,lawCompact?compactLawView(record,url):{...record,savedAt:saved.savedAt});
    } catch { return send(res,502,{error:'현행 법령 본문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}); }
  }
  if(url.pathname==='/api/cases' && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에서 법제처 OC 인증값을 저장해 주세요.'});
    const from=url.searchParams.get('from')||'',to=url.searchParams.get('to')||'';
    const scope=url.searchParams.get('scope')||'2';
    const caseType=(url.searchParams.get('caseType')||'').trim();
    if(!['1','2','3'].includes(scope)) return send(res,400,{error:'검색 범위를 확인해 주세요.'});
    if(Boolean(from)!==Boolean(to)) return send(res,400,{error:'기간 검색은 시작일과 종료일을 모두 입력해 주세요.'});
    if((from&&!validDate(from))||(to&&!validDate(to))||(from&&from>to)) return send(res,400,{error:'검색 기간을 확인해 주세요.'});
    const compact=url.searchParams.get('compact')==='1';
    const queries=[...new Set(url.searchParams.getAll('q').map(value=>value.trim().slice(0,200)).filter(Boolean))];
    if(queries.length>1) {
      // 여러 검색어를 한 번에 받아 중복을 제거한 압축 목록으로 돌려준다(검색어마다 따로 호출하면 같은 판례가 반복해서 실린다).
      if(queries.length>6) return send(res,400,{error:'검색어는 한 번에 6개까지 지정할 수 있습니다.'});
      const page=Math.max(1,Math.min(1000,Number(url.searchParams.get('page')||1))),display=requestedDisplay(url);
      try {
        const merged=new Map(),summary=[];
        for(let index=0;index<queries.length;index++) {
          const data=await requestLawApi(oc,{query:queries[index],page,from,to,scope:Number(scope),display});
          const rawRows=findRows(data).map(normalize).filter(row=>row.id),rows=rawRows.filter(row=>!caseType||row.type===caseType);
          const apiCount=parseCount(data);summary.push({q:queries[index],total:apiCount,returned:rows.length,apiReturned:rawRows.length,...(caseType?{filtered:true}:{})});
          for(const row of rows){const entry=merged.get(row.id)||{...compactCase(row),hits:[]};entry.hits.push(index+1);merged.set(row.id,entry);}
          if(index<queries.length-1) await new Promise(resolve=>setTimeout(resolve,150));
        }
        const items=[...merged.values()].sort((a,b)=>b.hits.length-a.hits.length||String(b.date).localeCompare(String(a.date)));
        return send(res,200,{queries:summary,page,pageSize:display,uniqueCount:items.length,items});
      } catch(error) { return send(res,502,{error:error.name==='TimeoutError'?'법제처 API 응답 시간이 초과되었습니다.':'법제처 API 응답을 읽지 못했습니다. 인증값과 이용 신청 상태를 확인해 주세요.'}); }
    }
    let query=(url.searchParams.get('q')||'').trim().slice(0,200);
    const advanced=buildAdvancedExpression(url);
    if(query&&advanced)query=`(${query}) AND (${advanced})`;
    else if(!query)query=advanced;
    const page=Math.max(1,Math.min(1000,Number(url.searchParams.get('page')||1)));
    const display=requestedDisplay(url);
    if(query && /\b(?:AND|OR|NOT)\b|[&|!()]/.test(query)) {
      if(page>1) return send(res,400,{error:'AND/OR/NOT 검색은 최대 100건씩 검색어 후보를 조합합니다. 날짜 범위를 좁혀 주세요.'});
      try { const result=await searchBoolean(query,from,to,Number(scope),display); if(caseType)result.items=result.items.filter(row=>row.type===caseType); if(compact)result.items=result.items.map(compactCase); return send(res,200,compact?result:{...result,source:'법제처 국가법령정보센터 Open API'}); }
      catch(error) { return send(res,400,{error:error.message||'논리 검색식을 확인해 주세요.'}); }
    }
    try {
      const scopes=scope==='3'?[1,2]:[Number(scope)];
      const responses=await Promise.all(scopes.map(value=>requestLawApi(oc,{query,page,from,to,scope:value,display})));
      const rawByScope=responses.map(data=>findRows(data).map(normalize).filter(row=>row.id));
      const rowsByScope=rawByScope.map(rows=>rows.filter(row=>!caseType||row.type===caseType));
      const rows=scope==='3'?[...new Map(rowsByScope.flatMap(group=>group.map(row=>[row.id,row]))).values()]:rowsByScope[0];
      const count=parseCount(responses[0]),countInfo=caseType?{api:count,filtered:rows.length}:null;
      const scopeCounts=scope==='3'?{title:parseCount(responses[0]),body:parseCount(responses[1]),unique:rows.length}:null;
      if(scope==='2'&&query){const terms=query.toLocaleLowerCase('ko-KR').split(/\s+/).filter(Boolean);rows.sort((a,b)=>caseRelevance(b,terms)-caseRelevance(a,terms)||String(b.date).localeCompare(String(a.date)));}
      const list={items:compact?rows.map(compactCase):rows,total:scopeCounts||caseType?null:count||null,...(scopeCounts?{scopeCounts}:{}),...(countInfo?{totalInfo:countInfo}:{}),page,pageSize:display,hasMore:scopeCounts?rows.length>=display:count?page*display<count:rows.length===display,query};
      return send(res,200,compact?list:{...list,source:'법제처 국가법령정보센터 Open API'});
    } catch(error) {
      const reason=error.name==='TimeoutError'?'법제처 API 응답 시간이 초과되었습니다.':'법제처 API 응답을 읽지 못했습니다. 인증값과 이용 신청 상태를 확인해 주세요.';
      return send(res,502,{error:reason});
    }
  }
  const detailMatch=url.pathname.match(/^\/api\/cases\/(\d+)$/);
  if(detailMatch && req.method==='GET') {
    if(!oc) return send(res,503,{error:'API 설정에 인증값이 필요합니다.'});
    const id=detailMatch[1];
    const requestedSections=(url.searchParams.get('sections')||'').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
    if(requestedSections.some(section=>!Object.hasOwn(caseSectionNames,section)))return send(res,400,{error:`sections는 ${Object.keys(caseSectionNames).join(', ')} 중에서 지정해 주세요.`});
    try {
      const doc=await loadCase(id);
      if(CASE_COMPACT_PARAMS.some(key=>url.searchParams.has(key))) return send(res,200,compactCaseView(doc.record,doc.raw,url));
      return send(res,200,caseDetailResponse(doc.record,url,{savedAt:doc.savedAt,...(doc.cached?{cached:true}:{}),storageCategory:doc.storageCategory}));
    } catch(error) { return send(res,502,{error:error.noCaseData?error.message:'판례 본문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}); }
  }
  return send(res,404,{error:'API 경로를 찾을 수 없습니다.'});
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')) return handleApi(req,res,url);
  if(url.pathname==='/') {
    return fs.readFile(path.join(root,'local lawyer.html'),(error,content)=>{
      if(error) return send(res,404,{error:'파일을 찾을 수 없습니다.'});
      content=Buffer.from(content.toString('utf8').replaceAll('__APP_VERSION__',version),'utf8');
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
    if(path.extname(file)==='.html') content=Buffer.from(content.toString('utf8').replaceAll('__APP_VERSION__',version),'utf8');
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
