const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');

const root = __dirname;
const version = fs.readFileSync(path.join(root,'VERSION'),'utf8').trim();
const port = Number(process.env.CONTROL_PORT || 4174);
const appPort = Number(process.env.PORT || 4173);
const sessions = new Map();
const mimeTypes = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
let appProcess = null;
let appStartPromise = null;
let shutdownTimer = null;
let hasOpenedPage = false;
const browserManaged = process.argv.includes('--browser-managed');
const startedAt = Date.now();
const startupGraceMs = Number(process.env.CONTROL_STARTUP_GRACE_MS || 30000);
let stopping = false;

function send(res, status, value, type='application/json; charset=utf-8') {
  res.writeHead(status, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
}

function localRequest(req) {
  const address = req.socket.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function requestApp(pathname='/api/status', method='GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({hostname:'127.0.0.1',port:appPort,path:pathname,method,headers:{Origin:`http://localhost:${appPort}`}}, res => {
      let body=''; res.setEncoding('utf8'); res.on('data',chunk=>body+=chunk); res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    req.on('error',reject); req.end();
  });
}

async function appIsRunning() {
  try { return (await requestApp()).status === 200; } catch { return false; }
}

function wait(ms) { return new Promise(resolve=>setTimeout(resolve,ms)); }

async function startApp() {
  if (await appIsRunning()) return {running:true,started:true};
  if (!appProcess || appProcess.exitCode !== null) {
    appProcess = spawn(process.execPath,[path.join(root,'server.js'),'--no-browser'],{cwd:root,windowsHide:true,stdio:'ignore'});
    appProcess.on('error',()=>{});
    appProcess.on('exit',()=>{appProcess=null;});
  }
  const deadline=Date.now()+15000;
  while(Date.now()<deadline) {
    if(await appIsRunning()) return {running:true,started:true};
    if(!appProcess) break;
    await wait(250);
  }
  return {running:false,error:'검색 서버를 시작하지 못했습니다. Node.js 설치와 4173 포트를 확인해 주세요.'};
}

function startAppOnce() {
  if(!appStartPromise) appStartPromise=startApp().finally(()=>{appStartPromise=null;});
  return appStartPromise;
}

async function stopApp() {
  if (!(await appIsRunning())) return {running:false,stopped:true};
  try { await requestApp('/api/control/shutdown','POST'); } catch {}
  const deadline=Date.now()+4000;
  while(Date.now()<deadline) {
    if(!(await appIsRunning())) return {running:false,stopped:true};
    await wait(150);
  }
  if(appProcess) { appProcess.kill(); appProcess=null; }
  return {running:await appIsRunning(),stopped:!await appIsRunning()};
}

function stopControllerWhenUnused() {
  if(sessions.size || shutdownTimer) return;
  shutdownTimer=setTimeout(async()=>{
    shutdownTimer=null;
    if(sessions.size) return;
    if(appProcess) await stopApp();
    server.close(()=>process.exit(0));
    server.closeAllConnections?.();
    setTimeout(()=>process.exit(0),2000).unref();
  },Math.max(5000,startupGraceMs-(Date.now()-startedAt)));
  shutdownTimer.unref();
}

async function stopEverything(stopSearchServer=true) {
  if(stopping) return;
  stopping=true;
  if(stopSearchServer) await stopApp();
  server.close(()=>process.exit(0));
  server.closeAllConnections?.();
  setTimeout(()=>process.exit(0),2000).unref();
}

const shutdownSweep=setInterval(()=>{
  if(!browserManaged || stopping || Date.now()-startedAt<startupGraceMs) return;
  for(const [id,seenAt] of sessions) if(Date.now()-seenAt>5000) sessions.delete(id);
  if(!sessions.size) stopEverything(Boolean(appProcess));
},500);
shutdownSweep.unref();

const server=http.createServer(async(req,res)=>{
  if(!localRequest(req)) return send(res,403,{error:'이 관리 페이지는 이 컴퓨터에서만 사용할 수 있습니다.'});
  const url=new URL(req.url,`http://127.0.0.1:${port}`);

  if(url.pathname==='/control/status' && req.method==='GET') {
    if(appStartPromise) { const result=await appStartPromise; return send(res,200,{...result,version}); }
    return send(res,200,{running:await appIsRunning(),version});
  }
  if(url.pathname==='/control/start' && req.method==='POST') {
    clearTimeout(shutdownTimer); shutdownTimer=null;
    const result=await startAppOnce(); return send(res,result.running?200:503,result);
  }
  if(url.pathname==='/control/stop' && req.method==='POST') return send(res,200,await stopApp());
  if(url.pathname==='/control/shutdown' && req.method==='POST') { send(res,200,{stopping:true}); return stopEverything(); }
  if(url.pathname==='/control/session/start' && req.method==='POST') {
    const id=randomUUID(); sessions.set(id,Date.now()); hasOpenedPage=true; clearTimeout(shutdownTimer); shutdownTimer=null;
    return send(res,200,{sessionId:id});
  }
  if(url.pathname==='/control/session/heartbeat' && req.method==='POST') {
    let body=''; for await(const chunk of req) body+=chunk;
    try {
      const id=JSON.parse(body).sessionId;
      if(id) { sessions.set(id,Date.now()); clearTimeout(shutdownTimer); shutdownTimer=null; }
    } catch {}
    return send(res,200,{ok:true});
  }
  if(url.pathname==='/control/session/end' && req.method==='POST') {
    let body=''; for await(const chunk of req) body+=chunk;
    try { sessions.delete(JSON.parse(body).sessionId); } catch {}
    stopControllerWhenUnused(); return send(res,200,{ok:true});
  }

  if(url.pathname.startsWith('/api/')) {
    const headers={...req.headers,host:`127.0.0.1:${appPort}`,origin:`http://localhost:${appPort}`};
    delete headers.connection; delete headers['content-length']; delete headers['transfer-encoding'];
    const proxy=http.request({hostname:'127.0.0.1',port:appPort,path:req.url,method:req.method,headers},upstream=>{
      res.writeHead(upstream.statusCode||502,upstream.headers); upstream.pipe(res);
    });
    proxy.on('error',()=>{ if(!res.headersSent) send(res,503,{error:'검색 서버가 꺼져 있습니다.'}); else res.destroy(); });
    req.pipe(proxy); return;
  }

  if(req.method!=='GET' && req.method!=='HEAD') return send(res,405,{error:'지원하지 않는 요청입니다.'});
  if(url.pathname==='/') {
    return fs.readFile(path.join(root,'local lawyer.html'),(error,content)=>error?send(res,404,{error:'화면 파일을 찾을 수 없습니다.'}):send(res,200,Buffer.from(content.toString('utf8').replaceAll('__APP_VERSION__',version),'utf8'),mimeTypes['.html']));
  }
  let requested;
  try { requested=decodeURIComponent(url.pathname); } catch { return send(res,400,{error:'잘못된 경로입니다.'}); }
  if(requested.split('/').some(part=>part.startsWith('.')) || requested.startsWith('/data/') || requested==='/data') return send(res,404,{error:'파일을 찾을 수 없습니다.'});
  const file=path.resolve(root,`.${requested}`);
  if(!file.startsWith(root+path.sep)) return send(res,403,{error:'접근할 수 없습니다.'});
  fs.readFile(file,(error,content)=>error?send(res,404,{error:'파일을 찾을 수 없습니다.'}):send(res,200,content,mimeTypes[path.extname(file)]||'application/octet-stream'));
});

function openBrowser() {
  if(process.argv.includes('--no-browser')) return;
  const url=`http://localhost:${port}/`;
  const command=process.platform==='win32'?'cmd.exe':process.platform==='darwin'?'open':'xdg-open';
  const args=process.platform==='win32'?['/d','/s','/c',`start "" "${url}"`]:[url];
  const child=spawn(command,args,{detached:true,stdio:'ignore',windowsHide:true}); child.unref();
}

server.on('error',error=>{
  if(error.code==='EADDRINUSE') console.error(`관리 페이지 포트 ${port}가 이미 사용 중입니다.`);
  else console.error(error.message);
  process.exitCode=1;
});
server.listen(port,'127.0.0.1',()=>{
  console.log(`Local Lawyer control page: http://localhost:${port}`);
  startAppOnce();
  openBrowser();
});
