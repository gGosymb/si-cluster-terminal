import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const at = name => new URL('./public/'+name,import.meta.url);
const ctx={};
runInNewContext(await readFile(at('cluster-lab.js'),'utf8'),ctx);
runInNewContext(await readFile(at('upgrade-cluster.js'),'utf8'),ctx);
const {profile,ranked,net,gross,signedVolume,minutes,visibleTape,originText,bindISSMetadata,betweenObservations,estimateSource,csvOf}=ctx.siClusterLabMath;
const asNative=x=>JSON.parse(JSON.stringify(x));
const day='2026-03-19';
const x=(p,v,d=null,side='?',m=601,date=day)=>({p,v,d,side,day:date,min:m,t:date+' '+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')+':04'});
test('separate observed increases/decreases even when they cancel; preserve unknown and measured zero',()=>{
  const a=profile([x(76.02,6,6,'B'),x(76.02,2,-6,'S'),x(76.02,4,null),x(76,2,0),x(75.99,9,null)]);
  const zero=a.levels[1], unknown=a.levels[0], row=a.levels[2];
  assert.deepEqual([a.total.n,a.total.v,a.total.k,net(a.total),gross(a.total)],[5,23,3,0,12]);
  assert.deepEqual([row.plus,row.minus,net(row),row.k,row.n,signedVolume(row)],[6,6,0,2,3,4]);
  assert.deepEqual([unknown.k,net(unknown),gross(unknown),signedVolume(unknown)],[0,null,null,null]);
  assert.deepEqual([zero.k,net(zero),gross(zero),signedVolume(zero)],[1,0,0,null]);
  for (const k of ['gross','up','down']) assert.deepEqual(asNative(ranked(a.levels,k).map(y=>y.p)),[76.02,76,75.99]);
  assert.deepEqual(asNative(ranked(a.levels,'volume').map(y=>y.p)),[76.02,75.99,76]);
});
test('POC ties and one-price-at-a-time 70% area tie break are deterministic',()=>{
  const a=profile([x(1,2),x(2,3),x(3,10),x(4,3),x(5,1)]);
  assert.deepEqual(asNative(a.area),{poc:3,low:2,high:4,volume:16});
  const b=profile([x(104,5),x(100,5)]);
  assert.deepEqual(asNative(b.area),{poc:100,low:100,high:104,volume:10});
  assert.equal(b.levels.length,2);
  const c=profile([x(104,70),x(107,30)]);assert.equal(c.area.high,104);
});
test('minute bounds include both displayed minutes, do not mix dates, retain the first/last tick',()=>{
 const rows=[x(2,1,-1,'B',601,'2026-03-20'),x(1,2,null,'B',602),x(2,2,null,'S',600),x(1,1,1,'S',601)];
 const a=profile(rows,day,601,602);
 assert.deepEqual([a.total.n,a.total.v,a.first,a.last,net(a.total)],[2,3,day+' 10:01:04',day+' 10:02:04',1]);
 assert.equal(profile(rows,day,603,610).area,null);
 assert.equal(profile(rows,'',null,null).total.n,4);
 assert.equal(minutes('00:00'),0);assert.equal(minutes('23:59'),1439);assert.equal(minutes('24:00'),null);assert.equal(minutes('10:60'),null);assert.equal(minutes(''),null);
});
test('replay cutoff is strict; incorrect ticker or missing replay edge never borrows a tape',()=>{
 const rows=[x(1,1,1,'B',601),x(2,1,1,'B',602)];
 for (const k of ['SiH7','CRH7','USDRUBF','CNYRUBF']) {
   assert.equal(visibleTape(k,k,rows,true,day+' 10:02').length,1);
   assert.equal(visibleTape(k,k,rows,true,'').length,0);
   assert.equal(visibleTape(k,k,rows,false,'').length,2);
   assert.equal(visibleTape(k,'other',rows,false,'').length,0);
 }
});
test('real normalizer: no OPENPOSITION subtraction on unconfirmed rows; explicit zero still known',()=>{
 const raw=[[1,4,50,null],[2,7,70,null],[3,12,70,0]].map(([recno,quantity,openposition,oi_delta])=>({tradedate:day,tradetime:'09:01:01',price:11.145,quantity,openposition,oi_delta,recno}));
 const a=profile(ctx.SiClusterMath.prepare(raw,{continuous:false}));
 assert.deepEqual([a.levels[0].p,a.total.n,a.total.k,net(a.total),gross(a.total),signedVolume(a.total)],[11.145,3,1,0,0,null]);
});
test('real normalizer: protects discontinuous exchange sequence and next-date boundary',()=>{
 const raw=[[day,11,100],[day,12,104],[day,16,130],['2026-03-20',17,140]].map(([tradedate,recno,openposition])=>({tradedate,secid:'SiH7',trade_session_date:tradedate,offmarketdeal:0,recno,openposition,tradetime:'15:45:00',price:13,quantity:8,buysell:'?' }));
 const a=profile(ctx.SiClusterMath.prepare(raw,{continuous:true,venue:true}));
 assert.deepEqual([a.total.k,a.total.n,net(a.total)],[1,4,4]);
});
test('source labels distinguish archives and demos and do not claim a live subscription',()=>{
 assert.match(originText('Тик-архив · Finam · поток'),/Записанный фрагмент/);
 assert.match(originText('Демо CSV'),/Демонстрационные/);
 assert.match(originText('Импорт сделок'),/Импортированные/);
 assert.match(originText('Finam · поток'),/^Снимок/);
 assert.match(originText(''),/не указан/);
});
test('sparse 150,000-row cap processes without spreading full input or interpolating prices',()=>{
 const rows=Array.from({length:150000},(_,i)=>x(70000+(i%1000)*5,1,i%10===0?2:null));
 const p=profile(rows);assert.deepEqual([p.total.n,p.total.k,net(p.total),p.levels.length],[150000,15000,30000,1000]);
 assert.ok(p.area.volume>=p.total.v*0.7);
});

const records=(a,ticker='SiH7')=>a.map((r,i)=>({secid:ticker,source:'MOEX ISS',board:'RFUD',trade_session_date:day,tradedate:day,tradetime:'10:'+String(i).padStart(2,'0')+':00',recno:String((i+1)*101),tradeno:String(i+1),openposition:100+i,oi_delta:null,offmarketdeal:0,price:80+i,quantity:1,buysell:'B',...r}));
function bind(rows,ticker='SiH7') {
  const ticks=ctx.SiClusterMath.merge([],ctx.SiClusterMath.prepare(rows,{continuous:false}));
  return bindISSMetadata(ticks,rows,ticker);
}
test('estimate opt-in: RECNO jumps allow observed pairs, not confirmed individual trades; zero is retained',()=>{
  const rows=records([{openposition:100},{openposition:103},{openposition:103},{openposition:101}]);
  const tape=bind(rows);
  assert.ok(tape);
  const strict=profile(tape),estimated=profile(tape,'',0,1439,'estimate','SiH7');
  assert.equal(strict.total.k,0);
  assert.deepEqual([estimated.total.k,estimated.total.n,estimated.total.plus,estimated.total.minus,net(estimated.total)],[3,4,3,2,1]);
  assert.deepEqual(asNative(estimated.levels.map(a=>[a.p,a.k,net(a)])),[[80,0,null],[81,1,3],[82,1,0],[83,1,-2]]);
  assert.ok(tape.every(x=>x.d===null),'confirmed ticks not mutated');
  assert.match(csvOf(estimated,{ticker:'SiH7',source:'Disk'}),/estimate";"conditional_second_observation_price/);
  assert.match(csvOf(strict),/confirmed";"none/, 'no measured delta means no execution-price attribution');
  assert.match(csvOf(estimated),/условно отнесена/);
});
test('estimate starts inside minute selection; no previous observation is used from outside',()=>{
 const tape=bind(records([{openposition:100},{openposition:104},{openposition:105},{openposition:107}]));
 const a=profile(tape,day,601,602,'estimate','SiH7');
 assert.deepEqual([a.total.k,a.total.n,net(a.total)],[1,2,1]);
 const replay=visibleTape('SiH7','SiH7',tape,true,day+' 10:02');
 const b=profile(replay,day,0,1439,'estimate','SiH7');
 assert.deepEqual([b.total.k,b.total.n,net(b.total)],[1,2,4]);
});
test('each boundary blocks bridge: explicit gap, unknown OI, ticker/source/board, nonregular trade, session/date',()=>{
 const invalids=[{gap_before:true},{gap_before:'unknown'},{openposition:null},{secid:'CRH7'},{source:'Finam'},{board:'RFXX'},{offmarketdeal:1},{offmarketdeal:null},{trade_session_date:'2026-03-20'},{tradedate:'2026-03-20'},{provider_access:'other'}];
 for(const invalid of invalids){
   const rows=records([{openposition:100},{openposition:120,...invalid},{openposition:125}]);
   // Date change sorts last; all remaining pairs within day may still be eligible.
   const a=profile(bind(rows),'',0,1439,'estimate','SiH7');
   assert.equal(a.levels.find(r=>r.p===81).k,0,JSON.stringify(invalid));
   if('gap_before' in invalid)assert.equal(a.levels.find(r=>r.p===82).k,1);
   else if('tradedate' in invalid)assert.equal(a.levels.find(r=>r.p===82).k,1);
   else assert.equal(a.total.k,0,JSON.stringify(invalid));
 }
});
test('wrong tape or missing source identity cannot create estimates',()=>{
 const rows=records([{},{}]),tape=ctx.SiClusterMath.merge([],ctx.SiClusterMath.prepare(rows,{continuous:false}));
 assert.equal(bindISSMetadata(tape,records([{price:10},{}]),'SiH7'),null);
 assert.equal(bindISSMetadata(tape,rows.slice(1),'SiH7'),null);
 const noTime=[{...rows[0],tradetime:'10:09:00'},rows[1]];
 assert.equal(bindISSMetadata(tape,noTime,'SiH7'),null);
 const wrongOI=[{...rows[0],openposition:999},rows[1]];
 assert.equal(bindISSMetadata(tape,wrongOI,'SiH7'),null);
 assert.equal(profile(tape,'',0,1439,'estimate','SiH7').total.k,0);
 assert.ok(estimateSource('ProfitChart'));assert.ok(estimateSource('ISS Promo · архив 4','Перерывов при возобновлении: 1.'));
 assert.equal(estimateSource('ISS Promo · архив 4','Первое окно неполное; перерывов при возобновлении: 0.'),'');
 assert.equal(estimateSource('Диск · MOEX ISS Promo · 2026-03-19'),'');
});
test('non-increasing observed RECNO cannot be used for a pair or the bridge immediately following it',()=>{
 const tape=bind(records([{}, {recno:'99'}, {}, {}]));
 assert.ok(tape);
 const a=profile(tape,'',0,1439,'estimate','SiH7');
 assert.deepEqual(asNative(a.levels.map(r=>r.k)),[0,0,0,1]);
});
test('four supported contracts use independent metadata match',()=>{
 for(const t of ['SiH7','CRH7','USDRUBF','CNYRUBF']){
   const tape=bind(records([{},{}],t),t);
   assert.equal(profile(tape,'',0,1439,'estimate',t).total.k,1);
   assert.equal(profile(tape,'',0,1439,'estimate','other').total.k,0);
 }
});
