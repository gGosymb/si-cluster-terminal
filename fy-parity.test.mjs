/* Synthetic inputs only. No account data, keys, or network except a loopback UI fixture. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {dirname,basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
const H=createRequire(import.meta.url)('./public/upgrade-fy.js');
const row=(t,v=[],price=100)=>[t,price,price+2,price-1,price+1,60,35,25,100,103,...Array(8).fill(null).map((_,i)=>v[i]??null)];
const base=[10,8,90,92,5,4,10,12],current=[15,9,90,96,6,3,10,12],next=[20,11,94,103,7,4,11,13];
const synthetic=[
 row('2000-01-03 18:40',[8,7,92,93,4,3,10,11]),
 row('2000-01-03 18:45',base),
 row('2000-01-03 18:50',[11,8,90,92,5,4,10,12]), // side imbalance, not a basis
 row('2000-01-04 10:05',current),
 row('2000-01-04 10:10',next),
 row('2000-01-04 10:15'), // exact FUTOI gap, despite price bar
 row('2000-01-04 10:20',[22,13,98,107,7,4,11,13]),
 row('2000-01-04 10:25',[22,13,98,107,7,4,11,13])
];
const aggregate=(rows,frame)=>rows.map(r=>({key:r[0].slice(0,10)+'/0',t:r[0],o:r[1],h:r[2],l:r[3],p:r[4],v:r[5],delta:r[6]-r[7],oi:r[9]}));
test('previous source date selects last complete balanced FUTOI observation, never last market bar',()=>{
 const ctx=H.snapshotContext(synthetic,synthetic.slice(3),'2000-01-04 10:10');
 assert.equal(ctx.previous[0],'2000-01-03 18:45');
 assert.equal(ctx.previousDay,'2000-01-03');
 assert.equal(ctx.last[0],'2000-01-04 10:10');
 const c=H.compareSnapshots(ctx.last,ctx.previous);
 assert.deepEqual(c.matrix[0],next.slice(0,4));assert.deepEqual(c.matrix[1],[10,3,4,11]);
 assert.deepEqual(c.matrix[2],next.slice(4));assert.deepEqual(c.matrix[3],[2,0,1,1]);
 assert.equal(c.matrix[4][2],94/11);assert.equal(c.matrix[5][2],94/11-90/10);
 assert.deepEqual(c.now,{long:114,short:114,balance:0,agreed:true});
 assert.equal(c.longDelta,14);assert.equal(c.shortDelta,14);assert.equal(c.netOi,14);
});
test('refuse to skip a previous observed date without a balanced snapshot',()=>{
 const rows=[synthetic[1],row('2000-01-04 10:05',[10,8,90,93]),row('2000-01-05 10:05',current)];
 const ctx=H.snapshotContext(rows,rows.slice(2),'2000-01-05 10:05');
 assert.equal(ctx.previous,null);assert.equal(ctx.previousDay,'2000-01-04');
 assert.equal(H.compareSnapshots(ctx.last,ctx.previous).netOi,null);
 assert.equal(H.snapshotContext(rows,rows.slice(2),'2000-01-05 10:00').last,null);
});
test('partial values survive; never fake a holder average or a balanced net change',()=>{
 const partial=row('2000-01-04 10:05',[10,-8,90,93,null,0,100,9]);
 const c=H.compareSnapshots(partial,synthetic[1]);
 assert.deepEqual(c.matrix[0],[10,8,90,93]);assert.deepEqual(c.matrix[2],[null,0,100,9]);
 assert.deepEqual(c.matrix[4].slice(0,3),[null,null,null]);assert.equal(c.now.balance,-1);
 assert.equal(c.longDelta,0);assert.equal(c.shortDelta,1);assert.equal(c.netOi,null);
 const invalid=row('2000-01-04 10:05',[10,8,90,92,5,-4,10,12]);
 assert.equal(H.metrics(invalid)[5],null);
});
test('M5 signed change rejects gaps/date/roll seam, cumulative is a difference of actual levels',()=>{
 const v=synthetic.slice(3),m=H.build(synthetic,v,5,aggregate);
 assert.deepEqual(m[0].d,Array(8).fill(null));assert.deepEqual(m[0].cum,Array(8).fill(0));
 assert.deepEqual(m[1].d,[5,2,4,7,1,1,1,1]);assert.equal(m[1].avd[2],94/11-90/10);
 assert.deepEqual(m[2].d,Array(8).fill(null));assert.deepEqual(m[2].cum,Array(8).fill(null));
 assert.deepEqual(m[3].d,Array(8).fill(null));assert.deepEqual(m[3].cum,[7,4,8,11,1,1,1,1]);
 assert.deepEqual(m[4].d,Array(8).fill(0));
 const roll=H.rolled(synthetic.slice(0,3),v);assert.equal(roll[0][10],synthetic[0][10]);
 const joined=H.build([...roll,...v],[...roll,...v],5,aggregate,v[0][0],v);
 assert.deepEqual(joined[2].cum,Array(8).fill(null));assert.deepEqual(joined.slice(3).map(b=>b.cum),m.map(b=>b.cum));
 assert.deepEqual(joined[3].d,Array(8).fill(null));
});
test('display signal ranks enabled candidates and exposes two signed changes + explicit match %, suppresses imbalance',()=>{
 const d=[5,2,4,7,1,1,1,1],p={d,f:next};
 const a=H.detections([p],[true,true,true]);assert.equal(a[0].i,0);
 assert.deepEqual(a[0].values,[5,7]);assert.equal(a[0].size,5);assert.equal(a[0].match,500/7);
 assert.equal(H.detections([p],[false,false,true])[0].i,2);
 assert.equal(H.detections([p],[false,false,false]).length,0);
 assert.equal(H.detections([{d,f:[20,11,94,102,7,4,11,13]}],[true,true,true]).length,0);
});

function fixture(rows) {
 window.raw=rows;window.bars=rows.slice(3).map(r=>({key:r[0].slice(0,10)+'/0',t:r[0],o:r[1],h:r[2],l:r[3],p:r[4],v:r[5],delta:r[6]-r[7],oi:r[9]}));
 window.aggregate=rs=>rs.map(r=>({key:r[0].slice(0,10)+'/0',t:r[0],o:r[1],h:r[2],l:r[3],p:r[4],v:r[5],delta:r[6]-r[7],oi:r[9]}));
 window.contract='SiH7';window.online=false;window.catalog=[];window.tf=5;window.signalTypes=[true,true,true];window.up='#0a0';window.down='#a00';
 window.id=s=>document.getElementById(s);window.page=id('page');window.workspace=id('workspace');window.clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
 page.selectedIndex=1;window.__prefs={};window.cache=(k,d)=>__prefs[k]||d;window.storeLocal=(k,d)=>{__prefs[k]=d;};
 window.escapeHtml=x=>String(x??'').replace(/[<>&"']/g,v=>'&#'+v.charCodeAt(0)+';');
 window.check=(k,t,b)=>'<label><input id="'+k+'" type="checkbox" '+(b?'checked':'')+'>'+t+'</label>';
 window.dialog=(title,html)=>{id('modal').innerHTML='<h3>'+title+'</h3>'+html;};
 window.notify=()=>{};window.downloadCSV=(rows,name)=>{window.__csv={rows,name};};window.panes=()=>window.__oldPane=true;window.openData=()=>{window.__oldData=true;};
 window.fetch=()=>{throw Error('Network requests forbidden');};
}
function checks(){
 const E=id,ok=(c,m)=>{if(!c)throw Error(m);};
 try{
  panes(true);
  ok(E('fy3ChartList').querySelectorAll('canvas').length===9,'price + 8 panels initial');
  E('panels').click();ok(E('modal').querySelectorAll('fieldset').length===4,'4 panel groups');
  ok(E('modal').querySelectorAll('input[type=checkbox]').length===12,'12 independent toggles');
  for(let i=8;i<12;i++){const e=E('fy3Pick'+i);e.checked=true;e.dispatchEvent(new Event('change'));}
  ok(E('fy3ChartList').querySelectorAll('canvas').length===13,'price + all 12 panels');
  const sep=E('fy3ChartList').querySelectorAll('[role=separator]')[2];
  const h=Number(sep.getAttribute('aria-valuenow'));sep.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}));
  ok(Number(sep.getAttribute('aria-valuenow'))===h+12,'separate accessible resize');
  E('cum').checked=true;E('cum').dispatchEvent(new Event('change'));ok(__prefs.fy3.cum,'cumulative persisted');ok(E('cum').parentElement.title.includes('5-минутными'),'mode tooltip');
  E('dataView').click();const shelf=E('fy3Side');ok(shelf.textContent.includes('Ф.Лонг')&&shelf.textContent.includes('Ю.Шорт'),'four category column labels');
  ok(shelf.textContent.includes('2000-01-03 18:45')&&shelf.textContent.includes('Контроль баланса'),'prior balanced snapshot timestamp');
  ok(shelf.textContent.includes('Чистый ΔОИ')&&shelf.textContent.includes('Σ Л = Σ Ш'),'balance check shown');
  E('fy3ShowTab').click();ok(E('fy3Tab0').textContent==='По бару','bar tab');
  ok(E('fy3Table').querySelector('[title="Нет снимка на это время"]'),'missing observation tooltip');
  E('fy3Tab1').click();ok(E('fy3Table').textContent.includes('Δ от базы'),'cumulative table');
  E('fy3Tab2').click();ok(E('fy3Table').textContent.includes('счетов'),'accounts table');
  E('fy3Csv').click();ok(__csv.rows.length===window.bars.length+1&&__csv.name.endsWith('accounts'),'export all rows');
  page.selectedIndex=0;panes(true);ok(window.__oldPane,'other sections retain existing implementation');
  E('verdict').textContent='UI-PASS';
 }catch(e){E('verdict').textContent='FAIL: '+(e.stack||e.message);}
}
test('real isolated browser UI: panes, settings, resize, mode, comparison, missing table and CSV',{timeout:65000},async()=>{
 const code=await readFile(new URL('./public/upgrade-fy.js',import.meta.url),'utf8');
 const base=await realpath(tmpdir()),temp=await mkdtemp(join(base,'si-fy-parity-ui-'));let server;
 try{
  const html='<!doctype html><meta charset="utf-8"><style>canvas{display:block;width:100%}.scroll{overflow:auto}</style><select id="page"><option>Cluster</option><option>F&amp;Y</option></select><input id="start" value="2000-01-04"><input id="end" value="2000-01-04"><main id="workspace"></main><section id="modal"></section><output id="verdict"></output><script>('+String(fixture)+')('+JSON.stringify(synthetic)+');</script><script>'+code+'</script><script>('+String(checks)+')();</script>';
  server=createServer((req,res)=>{if(req.url!=='/'){res.writeHead(404);res.end();return;}res.setHeader('content-type','text/html;charset=utf-8');res.end(html);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const edge=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
  const {stdout}=await run(edge,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--window-size=1280,800','--user-data-dir='+join(temp,'profile'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:48000,maxBuffer:600000});
  const result=stdout.match(/<output id="verdict">([^<]+)<\/output>/)?.[1];assert.equal(result,'UI-PASS',result||'UI fixture did not run assertions');
 }finally{
  if(server)await new Promise(r=>server.close(r));
  const resolved=await realpath(temp);
  if(dirname(resolved)===base&&basename(resolved).startsWith('si-fy-parity-ui-'))await rm(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
});
