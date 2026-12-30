/* Price-cluster search: a family-wide M5 observation, never positions at a price.
   MOEX methodology: https://github.com/moexalgo/moexalgo.github.io/blob/main/docs/method/futoi.md
   Schema: https://github.com/moexalgo/moexalgo.github.io/blob/main/docs/description/futoi.md
   Standalone, no persistence, fetch, chart writes, account access or price argument. */
(() => {
  'use strict';
  const keys=Object.freeze(['fizLong','fizShort','yurLong','yurShort']);
  const names=Object.freeze({fizLong:'ФЛ · лонг',fizShort:'ФЛ · шорт',yurLong:'ЮЛ · лонг',yurShort:'ЮЛ · шорт',fizNet:'ФЛ · нетто',yurNet:'ЮЛ · нетто'});
  const src=Object.freeze({archive:'Архив M5 · FUTOI',cache:'Локальный кэш MOEX · FUTOI',moex:'MOEX AlgoPack · FUTOI',layer:'Независимый слой MOEX · FUTOI'});
  const priority={archive:0,cache:1,moex:2,layer:3};
  const notes='Общий контекст семейства для всех цен M5. Совпадение по времени, не позиция на цене.';
  const signed=x=>(x>0?'+':'')+String(x);
  const family=t=>t==='CNYRUBF'||t==='USDRUBF'?t:(/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.exec(t||'')||[])[1]||null;
  const stampRE=/^\d{4}-\d\d-\d\d \d\d:\d\d$/;
  const dayOK=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  // Integer nanoseconds preserve a publication one nanosecond AFTER a close as late.
  const instant=v=>{
    const m=/^(\d{4}-\d\d-\d\d)[ T](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(typeof v==='string'?v:'');
    if(!m||!dayOK(m[1])||+m[2]>23||+m[3]>59||+(m[4]||0)>59)return null;
    const z=m[6]||'+03:00';
    if(z!=='Z' && (+z.slice(1,3)>14 || +z.slice(4)>59 || (+z.slice(1,3)===14 && +z.slice(4)!==0)))return null;
    const base=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+z);
    return Number.isFinite(base)?BigInt(base)*1000000n+BigInt((m[5]||'').padEnd(9,'0')):null;
  };
  const blank=()=>Object.fromEntries(keys.map(k=>[k,null]));
  function values(v){
    if(!Array.isArray(v)||v.length<4||v.length>8)return null;
    const a=Array(8).fill(null);
    for(let i=0;i<8;i++){
      const n=v[i];
      if(n==null){if(i<4)return null;continue}
      if(!Number.isSafeInteger(n)||(i!==1&&i!==3&&n<0))return null;
      a[i]=i===1||i===3?Math.abs(n):n;
    }
    return a;
  }
  const copies=new WeakMap(), mainRows=new WeakMap();
  function archiveRow(ticker,row){
    if(!Array.isArray(row)||!family(ticker)||!/^Si[FGHJKMNQUVXZ][0-9]$/.test(ticker))return null; // Only the shipped Si files have this schema/provenance.
    const v=values(row.slice(10,18)); if(!v)return null;
    return {family:'Si',closeTime:row[0],tradeDate:String(row[0]).slice(0,10),values:v,publishedAt:null,session:null,sourceId:'archive'};
  }
  function captureMoex(ticker,rows,groups,from,to){
    // Weak keys follow individual bars across live-refresh concatenation without keeping raw buffers alive.
    if(!Array.isArray(rows)||!Array.isArray(groups)||!groups.length)return;
    const parse=globalThis.siFutoiLayer?.parseSnapshots||globalThis.siFutoiMath?.snapshotMap;
    if(!parse)return;
    let out;
    try{out=parse(groups,ticker,from,to,Date.now()).packets}catch{return}
    for(const row of rows){
      const p=out.get(row?.[0]);if(p)mainRows.set(row,{...p,sourceId:'moex'});
    }
  }
  function rememberBaseline(ticker,row,copy,kind){
    const p=kind==='archive'?archiveRow(ticker,row):mainRows.get(row);
    if(p&&p.family===family(ticker)&&Array.isArray(copy))copies.set(copy,p);
  }
  const clone=p=>({...p,values:p.values.slice()});
  function chartObservations(ticker,rows,kind){
    if(!Array.isArray(rows)||!['moex','archive'].includes(kind))return [];
    const result=[];
    for(const row of rows){const p=kind==='archive'?archiveRow(ticker,row):mainRows.get(row);if(p&&p.family===family(ticker))result.push(clone(p))}
    return result;
  }
  function baseObservations(ticker,base){
    const result=[];for(const [stamp,copy] of base||[]){const p=copies.get(copy);if(p&&p.closeTime===stamp&&p.family===family(ticker))result.push(clone(p))}
    return result;
  }
  function build(ticker,observations){
    const fam=family(ticker), slots=new Map();
    for(const r of observations||[]){
      if(!fam||!r||r.family!==fam||!Object.hasOwn(src,r.sourceId)||!stampRE.test(r.closeTime)||r.tradeDate!==r.closeTime.slice(0,10))continue;
      const ms=instant(r.closeTime);if(ms===null||ms%300000000000n!==0n)continue;
      let slot=slots.get(r.closeTime);
      if(!slot){slot={cs:new Map(),ns:ms};slots.set(r.closeTime,slot)}
      const v=values(r.values), s=r.sourceId, p=r.publishedAt==null?null:instant(r.publishedAt);
      const invalid=!v||(s!=='archive'&&(p===null||p<ms||!Number.isSafeInteger(r.session)||r.session<0||!Number.isSafeInteger(r.seq)||r.seq<0));
      const next=invalid?null:{...r,values:v,ns:ms,publishedNs:p};
      if(!slot.cs.has(s)){slot.cs.set(s,next);continue}
      const old=slot.cs.get(s);
      if(!old||!next||old.session!==next.session||old.seq!==next.seq||old.publishedNs!==p||!v.every((x,j)=>x===old.values[j]))slot.cs.set(s,null);
    }
    const choose=slot=>{
      if(!slot)return null;
      let chosen=null;for(const k of slot.cs.keys())if(chosen===null||priority[k]>priority[chosen])chosen=k;
      return slot.cs.get(chosen)||null; // Do not fill over conflicting or malformed higher-priority records.
    };
    function lookup(closeTime,options={}){
      const empty=reason=>({available:false,reason,closeTime,family:fam,previousTime:null,source:null,timing:null,publishedAt:null,delta:blank(),counts:blank(),attribution:false});
      if(!fam)return empty('Семейство FUTOI не подтверждено.');
      const slot=slots.get(closeTime), curr=choose(slot);
      if(!curr)return empty('Нет полного однозначного снимка FUTOI точно на закрытии M5.');
      const m=+closeTime.slice(11,13)*60 + +closeTime.slice(14);
      if(m<5)return empty('Нет соседней пары M5 внутри одной торговой даты.');
      const n=m-5, prevTime=curr.tradeDate+' '+String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
      const prev=choose(slots.get(prevTime));
      if(!prev)return empty('Нет полного снимка ровно пять минут назад. Пропуск не заполняется.');
      if(prev.tradeDate!==curr.tradeDate||prev.sourceId!==curr.sourceId||prev.session!==curr.session||(prev.tradeSessionDate??null)!==(curr.tradeSessionDate??null))return empty('Пара M5 проходит через границу даты, источника или сессии.');
      const verified=curr.sourceId!=='archive', hasCut=options.cutoff!==undefined&&options.cutoff!==null;
      const strict=options.strict===true||hasCut, cut=hasCut?instant(options.cutoff):null;
      if(hasCut && (cut===null||curr.ns>cut))return empty('Закрытие M5 ещё не достигнуто в повторе или его граница не подтверждена.');
      const atClose=verified&&curr.publishedNs<=curr.ns&&prev.publishedNs<=curr.ns;
      if(strict&&!atClose)return empty(verified?'Публикация FUTOI не была доступна к закрытию этого M5.':'Нет SYSTIME публикации. Архив пригоден только для ретроспективы.');
      const delta={},counts={};keys.forEach((k,i)=>{
        delta[k]=curr.values[i]-prev.values[i];
        counts[k]=curr.values[i+4]===null||prev.values[i+4]===null?null:curr.values[i+4]-prev.values[i+4];
      });
      return {available:true,reason:notes,family:fam,closeTime,previousTime:prevTime,tradeDate:curr.tradeDate,tradeSessionDate:curr.tradeSessionDate??null,session:curr.session,
        source:src[curr.sourceId],sourceId:curr.sourceId,publishedAt:verified?curr.publishedAt:null,previousPublishedAt:verified?prev.publishedAt:null,
        timing:atClose?'Опубликовано к закрытию M5':verified?'Ретроспектива: публикация позже закрытия M5':'Ретроспектива: SYSTIME не сохранён',
        asOfClose:atClose,delta,counts,attribution:false};
    }
    return Object.freeze({ticker,family:fam,snapshotCount:slots.size,lookup});
  }
  function current(ticker){
    const feed=globalThis.siLocalFeed, rows=feed?.futoiContextInput?.(ticker)||[];
    if(feed?.getState?.()?.ticker===ticker){
      for(const p of globalThis.siFutoiLayer?.historyObservations?.(ticker)||[])rows.push({...p,sourceId:'cache'});
      for(const p of globalThis.siFutoiLayer?.observations?.(ticker)||[])rows.push({...p,sourceId:'layer'});
    }
    return build(ticker,rows);
  }
  function match(context,{group='any',direction='either',min=0}={}){
    const miss=reason=>({matched:false,keys:[],reason});
    if(!context?.available)return miss(context?.reason||'Нет соседней пары FUTOI.');
    if(!(group==='any'||Object.hasOwn(names,group))||!['either','increase','reduce'].includes(direction)||!Number.isSafeInteger(min)||min<0)return miss('Неподдерживаемый фильтр FUTOI.');
    const d={...context.delta};
    d.fizNet=d.fizLong-d.fizShort;d.yurNet=d.yurLong-d.yurShort;
    const matched=(group==='any'?keys:[group]).filter(k=>Number.isSafeInteger(d[k])&&d[k]!==0&&Math.abs(d[k])>=min&&(direction==='either'||(direction==='increase'?d[k]>0:d[k]<0)));
    if(!matched.length)return miss('Изменение позиций семейства не прошло фильтр.');
    return {matched:true,keys:matched,reason:matched.map(k=>names[k]+' '+signed(d[k])).join('; ')+' контр. по семейству '+context.family+' за M5. '+notes};
  }
  globalThis.siFutoiContextV11=Object.freeze({current,build,match,keys,names,notes,captureMoex,rememberBaseline,chartObservations,baseObservations});
})();
