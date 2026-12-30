/* Offline UI fixture. An isolated headless profile, no account, token or market network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
const exec=promisify(execFile),read=n=>readFile(new URL('./public/'+n,import.meta.url),'utf8');
const [model,ui,css]=await Promise.all(['catalog-coverage-v24.js','catalog-coverage-ui-v24.js','catalog-coverage-v24.css'].map(read));
function fixture(){
 window.contract='SiH7';window.online=false;window.catalog=[];
 window.raw=[['2000-01-03 10:05',100,105,99,104,10,5,5,0,10]];
 window.__switch=[];window.__reads=[];window.__notice='';
 window.notify=s=>window.__notice=s;
 window.siOiKindV20=r=>r.oi_delta_kind||'unknown';
 window.siLocalFeed={getState:()=>({ticker:'SiH7',label:'ДЕМО'}),inventory:()=>[{ticker:'SiH7',label:'ДЕМО',from:'2000-01-03',to:'2000-01-03',count:1,oiKnown:1}],qualitySnapshot:()=>({ticker:'SiH7',label:'ДЕМО',records:[{source:'DEMO',secid:'SiH7',tradedate:'2000-01-03',tradetime:'10:00:00',price:104,quantity:1,openposition:10,oi_delta:0,oi_delta_kind:'explicit'}]}),switchTicker:async k=>window.__switch.push(k)};
 window.siTickVault={list:async()=>{window.__reads.push('vault');return [{ticker:'CRH7',day:'2026-03-19',source:'CSV',count:8,oiKnown:7,deltaKnown:0}]}};
 window.siISSMulti={listCoverage:async()=>{window.__reads.push('iss');return []}};
 window.siDiskRecorder={peek:async()=>{window.__reads.push('disk');return {sessions:[{sessionId:'2026-03-20',byTicker:{CRH7:10}}]}},loadTicker:async(k,s)=>window.__switch.push(k+':'+s)};
 window.siTradeStatsCheck={open:k=>window.__switch.push('check:'+k)};
 window.siHistoryQuality={open:()=>window.__switch.push('quality')};
}
async function checks(){
 const id=x=>document.getElementById(x),q=x=>document.querySelector(x),all=x=>Array.from(document.querySelectorAll(x)),confirm=(v,m)=>{if(!v)throw Error(m)};
 const pause=()=>new Promise(r=>setTimeout(r,25)),ready=async()=>{for(let i=0;i<20;i++){if(q('.cat24-row'))return;await pause();}throw Error('catalog did not render')};
 try{
  id('catalog-v24-open').click();await ready();confirm(id('catalog-coverage-v24').open,'dialog opens');
  confirm(__switch.length===0,'metadata read must not load a contract');confirm(__reads.length===3,'three metadata readers');
  confirm(q('[data-ticker=SiH7]').textContent.includes('ДЕМО'),'demo labelled');confirm(q('[data-ticker=SiH7]').textContent.includes('Даты неизвестны'),'demo never supplies market range');
  q('[data-family=CR]').click();confirm(all('.cat24-row').every(b=>/CR|CNY/.test(b.dataset.ticker)),'CR filter');
  q('[data-ticker=CRH7]').click();let t=q('.cat24-pane').textContent;confirm(t.includes('2026-03-19')&&t.includes('2026-03-20'),'date scopes shown');confirm(t.includes('0 / 8 (0%)'),'known zero not missing');confirm(t.includes('Неизвестно: для процента'),'unknown reference');
  const search=q('input[type=search]');search.value='не найдено';search.dispatchEvent(new Event('input',{bubbles:true}));confirm(!q('.cat24-row'),'no matches, no fabricated instrument');search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));
  q('[data-family=RI]').click();confirm(all('.cat24-row').length===1&&q('[data-ticker=RIH7]').textContent.includes('Нет подтверждённых данных'),'known selector code not claimed data');
  q('[data-family=CR]').click();q('[data-ticker=CRH7]').click();
  confirm(id('catalog-coverage-v24').getBoundingClientRect().width<=innerWidth,'mobile dialog fits');
  q('.cat24-actions button').click();await pause();confirm(__switch.join(',')==='CRH7'&&!id('catalog-coverage-v24').open,'explicit selection uses existing switch only');
  id('replay').hidden=false;id('catalog-v24-open').click();confirm(!id('catalog-coverage-v24').open&&__notice.includes('повтора'),'replay guarded');
  id('verdict').textContent='UI-PASS';
 }catch(e){id('verdict').textContent='FAIL: '+(e.stack||e.message);}
}
for(const width of [1280,480])test('catalog offline UI '+width+'px',{timeout:60000},async()=>{
 const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'si-catalog-ui-'));let server;
 try{
  const html='<!doctype html><meta charset="utf-8"><style>'+css+'</style><select id="ticker"><option>SiH7</option><option>RIH7</option></select><div id="replay" hidden></div><output id="verdict"></output><script>('+String(fixture)+')();</script><script>'+model+'</script><script>'+ui+'</script><script>('+String(checks)+')();</script>';
  server=createServer((req,res)=>{if(req.url!=='/'){res.writeHead(404);res.end();return;}res.setHeader('content-type','text/html;charset=utf-8');res.end(html)});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/',exe=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
  const {stdout}=await exec(exe,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--window-size='+width+',800','--virtual-time-budget=3000','--user-data-dir='+join(root,'profile'),'--dump-dom',url],{windowsHide:true,timeout:48000,maxBuffer:600000});
  const v=stdout.match(/<output id="verdict">([^<]+)<\/output>/)?.[1];assert.equal(v,'UI-PASS',v||'browser did not run assertions');
 }finally{if(server)await new Promise(r=>server.close(r));const live=await realpath(root);if(dirname(live)===base&&basename(live).startsWith('si-catalog-ui-'))await rm(live,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});
