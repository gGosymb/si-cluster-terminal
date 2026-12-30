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
 const previous=[...synthetic.slice(0,3),row(v[0][0],base,95)],plan=H.planRoll('SiH7','SiZ6',previous,v);
 assert.equal(plan.ok,true);assert.equal(plan.shift,5);const joined=H.rollSamples(plan,synthetic,v,5,aggregate);
 assert.deepEqual(joined[2].cum,Array(8).fill(null));assert.deepEqual(joined.slice(3).map(b=>b.cum),m.map(b=>b.cum));
 assert.deepEqual(joined[3].d,Array(8).fill(null));assert.equal(joined[0].p,synthetic[0][4]);assert.equal(joined[0].plot.p,synthetic[0][4]+5);
});

test('native F&Y ignores flattened legacy values, exact packet identity and session/sequence required',()=>{
 const rows=synthetic.slice(3,5);
 const date='2000-01-04',now=Date.parse(date+'T20:00:00+03:00');
 const p=(t,seq,values,extra={})=>({closeTime:date+' '+t,tradeDate:date,family:'RI',sourceId:'moex',session:5,seq,tradeSessionDate:date,publishedAt:date+' '+t+':12',values,...extra});
 const a=p('10:05',10,base),b=p('10:10',11,current);
 const proof=(ticker,row)=>({ticker,closeTime:row[0],tradeSessionDate:date});
 const input=JSON.stringify(rows),safe=H.nativeRows('RIH7',rows,[a,b],now,proof);
 assert.equal(JSON.stringify(rows),input);assert.deepEqual(safe.rows[0].slice(10),base);assert.deepEqual(safe.rows[1].slice(10),current);assert.equal(safe.count,2);
 assert.equal(H.nativeRows('RIH7',rows,[a,b],now).count,0); assert.equal(H.nativeRows('RIH7',rows,[a,b],now,(k,r)=>({ticker:k,closeTime:r[0],tradeSessionDate:'2000-01-05'})).count,0);
 assert.equal(H.nativePair(safe.meta,rows[0][0],rows[1][0]),true);
 assert.deepEqual(H.build(safe.rows,safe.rows,5,aggregate,'',safe.rows,safe.meta)[1].d,[5,1,0,4,1,-1,0,0]);
 const invalids=[
  {...b,session:6}, {...b,seq:12}, {...b,tradeSessionDate:'2000-01-05'},
  {...b,family:'Si'}, {...b,publishedAt:date+' 22:00:00'}, {...b,publishedAt:date+' 10:09:59'}, {...b,sourceId:'archive'},
  {...b,values:[1,2,3,4,5,6,7,8]}
 ];
 for(const bad of invalids){const x=H.nativeRows('RIH7',rows,[a,bad],now,proof);assert.equal(H.nativePair(x.meta,rows[0][0],rows[1][0]),false);assert.deepEqual(H.build(x.rows,x.rows,5,aggregate,'',x.rows,x.meta)[1].d,Array(8).fill(null));}
 const conflict=H.nativeRows('RIH7',rows,[a,b,{...b,seq:12},b],now,proof);assert.equal(conflict.count,1);assert.deepEqual(conflict.rows[1].slice(10),Array(8).fill(null));
 const missing=H.nativeRows('RIH7',rows,[],now,proof);assert.equal(missing.count,0);assert.deepEqual(missing.rows[0].slice(10),Array(8).fill(null));
 const dup=H.nativeRows('RIH7',[rows[0],rows[0],rows[1]],[a,b],now,proof);assert.equal(dup.count,1);
});


test('F&Y CSV appends provenance labels and never invents publication/session or future bars',()=>{
 const date='2000-01-04',now=Date.parse(date+'T20:00:00+03:00'),rows=synthetic.slice(3,5);
 const packet={closeTime:date+' 10:05',tradeDate:date,family:'RI',sourceId:'moex',session:5,seq:10,tradeSessionDate:null,publishedAt:date+' 10:05:12',values:base};
 const future=row('2099-01-04 10:05',current),invalid=row('2000-02-31 10:05',current),proof=(ticker,r)=>({ticker,closeTime:r[0],tradeSessionDate:null});
 const safe=H.nativeRows('RIH7',[...rows,future,invalid],[packet],now,proof);
 assert.equal(safe.rows.length,2);assert.equal(safe.count,1);assert.equal(safe.verifiedPriceCount,2);
 const b={t:rows[0][0],f:base,d:Array(8).fill(null)};
 assert.deepEqual(H.fyCsvQualityFields,['Качество FUTOI M5','SYSTIME FUTOI','sess_id','SEQNUM','TRADE_SESSION_DATE']);
 assert.deepEqual(H.csvProvenance(b,safe.meta),['MOEX пакет — ретроспектива · Δ M5 недоступна',packet.publishedAt,5,10,null]);
 assert.match(H.csvProvenance({...b,d:Array(8).fill(0)},safe.meta)[0],/подтверждена парой/);
 assert.deepEqual(H.csvProvenance({...b,t:rows[1][0]},safe.meta),['Нет подтверждённого сочетания цены и FUTOI',null,null,null,null]);
 assert.match(H.csvProvenance(b,null)[0],/ретроспектива/);assert.deepEqual(H.csvProvenance(b,null).slice(1),[null,null,null,null]);
 assert.deepEqual(H.csvProvenance(b,safe.meta,true),['ДЕМО — синтетические данные',null,null,null,null]);
});

test('display signal ranks enabled candidates and exposes two signed changes + explicit match %, suppresses imbalance',()=>{
 const d=[5,2,4,7,1,1,1,1],p={d,f:next};
 const a=H.detections([p],[true,true,true]);assert.equal(a[0].i,0);
 assert.deepEqual(a[0].values,[5,7]);assert.equal(a[0].size,5);assert.equal(a[0].match,500/7);
 assert.equal(H.detections([p],[false,false,true])[0].i,2);
 assert.equal(H.detections([p],[false,false,false]).length,0);
 assert.equal(H.detections([{d,f:[20,11,94,102,7,4,11,13]}],[true,true,true]).length,0);
});


test('family choice never aliases a perpetual or substitutes a price series',()=>{
 assert.equal(H.seriesFamily('SIH7'),'SI');assert.equal(H.seriesFamily('CRH7'),'CR');assert.equal(H.seriesFamily('RIH7'),'RI');
 assert.equal(H.seriesFamily('CNYRUBF'),'CNYRUBF');assert.equal(H.seriesFamily('USDRUBF'),'USDRUBF');assert.equal(H.seriesCode('RIH7/../../'),null);
 assert.equal(H.priorQuarter('SiH7'),'SiZ6');assert.equal(H.priorQuarter('CRM7'),'CRH7');assert.equal(H.priorQuarter('RIZ0'),'RIU0');assert.equal(H.priorQuarter('CNYRUBF'),null);
 assert.deepEqual(H.seriesChoices('RI',{current:'SiH7',options:['CRH7','CNYRUBF']}),[]); // no invented price series
 const list=H.seriesChoices('RI',{catalogue:[['RIH7','2000-01-03','2000-01-05',10]],options:['RIH7','RIM7','CNYRUBF']});
 assert.deepEqual(list.map(r=>r.code),['RIH7','RIM7']);assert.equal(list[1].dates.length,0);
});
test('roll eligibility needs a same-source exact preceding quarter and overlapping date',()=>{
 const rows=synthetic.slice(3),visible=aggregate(rows,5),cat=[['SiH7','2000-01-04','2000-01-04',rows.length],['SiZ6','2000-01-03','2000-01-04',4]];
 const q={ticker:'SiH7',current:rows,visible,catalogue:cat,source:'archive'};
 assert.equal(H.availableRoll(q).ok,true);assert.equal(H.availableRoll(q).prior,'SiZ6');
 assert.equal(H.availableRoll({...q,live:true}).ok,false);assert.equal(H.availableRoll({...q,demo:true}).ok,false);
 assert.equal(H.availableRoll({...q,source:'local'}).ok,false);
 assert.equal(H.availableRoll({...q,catalogue:[cat[0],['SiU6','2000-01-03','2000-01-04',4]]}).ok,false);
 assert.equal(H.availableRoll({...q,catalogue:[cat[0],['SiZ6','2000-01-03','2000-01-03',4]]}).ok,false);
 assert.equal(H.availableRoll({...q,ticker:'USDRUBF'}).ok,false);
});
test('common M5 close establishes display offset; no overlap, duplicates, wrong family or invalid prices are refused',()=>{
 const curr=synthetic.slice(3),previous=[...synthetic.slice(0,3),row(curr[0][0],base,95)];
 const copy=JSON.stringify(previous),curCopy=JSON.stringify(curr),good=H.planRoll('SiH7','SiZ6',previous,curr);
 assert.equal(good.ok,true);assert.equal(good.shift,curr[0][4]-previous.at(-1)[4]);assert.equal(good.before.length,3);
 assert.equal(JSON.stringify(previous),copy);assert.equal(JSON.stringify(curr),curCopy);
 assert.equal(H.planRoll('SiH7','SiZ6',previous.slice(0,-1),curr).ok,false);
 assert.equal(H.planRoll('SiH7','CRZ6',previous,curr).ok,false);assert.equal(H.planRoll('SiH7','SiU6',previous,curr).ok,false);
 assert.equal(H.planRoll('SiH7','SiZ6',[previous[0],...previous],curr).ok,false);
 assert.equal(H.planRoll('SiH7','SiZ6',[row('2000-01-03 24:00',base),row('2000-01-04 00:00',base),...previous.slice(-1)],curr).ok,false);
 const broken=previous.map((r,i)=>i===0?[r[0],-1,...r.slice(2)]:r);assert.equal(H.planRoll('SiH7','SiZ6',broken,curr).ok,false);
 for(const vol of ['10',-1,null,Infinity]){const bad=previous.map((r,i)=>i===0?[...r.slice(0,5),vol,...r.slice(6)]:r);assert.equal(H.planRoll('SiH7','SiZ6',bad,curr).ok,false,JSON.stringify(vol));}
 assert.equal(H.planRoll('SiH7','SiZ6',[...previous,row('2099-01-03 10:00',base)],curr).ok,false);
});
test('aggregation does not combine old/new quarterly bars; all native OHLC/volume/FUTOI remain available',()=>{
 const current=[row('2000-01-04 10:05',base,105),row('2000-01-04 10:10',currentFixture(),106)];
 const prior=[row('2000-01-04 09:55',base,95),row('2000-01-04 10:00',base,96),row('2000-01-04 10:05',base,97)];
 function currentFixture(){return [15,9,90,96,6,3,10,12]}
 const plan=H.planRoll('CRH7','CRZ6',prior,current);assert.equal(plan.ok,true);
 // Mimic a very coarse frame which would merge if handed both sets at once.
 let calls=[];const one=(rows,frame)=>{calls.push(rows.length);return [{t:rows.at(-1)[0],o:rows[0][1],h:Math.max(...rows.map(r=>r[2])),l:Math.min(...rows.map(r=>r[3])),p:rows.at(-1)[4],v:rows.reduce((n,r)=>n+r[5],0),oi:rows.at(-1)[9]}]};
 const joined=H.rollSamples(plan,current,current,60,one);assert.equal(joined.length,2);
 assert.deepEqual(calls,[2,2]);assert.equal(joined[0].series,'CRZ6');assert.equal(joined[1].series,'CRH7');
 assert.equal(joined[0].p,prior[1][4]);assert.equal(joined[0].plot.p,prior[1][4]+plan.shift);
 assert.equal(joined[0].v,120);assert.equal(joined[1].v,120);assert.equal(joined[1].seam,true);assert.deepEqual(joined[1].d,Array(8).fill(null));
 assert.deepEqual(joined[0].cum,Array(8).fill(null));
});

function fixture(rows) {
 window.rowsForRoll=()=>rows.slice(3).map(r=>[...r]);window.syntheticForRoll=()=>[[...rows[2]], [rows[3][0],95,97,94,96,...rows[3].slice(5)]];
 window.raw=rows;window.bars=rows.slice(3).map(r=>({key:r[0].slice(0,10)+'/0',t:r[0],o:r[1],h:r[2],l:r[3],p:r[4],v:r[5],delta:r[6]-r[7],oi:r[9]}));
 window.aggregate=rs=>rs.map(r=>({key:r[0].slice(0,10)+'/0',t:r[0],o:r[1],h:r[2],l:r[3],p:r[4],v:r[5],delta:r[6]-r[7],oi:r[9]}));
 window.contract='SiH7';window.online=false;window.catalog=[];window.tf=5;window.signalTypes=[true,true,true];window.up='#0a0';window.down='#a00';
 window.id=s=>document.getElementById(s);window.page=id('page');window.workspace=id('workspace');window.clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
 page.selectedIndex=1;window.__prefs={};window.cache=(k,d)=>__prefs[k]||d;window.storeLocal=(k,d)=>{__prefs[k]=d;};
 window.escapeHtml=x=>String(x??'').replace(/[<>&"']/g,v=>'&#'+v.charCodeAt(0)+';');
 window.check=(k,t,b)=>'<label><input id="'+k+'" type="checkbox" '+(b?'checked':'')+'>'+t+'</label>';
 window.dialog=(title,html)=>{id('modal').innerHTML='<h3>'+title+'</h3>'+html;};
 window.notify=()=>{};window.downloadCSV=(rows,name)=>{window.__csv={rows,name};};window.panes=()=>window.__oldPane=true;window.openData=()=>{window.__oldData=true;};
 window.connection=k=>{window.__connected=k;};window.fetch=()=>{throw Error('Network requests forbidden');};
}
async function checks(){
 const E=id,ok=(c,m)=>{if(!c)throw Error(m);};
 try{
  panes(true);
  ok([...E('fy25Family').options].map(o=>o.value).includes('RI'),'RI visible, not aliased');
  E('fy25Family').value='RI';E('fy25Family').dispatchEvent(new Event('change'));
  ok(!E('fy3ChartList')&&E('fy25Empty')&&E('roll').disabled,'different family must hide old Si data');
  ok(E('fy25Series').value===''&&E('fy25Open').disabled,'no invented RI series or auto-load');
  E('fy25Series').value='RIH7';E('fy25Series').dispatchEvent(new Event('input'));
  ok(!E('fy25Connect').disabled,'exact native RI source selectable');E('fy25Connect').click();
  ok(window.__connected==='RIH7'&&!E('fy3ChartList'),'explicit exact-code source, no Si substitution');
  E('fy25Current').click();ok(E('fy25Family').value==='SI'&&E('fy3ChartList'),'back to actual Si chart');
  E('replay').hidden=false;panes(true);ok(E('fy25Empty')&&!E('fy3ChartList')&&E('fy25Open').disabled,'no retrospective F&Y exposed during replay');E('replay').hidden=true;panes(true);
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

  // A positive isolated roll: previous data has the exact first current M5 close.
  page.selectedIndex=1;window.raw=rowsForRoll();window.bars=aggregate(raw,5);
  const old=syntheticForRoll();window.catalog=[['SiH7','2000-01-04','2000-01-04',raw.length],['CRZ6','2000-01-03','2000-01-04',10],['SiZ6','2000-01-03','2000-01-04',old.length]];
  window.__rollReads=[];window.fetch=async(path)=>{__rollReads.push(path);if(path!=='data/SiZ6.bin')throw Error('wrong archive');return new Response(new Blob([JSON.stringify(old)]).stream().pipeThrough(new CompressionStream('gzip')));};
  panes(true);ok(!E('roll').disabled,'known adjacent archives enable optional roll');E('roll').checked=true;E('roll').dispatchEvent(new Event('change'));
  for(let i=0;i<80&& !/Исходный OHLC/.test(E('fy25RollStatus').textContent);i++)await new Promise(r=>setTimeout(r,25));
  ok(E('roll').checked&&/совместное закрытие/.test(E('fy25RollStatus').textContent),'verified paired M5 roll');
  ok(__rollReads.join(',')==='data/SiZ6.bin','exact previous contract access only');
  if(E('fy3Table').hidden)E('fy3ShowTab').click();E('fy3Tab0').click();E('fy3Csv').click();
  const head=__csv.rows[0],series=head.indexOf('Серия'),close=head.indexOf('C'),priorRows=__csv.rows.slice(1).filter(r=>r[series]==='SiZ6');
  ok(priorRows.length===1&&priorRows[0][close]===old[0][4],'CSV retains native old contract close');
  ok(head.slice(-5).join('|')==='Качество FUTOI M5|SYSTIME FUTOI|sess_id|SEQNUM|TRADE_SESSION_DATE'&&priorRows[0].at(-5).includes('ретроспектива')&&priorRows[0].slice(-4).every(x=>x===null),'CSV labels archive provenance without invented fields');
  E('roll').checked=false;E('roll').dispatchEvent(new Event('change'));ok(!E('roll').checked,'disable visual shift restores current chart');
  // One earlier row without same timestamp cannot establish technical offset.
  const missing=old.map((r,i)=>i===1?['2000-01-04 10:00',...r.slice(1)]:r);
  window.fetch=async(path)=>new Response(new Blob([JSON.stringify(missing)]).stream().pipeThrough(new CompressionStream('gzip')));
  E('roll').checked=true;E('roll').dispatchEvent(new Event('change'));
  for(let i=0;i<80&&!/Нет общего закрытия/.test(E('fy25RollStatus').textContent);i++)await new Promise(r=>setTimeout(r,25));
  ok(!E('roll').checked&&/Нет общего закрытия/.test(E('fy25RollStatus').textContent),'no-overlap visibly refused');
  page.selectedIndex=0;panes(true);ok(window.__oldPane,'other sections retain existing implementation');
  E('verdict').textContent='UI-PASS';
 }catch(e){E('verdict').textContent='FAIL: '+(e.stack||e.message);}
}
for(const width of [1280,480])test('real isolated browser UI '+width+': family, roll, panes, settings, comparison and CSV',{timeout:65000},async()=>{
 const code=await readFile(new URL('./public/upgrade-fy.js',import.meta.url),'utf8');
 const base=await realpath(tmpdir()),temp=await mkdtemp(join(base,'si-fy-parity-ui-'));let server;
 try{
  const html='<!doctype html><meta charset="utf-8"><style>canvas{display:block;width:100%}.scroll{overflow:auto}</style><select id="page"><option>Cluster</option><option>F&amp;Y</option></select><input id="start" value="2000-01-04"><input id="end" value="2000-01-04"><div id="replay" hidden></div><main id="workspace"></main><section id="modal"></section><output id="verdict"></output><script>('+String(fixture)+')('+JSON.stringify(synthetic)+');</script><script>'+code+'</script><script>('+String(checks)+')();</script>';
  server=createServer((req,res)=>{if(req.url!=='/'){res.writeHead(404);res.end();return;}res.setHeader('content-type','text/html;charset=utf-8');res.end(html);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const edge=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
  const {stdout}=await run(edge,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--window-size='+width+',800','--virtual-time-budget=7000','--user-data-dir='+join(temp,'profile'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:48000,maxBuffer:600000});
  const result=stdout.match(/<output id="verdict">([^<]+)<\/output>/)?.[1];assert.equal(result,'UI-PASS',result||'UI fixture did not run assertions');
 }finally{
  if(server)await new Promise(r=>server.close(r));
  const resolved=await realpath(temp);
  if(dirname(resolved)===base&&basename(resolved).startsWith('si-fy-parity-ui-'))await rm(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
});
