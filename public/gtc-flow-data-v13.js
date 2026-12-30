/*
 * Independent read-only FO TradeStats adapter. No inferred ticks/sides, no FUTOI
 * as a substitute for contract OI, no chart mutation, no new authenticated API.
 * The only fetch is an allow-listed local gzip asset for this archive contract.
 */
(() => {
  'use strict';
  const M5=300000, NS=1000000n, HIST='tradestats-archive', LIVE='tradestats-moex';
  const archive=new Set(['SiH7',...Array.from({length:7},(_,y)=>[...'HMUZ'].map(m=>'Si'+m+y)).flat()]);
  const supported=t=>typeof t==='string'&&(/^(?:Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.test(t)||['CNYRUBF','USDRUBF'].includes(t));
  const evidence=new WeakMap(),packs=new Map();
  const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  const closeRE=/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5][05]$/;
  const timeMS=t=>typeof t==='string'&&closeRE.test(t)&&day(t.slice(0,10))?Date.parse(t.replace(' ','T')+':00+03:00'):null;
  // SYSTIME is the exchange system wall clock: a lower bound for availability,
  // not a promise of terminal receipt at that instant. Never floor a nanosecond
  // fraction that would let a packet through an as-of cutoff early.
  function time(x) {
    if(typeof x!=='string')return null;
    const m=/^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(x);
    if(!m||!day(m[1]))return null;
    const z=m[6]||'+03:00';
    if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||+z.slice(1,3)===14&&+z.slice(4)>0))return null;
    const s=m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00'), ms=Date.parse(s+z);
    if(!Number.isSafeInteger(ms))return null;
    return {ns:BigInt(ms)*NS+BigInt((m[5]||'').padEnd(9,'0')),iso:s+(m[5]?'.'+m[5]:'')+z};
  }
  const cutoff=x=>Number.isSafeInteger(x)?BigInt(x)*NS:time(x)?.ns??null;
  const real=x=>typeof x==='number'?x:typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x)?Number(x):null;
  const int=x=>Number.isSafeInteger(x)&&x>=0;
  const same=(a,b)=>a.length===b.length&&a.every((x,j)=>x===b[j]);
  const active=()=>globalThis.siLocalFeed?.getState?.();
  function tickStep(ticker,date,rawTick){
    // Use exchange tick from the packet if supplied. Otherwise only dated,
    // documented contract specifications. Never infer a tick from median moves.
    if(rawTick!=null){const x=real(rawTick);return x>0&&Number.isFinite(x)?x:null}
    if(archive.has(ticker)&&date>='2020-01-01'&&date<='2027-03-18')return 1;
    if(ticker==='CRH7'&&date>='2025-03-14'&&date<='2027-03-18')return .001;
    if(ticker==='CNYRUBF'&&date>='2023-09-28'&&date<='2026-12-30')return .001;
    if(ticker==='USDRUBF'&&date>='2024-01-01'&&date<='2026-12-30')return .01;
    return null;
  }
  function make(ticker,t,pub,x,source,extra={}){
    const ms=timeMS(t),tradeDate=t?.slice(0,10);
    if(ms===null||!pub||pub.ns<BigInt(ms)*NS||x.length!==11)return null;
    let [o,h,l,c,v,b,s,n,nb,ns,oi]=x;
    if(![o,h,l,c].every(z=>Number.isFinite(z)&&z>0)||h<Math.max(o,c)||l>Math.min(o,c)||
      ![v,b,s,n,nb,ns].every(int)||!int(b+s)||b+s!==v||!int(nb+ns)||nb+ns!==n||nb>b||ns>s||
      (nb===0)!==(b===0)||(ns===0)!==(s===0))return null;
    if(extra.sessionDate!=null&&!day(extra.sessionDate)||extra.session!=null&&!int(extra.session))return null;
    // A missing/unusable OI is local to OI-dependent metrics, not all flow.
    if(!int(oi))oi=null;
    const tick=tickStep(ticker,tradeDate,extra.tick);
    return {ns:pub.ns,row:Object.freeze({t,closeMs:ms,ticker,tradeDate,sessionDate:extra.sessionDate??null,session:extra.session??null,
      publishedAt:pub.iso,o,h,l,c,v,b,s,n,nb,ns,oi,oiBasis:'exchange-reported',tick,sourceId:source,gapBefore:!!extra.gap})};
  }
  function unpack(ticker,doc){
    if(doc?.schema!=='si-tradestats-v13.1'||doc.ticker!==ticker||doc.source!=='tradestats'||!Array.isArray(doc.rows)||doc.rows.length>30000)throw Error('Неверные данные дополнения.');
    const ans=[];let last='';
    for(const a of doc.rows){
      if(!Array.isArray(a)||a.length!==13||typeof a[0]!=='string'||a[0]<=last)throw Error('Неоднозначные отметки времени архива.');
      const packet=make(ticker,a[0],time(a[1]),a.slice(2),HIST);
      if(!packet)throw Error('Не подтверждены поля TradeStats в дополнении.');
      ans.push(packet);last=a[0];
    }
    return ans;
  }
  function status(ticker){
    const p=packs.get(ticker);
    if(!p)return {state:archive.has(ticker)?'idle':'unsupported',sourceId:null,count:0,first:null,last:null,message:archive.has(ticker)?'Дополнение архива не загружено.':'Нет архивного дополнения TradeStats для этого контракта.'};
    const a=p.data||[];
    return {state:p.state,sourceId:HIST,count:a.length,first:a[0]?.row.t??null,last:a.at(-1)?.row.t??null,
      message:p.message||({ready:'Архив TradeStats проверен.',loading:'Чтение локального дополнения TradeStats.'})[p.state]||''};
  }
  function prepare(ticker){
    const f=active();
    if(f?.ticker!==ticker||f.kind!=='archive'||!archive.has(ticker))return Promise.resolve(false);
    if(packs.has(ticker))return packs.get(ticker).promise;
    // Bound parsed archive cache. Do not retain all 29 histories in browser RAM.
    for(const [k,v] of packs){if(packs.size<3)break;if(v.state!=='loading')packs.delete(k)}
    const p={state:'loading',data:null,message:''};packs.set(ticker,p);
    p.promise=(async()=>{
      try{
        const r=await fetch('/data/v13-flow-'+ticker+'.bin',{credentials:'omit',cache:'default',redirect:'error'});
        if(!r.ok||!r.body)throw Error('Не удалось прочитать локальное дополнение TradeStats.');
        const doc=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
        p.data=unpack(ticker,doc);p.state='ready';return true;
      }catch{p.state='error';p.message='Локальный файл TradeStats недоступен или не прошёл проверку.';return false}
      finally{if(typeof window!=='undefined'&&typeof CustomEvent==='function'&&active()?.ticker===ticker&&active()?.kind==='archive'){
        window.dispatchEvent(new CustomEvent('si-v13-flow-ready',{detail:{ticker,state:p.state}}));}}
    })();return p.promise;
  }
  const slot=s=>typeof s?.tradedate==='string'&&typeof s.tradetime==='string'?s.tradedate+' '+s.tradetime.slice(0,5):null;
  const clock=/^(?:[01]\d|2[0-3]):[0-5][05](?::00(?:[.,]0{1,9})?)?$/;
  const fields=['pr_open','pr_high','pr_low','pr_close','vol','vol_b','vol_s','trades','trades_b','trades_s','oi_close'];
  function capturePriceRows(ticker,rows,stats){
    if(!supported(ticker)||!Array.isArray(rows)||!Array.isArray(stats))return;
    const by=new Map();
    for(const s of stats){
      const t=slot(s);if(timeMS(t)===null)continue;
      const pub=time(s.systime), ok=typeof s.secid==='string'&&s.secid.toUpperCase()===ticker.toUpperCase()&&clock.test(s.tradetime)&&
        ![true,1,'1','true'].includes(s.is_roll)&&(s.data_source==null||s.data_source==='tradestats')&&
        (s.trade_session_date==null||day(s.trade_session_date))&&(s.sess_id==null||int(real(s.sess_id)));
      const p=ok?make(ticker,t,pub,fields.map(k=>real(s[k])),LIVE,{tick:s.minstep,sessionDate:s.trade_session_date,session:real(s.sess_id),gap:s.gap_before===true}):null;
      // Preserve timing even for conflicting packets; a later revision cannot
      // retrospectively invalidate what was visible before its own SYSTIME.
      const a=by.get(t)||[];a.push({p,pub:pub?.ns??null});by.set(t,a);
    }
    for(const r of rows)if(Array.isArray(r)){evidence.delete(r);const a=by.get(r[0]);if(a)evidence.set(r,a)}
  }
  function pick(a,cut){
    let p=null;
    for(const e of a||[]){
      if(e.pub!==null&&e.pub>cut)continue;
      if(!e.p)return null;
      if(p&&(p.ns!==e.p.ns||JSON.stringify(p.row)!==JSON.stringify(e.p.row)))return null;
      p=e.p;
    }return p;
  }
  const key=r=>Array.isArray(r)?r[0]:r?.t;
  function index(rows){
    const m=new Map();for(const r of rows){const t=key(r);if(typeof t==='string')m.set(t,m.has(t)?null:r)}return m;
  }
  function agrees(a,p,ticker){
    if(!a||a.is_roll===true||(a.ticker!==undefined&&a.ticker!==ticker)||(a.secid!==undefined&&a.secid!==ticker))return false;
    const q=Array.isArray(a)?a.slice(1,6):[a.o,a.h,a.l,a.p??a.c,a.v];
    if(!same(q,[p.o,p.h,p.l,p.c,p.v]))return false;
    // Side/OI are optional on chart objects. Never accept a contradiction when
    // both representations actually carry a value. Chart null means not observed.
    const extra=Array.isArray(a)?[a[6],a[7],a[9]]:[a.buy,a.sell,a.oi];
    return extra.every((v,i)=>v==null||[p.b,p.s,p.oi][i]===null||v===[p.b,p.s,p.oi][i]);
  }
  function project(ticker,chartRows,opts={}){
    if(!Array.isArray(chartRows)||!chartRows.length||!supported(ticker)||(opts.frame??5)!==5)return [];
    const f=active(),k=f?.kind;
    if(f?.ticker!==ticker||!['archive','moex'].includes(k)||opts.feed&&(opts.feed.kind!==k||opts.feed.ticker!==ticker))return [];
    let cut=cutoff(opts.now===undefined?Date.now():opts.now);if(cut===null)return [];
    if(opts.replay){const r=cutoff(opts.replay.cutoff);if(r===null)return [];cut=cut<r?cut:r}
    const rawRows=opts.raw??(typeof raw!=='undefined'&&Array.isArray(raw)?raw:chartRows);
    if(!Array.isArray(rawRows)||!rawRows.length)return [];
    const visible=index(chartRows), full=index(rawRows), result=[];
    const packets=k==='archive'?(packs.get(ticker)?.data||[]):[...full.values()].map(r=>r?pick(evidence.get(r),cut):null).filter(Boolean).sort((a,b)=>a.row.closeMs-b.row.closeMs);
    let last=null;
    for(const p of packets){
      const a=p.row,rr=full.get(a.t),cr=visible.get(a.t);
      if(p.ns>cut||a.ticker!==ticker||!agrees(rr,a,ticker)||(visible.has(a.t)&&!agrees(cr,a,ticker)))continue;
      const br=a.gapBefore||rr?.gap_before===true||cr?.gap_before===true||!last||last.tradeDate!==a.tradeDate||
        last.closeMs+M5!==a.closeMs||last.session!==a.session||last.sessionDate!==a.sessionDate;
      result.push(br===a.gapBefore?a:Object.freeze({...a,gapBefore:br}));last=a;
    }
    return result;
  }
  globalThis.siGtcFlowDataV13=Object.freeze({prepare,status,project,capturePriceRows});
})();
