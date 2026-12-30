/* Executed MOEX RFUD trades for one contract, not candle-derived trades or OI inventory. */
(() => {
 'use strict';
 if(typeof module!=='undefined'&&!globalThis.siGtcDataV12)require('./gtc-data-v12.js');
 const families=Object.freeze({SiH7:'Si',CRH7:'CR',CNYRUBF:'CNYRUBF',USDRUBF:'USDRUBF'}),family=k=>Object.hasOwn(families,k)?families[k]:null;
 const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 const nat=n=>Number.isSafeInteger(n)&&n>=0, id=s=>typeof s==='string'&&/^[1-9]\d{0,18}$/.test(s);
 const fail=s=>{throw Error(s)}, pad=n=>String(n).padStart(2,'0');
 const clock=/^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:[.,](\d{1,9}))?$/;
 function bucket(d,t){const mt=clock.exec(t);if(!day(d)||!mt)return null;const m=(Math.floor((+mt[1]*60 + +mt[2])/5)+1)*5;return m<1440?d+' '+pad(Math.floor(m/60))+':'+pad(m%60):new Date(Date.parse(d)+86400000).toISOString().slice(0,10)+' 00:00';}
 const strictSource=s=>['ISS Promo · опрос','ISS Promo · снимок','ISS Promo · архив 4','MOEX · лента сделок'].includes(s)||/^Диск · MOEX ISS Promo · \d{4}-\d\d-\d\d$/.test(s);
 const synthetic=s=>s?.demo===true&&s.label==='СИНТЕТИЧЕСКИЙ ПРИМЕР v22';
 function input(s){
   if(!s||!family(s.ticker)||!Array.isArray(s.records)||s.records.length>150000||(!strictSource(s.label)&&!synthetic(s)))fail('Нужна лента MOEX AlgoPack Promo выбранного контракта, а не CSV, Finam, свечи или публичная ISS.');
   return s;
 }
 function rowOK(r,s){
   return !!r&&r.source===(synthetic(s)?'DEMO':'MOEX ISS')&&r.secid===s.ticker&&r.board==='RFUD'&&day(r.trade_session_date)&&day(r.tradedate)&&clock.test(r.tradetime)&&id(r.recno)&&Number.isFinite(r.price)&&r.price>0&&nat(r.quantity)&&r.quantity>0&&(s.label!=='MOEX · лента сделок'||r.provider_access==='algopack-authenticated')&&(!r.provider_access||r.provider_access==='algopack-authenticated')&&(!s.label.startsWith('Диск ·')||s.label.endsWith(r.trade_session_date));
 }
 const cutoff=v=>globalThis.siGtcDataV12.timeCut(v===undefined?Date.now():v);
 function windows(s,{asOf}={}){
   input(s);const cap=cutoff(asOf);if(cap==null)fail('Некорректная временная граница.');const map=new Map();
   for(const r of s.records){if(!rowOK(r,s))fail('Не подтверждены источник, точный SECID, RFUD, RECNO, торговая дата, цена или объём ленты.');const close=bucket(r.tradedate,r.tradetime),key=close+'|'+r.trade_session_date;if(!map.has(key)&&cutoff(close)<=cap)map.set(key,{close,session:r.trade_session_date});}
   return [...map.values()].sort((a,b)=>b.close.localeCompare(a.close)||b.session.localeCompare(a.session));
 }
 const blank=()=>({known:0,up:null,down:null,net:null});
 const level=p=>({price:p,count:0,volume:0,strict:blank(),estimate:blank()});
 const add=(a,b)=>{if(!Number.isSafeInteger(a+b))fail('Сумма вне точного диапазона.');return a+b;};
 function inc(m,d){m.known++;m.up=add(m.up||0,Math.max(d,0));m.down=add(m.down||0,Math.min(d,0));m.net=add(m.up,m.down);}
 const stamp=r=>r.tradedate+' '+r.tradetime.slice(0,8)+'.'+(clock.exec(r.tradetime)[4]||'').padEnd(9,'0');
 const hash=r=>JSON.stringify([stamp(r),r.price,r.quantity,r.buysell,r.openposition,r.offmarketdeal,r.gap_before??null,r.trade_session_date,r.provider_access??null,r.capture_mode??null,r.tradeno??null]);
 function compute(s,{close,session,asOf,observations=[]}={}){
   input(s);const cap=cutoff(asOf),end=cutoff(close);if(cap==null||end==null||end%300000000000n!==0n||!day(session)||end>cap)fail('Нужна завершённая пятиминутка и биржевая дата сессии.');
   const seen=new Map(),tape=[],levels=new Map(),total=level(null),quality={recnoJumps:0,declaredGaps:0,unknownOi:0,duplicates:0,unknownRegular:0,offmarket:0,firstRecno:null,lastRecno:null,unboundInterruptions:s.label==='ISS Promo · архив 4'&&!/перерывов при возобновлении:\s*0\./i.test(s.warning||'')};
   for(const r of s.records){
     if(!rowOK(r,s))fail('В ленте смешаны источники или неполные метаданные RFUD.');
     if(r.trade_session_date!==session)continue;
     // A later conflicting duplicate in a different bucket must not create a second print; never inspect a print after the as-of boundary.
     const localStamp=stamp(r);if(cutoff(localStamp)>cap)continue;
     const inside=bucket(r.tradedate,r.tradetime)===close;
     const h=hash(r),p=seen.get(r.recno);
     if(p!==undefined){if(p!==h)fail('Конфликт одного RECNO: результат скрыт.');if(inside)quality.duplicates++;continue;}seen.set(r.recno,h);if(inside)tape.push(r);
   }
   tape.sort((a,b)=>a.recno.length-b.recno.length||a.recno.localeCompare(b.recno));
   let prev=null,prevStamp='';
   for(const r of tape){const ts=stamp(r);if(prev&&ts<prevStamp)fail('Биржевое время убывает в порядке RECNO: результат скрыт.');prevStamp=ts;
     const jump=prev?BigInt(r.recno)-BigInt(prev.recno):null;
     if(jump>1n)quality.recnoJumps++;if(r.gap_before!==false&&r.gap_before!=null)quality.declaredGaps++;
     if(!nat(r.openposition))quality.unknownOi++;
     if(r.offmarketdeal!==0){if(r.offmarketdeal===1)quality.offmarket++;else quality.unknownRegular++;prev=r;continue;}
     let g=levels.get(r.price);if(!g){g=level(r.price);levels.set(r.price,g);}
     for(const a of [g,total]){a.count++;a.volume=add(a.volume,r.quantity);}
     if(prev&&prev.offmarketdeal===0&&nat(prev.openposition)&&nat(r.openposition)&&(r.gap_before===false||r.gap_before==null)&&stamp(prev).slice(0,10)===r.tradedate&&prev.provider_access===r.provider_access&&prev.capture_mode===r.capture_mode){
       const d=r.openposition-prev.openposition;
       if(jump===1n){inc(g.strict,d);inc(total.strict,d);}
       else if(jump>1n&&!quality.unboundInterruptions){inc(g.estimate,d);inc(total.estimate,d);}
     }prev=r;
   }
   quality.firstRecno=tape[0]?.recno??null;quality.lastRecno=tape.at(-1)?.recno??null;
   const group=globalThis.siGtcDataV12.familyWindow(s.ticker,observations,close,session,asOf===undefined?Date.now():asOf);
   return {ticker:s.ticker,close,session,source:s.label,demo:synthetic(s),levels:[...levels.values()].sort((a,b)=>b.price-a.price),total,quality,family:group};
 }
 function fixture(){
   const session='2000-01-03',close=session+' 10:05',asOf=session+' 10:11:00',ticker='SiH7';
   const records=[['10:00:00',10,100,2,100],['10:00:01',11,101,4,104],['10:00:02',12,101,1,102],['10:01:00',15,100,3,108],['10:04:59.999999999',16,100,2,108],['10:05:00',17,102,1,110]].map(([tradetime,i,price,quantity,openposition])=>({source:'DEMO',secid:ticker,board:'RFUD',tradedate:session,trade_session_date:session,tradetime,recno:String(9000000000000000000n+BigInt(i)),price,quantity,openposition,offmarketdeal:0}));
   const observations=[['10:00',1,[60,40,40,60,8,7,5,8]],['10:05',2,[65,42,38,61,8,8,5,8]]].map(([time,seq,values])=>({family:'Si',tradeDate:session,tradeSessionDate:session,closeTime:session+' '+time,publishedAt:session+' '+time+':08',session:1,seq,values,sourceId:'moex'}));
   return {snapshot:{ticker,label:'СИНТЕТИЧЕСКИЙ ПРИМЕР v22',demo:true,records},observations,session,close,asOf};
 }
 const api=Object.freeze({windows,compute,fixture});globalThis.siM5CompareV22=api;if(typeof module!=='undefined')module.exports=api;
})();
