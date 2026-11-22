let activeFilter='전체';
let activeQuery='';
let activeOptions={};
let activeCollection='all';
let cases=[];
let apiConfigured=false;
let loading=false;
let page=1;
let hasMore=false;
let total=null;
let historyItems=[];
let historySearchSequence=0;
let historyTotal=0;
let historyLoadSequence=0;
let historySearchTimer=null;
let searchSequence=0;
let allResults=null;
const caseList=document.querySelector('#case-list');
const statusText=document.querySelector('#api-status');
const statusDot=document.querySelector('.top-status .status-dot');
const settingsDialog=document.querySelector('#settings-dialog');
const caseDialog=document.querySelector('#case-dialog');
const searchHelpDialog=document.querySelector('#search-help-dialog');

function esc(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
function richText(value){
  const inline=text=>text.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,(_,label,url)=>`<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`);
  const lines=esc(value).split('\n'),html=[];let list='';
  const closeList=()=>{if(list){html.push(`</${list}>`);list='';}};
  for(const line of lines){
    const heading=line.match(/^(#{1,4})\s+(.+)$/),numbered=line.match(/^\s*\d+[.)]\s+(.+)$/),bullet=line.match(/^\s*[-*]\s+(.+)$/);
    if(!line.trim()){closeList();continue;}
    if(heading){closeList();const level=Math.min(heading[1].length+1,6);html.push(`<h${level}>${inline(heading[2])}</h${level}>`);continue;}
    if(numbered||bullet){const type=numbered?'ol':'ul';if(list!==type){closeList();list=type;html.push(`<${list}>`);}html.push(`<li>${inline((numbered||bullet)[1])}</li>`);continue;}
    closeList();html.push(`<p>${inline(line)}</p>`);
  }
  closeList();return html.join('');
}
function sourceLinkLabel(value,kind){try{const host=new URL(value).hostname.toLowerCase();return host==='law.go.kr'||host.endsWith('.law.go.kr')?`${kind} 원문 보기 ↗`:'관련 보도 보기 ↗';}catch{return '출처 열기 ↗';}}
function historySearchParams(query,options={}){const params=new URLSearchParams();if(query)params.set('q',query);for(const key of ['all','any','exclude'])for(const term of options[key]||[])params.append(key,term);return params;}
function historyFieldTerms(value){return value.match(/"[^"]+"|'[^']+'|[^,;\s]+/g)?.map(term=>term.replace(/^['"]|['"]$/g,''))||[];}
function renderSearchHistoryResults(items,searchActive,totalCount=items.length){
  const section=document.querySelector('#search-history-results'),list=document.querySelector('#search-history-list');
  section.hidden=!searchActive;
  if(!searchActive)return;
  document.querySelector('#search-history-count').textContent=`${totalCount}건${totalCount>items.length?` · 최근 ${items.length}건 표시`:''}`;
  if(!items.length){list.innerHTML='<div class="case-empty">검색 조건에 맞는 질문·답변 기록이 없습니다.</div>';return;}
  list.innerHTML=items.map(item=>`<article class="history-card"><button type="button" class="history-open" data-history-id="${esc(item.id)}"><span class="history-date">${esc(new Date(item.createdAt).toLocaleString('ko-KR'))}${item.updatedAt?` · 갱신 ${esc(new Date(item.updatedAt).toLocaleDateString('ko-KR'))}`:''}</span><strong>${fraudTag(item.fraudLevel)}${esc(item.title||'제목 미입력')}</strong><span class="history-preview">${esc(item.answerPreview||String(item.answer||'').replace(/\s+/g,' ').slice(0,190))}</span><span class="history-card-meta">법령 ${item.statutesCount??item.statutes?.length??0} · 판례 ${item.casesCount??item.cases?.length??0} · 뉴스 ${item.newsCount??0}<span>자세히 보기 →</span></span></button><button type="button" class="history-delete" data-delete-history="${esc(item.id)}" aria-label="이 질문·답변 기록 삭제">삭제</button></article>`).join('');
  list.querySelectorAll('[data-history-id]').forEach(button=>button.addEventListener('click',()=>openResearchRecord(items.find(item=>item.id===button.dataset.historyId))));
  list.querySelectorAll('[data-delete-history]').forEach(button=>button.addEventListener('click',()=>deleteResearchRecord(button.dataset.deleteHistory,button)));
}
async function searchRelatedHistory(query,options){
  const sequence=++historySearchSequence;
  const advanced=['all','any','exclude'].some(key=>Array.isArray(options[key])&&options[key].length);
  const active=Boolean(query||advanced);
  if(!active){renderSearchHistoryResults([],false);return;}
  try{
    const response=await fetch(`/api/research-history?${historySearchParams(query,options)}`),data=await response.json();
    if(sequence!==historySearchSequence)return;
    if(!response.ok)throw new Error(data.error||'질문·답변 기록을 불러오지 못했습니다.');
    renderSearchHistoryResults(data.items||[],true,data.total||0);
  }catch(error){if(sequence!==historySearchSequence)return;renderSearchHistoryResults([],true);document.querySelector('#search-history-list').innerHTML=`<div class="case-empty">${esc(error.message)}</div>`;}
}
function renderResearchHistory(){
  const list=document.querySelector('#history-list');
  const items=historyItems;
  document.querySelector('#history-count').textContent=`${historyTotal}건${historyTotal>items.length?` · 최근 ${items.length}건 표시`:''}`;
  if(!items.length){list.innerHTML=historyTotal?'<div class="case-empty">검색 조건에 맞는 질문·답변 기록이 없습니다.</div>':'<div class="case-empty">저장된 질문·답변이 아직 없습니다. 처음이라면 <button class="inline-link" type="button" data-main-view-link="how-to">사용 방법</button> 탭을 보세요.</div>';list.querySelector('[data-main-view-link]')?.addEventListener('click',()=>selectMainView('how-to'));return;}
  list.innerHTML=items.map(item=>`<article class="history-card"><button type="button" class="history-open" data-history-id="${esc(item.id)}"><span class="history-date">${esc(new Date(item.createdAt).toLocaleString('ko-KR'))}${item.updatedAt?` · 갱신 ${esc(new Date(item.updatedAt).toLocaleDateString('ko-KR'))}`:''}</span><strong>${fraudTag(item.fraudLevel)}${esc(item.title||'제목 미입력')}</strong><span class="history-preview">${esc(item.answerPreview||'')}</span><span class="history-card-meta">법령 ${item.statutesCount??0} · 판례 ${item.casesCount??0} · 뉴스 ${item.newsCount??0}<span>자세히 보기 →</span></span></button><button type="button" class="history-delete" data-delete-history="${esc(item.id)}" aria-label="이 질문·답변 기록 삭제">삭제</button></article>`).join('');
  list.querySelectorAll('[data-history-id]').forEach(button=>button.addEventListener('click',()=>openResearchRecord(items.find(item=>item.id===button.dataset.historyId))));
  list.querySelectorAll('[data-delete-history]').forEach(button=>button.addEventListener('click',()=>deleteResearchRecord(button.dataset.deleteHistory,button)));
}
async function loadResearchHistory(){
  const sequence=++historyLoadSequence;
  const list=document.querySelector('#history-list');list.innerHTML='<div class="case-empty">기록을 불러오고 있습니다.</div>';
  const query=document.querySelector('#history-query').value.trim(),options={all:historyFieldTerms(document.querySelector('#history-all').value),any:historyFieldTerms(document.querySelector('#history-any').value),exclude:historyFieldTerms(document.querySelector('#history-exclude').value)};
  try{const response=await fetch(`/api/research-history?${historySearchParams(query,options)}`);const data=await response.json();if(sequence!==historyLoadSequence)return;if(!response.ok)throw new Error(data.error||'기록을 불러오지 못했습니다.');historyItems=data.items||[];historyTotal=data.total||0;renderResearchHistory();}
  catch(error){if(sequence===historyLoadSequence)list.innerHTML=`<div class="case-empty">${esc(error.message)}</div>`;}
}
async function deleteResearchRecord(id,button){
  if(!confirm('이 질문·답변 기록을 삭제할까요? 삭제한 기록은 복구할 수 없습니다.'))return;
  button.disabled=true;
  try{const response=await fetch(`/api/research-history/${encodeURIComponent(id)}`,{method:'DELETE'});const data=await response.json();if(!response.ok)throw new Error(data.error||'기록을 삭제하지 못했습니다.');historyLoadSequence++;historySearchSequence++;if(!document.querySelector('#history-view').hidden){historyItems=historyItems.filter(item=>item.id!==id);historyTotal=Math.max(0,historyTotal-1);renderResearchHistory();}searchRelatedHistory(activeQuery,activeOptions);showToast('질문·답변 기록을 삭제했습니다.');}
  catch(error){showToast(error.message);button.disabled=false;}
}
function openResearchRecord(item){
  if(!item)return;
  const tab=window.open(`${location.origin}/?research=${encodeURIComponent(item.id)}`,'_blank');
  if(tab)tab.opener=null;else showToast('새 탭을 열 수 없습니다. 브라우저의 팝업 차단 설정을 확인해 주세요.');
}
async function loadResearchRecordPage(id){
  const detail=document.querySelector('#record-detail');
  document.querySelector('#search-view').hidden=true;document.querySelector('#history-view').hidden=true;document.querySelector('#how-to-view').hidden=true;document.querySelector('#record-view').hidden=false;document.querySelector('.main-nav').hidden=true;
  detail.innerHTML='<div class="case-empty">기록을 불러오고 있습니다.</div>';
  try{
    const response=await fetch(`/api/research-history/${encodeURIComponent(id)}`),item=await response.json();
    if(!response.ok)throw new Error(item.error||'기록을 불러오지 못했습니다.');
    document.title=`${String(item.title||'제목 미입력').slice(0,60)} — 로컬 변호사`;
    document.querySelector('#record-title').innerHTML=`${fraudTag(item.fraudLevel)}${esc(item.title||'제목 미입력')}`;
    document.querySelector('#record-date').textContent=`등록 ${new Date(item.createdAt).toLocaleString('ko-KR')}${item.updatedAt?` · 갱신 ${new Date(item.updatedAt).toLocaleString('ko-KR')} (${item.updateReason||'근거 보강'})`:''}`;
  const laws=(item.statutes||[]).length?`<section class="history-source-group"><h3>근거 법령</h3>${item.statutes.map(law=>`<article class="history-source"><h4>${esc([law.name,law.article].filter(Boolean).join(' · ')||'법령')}</h4>${law.excerpt?`<blockquote>${richText(law.excerpt)}</blockquote>`:''}${law.sourceUrl?`<a href="${esc(law.sourceUrl)}" target="_blank" rel="noreferrer">${sourceLinkLabel(law.sourceUrl,'법령')}</a>`:''}</article>`).join('')}</section>`:'';
  const precedents=(item.cases||[]).length?`<section class="history-source-group"><h3>관련 판례</h3>${item.cases.map(precedent=>`<article class="history-source"><h4>${esc(precedent.title||'판례')}</h4><div class="history-case-meta">${esc([precedent.court,precedent.number,precedent.date].filter(Boolean).join(' · '))}</div>${precedent.holding?`<p>${richText(precedent.holding)}</p>`:''}${precedent.sourceUrl?`<a href="${esc(precedent.sourceUrl)}" target="_blank" rel="noreferrer">${sourceLinkLabel(precedent.sourceUrl,'판례')}</a>`:''}</article>`).join('')}</section>`:'';
  const news=(item.news||[]).length?`<section class="history-source-group"><h3>관련 뉴스</h3>${item.news.map(article=>`<article class="history-source"><div class="history-news-heading"><h4>${esc(article.title||'뉴스')}</h4>${article.sourceUrl?`<a href="${esc(article.sourceUrl)}" target="_blank" rel="noreferrer">기사 보기 ↗</a>`:''}</div><div class="history-case-meta">${esc([article.publisher,article.date].filter(Boolean).join(' · '))}</div>${article.excerpt?`<p>${richText(article.excerpt)}</p>`:''}</article>`).join('')}</section>`:'';
  const variants=(item.questionVariants||[]).length?`<section class="history-source-group"><h3>이어진 질문</h3>${item.questionVariants.map(question=>`<p>${richText(question)}</p>`).join('')}</section>`:'';
    detail.innerHTML=`<section class="record-answer"><h2>질문</h2><div>${richText(item.question)}</div></section>${variants}<section class="record-answer"><h2>답변</h2><div>${richText(item.answer)}</div></section>${laws}${precedents}${news}`;
  }catch(error){detail.innerHTML=`<div class="case-empty">${esc(error.message)}</div>`;}
}
const FRAUD_LABEL={high:'사기 가능성 매우 높음',suspect:'사기 의심',caution:'주의 필요',low:'사기 가능성 낮음',unknown:'판단 불가'};
function fraudTag(level){return FRAUD_LABEL[level]?`<span class="fraud-tag lv-${esc(level)}">${esc(FRAUD_LABEL[level])}</span>`:'';}
const fraudList=items=>`<ul>${items.map(item=>`<li>${esc(item)}</li>`).join('')}</ul>`;
function showPattern(item){if(!item)return;const box=document.querySelector('#patterns-detail');box.hidden=false;box.innerHTML=`<section class="history-source-group"><button type="button" id="pattern-back">← 검색 결과</button><h2>${esc(item.name)}</h2><p>${esc(item.summary)}</p><h3>위험 신호</h3>${fraudList(item.redFlags||[])}<h3>대응</h3>${fraudList(item.actions||[])}<h3>관련 판례 검색어</h3><div>${(item.caseQueries||[]).map(query=>`<button type="button" class="filter-pill" data-pattern-query="${esc(query)}">${esc(query)}</button>`).join(' ')}</div></section>`;document.querySelector('#pattern-back').addEventListener('click',()=>box.hidden=true);box.querySelectorAll('[data-pattern-query]').forEach(button=>button.addEventListener('click',()=>{document.querySelector('#resource-kind').value='cases';document.querySelector('#resource-kind').dispatchEvent(new Event('change'));document.querySelector('#search-query').value=button.dataset.patternQuery;document.querySelector('#search-form').requestSubmit();box.hidden=true;}));box.scrollIntoView({behavior:'smooth',block:'start'});}
function showToast(message){const toast=document.querySelector('#toast');toast.textContent=message;toast.classList.add('show');setTimeout(()=>toast.classList.remove('show'),3500);}
function formatCaseText(value){
  return String(value??'')
    .replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'")
    .replace(/<br\s*\/?>/gi,'\n').replace(/<\/(?:p|div|li|h[1-6])\s*>/gi,'\n\n').replace(/<(?:p|div|li|h[1-6])\b[^>]*>/gi,'')
    .replace(/<[^>]*>/g,'').replace(/【([^】]+)】/g,'\n\n【$1】\n').replace(/[ \t\u3000]+\n/g,'\n').replace(/\n[ \t\u3000]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
function renderFilters(){
  document.querySelector('#filter-row').hidden=activeCollection==='laws';
  if(activeCollection==='laws'){document.querySelector('#filter-row').innerHTML='';return;}
  const available=[...new Set(cases.map(item=>item.type).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  if(activeFilter!=='전체'&&!available.includes(activeFilter))activeFilter='전체';
  const labels=['전체',...available];
  document.querySelector('#filter-row').innerHTML=labels.map(label=>`<button class="filter-pill ${activeFilter===label?'selected':''}" data-filter="${esc(label)}" type="button">${esc(label)}</button>`).join('');
}
function renderCases(message=''){
  if(activeCollection==='all'&&allResults){renderAllResults(message);return;}
  if(activeCollection==='patterns'){document.querySelector('#filter-row').hidden=true;document.querySelector('#results-title').textContent='수법 사전';return;}
  renderFilters();
  const visible=cases.filter(item=>activeFilter==='전체'||(item.type||'').includes(activeFilter));
  document.querySelector('#results-title').textContent=activeQuery||Object.values(activeOptions).some(Boolean)?'검색 결과':activeCollection==='laws'?'현행법령':'최신 판례';
  document.querySelector('#results-count').textContent=cases.length?`${cases.length}건 표시${total!==null?` · ${typeof total==='string'?total:typeof total==='object'?`API 전체 ${Number(total.api).toLocaleString()}건 중 필터 후 ${Number(total.filtered).toLocaleString()}건`:`전체 ${Number(total).toLocaleString()}건`}`:''}`:'';
  if(loading) caseList.innerHTML='<div class="case-empty">판례 정보를 불러오고 있습니다.</div>';
  else if(message) caseList.innerHTML=`<div class="case-empty">${esc(message)}</div>`;
  else if(visible.length) caseList.innerHTML=visible.map(item=>activeCollection==='laws'?`<article class="case-card"><div class="case-top"><span class="case-category">${esc(item.lawType||'현행법령')}</span><span class="case-date">시행 ${esc(item.effective||'일자 정보 없음')}</span></div><h3><span class="result-kind">[법령]</span> ${esc(item.title)}</h3><p class="case-summary">${esc([item.ministry,item.abbreviation,item.revision].filter(Boolean).join(' · ')||'현행 법령')}</p><div class="case-meta"><span>공포 ${esc(item.promulgated||'정보 없음')}</span><span>번호 ${esc(item.promulgationNumber||'정보 없음')}</span><span>법제처 Open API</span><div class="case-actions"><button type="button" data-view="${esc(item.id)}" data-collection="laws">법령 본문</button></div></div></article>`:`<article class="case-card"><div class="case-top"><span class="case-category">${esc(item.type||'판례')}</span><span class="case-date">${esc(item.date||'선고일 정보 없음')}</span></div><h3><span class="result-kind">[판례]</span> ${esc(item.title)}</h3>${item.summary?`<p class="case-summary">${esc(item.summary)}</p>`:''}<div class="case-meta"><span>${esc(item.court||'법원 정보 없음')}</span><span>${esc(item.number||'사건번호 정보 없음')}</span><span>법제처 Open API</span><div class="case-actions"><button type="button" data-view="${esc(item.id)}" data-collection="cases">본문 보기</button></div></div></article>`).join('');
  else caseList.innerHTML=`<div class="case-empty">${esc(message||(apiConfigured?'현재 검색 조건에 맞는 판례가 없습니다.':'API 설정에서 법제처 OC 인증값을 저장하면 최신 판례를 불러옵니다.'))}</div>`;
  const load=document.querySelector('#load-more');load.hidden=!hasMore;load.disabled=loading;load.innerHTML=loading?'불러오는 중…':'다음 100건 <span>↓</span>';
  caseList.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>openDocument(button.dataset.view,button.dataset.collection)));
}
function renderAllResults(){
  const groups=[['laws','법령'],['cases','판례'],['patterns','수법 사전']];
  const html=groups.map(([key,label])=>{const group=allResults[key]||{};const items=group.items||[];const cards=items.slice(0,5).map(item=>key==='laws'?`<article class="case-card"><div class="case-top"><span class="case-category">${esc(item.lawType||'현행법령')}</span><span class="case-date">시행 ${esc(item.effective||'정보 없음')}</span></div><h3><span class="result-kind">[법령]</span> ${esc(item.title)}</h3><p class="case-summary">${esc([item.ministry,item.abbreviation,item.revision].filter(Boolean).join(' · ')||'현행 법령')}</p><div class="case-meta"><span>번호 ${esc(item.promulgationNumber||'정보 없음')}</span><div class="case-actions"><button type="button" data-view="${esc(item.id)}" data-collection="laws">법령 본문</button></div></div></article>`:key==='cases'?`<article class="case-card"><div class="case-top"><span class="case-category">${esc(item.type||'판례')}</span><span class="case-date">${esc(item.date||'선고일 정보 없음')}</span></div><h3><span class="result-kind">[판례]</span> ${esc(item.title)}</h3>${item.summary?`<p class="case-summary">${esc(item.summary)}</p>`:''}<div class="case-meta"><span>${esc(item.court||'')}</span><span>${esc(item.number||'')}</span><div class="case-actions"><button type="button" data-view="${esc(item.id)}" data-collection="cases">본문 보기</button></div></div></article>`:`<article class="case-card"><h3><span class="result-kind">[수법 사전]</span> ${esc(item.name)}</h3><p class="case-summary">${esc(item.summary)}</p><div class="case-actions"><button type="button" data-pattern="${esc(item.id)}">상세 보기</button></div></article>`).join('');const totalLabel=typeof group.total==='string'?group.total:group.total!=null?`전체 ${group.total}건`:'';return `<section class="result-group"><div class="result-group-heading"><h3>${label} <small>${group.error?'조회 실패':`${items.length}건${totalLabel?` · ${totalLabel}`:''}`}</small></h3>${group.error?`<p class="case-empty">${esc(group.error)}</p>`:''}${items.length>5?`<button type="button" class="more-kind" data-more-kind="${key}">${label} 더 보기</button>`:''}</div>${group.note?`<p class="case-empty">${esc(group.note)}</p>`:''}${cards||(!group.error?'<div class="case-empty">검색 결과가 없습니다.</div>':'')}</section>`;}).join('');
  document.querySelector('#results-title').textContent='전체 검색 결과';document.querySelector('#results-count').textContent='법령 · 판례 · 수법 사전';document.querySelector('#filter-row').hidden=true;caseList.innerHTML=html;document.querySelector('#load-more').hidden=true;
  caseList.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>openDocument(button.dataset.view,button.dataset.collection)));
  caseList.querySelectorAll('[data-pattern]').forEach(button=>button.addEventListener('click',()=>showPattern(allResults.patterns.items.find(item=>item.id===button.dataset.pattern))));
  caseList.querySelectorAll('[data-more-kind]').forEach(button=>button.addEventListener('click',()=>{document.querySelector('#resource-kind').value=button.dataset.moreKind;document.querySelector('#resource-kind').dispatchEvent(new Event('change'));document.querySelector('#search-form').requestSubmit();}));
}
function collectOptions(){
  const options={};
  for(const [field,id] of [['all','#advanced-all'],['any','#advanced-any'],['exclude','#advanced-exclude']]){
    const value=document.querySelector(id).value.trim();
    if(value)options[field]=value.match(/"[^"]+"|'[^']+'|[^,;\s]+/g)?.map(term=>term.replace(/^['"]|['"]$/g,''))||[];
  }
  const from=document.querySelector('#from-date').value,to=document.querySelector('#to-date').value;
  if(from)options.from=from;if(to)options.to=to;
  return {options,from,to};
}
function validDateInput(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value;
}
document.querySelectorAll('.date-picker').forEach(picker=>{
  const textField=document.getElementById(picker.dataset.dateFor);
  picker.addEventListener('change',()=>{if(picker.value)textField.value=picker.value;});
  textField.addEventListener('input',()=>{if(validDateInput(textField.value))picker.value=textField.value;});
  textField.addEventListener('focus',()=>{if(validDateInput(textField.value))picker.value=textField.value;});
});
async function search(query=activeQuery,options=activeOptions,requestedPage=1,append=false){
  const sequence=++searchSequence;
  if(activeCollection==='all'){
    searchRelatedHistory(query,options);loading=true;allResults={};renderAllResults();
    const scope=document.querySelector('#advanced-panel').hidden?'3':document.querySelector('#search-scope').value;
    const caseParams=new URLSearchParams();if(query)caseParams.set('q',query);caseParams.set('scope',scope);caseParams.set('page','1');caseParams.set('limit','100');
    for(const key of ['all','any','exclude'])for(const value of options[key]||[])caseParams.append(key,value);
    if(options.caseType)caseParams.set('caseType',options.caseType);if(options.from)caseParams.set('from',options.from);if(options.to)caseParams.set('to',options.to);
    const logic=/\b(?:AND|OR|NOT)\b|[&|!()]|"|'/i.test(query);
    const lawQuery=logic?query.replace(/\b(?:AND|OR|NOT)\b|[&|!()"']/gi,' ').replace(/\s+/g,' ').trim():query;
    const lawParams=new URLSearchParams();if(lawQuery)lawParams.set('q',lawQuery);lawParams.set('scope',scope);lawParams.set('page','1');lawParams.set('limit','100');if(options.lawType)lawParams.set('lawType',options.lawType);
    const load=async(key,url,extract,needsApi=false)=>{try{if(needsApi&&!apiConfigured)throw new Error('API 설정에서 법제처 OC 인증값을 저장해 주세요.');const response=await fetch(url);const data=await response.json();if(!response.ok)throw new Error(data.error||'검색 요청에 실패했습니다.');return {key,items:extract(data),total:data.scopeCounts?`제목 ${data.scopeCounts.title}건 · 본문 ${data.scopeCounts.body}건 · 가져온 후보(중복 제외) ${data.scopeCounts.unique}건`:data.total??data.totalInfo??null};}catch(error){return {key,items:[],error:error.message};}};
    const results=await Promise.all([load('laws',`/api/laws?${lawParams}`,data=>data.items||[],true),load('cases',`/api/cases?${caseParams}`,data=>data.items||[],true),load('patterns',`/api/fraud/patterns?q=${encodeURIComponent(query)}&scope=${scope}`,data=>data.types||[])]);
    if(sequence!==searchSequence)return false;allResults=Object.fromEntries(results.map(result=>[result.key,result]));if(logic&&allResults.laws)allResults.laws.note='논리 검색은 법령에 적용되지 않습니다. 연산자를 제외한 검색어로 검색했습니다.';loading=false;renderAllResults();if(logic)document.querySelector('#advanced-note').textContent='전체 검색의 논리 조건은 판례와 수법 사전에 적용됩니다. 논리 검색은 법령에 적용되지 않습니다. 사건종류와 선고 기간은 판례에만 적용됩니다.';return true;
  }
  if(activeCollection==='patterns'){
    loading=true;renderCases();
    try{const scope=document.querySelector('#advanced-panel').hidden?'3':document.querySelector('#search-scope').value;const response=await fetch(`/api/fraud/patterns?q=${encodeURIComponent(query)}&scope=${scope}`),data=await response.json();if(!response.ok)throw new Error(data.error||'수법 사전을 검색하지 못했습니다.');if(sequence!==searchSequence)return false;loading=false;const items=data.types||[];total=items.length;cases=[];document.querySelector('#results-count').textContent=`${items.length}건`;caseList.innerHTML=items.length?items.map(item=>`<article class="case-card"><h3><span class="result-kind">[수법 사전]</span> ${esc(item.name)}</h3><p class="case-summary">${esc(item.summary)}</p><div class="case-actions"><button type="button" data-pattern="${esc(item.id)}">상세 보기</button></div></article>`).join(''):'<div class="case-empty">검색 조건에 맞는 수법이 없습니다.</div>';caseList.querySelectorAll('[data-pattern]').forEach(button=>button.addEventListener('click',()=>showPattern(data.types.find(item=>item.id===button.dataset.pattern))));return true;}catch(error){loading=false;caseList.innerHTML=`<div class="case-empty">${esc(error.message)}</div>`;return false;}
  }
  searchRelatedHistory(query,options);
  if(!apiConfigured){renderCases('API 설정에서 법제처 OC 인증값을 저장하면 최신 판례를 불러옵니다.');return;}
  loading=true;hasMore=false;renderCases();
  const params=new URLSearchParams();
  if(query)params.set('q',query);
  params.set('scope',document.querySelector('#search-scope').value);
  params.set('page',String(requestedPage));
  if(activeCollection==='laws') {if(options.lawType)params.set('lawType',options.lawType);}
  else {if(options.caseType)params.set('caseType',options.caseType);for(const [key,value] of Object.entries(options)){if(key==='caseType')continue;if(Array.isArray(value))value.forEach(item=>params.append(key,item));else if(value)params.set(key,value);}}
  try{
    const response=await fetch(`/api/${activeCollection}?${params.toString()}`);
    const payload=await response.json();
    if(sequence!==searchSequence)return false;
    if(!response.ok)throw new Error(payload.error||'판례 검색 요청에 실패했습니다.');
    cases=append?[...cases,...(payload.items||[])]:payload.items||[];
    page=payload.page||requestedPage;hasMore=Boolean(payload.hasMore);total=payload.scopeCounts?`제목 ${payload.scopeCounts.title}건 · 본문 ${payload.scopeCounts.body}건 · 가져온 후보(중복 제외) ${payload.scopeCounts.unique}건`:payload.totalInfo||payload.total||null;loading=false;renderCases();return true;
  }catch(error){if(sequence!==searchSequence)return false;loading=false;if(!append)cases=[];hasMore=false;renderCases(error.message);return false;}
}
document.querySelector('#search-form').addEventListener('submit',event=>{
  event.preventDefault();
  const advancedOpen=!document.querySelector('#advanced-panel').hidden;
  activeCollection=advancedOpen?document.querySelector('#resource-kind').value:'all';
  const collected=collectOptions();
  const {options,from,to}=advancedOpen?collected:{options:{},from:'',to:''};
  if(['cases','all'].includes(activeCollection)&&Boolean(from)!==Boolean(to)){hasMore=false;renderCases('기간 검색은 시작일과 종료일을 모두 선택해 주세요.');return;}
  if(['cases','all'].includes(activeCollection)&&((from&&!validDateInput(from))||(to&&!validDateInput(to)))){hasMore=false;renderCases('날짜를 YYYY-MM-DD 형식의 실제 날짜로 입력해 주세요. 예: 2026-11-07');return;}
  if(['cases','all'].includes(activeCollection)&&from&&from>to){hasMore=false;renderCases('시작일은 종료일보다 늦을 수 없습니다.');return;}
  const enteredQuery=document.querySelector('#search-query').value.trim();
  if(['cases','all'].includes(activeCollection))options.caseType=document.querySelector('#case-type').value;
  if(activeCollection==='laws')options.lawType=document.querySelector('#law-type').value;
  activeQuery=enteredQuery;
  activeOptions=options;
  activeFilter='전체';
  document.querySelector('#patterns-detail').hidden=true;page=1;search(activeQuery,activeOptions,1,false);
});
document.querySelector('#resource-kind').addEventListener('change',event=>{
  activeCollection=event.currentTarget.value;
  activeFilter='전체';
  const isLaw=activeCollection==='laws',isPatterns=activeCollection==='patterns';
  const isAll=activeCollection==='all';
  document.querySelector('#case-type-label').hidden=isLaw||isPatterns;document.querySelector('#law-type-label').hidden=!isLaw;
  document.querySelector('#patterns-detail').hidden=true;
  const scope=document.querySelector('#search-scope');scope.options[1].text=isLaw?'법령명':isPatterns?'이름':isAll?'제목': '사건명';scope.options[2].text='본문';scope.options[0].text=isLaw?'법령명 또는 본문':isPatterns?'이름 또는 본문':isAll?'제목 또는 본문':'사건명 또는 본문';scope.value='3';
  document.querySelector('#advanced-note').textContent=isLaw?'제목 또는 본문은 법령명과 법령 본문을 함께 검색하고 제목 일치 결과를 먼저 표시합니다.':isAll?'제목 또는 본문은 각 자료의 제목과 본문을 함께 검색합니다. 논리 검색은 법령에는 적용되지 않습니다.':isPatterns?'제목 또는 본문은 이름·설명·위험 신호 전체를 검색합니다.':'제목 또는 본문은 사건명과 판결문 전체를 검색하고 제목 일치 결과를 먼저 표시합니다. 논리 조건은 검색어마다 최대 100건까지 조회해 조합하며, 기간을 지정하면 선고일 기준으로 검색합니다.';
});
document.querySelector('#resource-kind').dispatchEvent(new Event('change'));
document.querySelector('#filter-row').addEventListener('click',event=>{
  const button=event.target.closest('[data-filter]');if(!button)return;
  activeFilter=button.dataset.filter;renderCases();
});
document.querySelector('#load-more').addEventListener('click',()=>{if(!loading&&hasMore)search(activeQuery,activeOptions,page+1,true);});
document.querySelector('#advanced-toggle').addEventListener('click',event=>{
  setAdvancedMode(document.querySelector('#advanced-panel').hidden);
});
function setAdvancedMode(open){const panel=document.querySelector('#advanced-panel');panel.hidden=!open;document.querySelector('#basic-search-row').hidden=open;document.querySelector('#advanced-toggle').hidden=open;document.querySelector('#advanced-toggle').setAttribute('aria-expanded',String(open));(open?document.querySelector('#advanced-query-slot'):document.querySelector('#basic-query-slot')).append(document.querySelector('#search-query'));try{localStorage.setItem('local-lawyer-advanced-search',open?'1':'0');}catch{}}
try{setAdvancedMode(localStorage.getItem('local-lawyer-advanced-search')==='1');}catch{setAdvancedMode(false);}
document.querySelector('#advanced-back').addEventListener('click',()=>{for(const id of ['resource-kind','search-scope','case-type','law-type','advanced-all','advanced-any','advanced-exclude','from-date','to-date'])document.querySelector(`#${id}`).value=id==='resource-kind'?'all':id==='search-scope'?'3':'';document.querySelector('#resource-kind').dispatchEvent(new Event('change'));setAdvancedMode(false);showToast('고급 조건을 해제했습니다.');});
document.querySelector('#advanced-reset').addEventListener('click',()=>{for(const id of ['resource-kind','search-scope','case-type','law-type','advanced-all','advanced-any','advanced-exclude','from-date','to-date'])document.querySelector(`#${id}`).value=id==='resource-kind'?'all':id==='search-scope'?'3':'';document.querySelector('#resource-kind').dispatchEvent(new Event('change'));});
document.querySelector('#advanced-submit').addEventListener('click',()=>document.querySelector('#search-form').requestSubmit());
document.querySelector('#open-settings').addEventListener('click',()=>{document.querySelector('#settings-feedback').textContent='';settingsDialog.showModal();});
document.querySelectorAll('[data-open-search-help]').forEach(button=>button.addEventListener('click',()=>searchHelpDialog.showModal()));
document.querySelector('#toggle-oc').addEventListener('click',event=>{
  const field=document.querySelector('#oc-value');field.type=field.type==='password'?'text':'password';event.currentTarget.textContent=field.type==='password'?'표시':'숨기기';
});
document.querySelector('#save-settings').addEventListener('click',async event=>{
  const button=event.currentTarget;const field=document.querySelector('#oc-value');const feedback=document.querySelector('#settings-feedback');
  const oc=field.value.trim();if(!oc){feedback.textContent='OC 인증값을 입력해 주세요.';field.focus();return;}
  button.disabled=true;button.textContent='연결 확인 중…';feedback.className='dialog-feedback';feedback.textContent='법제처 API 연결을 확인하고 있습니다.';
  try{
    const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({oc})});const result=await response.json();
    if(!response.ok)throw new Error(result.error||'인증값을 저장하지 못했습니다.');
    apiConfigured=true;field.value='';statusText.textContent='법제처 API 연결됨';statusDot.className='status-dot good';feedback.className='dialog-feedback success';feedback.textContent='연결되었습니다. 인증값은 이 컴퓨터에 저장했습니다.';
    activeQuery='';activeOptions={};document.querySelector('#search-query').value='';
    await search('',{},1,false);setTimeout(()=>settingsDialog.close(),700);
  }catch(error){feedback.className='dialog-feedback';feedback.textContent=error.message;}
  finally{button.disabled=false;button.textContent='연결 확인 후 저장';}
});
async function openDocument(id,collection='cases'){
  if(!/^\d+$/.test(id))return;
  const body=document.querySelector('#detail-body');body.innerHTML=`<p>${collection==='laws'?'현행 법령 본문':'판례 본문'}을 불러와 내부 폴더에 저장하고 있습니다.</p>`;caseDialog.showModal();
  try{
    const response=await fetch(`/api/${collection}/${encodeURIComponent(id)}`);const item=await response.json();if(!response.ok)throw new Error(item.error||'본문을 불러오지 못했습니다.');
    document.querySelector('#detail-title').textContent=item.title||(collection==='laws'?'법령 본문':'판례 본문');
    const meta=(collection==='laws'?[item.lawType,item.ministry,item.effective&&`시행 ${item.effective}`,item.promulgated&&`공포 ${item.promulgated}`]:[item.court,item.number,item.date,item.type]).filter(Boolean).map(value=>`<span>${esc(value)}</span>`).join('');
    const content=formatCaseText(item.content||item.summary||'제공된 판례 내용이 없습니다. 법제처 원문 페이지에서 확인해 주세요.');
    const storage=collection==='laws'?'data/laws/current':`data/cases/${item.storageCategory||item.type||'기타'}`;
    body.innerHTML=`<div class="detail-meta">${meta}</div><div class="detail-content">${esc(content)}</div><div class="detail-save-note">열람 자료를 로컬 프로젝트의 ${esc(storage)} 폴더에 저장했습니다. 저장 시각: ${esc(new Date(item.savedAt).toLocaleString('ko-KR'))}<br><a href="${esc(item.sourceUrl)}" target="_blank" rel="noreferrer">법제처 원문 페이지 열기 ↗</a></div>`;
  }catch(error){body.innerHTML=`<p>${esc(error.message)}</p>`;}
}
async function initialize({skipSearch=false}={}){
  try{
    const response=await fetch('/api/status');const status=await response.json();apiConfigured=Boolean(status.configured);
    if(!apiConfigured){statusText.textContent='API 설정 필요';statusDot.className='status-dot bad';renderCases();return;}
    if(skipSearch){statusText.textContent='법제처 API 연결됨';statusDot.className='status-dot good';return;}
    statusText.textContent='최신 판례 조회 중';
    const connected=await search('',{},1,false);
    if(connected){statusText.textContent='법제처 API 연결됨';statusDot.className='status-dot good';}
    else{statusText.textContent='API 응답 확인 필요';statusDot.className='status-dot bad';}
  }catch{statusText.textContent='검색 서버 연결 필요';statusDot.className='status-dot bad';renderCases('검색 서버를 켜면 법제처 자료를 조회할 수 있습니다.');}
}
async function registerBrowserSession(){
  if(browserSessionId)return;
  try{
    const response=await fetch('/api/session/start',{method:'POST'});
    if(!response.ok)return;
    const data=await response.json();browserSessionId=data.sessionId;
    browserSessionHeartbeat=setInterval(()=>fetch('/api/session/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:browserSessionId})}).catch(()=>{}),12000);
  }catch{}
}
let browserSessionId='';
let browserSessionHeartbeat=null;
let controllerSessionId='';
let controllerHeartbeat=null;
let serviceRunning=false;
let controlBusy=false;
async function registerControllerSession(){
  try{
    const response=await fetch('/control/session/start',{method:'POST'});
    if(!response.ok)return;
    controllerSessionId=(await response.json()).sessionId;
    controllerHeartbeat=setInterval(()=>fetch('/control/session/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:controllerSessionId})}).catch(()=>{}),1500);
  }catch{}
}
function paintServerState(running){
  serviceRunning=running;
  const label=document.querySelector('#server-state');
  const dot=document.querySelector('#server-state-dot');
  label.textContent=running?'검색 서버 켜짐':'검색 서버 꺼짐';
  dot.className=`server-state-dot ${running?'on':'off'}`;
  document.querySelector('#start-server').disabled=controlBusy||running;
  document.querySelector('#stop-server').disabled=controlBusy||!running;
  document.querySelector('#shutdown-app').disabled=controlBusy;
}
async function refreshServerState(){
  try{
    const response=await fetch('/control/status');
    if(!response.ok)throw new Error();
    const state=await response.json();
    paintServerState(Boolean(state.running));
    document.querySelector('#controller-state').textContent=state.error||'관리 페이지 연결됨';
    return serviceRunning;
  }catch{
    const localFile=location.protocol==='file:';
    document.querySelector('#server-state').textContent=localFile?'실행 파일로 열어주세요':'관리 서버 연결 안 됨';
    document.querySelector('#controller-state').textContent=localFile?'local-lawyer-app 폴더의 local-lawyer.exe를 실행하면 관리 페이지가 열립니다.':'관리 서버가 실행 중인지 확인해 주세요.';
    document.querySelector('#start-server').disabled=true;
    document.querySelector('#stop-server').disabled=true;
    document.querySelector('#shutdown-app').disabled=true;
    return false;
  }
}
async function setServer(action){
  if(controlBusy)return;
  controlBusy=true;
  const startButton=document.querySelector('#start-server');
  const stopButton=document.querySelector('#stop-server');
  startButton.disabled=true;stopButton.disabled=true;
  if(action==='start')startButton.textContent='시작 중…';else stopButton.textContent='종료 중…';
  try{
    const response=await fetch(`/control/${action}`,{method:'POST'});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||'서버 상태를 바꾸지 못했습니다.');
    paintServerState(Boolean(result.running));
    if(result.running){
      await registerBrowserSession();
      await initialize();
    }else{
      if(browserSessionHeartbeat)clearInterval(browserSessionHeartbeat);
      browserSessionHeartbeat=null;browserSessionId='';apiConfigured=false;
      statusText.textContent='검색 서버 꺼짐';statusDot.className='status-dot bad';
      cases=[];total=null;hasMore=false;renderCases('검색 서버를 켜면 법제처 자료를 조회할 수 있습니다.');
    }
  }catch(error){showToast(error.message);await refreshServerState();}
  finally{controlBusy=false;startButton.textContent='서버 켜기';stopButton.textContent='서버 종료';paintServerState(serviceRunning);}
}
document.querySelector('#start-server').addEventListener('click',()=>setServer('start'));
document.querySelector('#stop-server').addEventListener('click',()=>setServer('stop'));
document.querySelector('#shutdown-app').addEventListener('click',async()=>{
  if(controlBusy||!confirm('로컬 변호사를 종료할까요? 검색 서버와 관리 페이지가 모두 종료됩니다.'))return;
  controlBusy=true;document.querySelector('#shutdown-app').disabled=true;
  try{await fetch('/control/shutdown',{method:'POST'});}catch{}
  document.body.innerHTML='<main><h1>로컬 변호사를 종료했습니다.</h1><p>종료했습니다. 이 탭을 닫아도 됩니다.</p></main>';
});
function selectMainView(view){
  document.querySelectorAll('[data-main-view]').forEach(tab=>tab.classList.toggle('selected',tab.dataset.mainView===view));
  for(const name of ['search','history','how-to'])document.querySelector(`#${name}-view`).hidden=name!==view;
  const url=new URL(location.href);
  if(view!=='search')url.searchParams.set('view',view);else url.searchParams.delete('view');
  window.history.replaceState({},'',`${url.pathname}${url.search}${url.hash}`);
  if(view==='history')loadResearchHistory();
}
document.querySelectorAll('[data-main-view]').forEach(button=>button.addEventListener('click',()=>selectMainView(button.dataset.mainView)));
document.querySelectorAll('[data-main-view-link]').forEach(button=>button.addEventListener('click',()=>selectMainView(button.dataset.mainViewLink)));
document.querySelectorAll('[data-open-settings]').forEach(button=>button.addEventListener('click',()=>{document.querySelector('#settings-feedback').textContent='';settingsDialog.showModal();}));
document.querySelector('#refresh-history').addEventListener('click',loadResearchHistory);
document.querySelector('#history-search-button').addEventListener('click',loadResearchHistory);
document.querySelector('#history-query').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();loadResearchHistory();}});
document.querySelector('#history-advanced-toggle').addEventListener('click',event=>{
  const panel=document.querySelector('#history-advanced-panel'),open=panel.hidden;
  panel.hidden=!open;event.currentTarget.setAttribute('aria-expanded',String(open));
});
document.querySelectorAll('#history-advanced-panel input').forEach(input=>input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();loadResearchHistory();}}));
document.querySelectorAll('#history-advanced-panel input').forEach(input=>input.addEventListener('input',()=>{clearTimeout(historySearchTimer);historySearchTimer=setTimeout(loadResearchHistory,250);}));
window.addEventListener('pagehide',()=>{
  if(browserSessionHeartbeat)clearInterval(browserSessionHeartbeat);
  if(controllerHeartbeat)clearInterval(controllerHeartbeat);
  if(browserSessionId){
    const body=new Blob([JSON.stringify({sessionId:browserSessionId})],{type:'application/json'});
    if(!navigator.sendBeacon('/api/session/end',body))fetch('/api/session/end',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:browserSessionId}),keepalive:true}).catch(()=>{});
  }
  if(controllerSessionId){
    const body=new Blob([JSON.stringify({sessionId:controllerSessionId})],{type:'application/json'});
    if(!navigator.sendBeacon('/control/session/end',body))fetch('/control/session/end',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:controllerSessionId}),keepalive:true}).catch(()=>{});
  }
});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState!=='visible')return;
  if(browserSessionId)fetch('/api/session/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:browserSessionId})}).catch(()=>{});
  if(controllerSessionId)fetch('/control/session/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:controllerSessionId})}).catch(()=>{});
});
async function boot(){
  await registerControllerSession();
  if(await refreshServerState()){
    await registerBrowserSession();
    const params=new URLSearchParams(location.search),researchId=params.get('research');
    const extraView=['history','how-to'].includes(params.get('view'))?params.get('view'):'';
    await initialize({skipSearch:Boolean(researchId)||Boolean(extraView)});
    if(researchId)await loadResearchRecordPage(researchId);
    else if(extraView)selectMainView(extraView);
    else if(!apiConfigured){
      try{const response=await fetch('/api/research-history?limit=1');const data=await response.json();if(response.ok&&(data.total||0)===0)selectMainView('how-to');}catch{}
    }
  }else{
    statusText.textContent='검색 서버 꺼짐';statusDot.className='status-dot bad';
    renderCases('검색 서버를 켜면 법제처 자료를 조회할 수 있습니다.');
  }
}
boot();
setInterval(async()=>{
  if(controlBusy)return;
  const wasRunning=serviceRunning;
  const running=await refreshServerState();
  if(wasRunning&&!running){
    apiConfigured=false;browserSessionId='';
    statusText.textContent='검색 서버 꺼짐';statusDot.className='status-dot bad';
    cases=[];total=null;hasMore=false;renderCases('검색 서버를 켜면 법제처 자료를 조회할 수 있습니다.');
  }
},5000);
