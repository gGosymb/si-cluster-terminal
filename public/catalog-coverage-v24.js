/* Instrument catalogue, local evidence only. No fetching quotes, no auth, no session inference. */
(() => {
 'use strict';
 const MONTH={H:3,M:6,U:9,Z:12}, names={3:'Март',6:'Июнь',9:'Сентябрь',12:'Декабрь'};
 const defaults=['SiH7','CRH7','CNYRUBF','USDRUBF'];
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 const positive=n=>count(n)!==null&&n>0;
 const numeric=n=>typeof n==='number'&&Number.isFinite(n);
 const pct=(n,d)=>numeric(n)&&n>=0&&numeric(d)&&d>0?100*n/d:null;
 const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d/.test(s)&&Number.isFinite(Date.parse(s.slice(0,10)+'T00:00:00Z'))&&new Date(s.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===s.slice(0,10)?s.slice(0,10):null;
 const demo=s=>/(?:\bdemo\b|демо|синтет|учебн)/i.test(String(s||''));
 function code(value){
   const s=String(value||'').trim().toUpperCase();
   if(s==='CNYRUBF'||s==='USDRUBF')return s;
   return /^(SI|CR|RI)[HMUZ]\d{1,2}$/.test(s)?(s.startsWith('SI')?'Si'+s.slice(2):s):null;
 }
 function identify(value,anchor){
   const ticker=code(value);if(!ticker)return null;
   if(ticker==='CNYRUBF'||ticker==='USDRUBF')return {ticker,family:ticker==='CNYRUBF'?'CR':'SI',year:null,month:null,perpetual:true};
   const m=/^(Si|CR|RI)([HMUZ])(\d{1,2})$/.exec(ticker);
   const d=+m[3];let year=null;
   if(m[3].length===2)year=2000+d;
   else if(Number.isInteger(anchor)&&anchor>=2000&&anchor<2100){
      const decade=Math.floor(anchor/10)*10;const choices=[decade-10+d,decade+d,decade+10+d].filter(y=>y>=2000&&y<2100);
      choices.sort((a,b)=>Math.abs(a-anchor)-Math.abs(b-anchor)||b-a);if(choices.length&&Math.abs(choices[0]-anchor)<5)year=choices[0];
   }
   return {ticker,family:m[1].toUpperCase(),year,month:MONTH[m[2]],monthName:names[MONTH[m[2]]],perpetual:false};
 }
 function normalizeSource(s){
   if(demo(s))return 'ДЕМО';
   if(/ProfitChart/i.test(s))return 'ProfitChart';
   if(/Finam|Финам/i.test(s))return 'Finam';
   if(/ISS/i.test(s))return 'MOEX ISS';
   if(/AlgoPack|MOEX/i.test(s))return 'MOEX AlgoPack';
   if(/CSV/i.test(s))return 'CSV';
   if(/архив/i.test(s))return 'Локальный архив';
   return 'Локальный источник';
 }
 function comparable(n,d){return count(n)!==null&&positive(d)&&n<=d?n:null}
 function source(ticker,label,kind,from,to,n,extras={}){
   ticker=code(ticker);
   const start=day(from),end=day(to),quantity=count(n);
   if(!ticker||!start||!end||start>end||!positive(quantity))return null;
   const sourceKind=normalizeSource(label),isDemo=demo(label);
   return {ticker,label:sourceKind,kind,from:start,to:end,n:quantity,demo:isDemo,dateKind:extras.dateKind==='session'?'session':'calendar',
     oiKnown:comparable(extras.oiKnown,quantity),deltaKnown:comparable(extras.deltaKnown,quantity),
     priceKnown:comparable(extras.priceKnown,quantity),footprintBars:count(extras.footprintBars),
     footprintOiBars:comparable(extras.footprintOiBars,extras.footprintBars),
     gapFlagKnown:comparable(extras.gapFlagKnown,quantity),gapFlags:comparable(extras.gapFlags,quantity),
     interruptions:count(extras.interruptions),sessionId:day(extras.sessionId)};
 }
 function localSources({archive=[],memory=[],vault=[],iss=[],disk=[],chart=null,ticks=null}={}){
   const result=[];const add=x=>{if(x)result.push(x)};
   for(const a of archive)if(Array.isArray(a))add(source(a[0],'Локальный архив','bars',a[1],a[2],a[3]));
   for(const a of memory)add(source(a?.ticker,a?.label,'memory',a?.from,a?.to,a?.count,{deltaKnown:a?.oiKnown,priceKnown:a?.count}));
   for(const a of vault)add(source(a?.ticker,a?.source,'vault',a?.day,a?.day,a?.count,{oiKnown:a?.oiKnown,deltaKnown:a?.deltaKnown,priceKnown:a?.count}));
   for(const a of iss)for(const [ticker,v] of Object.entries(a?.byTicker||{}))add(source(ticker,'MOEX ISS','iss',a.sessionDate,a.sessionDate,v?.count,{dateKind:'session',interruptions:a.interruptions,sessionId:a.sessionDate}));
   for(const a of disk)for(const [ticker,n] of Object.entries(a?.byTicker||{}))add(source(ticker,'MOEX ISS','disk',a.sessionId,a.sessionId,n,{dateKind:'session',sessionId:a.sessionId}));
   if(chart)add(source(chart.ticker,chart.label,'chart',chart.from,chart.to,chart.count,{oiKnown:chart.oiKnown,priceKnown:chart.priceKnown}));
   if(ticks)add(source(ticks.ticker,ticks.label,'tick-chart',ticks.from,ticks.to,ticks.count,{oiKnown:ticks.oiKnown,deltaKnown:ticks.deltaKnown,priceKnown:ticks.priceKnown,footprintBars:ticks.footprintBars,footprintOiBars:ticks.footprintOiBars,gapFlagKnown:ticks.gapFlagKnown,gapFlags:ticks.gapFlags}));
   return result.sort((a,b)=>b.to.localeCompare(a.to)||a.kind.localeCompare(b.kind));
 }
 function chartSummary(ticker,label,rows){
   if(!Array.isArray(rows)||!code(ticker))return null;
   let from=null,to=null,count=0,oiKnown=0,priceKnown=0;
   for(const row of rows){const d=day(row?.[0]);if(!d)continue;from=from===null||d<from?d:from;to=to===null||d>to?d:to;count++;
     if([row[1],row[2],row[3],row[4]].every(n=>numeric(n)&&n>0))priceKnown++;
     if(numeric(row[9])&&row[9]>=0)oiKnown++;
   }
   return count?{ticker,label,from,to,count,oiKnown,priceKnown}:null;
 }
 function tickSummary(ticker,label,records,classify){
   if(!code(ticker)||!Array.isArray(records)||typeof classify!=='function')return null;
   let from=null,to=null,count=0,priceKnown=0,oiKnown=0,deltaKnown=0,gapFlagKnown=0,gapFlags=0;const windows=new Map();
   for(const x of records){
     if(code(x?.secid)!==code(ticker))return null;
     const d=day(x.tradedate),m=/^([01]\d|2[0-3]):([0-5]\d):[0-5]\d(?:[.,]\d{1,9})?$/.exec(String(x.tradetime||''));
     if(!d||!m)continue;
     from=from===null||d<from?d:from;to=to===null||d>to?d:to;count++;
     if(typeof x.gap_before==='boolean'){gapFlagKnown++;if(x.gap_before)gapFlags++;}
     if(numeric(x.openposition)&&x.openposition>=0)oiKnown++;
     const hasPrice=numeric(x.price)&&x.price>0&&numeric(x.quantity)&&x.quantity>0;
     if(hasPrice)priceKnown++;
     const confirmed=['explicit','strict_derived'].includes(classify(x,label))&&!x.gap_before&&numeric(x.oi_delta);
     if(confirmed)deltaKnown++;
     if(!hasPrice)continue;
     const key=d+'/'+Math.floor((+m[1]*60 + +m[2])/5);
     windows.set(key,(windows.get(key)||false)||confirmed);
   }
   return count?{ticker,label,from,to,count,oiKnown,deltaKnown,priceKnown,gapFlagKnown,gapFlags,footprintBars:windows.size,footprintOiBars:[...windows.values()].filter(Boolean).length}:null;
 }
 function compareReport(packet,result){
   if(!code(packet?.ticker)||!day(packet?.from)||!day(packet?.till)||packet.from>packet.till||!numeric(packet.asOf)||!Array.isArray(result?.rows)||!positive(result.reference))return null;
   // Same-window reference only. If a pair cannot be compared, it is not a zero.
   // Preserve the check's scope; this summary is never used for inferred session coverage.
   const known=result.rows.filter(x=>x?.pairs?.vol?.known&&numeric(x.pairs.vol.local)&&x.pairs.vol.local>=0&&numeric(x.pairs.vol.ref)&&x.pairs.vol.ref>=0);
   const low=known.filter(x=>x.pairs.vol.ref>0&&x.pairs.vol.local/x.pairs.vol.ref<.95).length;
   const vol=result.stats?.vol;const matched=result.rows.filter(x=>x?.state==='missing').length;
   return {ticker:code(packet.ticker),from:packet.from,till:packet.till,asOf:packet.asOf,reference:result.reference,
     missing:matched,comparable:known.length,low,localVolume:count(vol?.local),referenceVolume:count(vol?.ref),
     conditional:!!(result.diag?.mixed||result.diag?.unknownScope||result.diag?.noID)};
 }
 function entries({options=[],sources=[],anchor,defaultsOnly=false, comparisons=[]}={}){
   const codeSet=new Set(defaultsOnly?[]:defaults);
   for(const t of options){const k=code(t);if(k)codeSet.add(k);}
   for(const x of sources){const k=code(x.ticker);if(k)codeSet.add(k)}
   for(const x of comparisons){const k=code(x?.ticker);if(k)codeSet.add(k)}
   const ids=new Map();
   for(const k of codeSet){
     const rows=sources.filter(x=>x.ticker===k);
     const market=rows.filter(x=>!x.demo),scope=market.length?'market':rows.some(x=>x.demo)?'demo':'unknown';
     const evidenceYear=market.length?Number(market[0].to.slice(0,4)):null; const base=identify(k,evidenceYear||anchor);if(!base)continue;
     // Keep date bounds distinct; a first/last observation is not continuous coverage.
     const bounds=kind=>{
       const a=market.filter(x=>x.dateKind===kind);
       return a.length?{from:a.reduce((m,x)=>x.from<m?x.from:m,a[0].from),to:a.reduce((m,x)=>x.to>m?x.to:m,a[0].to)}:null;
     };
     const knownOi=market.filter(x=>x.oiKnown!==null||x.deltaKnown!==null);
     const badge=scope==='demo'?'ДЕМО':scope==='unknown'?'Нет подтверждённых данных':knownOi.some(x=>(x.oiKnown??0)>0||(x.deltaKnown??0)>0)?'ОИ наблюдается':market.length?'Локальные записи · ОИ не подтверждён':'Неизвестно';
     ids.set(k,{...base,scope,badge,rows,calendar:bounds('calendar'),session:bounds('session'),comparison:comparisons.filter(x=>x.ticker===k).sort((a,b)=>b.asOf-a.asOf)[0]||null});
   }
   return [...ids.values()].sort((a,b)=>Number(b.perpetual)-Number(a.perpetual)||(b.year??-1)-(a.year??-1)||(b.month??-1)-(a.month??-1)||a.ticker.localeCompare(b.ticker));
 }
 function search(rows,{query='',family='all'}={}) {
   const q=String(query||'').trim().toLocaleUpperCase('ru');
   return rows.filter(x=> (family==='all'||x.family===family)&&(!q||[x.ticker,x.family,x.monthName||'',String(x.year||''),x.perpetual?'Вечный':''].join(' ').toLocaleUpperCase('ru').includes(q)));
 }
 const api=Object.freeze({code,identify,source,localSources,chartSummary,tickSummary,compareReport,entries,search,pct});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 globalThis.siCatalogCoverageV24=api;
})();
