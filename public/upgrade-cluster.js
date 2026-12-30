/* Tick analytics. No prices, OI or participant groups are generated from candles. */
'use strict';
(()=>{
// v20: a numeric delta is not by itself evidence for its attribution to this print.
globalThis.siOiKindV20 = function oiKind(r,label=''){
 const val=r?.oi_delta, k=String(r?.oi_delta_kind??'').trim().toLowerCase();
 if(val==null||String(val).trim()===''||!Number.isSafeInteger(Number(val)))return 'unknown';
 if(r.gap_before===true||/^(true|1)$/i.test(String(r.gap_before??'')))return 'unknown';
 if(k==='estimated'||r.oi_delta_estimated===true||/^(true|1)$/i.test(String(r.oi_delta_estimated??'')))return 'estimated';
 if(k&&!['explicit','strict_derived'].includes(k))return 'unknown';
 if(/ProfitChart/i.test(label))return 'unknown';
 if(!k&&/CSV|Тик-архив/i.test(label))return 'unknown';
 if(k==='strict_derived')return 'strict_derived';
 return 'explicit';
};
const cats=['Bid +','Ask +','Bid −','Ask −'], groupsShort=['Ф','Ю','?'];
const finite=v=>v==null||String(v).trim()===''||!Number.isFinite(Number(v))?null:Number(v);
const bucket=(day,min,minutes)=>day+'/'+Math.floor(min/minutes);
const codes=['Σ','S','iS','B','iB','i'];
const descriptions=['Объём всех сделок','Продажи в Bid','Δ ОИ в Bid','Покупки по Ask','Δ ОИ по Ask','Суммарная Δ ОИ'];
const metricHelp='Σ = S + B + объём с неизвестной стороной. S — объём по лимитной покупке (продажа в Bid), B — по лимитной продаже (покупка по Ask). iS и iB — сумма известных изменений ОИ на этих сторонах; i — все известные ΔОИ, включая неизвестную сторону. Это история исполнений, не текущие заявки.';
const coverageHelp='ОИ в единицах источника, без пересчёта в пары контрактов. Суммы учитывают только известные изменения; «известно / сделок» показывает покрытие. Прочерк — нет измерений, а не ноль.';
const sideGroup=v=>({FIZ:0,YUR:1,'Ф':0,'Ю':1}[String(v||'').trim().toUpperCase()]??2);
function csvCells(line,sep){
 const out=[];let s='',quotes=false;for(let i=0;i<line.length;i++){let c=line[i];if(c==='"'){if(quotes&&line[i+1]==='"'){s+='"';i++}else quotes=!quotes}else if(c===sep&&!quotes){out.push(s.trim());s=''}else s+=c}
 if(quotes)throw Error('Незакрытые кавычки в CSV.');out.push(s.trim());return out
}
function csvRecords(source,sec){
 const lines=source.trim().replace(/^\uFEFF/,'').split(/\r?\n/);const sep=lines[0].includes(';')?';':',',names=csvCells(lines.shift(),sep).map(k=>k.toLowerCase());
 if(!['tradedate','tradetime','price','quantity','buysell'].every(k=>names.includes(k)))throw Error('Нужны TRADEDATE, TRADETIME, PRICE, QUANTITY, BUYSELL.');
 const out=[];for(let i=0;i<lines.length;i++){if(!lines[i].trim())continue;const cells=csvCells(lines[i],sep);if(cells.length!==names.length)throw Error('Строка '+(i+2)+': неверное число столбцов.');
 const r=Object.fromEntries(names.map((k,j)=>[k,cells[j]]));if(r.secid&&r.secid.toUpperCase()!==sec.toUpperCase())continue;
 if('oi_delta' in r){const flatten=['passive_group','trade_session_date','recno','tradeno','openposition','source','gap_before'].every(k=>names.includes(k));r.oi_delta_kind=r.oi_delta_kind||(flatten?'unverified':'explicit');if(r.oi_delta_kind==='strict_derived')r.oi_delta_kind='unverified';}for(let k of ['price','quantity','oi_delta','openposition'])if(k in r)r[k]=r[k].replace(',','.');out.push(r)}return out
}
function prepare(input,{continuous=false,venue=false,sourceLabel=''}={}){
 let list=[],i=0;
 for(const r of input){
  const sys=String(r.systime||''),day=String(r.tradedate||r.tradate||sys).slice(0,10),time=String(r.tradetime||sys.slice(11)).trim(),m=/^(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?$/.exec(time);
  const p=finite(r.price),v=finite(r.quantity??r.qty),oi=finite(r.openposition??r.open_pos),side=String(r.buysell||'?').trim().toUpperCase();
  if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||!m||+m[1]>23||+m[2]>59||+m[3]>59||p==null||p<=0||v==null||v<=0||!['B','S','?'].includes(side))
    throw Error('Запись '+(i+1)+': проверь дату, время, положительные цену и объём и сторону B/S или неизвестно (?).');
  let rec=String(r.recno??'').trim();if(!/^\d+$/.test(rec))rec='';else rec=rec.replace(/^0+(?=\d)/,'');
  const kind=venue?'unknown':globalThis.siOiKindV20(r,sourceLabel),rawDelta=kind==='explicit'||kind==='strict_derived'?finite(r.oi_delta):null,g=venue?2:sideGroup(r.passive_group),base=day+' '+time.slice(0,8),frac=(m[4]||'').padEnd(9,'0'),t=base+(m[4]?'.'+m[4]:'');
  list.push({t,day,min:+m[1]*60 + +m[2],p,v,side,oi:oi!=null&&oi>=0?oi:null,d:rawDelta,session:String(r.trade_session_date||''),sec:String(r.secid||''),normal:r.offmarketdeal===0,dKind:kind,dEst:kind==='estimated'?finite(r.oi_delta):null,gap:r.gap_before===true||/^(true|1)$/i.test(String(r.gap_before??'')),g,rec,order:i++,ts:base+frac,no:String(r.tradeno??'')});
 }
 if(!list.length)throw Error('Нет подходящих сделок по этому контракту.');
 // Execution order in FORTS is RECNO, not the trade number. Timestamp ties without
 // sequence information are ambiguous, including their transition into the next second.
 const days=new Map();for(let x of list){if(!days.has(x.day))days.set(x.day,[]);days.get(x.day).push(x)}
 list=[];for(let day of [...days.keys()].sort()){const items=days.get(day),allRec=items.every(x=>x.rec),counts=new Map(),occ=new Map(),ids=new Set();
   for(let x of items)counts.set(x.ts,(counts.get(x.ts)||0)+1);
   items.sort((a,b)=>allRec?(a.rec.length-b.rec.length||a.rec.localeCompare(b.rec)):a.ts.localeCompare(b.ts)||a.order-b.order);
   let prev=null;for(let x of items){if(x.rec){x.id=day+'#'+x.rec;if(ids.has(x.id))throw Error('Повтор RECNO внутри фрагмента. Проверь источник.');ids.add(x.id)}
     else{let key=[x.ts,x.no,x.side,x.p,x.v,x.oi].join('|'),n=occ.get(key)||0;occ.set(key,n+1);x.id=key+'#'+n}
     const safeOrder=venue?(allRec&&prev&&BigInt(x.rec)-BigInt(prev.rec)===1n):(allRec||counts.get(x.ts)===1&&counts.get(prev?.ts)===1);
     if(x.dKind==='unknown'&&!x.gap&&continuous&&x.oi!=null&&prev?.oi!=null&&safeOrder){const diff=x.oi-prev.oi;if(Number.isSafeInteger(diff)){const strict=venue&&x.normal&&prev.normal&&x.sec&&x.sec===prev.sec&&/^\d{4}-\d\d-\d\d$/.test(x.session)&&x.session===prev.session&&x.ts>=prev.ts;if(strict){x.d=diff;x.dKind='strict_derived';}else{x.dEst=diff;x.dKind='estimated';}}}
     prev=x;list.push(x)
   }
 }return list
}
function merge(old,list){
 const byId=new Map(old.map(x=>[x.id,x]));
 for(let r of list){byId.set(r.id,r)}
 return [...byId.values()].sort((a,b)=>a.ts.localeCompare(b.ts)||a.rec.length-b.rec.length||a.rec.localeCompare(b.rec)||a.order-b.order).slice(-150000)
}
const allMask=()=>Array.from({length:3},()=>Array(4).fill(true));
function level(p){return {p,bid:0,ask:0,unknown:0,n:0,known:0,oi:null,k:[0,0,0,0],by:Array.from({length:3},()=>[0,0,0,0]),seen:[0,0],ok:[0,0],net:[0,0],addVolume:[0,0]}}
function select(r,mask){for(let j=0;j<4;j++)r.k[j]=r.by.reduce((n,a,g)=>n+(mask[g][j]?a[j]:0),0);return r}
function makeIndex(ticks,minutes,mask=allMask()){
 const out=new Map();for(let x of ticks){let key=bucket(x.day,x.min,minutes),levels=out.get(key);if(!levels)out.set(key,levels=new Map());
 let a=levels.get(x.p);if(!a)levels.set(x.p,a=level(x.p));let s=x.side==='B'?1:x.side==='S'?0:-1;
 a.n++;if(s<0){a.unknown+=x.v;if(x.d!=null){a.known++;a.oi=(a.oi??0)+x.d;}continue;}a.seen[s]++;a[s?'ask':'bid']+=x.v;if(x.d==null)continue;a.known++;a.ok[s]++;a.net[s]+=x.d;a.oi=(a.oi??0)+x.d;
 if(x.d>0)a.addVolume[s]+=x.v;if(x.d)a.by[x.g][s+(x.d<0?2:0)]+=Math.abs(x.d)
 }for(let levels of out.values())for(let x of levels.values())select(x,mask);return out
}
function combine(a,b){
 a.bid+=b.bid;a.ask+=b.ask;a.unknown+=b.unknown||0;a.n+=b.n;a.known+=b.known;if(b.oi!=null)a.oi=(a.oi??0)+b.oi;
 for(let i=0;i<2;i++){a.seen[i]+=b.seen[i];a.ok[i]+=b.ok[i];a.net[i]+=b.net[i];a.addVolume[i]+=b.addVolume[i]}
 for(let g=0;g<3;g++)for(let k=0;k<4;k++)a.by[g][k]+=b.by[g][k];return a
}
function rangePrices(index,bars,from,to,min=-Infinity,max=Infinity){
 const by=new Map();for(let j=from;j<=to;j++){const v=index.get(bars[j]?.key);if(!v)continue;for(let x of v.values()){
 if(x.p<min||x.p>max)continue;if(!by.has(x.p))by.set(x.p,level(x.p));combine(by.get(x.p),x)
 }}return [...by.values()].sort((a,b)=>b.p-a.p)
}
function values(r){return [r.n?r.bid+r.ask+(r.unknown||0):null,r.seen[0]?r.bid:r.unknown?null:0,r.ok[0]?r.net[0]:null,r.seen[1]?r.ask:r.unknown?null:0,r.ok[1]?r.net[1]:null,r.oi]}
function buildRows(index,bars,from,to,min,side){
 const out=[];for(let j=from;j<=to;j++){const b=bars[j],rows=index.get(b?.key);if(!rows)continue;
 let total=[0,0];for(let r of rows.values())for(let s=0;s<2;s++)total[s]+=r.by.reduce((x,k)=>x+k[s],0);
 for(let r of rows.values())for(let s=0;s<2;s++){const n=r.by.reduce((sum,g)=>sum+g[s],0);
 if((side===-1||side===s)&&n>0&&n>=min)out.push({j,t:b.t,p:r.p,s,n,share:n/total[s],vol:r.addVolume[s],totalVol:s?r.ask:r.bid,ok:r.ok[s],count:r.seen[s]})}}
 return out.sort((a,b)=>b.n-a.n||b.j-a.j||b.p-a.p||a.s-b.s)
}
function series(index,bars,from,to){
 const sum=[0,0],adds=[0,0],exits=[0,0],rows=[];for(let j=from;j<=to;j++){
 let b=bars[j],agg=level(0),v=index.get(b.key);if(v)for(let r of v.values())combine(agg,r);
 let p=[null,null],incr=[null,null],decr=[null,null];for(let s=0;s<2;s++)if(agg.ok[s]){
   p[s]=sum[s]+=agg.net[s];incr[s]=adds[s]+=agg.by.reduce((x,k)=>x+k[s],0);decr[s]=exits[s]+=agg.by.reduce((x,k)=>x+k[2+s],0)
 }rows.push({j,t:b.t,n:agg.n,known:agg.known,p,incr,decr})
 }return rows
}
const api={prepare,merge,makeIndex,rangePrices,values,buildRows,series,csvRecords,allMask,select};
if(typeof document==='undefined'){globalThis.SiClusterMath=api;return}
let masks=cache('tickPartyMask',allMask()),arrows=cache('accountArrows',[true,true,true,true]),src='',cut=1,buildSide=-1,depthShow=[true,true,true,true,true,true],profileMeasure=5,requestId=0;
if(!Array.isArray(masks)||masks.length!==3||masks.some(g=>!Array.isArray(g)||g.length!==4))masks=allMask();
if(!Array.isArray(arrows)||arrows.length!==4)arrows=[true,true,true,true];
const style=document.createElement('style');style.textContent=`
#inside .cx-side-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.cx-side-grid h4{margin:8px 0}.cx-side-grid .scroll{max-height:48dvh}
#inside .cx-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}#inside .cx-tools label{min-height:28px;display:inline-flex}
#inside .cx-tools input[type=number]{width:90px}#inside .cx-tools button,#inside .cx-tools select{height:32px}
#inside .cx-group{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0}
#inside .cx-group label{display:inline-flex;min-height:28px}.cx-group strong{font-size:14px;min-width:55px}
.cx-sub{display:block;color:#9daac0;font-size:13px;margin:6px 0}.cx-side-grid th,.cx-side-grid td{padding:5px 6px}
.cx-side-grid td button{border:0;background:transparent;color:#9dceff;text-decoration:underline;font-size:13px;padding:0 2px}
#cxCChart{width:100%;height:160px;background:#161c28;border-radius:4px;touch-action:pan-y}
@media(max-width:780px){#inside .cx-side-grid{grid-template-columns:1fr}.cx-side-grid .scroll{max-height:33dvh}}
`;document.head.append(style);
function saveFilters(){storeLocal('tickPartyMask',masks);storeLocal('accountArrows',arrows)}
function filterIndex(){for(let levels of tapeIndex.values())for(let r of levels.values())select(r,masks);draw()}

const slotOK=i=>Number.isInteger(i)&&i>=0&&i<4;
globalThis.siClusterFiltersV24=Object.freeze({
 state:()=>({flags:flags.slice(),masks:masks.map(g=>g.slice()),accounts:arrows.map(v=>!!acct&&!!v),accountMin:acctMin,approx:!!participant,ticksOn:!!ticksOn&&tapeTicker===contract}),
 toggleFlag:i=>{if(!slotOK(i))return;flags[i]=!flags[i];buttons();draw();},
 toggleParty:(g,i)=>{if(!Number.isInteger(g)||g<0||g>=3||!slotOK(i))return;masks[g][i]=!masks[g][i];saveFilters();filterIndex();},
 toggleAccount:i=>{if(!slotOK(i))return;if(!acct){arrows.fill(false);arrows[i]=acct=true;}else{arrows[i]=!arrows[i];if(!arrows.some(Boolean))acct=false;}saveFilters();buttons();draw();},
 setAccountMin:n=>{if(Number.isSafeInteger(n)&&n>=1){acctMin=n;draw();}},
 toggleApprox:()=>{participant=!participant;draw();},
 toggleTape:()=>{if(!ticks.length||tapeTicker!==contract){notify('Сначала загрузи ленту этого контракта.');return;}ticksOn=!ticksOn;draw();}
});
indexTicks=function(){tapeIndex=makeIndex(ticks,tf,masks)};
ingestTicks=function(rows,replace=false,options={}){
 const incoming=prepare(rows,options),origin=options.venue?'moex':'csv';
 const same=!replace&&tapeTicker===contract&&src===origin;ticks=merge(same?ticks:[],incoming);
 src=origin;tapeTicker=contract;ticksOn=true;indexTicks();draw()
};
fetchTicks=async function(){
 const k=contract,n=++requestId;const r=await request('trades',k);
 if(k!==contract||n!==requestId||!online)return;
 ingestTicks(r.trades,false,{venue:true,continuous:true});globalThis.siM5InspectorV22?.capture(k,r.trades)
};
const originalTape=tapeMenu;
tapeMenu=function(){
 originalTape();
 const file=id('tradesFile');file.previousElementSibling.textContent='CSV (UTF-8): TRADEDATE, TRADETIME, PRICE, QUANTITY, BUYSELL (B/S); SECID для нескольких инструментов. OPENPOSITION — снимок ОИ, RECNO — порядок исполнения. Можно указать OI_DELTA для сделки и PASSIVE_GROUP=FIZ/YUR для подтверждённой категории пассивной стороны. Иначе категория «?».';
 file.insertAdjacentHTML('beforebegin',check('cxContinuous','В CSV нет пропущенных сделок внутри каждой даты',false)+'<p class="cx-sub">Без этой отметки используются только явные OI_DELTA. Первая разность в новом фрагменте и неоднозначный порядок без RECNO не восстанавливаются.</p>');
 file.onchange=async e=>{try{const f=e.target.files[0],k=contract,el=file,complete=id('cxContinuous').checked;if(!f)return;if(f.size>30000000)throw Error('Максимальный размер файла — 30 МБ.');
 const input=csvRecords(await f.text(),k);if(k!==contract||!el.isConnected||!D.open)return;++requestId;ingestTicks(input,true,{continuous:complete});tapeMenu()}catch(err){errorMsg(err.message)}};
 inside.insertAdjacentHTML('beforeend',btn('cxB','Значимые наборы ОИ')+btn('cxC','Накопительно по сторонам')+btn('cxF','Участники по сделкам'));
 id('cxB').onclick=showBuilds;id('cxC').onclick=showCumulative;id('cxF').onclick=partiesDialog;
};
const baseOverlay=overlays;
overlays=function(view){
 const show=acct,prevPart=participant,parity=globalThis.siClusterParityV24;acct=false;if(parity)participant=false;try{baseOverlay(view)}finally{acct=show;participant=prevPart;}
 if(!show)return;const prs=parity?.points(contract,bars,first,Math.min(first+span,limit),tf,!id('replay').hidden,raw);let last=[-50,-50];for(let [j,b] of view.entries()){
  const x=px(first+j);for(let s=0;s<2;s++){
   const n=parity?prs?.[j]?.accounts[s]:b.change[s+4];if(n==null||!n||Math.abs(n)<acctMin||!arrows[2*s+(n<0?1:0)]||x-last[s]<(dx<18?16:27))continue;
   last[s]=x;const y=clamp(s?py(b.h)-9:py(b.l)+9,T+7,Y-7),dir=n>0?-1:1,col=s?'#edafee':'#a3d8ff';
   ctx.beginPath();ctx.moveTo(x,y+dir*4.5);ctx.lineTo(x-3.5,y-dir*2);ctx.lineTo(x+3.5,y-dir*2);ctx.closePath();ctx.fillStyle=col;ctx.globalAlpha=parity&&prs?.[j]?.fy.quality==='archive'?.55:1;ctx.fill();ctx.globalAlpha=1;
   if(dx>=33)text((s?'Ш':'Л')+sg(n),x,y+(s?-10:11),col,'center',11)
  }
 }
};
const rawMenu=menu;
menu=function(k){rawMenu(k);if(panel.hidden||popup!==k)return;
 if(k==='clusters'||k==='fy'){body.insertAdjacentHTML('beforeend',btn('cxParties','Кластеры Ф / Ю / ? по сделкам'));id('cxParties').onclick=partiesDialog}
 if(k==='clusters'){body.insertAdjacentHTML('beforeend',btn('cxList','Значимые наборы ОИ')+btn('cxCum','Накопительно: Bid / Ask'));id('cxList').onclick=showBuilds;id('cxCum').onclick=showCumulative}
 if(k==='accounts'){body.insertAdjacentHTML('beforeend',btn('cxArrows','Стрелки счетов физлиц'));id('cxArrows').onclick=accountDialog}
};
function accountDialog(){
 const names=['Лонг: число счетов растёт','Лонг: число счетов падает','Шорт: число счетов растёт','Шорт: число счетов падает'];
 dialog('Стрелки счетов физлиц',check('cxEnable','Показывать на графике',acct)+names.map((n,i)=>check('cxA'+i,n,arrows[i])).join('')+'<label>Мин. изменение, счетов '+inputN('cxAT',acctMin,1)+'</label><p>Голубая стрелка под свечой — лонг, сиреневая над свечой — шорт. Вверх означает прирост, вниз — сокращение числа счетов. Сравниваются снимки FUTOI по базовому активу, не сделки отдельной серии.</p>');
 id('cxEnable').onchange=e=>{acct=e.target.checked;draw()};id('cxAT').oninput=e=>{acctMin=Math.max(1,Math.trunc(+e.target.value)||1);draw()};
 names.forEach((v,i)=>id('cxA'+i).onchange=e=>{arrows[i]=e.target.checked;acct=true;id('cxEnable').checked=true;saveFilters();draw()})
}
function partiesDialog(){
 const counts=[0,0,0];for(let r of ticks)counts[r.g]++;
 dialog('Кластеры по участнику и стороне','<p>Фильтр ценовых меток Bid/Ask на графике по <b>пассивной</b> стороне. Из ленты MOEX тип участника не известен: все её сделки относятся к «?». Категории Ф и Ю возможны только при явной маркировке в вашем CSV. Снимки FUTOI не используются для разметки сделок.</p>'+
 groupsShort.map((g,i)=>'<div class="cx-group"><strong>'+g+' · '+fmt(counts[i])+'</strong>'+cats.map((v,k)=>check('cxP'+i+k,v,masks[i][k])).join('')+'</div>').join('')+'<p class="cx-sub">Фильтры применяются вместе с четырьмя основными переключателями «Кластеры» и не меняют объёмы ленты. Числа рядом с группами — сделки во всей загруженной ленте.</p>'+check('cxUse','Показывать кластеры по сделкам',ticksOn)+btn('cxData','Лента / импорт'));
 id('cxData').onclick=tapeMenu;id('cxUse').onchange=e=>{ticksOn=e.target.checked&&!!ticks.length;e.target.checked=ticksOn;draw();if(!ticks.length)notify('Сначала загрузи ленту.')};
 masks.forEach((g,i)=>g.forEach((v,k)=>id('cxP'+i+k).onchange=e=>{masks[i][k]=e.target.checked;saveFilters();filterIndex()}))
}
function dataEmpty(title,reason){
 dialog(title,'<p>'+reason+'</p>'+btn('cxLoad','Открыть ленту / импортировать CSV'));id('cxLoad').onclick=tapeMenu
}
function hasBars(title){if(!bars.length||!ticks.length||contract!==tapeTicker){dataEmpty(title,'Нужны подлинные сделки по выбранному контракту. Пятиминутный архив содержит бары, а не сделки по ценам. Можно загрузить текущую ленту MOEX или исторический CSV.');return false}return true}
const endView=()=>Math.min(limit-1,first+span-1);
const period=()=>escapeHtml(contract)+' · '+dt(bars[first].t)+' — '+dt(bars[endView()].t);
depthView=function(){
 const title='Глубина по исполненным сделкам';if(!hasBars(title))return;const rows=rangePrices(tapeIndex,bars,first,endView());
 if(!rows.length)return dataEmpty(title,'Видимый диапазон не пересекается с лентой сделок. Измени период или загрузи другой фрагмент.');
 dialog(title,'<p>'+period()+'</p><div class="cx-tools">'+codes.map((k,i)=>check('cxM'+i,k,depthShow[i])).join('')+'</div><p>'+metricHelp+'</p><div id="cxDepth"></div><p class="cx-sub">'+coverageHelp+'</p>'+btn('cxExport','Скачать все уровни CSV')+btn('cxBuilds','Значимые наборы ОИ')+btn('cxCumulative','Накопительно по сторонам'),true);
 function records(){let idx=depthShow.map((x,i)=>x?i:-1).filter(i=>i>=0);return {h:['Цена',...idx.map(i=>codes[i]+' · '+descriptions[i]),'Объём без стороны','Известно / сделок'],r:rows.map(x=>[x.p,...idx.map(i=>values(x)[i]),x.unknown||0,x.known+' / '+x.n])}}
 function update(){let {h,r}=records();id('cxDepth').innerHTML=table(h,r.slice(0,1000))+'<span class="cx-sub">Уровней: '+fmt(r.length)+(r.length>1000?' · первые 1 000 в таблице':'')+'</span>'}
 codes.forEach((k,i)=>id('cxM'+i).onchange=e=>{depthShow[i]=e.target.checked;update()});id('cxExport').onclick=()=>{let {h,r}=records();downloadCSV([h,...r],contract+'-depth')};id('cxBuilds').onclick=showBuilds;id('cxCumulative').onclick=showCumulative;update()
};
function showBuilds(){
 const title='Значимые наборы ОИ';if(!hasBars(title))return;
 const range=[first,endView()],rows=buildRows(tapeIndex,bars,...range,0,-1);
 dialog(title,'<p>'+period()+'</p><div class="cx-tools"><label>Мин. набор '+inputN('cxCut',cut,1)+'</label><label>Сторона <select id="cxSide"><option value="-1">Обе</option><option value="0">Bid</option><option value="1">Ask</option></select></label></div><p>Положительные изменения ОИ сгруппированы по свече, цене и пассивной стороне. Доля — часть известного набора этой стороны в свече. Объём — количество контрактов именно в сделках с набором. Нажми время, чтобы перейти к бару.</p><div id="cxBuildRows"></div>'+btn('cxExport','Скачать выбранные наборы CSV')+btn('cxData','Лента / импорт'),true);
 id('cxSide').value=String(buildSide);id('cxData').onclick=tapeMenu;
 const titles=['Время','Цена','Доля','Объём','+ОИ'],types=['Bid · пассивная покупка','Ask · пассивная продажа'];
 let filtered;function update(){filtered=rows.filter(x=>x.n>=cut&&(buildSide<0||x.s===buildSide));
 const subset=types.map((_,s)=>filtered.filter(x=>x.s===s));id('cxBuildRows').innerHTML=!filtered.length?'<p>Нет положительных изменений ОИ с выбранным порогом в видимом диапазоне. Проверь ленту, покрытие и порог.</p>':'<div class="cx-side-grid">'+subset.map((a,s)=>buildSide>=0&&s!==buildSide?'':'<section><h4>'+types[s]+' · '+fmt(a.length)+'</h4><div class="scroll"><table><thead><tr>'+titles.map(v=>'<th>'+v+'</th>').join('')+'</tr></thead><tbody>'+a.slice(0,150).map(x=>'<tr><td><button data-cxbar="'+x.j+'">'+dt(x.t)+'</button></td><td>'+fmt(x.p)+'</td><td>'+fmt(+(x.share*100).toFixed(1))+'%</td><td>'+fmt(x.vol)+'</td><td class="plus">+'+fmt(x.n)+'</td></tr>').join('')+'</tbody></table></div></section>').join('')+'</div><span class="cx-sub">До 150 уровней на сторону. Полная выборка — в CSV.</span>'}
 id('cxBuildRows').onclick=e=>{const b=e.target.closest('button[data-cxbar]');if(!b)return;const j=+b.dataset.cxbar;D.close();span=Math.max(1,Math.min(span,80,limit));first=clamp(j-Math.floor(span/2),0,limit-span);draw();pointer={x:px(j),y:py(bars[j].p)};draw()};
 id('cxCut').oninput=e=>{cut=Math.max(0,+e.target.value||0);update()};id('cxSide').onchange=e=>{buildSide=+e.target.value;update()};id('cxExport').onclick=()=>downloadCSV([['Сторона',...titles,'Весь объём стороны на уровне','ОИ известно','Сделок'],...filtered.map(x=>[types[x.s],x.t,x.p,+(100*x.share).toFixed(4),x.vol,x.n,x.totalVol,x.ok,x.count])],contract+'-oi-builds');update()
}
function showCumulative(){
 const title='Накопительный ОИ по сторонам';if(!hasBars(title))return;
 const rows=series(tapeIndex,bars,first,endView());if(!rows.some(r=>r.known))return dataEmpty(title,'Видимый диапазон не содержит подтверждённых изменений ОИ. У сделок должен быть OI_DELTA или строго подтверждённая смежная пара ISS; оценка по непрерывности не учитывается.');
 const header=['Время','Bid: набор','Ask: набор','Bid: выход','Ask: выход','Bid: нетто','Ask: нетто','Известно / сделок'],records=rows.map(r=>[r.t,...r.incr,...r.decr,...r.p,r.known+' / '+r.n]);
 dialog(title,'<p>'+period()+'</p><p>Накопление от начала видимого участка отдельно для сделок в Bid и по Ask. Где у стороны нет измерений, оставлен разрыв. После него сумма продолжается только по известным изменениям.</p><div class="cx-tools"><label>График <select id="cxY"><option value="p">Нетто (набор − выход)</option><option value="incr">Набор ОИ</option><option value="decr">Выход ОИ</option></select></label><span style="color:#67d8c6">● Bid</span><span style="color:#e5a1dd">● Ask</span></div><canvas id="cxCChart" aria-label="Накопительный ОИ. Точные значения в таблице ниже."></canvas>'+table(header,records.slice(-400).reverse())+'<p class="cx-sub">Последние 400 баров в таблице; CSV охватывает весь видимый участок. '+coverageHelp+'</p>'+btn('cxExport','Скачать накопительные данные CSV'),true);
 function paintSeries(){const canvas=id('cxCChart');if(!canvas)return;let r=window.devicePixelRatio||1,w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
 canvas.width=w*r;canvas.height=h*r;const g=canvas.getContext('2d');g.scale(r,r);const field=id('cxY').value;
 let min=0,max=0;for(let x of rows)for(let y of x[field])if(y!=null){min=Math.min(min,y);max=Math.max(max,y)}if(max===min)max++;
 const x=j=>56+(w-68)*j/Math.max(1,rows.length-1),y=n=>h-18-(h-31)*(n-min)/(max-min);
 g.font='11px Arial';g.fillStyle='#a5b3ca';g.textAlign='right';for(let v of new Set([min,0,max])){g.fillText(short(v),49,y(v)+3);g.fillStyle='#323b51';g.fillRect(54,y(v),w-61,1);g.fillStyle='#a5b3ca'}
 for(let s=0;s<2;s++){g.strokeStyle=g.fillStyle=s?'#e5a1dd':'#67d8c6';g.lineWidth=1.6;let prev=false;g.beginPath();for(let j=0;j<rows.length;j++){let v=rows[j][field][s];if(v==null){prev=false;continue}if(prev)g.lineTo(x(j),y(v));else{g.moveTo(x(j),y(v));g.fillRect(x(j)-1,y(v)-1,2,2)}prev=true}g.stroke()}}
 id('cxY').onchange=paintSeries;requestAnimationFrame(paintSeries);id('cxExport').onclick=()=>downloadCSV([header,...records],contract+'-cumulative')
}
profileTool=function(){
 const title='Профиль ОИ на графике';if(!hasBars(title))return;
 dialog(title,'<p>Выбери показатель и протяни прямоугольник на графике: время по горизонтали, цена по вертикали. Полосы покажут известный нетто-поток ОИ на каждом уровне, а не остаток открытых позиций на цене.</p><label>Показатель <select id="cxPI">'+[5,2,4].map(i=>'<option value="'+i+'">'+codes[i]+' · '+descriptions[i]+'</option>').join('')+'</select></label>'+actionBtn('cxDraw','Выделить профиль на графике'));
 id('cxPI').value=String(profileMeasure);id('cxDraw').onclick=()=>{profileMeasure=+id('cxPI').value;D.close();if(active==='profile')active='';tool('profile')}
};
c.addEventListener('pointerup',()=>{if(drag?.mark?.type==='profile')drag.mark.cxMetric=profileMeasure},true);
profilePaint=function(m){
 if(!bars.length||!Number.isFinite(m.i)||!Number.isFinite(m.j))return;let start=Math.max(0,Math.min(m.i,m.j)),end=Math.min(limit-1,Math.max(m.i,m.j));if(start>end||end<first||start>endView())return;
 const left=px(start),right=px(end),a=Math.min(m.p,m.q),b=Math.max(m.p,m.q),k=[2,4,5].includes(m.cxMetric)?m.cxMetric:5;
 const rows=rangePrices(tapeIndex,bars,start,end,a,b).map(r=>[r.p,values(r)[k]]).filter(r=>r[1]!=null);
 ctx.strokeStyle='#7fa0d5';ctx.strokeRect(left,py(b),Math.max(1,right-left),py(a)-py(b));if(!rows.length){text('Нет измерений '+codes[k],Math.max(4,left+3),py(b)+14,mute);return}
 let peak=0;for(let [,n] of rows)peak=Math.max(peak,Math.abs(n));
 for(let [p,n] of rows){let y=py(p);box(left,y-1,peak?Math.max(1,Math.abs(n)/peak*(right-left)):1,3,color(n)+'a8')}
 text(codes[k]+' · макс. |Δ| '+fmt(peak),Math.max(4,left+3),py(b)+12,'#c4d2ec')
};
Object.assign(window.siUpgradeActions ||= {},{depth:()=>depthView(),builds:showBuilds,cumulative:showCumulative,profile:()=>profileTool(),tickParties:partiesDialog,accountArrows:accountDialog,tape:()=>tapeMenu()});
id('tapeBtn').onclick=()=>tapeMenu();id('profileBtn').onclick=()=>profileTool();
})();
