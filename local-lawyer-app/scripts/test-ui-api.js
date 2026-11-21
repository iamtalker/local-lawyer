'use strict';
const {spawn}=require('node:child_process');
const base=Number(process.env.PORT||4175),root=require('node:path').join(__dirname,'..');
const child=spawn(process.execPath,['server.js','--no-browser'],{cwd:root,env:{...process.env,PORT:String(base)},stdio:'ignore'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{try{let ready=false;for(let i=0;i<40;i++){try{await fetch('http://127.0.0.1:'+base+'/api/status');ready=true;break;}catch{await sleep(250);}}if(!ready)throw Error('??? ?? ?? ??');
const checks=[['?? ??','/api/cases?q=??%20????&compact=1'],['?? ??','/api/laws?q=??&compact=1'],['?? ?? ??','/api/fraud/patterns?q=??'],['?? ?? ??','/api/fraud/patterns'],['?? ??','/api/research-history?compact=1']];
for(const [label,url] of checks){const response=await fetch('http://127.0.0.1:'+base+url);if(![200,502,503].includes(response.status))throw Error(label+' HTTP '+response.status);const data=await response.json();if(response.status===200&&!data)throw Error(label+' ?? ?? ??');console.log(label+': HTTP '+response.status);}
const history=await fetch('http://127.0.0.1:'+base+'/api/research-history');const rows=await history.json();if(rows.items?.length){const detail=await fetch('http://127.0.0.1:'+base+'/api/research-history/'+encodeURIComponent(rows.items[0].id));console.log('?? ??: HTTP '+detail.status);if(detail.status!==200)throw Error('?? ?? ?? ??');}else console.log('?? ??: ??? ?? ??(?? ?? ??)');
}finally{child.kill();}})().catch(error=>{console.error(error.message);child.kill();process.exitCode=1;});
