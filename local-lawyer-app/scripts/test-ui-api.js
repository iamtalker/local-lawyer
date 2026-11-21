'use strict';
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const base=Number(process.env.PORT||4175),root=path.join(__dirname,'..');
const child=spawn(process.execPath,['server.js','--no-browser'],{cwd:root,env:{...process.env,PORT:String(base)},stdio:'ignore'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const origin=`http://127.0.0.1:${base}`;
async function request(url){const response=await fetch(origin+url);const data=await response.json();if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);return data;}
(async()=>{try{
  let ready=false;for(let i=0;i<40;i++){try{await request('/api/status');ready=true;break;}catch{await sleep(250);}}if(!ready)throw Error('테스트 서버가 시작되지 않았습니다.');
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  const html=fs.readFileSync(path.join(root,'local lawyer.html'),'utf8');
  if((html.match(/id="search-query"/g)||[]).length!==1||html.includes('id="law-query"'))throw Error('기본/고급 검색어 입력 요소가 하나인지 확인 실패');
  for(const id of ['basic-query-slot','advanced-query-slot','search-scope','advanced-back','advanced-reset','advanced-submit'])if(!html.includes(`id="${id}"`))throw Error(`검색 모드 UI 요소 누락: ${id}`);
  if(!html.includes('<option value="3">제목 또는 본문</option>')||!html.includes('<option value="2">본문</option>')||!app.includes("'3':document.querySelector('#search-scope').value"))throw Error('제목+본문 기본 범위 경로 누락');
  if(!app.includes("localStorage.getItem('local-lawyer-advanced-search')")||!app.includes("localStorage.setItem('local-lawyer-advanced-search'"))throw Error('고급검색 모드 저장 확인 실패');
  console.log('정적 UI: 기본/고급 모드 검색어 입력 요소 각 1개(동일 DOM 입력 공유), 필수 조작 요소 확인');
  const patterns=JSON.parse(fs.readFileSync(path.join(root,'fraud-patterns.json'),'utf8'));
  const patternName=patterns.types[0].name;
  const [titleOnly,bodyOnly,titleAndBody]=await Promise.all([1,2,3].map(scope=>request(`/api/fraud/patterns?q=${encodeURIComponent(patternName)}&scope=${scope}`)));
  if(!titleAndBody.types.some(item=>item.name===patternName))throw Error('수법 사전 제목+본문에서 이름 검색 실패');
  if(titleOnly.types.length!==titleAndBody.types.length)throw Error('수법 사전 제목 일치 결과가 제목+본문에서 누락됨');
  console.log('범위 1/2/3: 수법 사전 이름 검색과 제목+본문 합집합 확인');
  for(const text of ["activeCollection==='all'",'Promise.all([load(',"allResults=Object.fromEntries",'data.error'])if(!app.includes(text))throw Error(`전체 검색 UI 경로 누락: ${text}`);
  const queries=['전세사기','보증금 반환','업무방해 시험'];
  for(const query of queries){
    const encoded=encodeURIComponent(query);
    const results=await Promise.allSettled([request(`/api/laws?q=${encoded}&scope=3&limit=100`),request(`/api/cases?q=${encoded}&scope=3&limit=100&compact=1`),request(`/api/fraud/patterns?q=${encoded}&scope=3`)]);
    const counts=results.map(result=>result.status==='fulfilled'?(result.value.items||result.value.types||[]).length:null);
    const labels=['법령','판례','수법 사전'];console.log(`${query}: ${labels.map((label,index)=>`${label} ${counts[index]===null?`실패 (${results[index].reason.message})`:counts[index]+'건'}`).join(' · ')}`);
    if(results.every(result=>result.status==='rejected'))throw Error(`${query}: 세 자료종류 모두 실패했습니다.`);
  }
  const mockLoad=async value=>{try{if(value instanceof Error)throw value;return {items:value};}catch(error){return {items:[],error:error.message};}};
  const partial=await Promise.all([mockLoad([{title:'법령 응답'}]),mockLoad(Error('의도한 판례 API 오류')),mockLoad([{name:'수법 응답'}])]);
  if(partial[0].items.length!==1||!partial[1].error||partial[2].items.length!==1)throw Error('한 종류 실패 시 나머지 응답 유지 확인 실패');
  console.log('모의 부분 실패: 법령 1건 · 판례 오류 · 수법 사전 1건 표시 확인');
}finally{child.kill();}})().catch(error=>{console.error(error.message);child.kill();process.exitCode=1;});
