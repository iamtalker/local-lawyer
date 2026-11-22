'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const net=require('node:net');
const path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
function freePort(){return new Promise((resolve,reject)=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(error=>error?reject(error):resolve(port));});});}
function request(port,route,method='GET',body=''){return new Promise((resolve,reject)=>{const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:body?{'Content-Type':'application/json'}:{}},res=>{let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,body:text}));});req.on('error',reject);req.end(body);});}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,timeout=8000){const end=Date.now()+timeout;while(Date.now()<end){try{if(await fn())return;}catch{}await wait(100);}throw Error('종료 상태 대기 시간 초과');}
async function main(){
 const appPort=await freePort(),controlPort=await freePort();let shutdown=false;
 const app=http.createServer((req,res)=>{if(req.url==='/api/status'){res.setHeader('Content-Type','application/json');res.end('{"version":"test"}');}else if(req.url==='/api/control/shutdown'){shutdown=true;res.end('{"stopping":true}');setTimeout(()=>app.close(),30);}else{res.statusCode=404;res.end();}});
 await new Promise(resolve=>app.listen(appPort,'127.0.0.1',resolve));
 const control=spawn(process.execPath,[path.join(root,'control-server.js'),'--no-browser','--browser-managed'],{cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,PORT:String(appPort),CONTROL_PORT:String(controlPort),CONTROL_STARTUP_GRACE_MS:'1200'}});
 const heartbeat=async id=>request(controlPort,'/control/session/heartbeat','POST',JSON.stringify({sessionId:id}));
 const bye=async id=>request(controlPort,'/control/session/end','POST',JSON.stringify({sessionId:id}));
 try{
  await until(async()=>{try{return (await request(controlPort,'/control/status')).status===200;}catch{return false;}});
  await wait(700);assert.equal(control.exitCode,null,'시작 유예 중 관리 서버가 유지되어야 합니다.');
  const first=JSON.parse((await request(controlPort,'/control/session/start','POST')).body).sessionId;
  await heartbeat(first);await heartbeat('tab-b');
  await bye(first);await wait(3000);await heartbeat('tab-b');
  assert.equal(control.exitCode,null,'한 탭 종료와 새로고침 간격 동안 서버가 유지되어야 합니다.');
  await bye('tab-b');
  await until(async()=>control.exitCode!==null);
  assert.equal(control.exitCode,0);
  assert.equal(shutdown,false,'관리 서버가 직접 시작하지 않은 검색 서버(MCP 소유)는 자동 종료하지 않아야 합니다.');
  console.log('종료 확인 통과: 시작 유예, 다중 탭, 새로고침 간격, MCP 소유 검색 서버 보존.');
 }finally{if(control.exitCode===null)control.kill();if(app.listening)await new Promise(resolve=>app.close(resolve));}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
