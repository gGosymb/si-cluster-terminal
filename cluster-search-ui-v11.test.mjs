/* Isolated UI test: actual search/context scripts, local static fixture, no real
   terminal/recorder/source connection. Edge uses a separate ephemeral profile. */
import test from 'node:test';
import './public/upgrade-cluster.js'; // Include the real production delta policy in the isolated browser fixture below.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import vm from 'node:vm';
import {createServer} from 'node:http';
const run=promisify(execFile),dir=dirname(fileURLToPath(import.meta.url)),read=n=>readFile(join(dir,'public',n),'utf8');
const [ui,css,math,fam]=await Promise.all(['cluster-search-v11.js','cluster-search-v11.css','cluster-search-math-v11.js','futoi-context-v11.js'].map(read));
const box={};vm.runInNewContext(ui,box);const h=box.siClusterSearchUiV11Math;
test('Replay excludes the opening execution of the next bar, including midnight',()=>{
 assert.equal(h.replayEdges('2026-03-19 10:05').tickCutoff,'2026-03-19 10:04:59.999999999');
 assert.equal(h.replayEdges('2026-03-19 24:00').publicationCutoff,'2026-03-20 00:00:00');
 assert.equal(h.replayEdges('2026-03-20 00:00').tickCutoff,'2026-03-19 23:59:59.999999999');assert.throws(()=>h.replayEdges(''));
});
test('Family change is directional; missing never equals flat or zero',()=>{
 const f={group:'off',net:'fiz',netMin:4,netDirection:'reduce'};
 assert.equal(h.contextPass({available:true,delta:{fizLong:2,fizShort:6}},f),true);
 assert.equal(h.contextPass({available:true,delta:{fizLong:2,fizShort:6}},{...f,netDirection:'increase'}),false);
 assert.equal(h.contextPass({available:false},f),false);
 assert.equal(h.contextPass({available:true,delta:{fizLong:2,fizShort:null}},f),false);
 assert.equal(h.contextPass(null,{group:'off',net:'off'}),true);
});
test('CSV preserves zero, missing, partial and family-only attribution, escapes text formulas',()=>{
 const m={source:'=UNTRUSTED',oiMode:'between',allowPartialEstimate:true,context:()=>({family:'Si',available:false,reason:'Нет снимка'}),rows:[{ticker:'SiH7',price:1,priceEnd:1,anchorPrice:1,count:2,oiKnown:1,knownDoi:0,volume:2,estimatedOiKnown:1,knownEstimatedDoi:-2,doi:null,delta:0}]};
 const [header,line]=h.csv(m).trim().split('\r\n'),keys=header.split(';').map(x=>x.replaceAll('"','')),fields=line.split(';');
 assert.equal(fields[keys.indexOf('source')],'"\'=UNTRUSTED"');assert.equal(fields[keys.indexOf('delta_volume_complete')],'0');assert.equal(fields[keys.indexOf('oi_delta_complete')],'');assert.equal(fields[keys.indexOf('oi_delta_known_only')],'0');assert.equal(fields[keys.indexOf('estimated_change_known_only')],'-2');assert.equal(fields[keys.indexOf('family_change_fizLong')],'');assert.match(line,/family_M5_not_at_price/);
});
function fixture(){
 window.contract='SiH7';window.ticks=[];window.bars=[{t:'2026-03-19 10:05'}];window.limit=1;window.__focus=null;window.__layer=0;
 const day='2026-03-19';window.__rows=[];window.label='Диск · MOEX ISS Promo · '+day;
 window.mk=(secid)=>['10:00:01','10:01:02','10:01:04','10:02:09','10:05:00'].map((tradetime,i)=>({tradedate:day,tradetime,secid,price:[10,10,11,12,15][i],quantity:[3,2,7,1,1][i],openposition:[100,103,103,99,101][i],oi_delta:[0,null,0,1,2][i],buysell:['B','?','S','B','B'][i],trade_session_date:day,source:'MOEX ISS',board:'RFUD',recno:String(1000+i*10),tradeno:String(5000+i),offmarketdeal:0}));
 window.siTapeOrigin={read:()=>ticks.length?{ticker:contract,label}:null};window.siLocalFeed={getState:()=>({ticker:contract,label}),qualitySnapshot:()=>ticks.length?{records:window.__rows,ticker:contract,label}:null,futoiContextInput:()=>!window.__family?[]:['10:00','10:05'].map((t,i)=>({family:'Si',closeTime:day+' '+t,tradeDate:day,sourceId:'archive',session:null,publishedAt:null,values:i?[106,101,194,199,0,0,0,0]:[100,100,200,200,0,0,0,0]}))};
 window.siClusterMarksV11={focus:r=>{window.__focus=r;return {ok:true};},clear:()=>{window.__focus=null;}};window.siUpgradeActions={futoiLayer:()=>window.__layer++};
 window.__fetch=[];window.__imports=[];window.siFutoiLayer={importHistory:(...a)=>{window.__imports.push(a);return {accepted:2};}};
 window.fetch=async (url,req)=>{if(url!=='/api/futoi-cache')throw Error('Other requests forbidden');const arg=JSON.parse(req.body);window.__fetch.push({url,method:req.method,...arg});return {ok:!window.__missing,status:window.__missing?404:200,json:async()=>({...arg,source:'MOEX AlgoPack Promo · локальный исторический снимок',rows:[{tradedate:day}]})};};
}
async function checks(){
 const id=x=>document.getElementById(x),f=n=>id('v11-s-'+n),get=(n,i=0)=>id('v11-search-rows').rows[i]?.querySelector('[data-col='+n+']')?.textContent,
  change=(k,v)=>{f(k).value=v;f(k).dispatchEvent(new Event('input',{bubbles:true}));},search=()=>id('v11-search-run').click(),open=()=>id('v11-search-open').click(),close=()=>id('v11-search-close').click(),count=()=>id('v11-search-rows').rows.length,check=(c,m)=>{if(!c)throw Error(m+' / '+id('v11-search-status')?.textContent);};
 try{
 open();check(/нет загруженных тиков/i.test(id('v11-search-status').textContent),'bars should not generate ticks');close();
 for(const ticker of ['SiH7','CRH7','CNYRUBF','USDRUBF']){
   window.contract=ticker;window.ticks=window.__rows=window.mk(ticker);open();check(count()===4,'four real price clusters for '+ticker);check(get('volume')==='7'&&get('doi')==='0'&&get('delta')==='-7','zero vs negative');check(get('delta',1).startsWith('+3*')&&get('doi',1).startsWith('0*'),'known-only values');check(get('fizLong')==='—','family missing');
   change('deltaDirection','up');change('minVolume','2');search();check(count()===0,'no partial false positives');id('v11-search-reset').click();check(count()===0&&f('deltaDirection').value==='any','clear filters');close();
 }
 window.contract='SiH7';window.ticks=window.__rows=window.mk(contract);window.__family=true;open();check(get('fizLong')==='+6'&&get('fizShort')==='+1','observed family pair');
 change('group','fizLong');change('groupDirection','increase');change('groupMin','6');change('net','fiz');change('netDirection','increase');change('netMin','5');search();check(count()===3,'family repeats for all exact prices of first M5; no later carry');
 change('netMin','6');search();check(count()===0,'net cap');
 id('v11-search-reset').click();search();document.querySelector('[data-v11-focus]').click();check(!id('v11-search-dialog').open&&window.__focus.price===11&&window.__focus.ticker==='SiH7','user gesture jumps only');
 open();id('v11-search-reset').click();check(window.__focus===null,'clear mark');change('oiMode','between');change('minAbsOi','1');f('allowPartialEstimate').checked=true;search();check(count()>0&&get('doi').startsWith('≈'),'estimate opted in and clearly distinct');
 id('v11-search-reset').click();id('replay').hidden=false;search();check(count()===3&&get('fizLong')==='—','no boundary print or retrospectively observed family in replay');id('replay').hidden=true;search();window.ticks=window.__rows=[...window.__rows];document.querySelector('[data-v11-focus]').click();check(count()===0&&!window.__focus&&id('v11-search-dialog').open,'stale source refused');
 search();check(id('v11-search-dialog').getBoundingClientRect().width<=innerWidth,'modal fits viewport');if(innerWidth<760){const q=document.querySelector('.v11-table-wrap');check(q.scrollWidth>q.clientWidth,'mobile horizontal results');}
 window.raw=[];window.dispatchEvent(new Event('si-feed-changed'));check(count()===0&&id('v11-search-csv').disabled,'family table refresh invalidates old results');search();window.dispatchEvent(new CustomEvent('si-v11-futoi-changed',{detail:{ticker:contract}}));check(count()===0,'changed observations cannot leave stale export');search();
 check(window.__fetch.length===0,'no automatic reads');await id('v11-search-cache').onclick();check(window.__fetch.length===1&&window.__fetch[0].method==='POST'&&window.__fetch[0].ticker==='SiH7'&&window.__fetch[0].date==='2026-03-19'&&window.__imports.length===1&&/Проверено снимков/.test(id('v11-search-cache-note').textContent),'explicit one-day loopback cache');window.__missing=true;await id('v11-search-cache').onclick();check(window.__imports.length===1&&/файла.*нет/.test(id('v11-search-cache-note').textContent),'404 does not replace context');
 id('v11-search-futoi').click();check(!id('v11-search-dialog').open&&window.__layer===1,'existing layer only opens by explicit user gesture');
 id('verdict').textContent='UI-PASS';
 }catch(e){id('verdict').textContent='FAIL: '+(e.stack||e.message);}
}
for(const width of [1280,480])test('Edge desktop/mobile search interaction, '+width+'px',{timeout:60000},async()=>{
 const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'si-v11-search-ui-'));
 let server;try{
 const html='<!doctype html><meta charset="utf-8"><style>'+css+'</style><div id="v10-workbar"><div class="v10-actions"><button id="v10-palette"></button></div></div><div id="replay" hidden></div><output id="verdict"></output><script>globalThis.siOiKindV20=('+String(globalThis.siOiKindV20)+');</script><script>('+String(fixture)+')();</script><script>'+math+'</script><script>'+fam+'</script><script>'+ui+'</script><script>('+String(checks)+')();</script>';
 server=createServer((req,res)=>{if(req.url!=='/'){res.writeHead(404);res.end();return;}res.setHeader('content-type','text/html;charset=utf-8');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';
 const exe=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
 const {stdout}=await run(exe,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--window-size='+width+',800','--user-data-dir='+join(root,'profile'),'--dump-dom',url],{windowsHide:true,timeout:48000,maxBuffer:600000});
 const verdict=stdout.match(/<output id="verdict">([^<]+)<\/output>/)?.[1];assert.equal(verdict,'UI-PASS',verdict||'browser did not run assertions');
 }finally{if(server)await new Promise(r=>server.close(r));const live=await realpath(root);if(dirname(live)===base&&basename(live).startsWith('si-v11-search-ui-'))await rm(live,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});

