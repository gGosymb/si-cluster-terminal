/* GTC-Si research inputs. Family snapshots and contract prices are distinct
   series. No request, storage, key access, account operation or chart mutation. */
(() => {
  'use strict';
  const M5=300000, N=1000000n, M5NS=BigInt(M5)*N;
  const priorities=['archive','research','cache','moex','layer'];
  const labels={archive:'Архив M5 · FUTOI',research:'Проверенный архив исследования Si · FUTOI (SYSTIME)',cache:'Локальный кэш MOEX · FUTOI',moex:'MOEX AlgoPack · FUTOI',layer:'Независимый слой MOEX · FUTOI'};
  const family=k=>typeof k==='string' && (k==='CNYRUBF'||k==='USDRUBF')?k:/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.exec(k||'')?.[1]||null;
  const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  // Number is exact for a millisecond M5 boundary; BigInt preserves offsets of one nanosecond in publication times.
  const closeMs=t=>typeof t==='string'&&/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5][05]$/.test(t)&&day(t.slice(0,10))?Date.parse(t.replace(' ','T')+':00+03:00'):null;
  function instant(t){
    const m=/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(typeof t==='string'?t:'');
    if(!m||!day(m[1]))return null;
    const z=m[6]||'+03:00';if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||(+z.slice(1,3)===14&&+z.slice(4)>0)))return null;
    const ms=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+z);
    return Number.isFinite(ms)?BigInt(ms)*N+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  const timeCut=x=>Number.isSafeInteger(x)?BigInt(x)*N:instant(x);
  const nonneg=x=>Number.isSafeInteger(x)&&x>=0;
  const quantity=v=>Number.isSafeInteger(v)?v:null;
  function levels(a){
    if(!Array.isArray(a)||a.length<4||a.length>8)return null;
    const v=[];
    for(let i=0;i<8;i++){
      const x=a[i];if(x==null&&i>=4){v.push(null);continue;}
      if(!Number.isSafeInteger(x)||(i!==1&&i!==3&&x<0))return null;
      v.push(i===1||i===3?Math.abs(x):x);
    }
    return v;
  }
  const safeBalance=v=>nonneg(v[0]+v[2])&&v[0]+v[2]===v[1]+v[3];
  function observed(ticker,obs){
    const fam=family(ticker), slots=new Map();
    if(!fam||!Array.isArray(obs))return slots;
    for(const r of obs){
      if(!r||r.family!==fam||!priorities.includes(r.sourceId)||['archive','research'].includes(r.sourceId)&&fam!=='Si')continue;
      if(r.secid!==undefined&&r.secid!==ticker||r.ticker!==undefined&&r.ticker!==ticker&&r.ticker!==fam)continue;
      const ms=closeMs(r.closeTime);if(ms===null)continue;
      const id=r.sourceId, archive=id==='archive', ns=BigInt(ms)*N;
      const pub=archive?null:instant(r.publishedAt);
      const v=levels(r.values), tradeDate=r.closeTime.slice(0,10);
      const valid=!!v&&r.tradeDate===tradeDate&&(archive|| (pub!==null&&pub>=ns&&nonneg(r.session)&&nonneg(r.seq)
        &&(r.tradeSessionDate==null||day(r.tradeSessionDate))));
      const positionComplete=valid&&!archive&&safeBalance(v);
      const complete=positionComplete&&day(r.tradeSessionDate)&&v.every(nonneg)
        &&v.slice(4).every((n,i)=>n<=v[i]&&(n===0)===(v[i]===0));
      const positionEligible=positionComplete&&pub<ns+M5NS,eligible=complete&&pub<ns+M5NS;
      const one={id,archive,pub,ms,valid,complete,eligible,positionComplete,positionEligible,tradeDate,v,session:r.session??null,seq:r.seq??null,tradingDay:r.tradeSessionDate??null,publishedAt:archive?null:r.publishedAt};
      const slot=slots.get(ms)||[];slot.push(one);slots.set(ms,slot);
    }
    return slots;
  }
  const equalValues=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  const samePacket=(p,q)=>p.pub===q.pub&&p.session===q.session&&p.seq===q.seq&&p.tradingDay===q.tradingDay&&equalValues(p.v,q.v);
  function pick(slots,ms,cut,replay){
    const all=slots.get(ms);if(!all||cut===null)return null;
    // Future revisions cannot invalidate or change what could be known at the cutoff.
    const seen=all.filter(p=>p.archive?!replay:(p.pub===null||p.pub<=cut));
    if(!seen.length)return null;
    const official=seen.filter(p=>!p.archive), pool=official.length?official:seen;
    if(pool.some(p=>!p.valid)||!pool.every(p=>samePacket(pool[0],p)))return null;
    return pool.reduce((a,b)=>priorities.indexOf(a.id)>priorities.indexOf(b.id)?a:b);
  }
  const sequence=(cur,prev,positionsOnly=false)=>!!((positionsOnly?cur?.positionComplete&&prev?.positionComplete:cur?.complete&&prev?.complete)&&cur.ms-prev.ms===M5&&cur.id===prev.id&&cur.tradeDate===prev.tradeDate&&cur.session===prev.session&&cur.tradingDay===prev.tradingDay&&cur.seq===prev.seq+1);
  const balanceDiff=v=>Array.isArray(v)&&nonneg(v[0]+v[2])&&nonneg(v[1]+v[3])?v[0]+v[2]-v[1]-v[3]:null;
  const rawSequence=(c,p)=>!!(c?.valid&&p?.valid&&!c.archive&&!p.archive&&day(c.tradingDay)&&c.tradingDay===p.tradingDay&&c.id===p.id&&c.tradeDate===p.tradeDate&&c.session===p.session&&c.seq===p.seq+1&&c.ms-p.ms===M5&&c.pub>=p.pub);
  const adjacent=(cur,prev,positionsOnly=false)=>!!((positionsOnly?cur?.positionEligible&&prev?.positionEligible:cur?.eligible&&prev?.eligible)&&sequence(cur,prev,positionsOnly));
  const stamp=r=>Array.isArray(r)?r[0]:r?.t;
  const hasTicker=(row,ticker)=>row&&(row.ticker===undefined||row.ticker===ticker)&&(row.secid===undefined||row.secid===ticker);
  const ohlcv=r=>Array.isArray(r)?r.slice(1,6):[r?.o,r?.h,r?.l,r?.p,r?.v];
  const positive=x=>Number.isFinite(x)&&x>0;
  const validBar=([o,h,l,p,v])=>[o,h,l,p].every(positive)&&h>=Math.max(o,p)&&l<=Math.min(o,p)&&nonneg(v);
  const exactPrint=/^(?:[01]\d|2[0-3]):[0-5][05](?::00(?:[.,]0{1,9})?)?$/;
  const real=r=>typeof r==='number'?r:typeof r==='string'&&/^-?\d+(?:\.\d+)?$/.test(r)?Number(r):null;
  // A weak key follows an original TradeStats row through setLive()/incremental concatenation.
  // Absence of proof is not substituted with a tick fragment or a normalized timestamp.
  const evidence=new WeakMap();
  function capturePriceRows(ticker,rows,stats){
    if(!family(ticker)||!Array.isArray(rows)||!Array.isArray(stats))return;
    const grouped=new Map();
    for(const s of stats){
      const date=s?.tradedate,clock=s?.tradetime;if(!day(date)||typeof clock!=='string')continue;
      const t=date+' '+clock.slice(0,5), ms=closeMs(t);if(ms===null)continue;
      const pub=instant(s.systime),vals=['pr_open','pr_high','pr_low','pr_close','vol'].map(k=>real(s[k]));
      const td=s.trade_session_date??null;
      const good=typeof s.secid==='string'&&s.secid.toUpperCase()===ticker.toUpperCase()&&exactPrint.test(clock)&&validBar(vals)&&pub!==null&&pub>=BigInt(ms)*N
        &&(td===null||day(td))&&s.is_roll!==true;
      const next=good?{ticker,ms,vals,pub,publishedAt:s.systime,td}:null;
      if(!grouped.has(t)){grouped.set(t,next);continue;}
      const p=grouped.get(t);if(!p||!next||p.pub!==pub||p.td!==td||!equalValues(p.vals,vals))grouped.set(t,null);
    }
    for(const r of rows){if(!Array.isArray(r))continue;evidence.delete(r);const p=grouped.get(r[0]);if(p&&equalValues(p.vals,ohlcv(r)))evidence.set(r,p);}
  }
  // Expose an already-verified TradeStats observation to F&Y, without mutating GTC or the chart.
  function nativePriceObservation(ticker,row,now=Date.now()){
    const p=evidence.get(row),t=stamp(row),cut=timeCut(now);
    if(!p||p.ticker!==ticker||p.ms!==closeMs(t)||cut===null||p.pub>cut||!equalValues(p.vals,ohlcv(row)))return null;
    return Object.freeze({ticker,closeTime:t,tradeSessionDate:p.td??null,publishedAt:p.publishedAt});
  }
  function chartIndex(rows,rawRows,ticker,kind){
    const times=new Map(),prices=new Map();
    for(const row of rows){const t=stamp(row);if(typeof t==='string')times.set(t,(times.get(t)||0)+1);}
    if(kind==='moex'&&Array.isArray(rawRows))for(const r of rawRows){
      const t=stamp(r),p=evidence.get(r);if(typeof t!=='string')continue;
      if(prices.has(t))prices.set(t,null);else prices.set(t,p?.ticker===ticker?p:null);
    }
    return {times,prices};
  }
  function priceFor(out,rows,i,opts,chart,cur,cut,replay){
    const {ticker,kind}=opts.feed||{}, fam=out.input.family;
    if(kind==='local'){out.priceTiming='Тиковый фрагмент: полнота ценового M5 не подтверждена.';return;}
    if(kind!=='archive'&&kind!=='moex'||kind==='archive'&&fam!=='Si')return;
    const r=rows[i], q=rows[i-1], t=stamp(r), t0=stamp(q);
    if(!hasTicker(q,ticker)||typeof t0!=='string'||t.slice(0,10)!==t0.slice(0,10)||closeMs(t0)!==cur.ms-M5||chart.times.get(t0)!==1||r.gap_before===true||r.is_roll===true||q.is_roll===true){out.priceTiming='Нет двух соседних полных ценовых M5 одного контракта.';return;}
    const a=ohlcv(r),b=ohlcv(q);
    if(!validBar(a)||!validBar(b)){out.priceTiming='OHLC или объём отсутствуют либо некорректны.';return;}
    if(kind==='archive'){
      if(replay)return;
      out.priceTiming='Архив цен: ретроспектива, SYSTIME цены не сохранён.';
    }else{
      const p=chart.prices.get(t), pp=chart.prices.get(t0);
      if(!p||!pp||!equalValues(a,p.vals)||!equalValues(b,pp.vals)||(p.td??null)!==(pp.td??null)||(p.td!==null&&p.td!==cur.tradingDay)){
        out.priceTiming='Не подтверждены точные исходные M5 TradeStats.';return;
      }
      if(p.pub>=BigInt(p.ms)*N+M5NS||pp.pub>=BigInt(pp.ms)*N+M5NS){out.priceTiming='TradeStats вне окна публикации исследования (M5).';return;}
      if(p.pub>cut||pp.pub>cut){out.priceTiming='Цена или объём ещё не опубликованы на этот момент.';return;}
      out.pricePublishedAt=p.publishedAt;out.priceAsOfClose=p.pub<=BigInt(cur.ms)*N&&pp.pub<=BigInt(cur.ms)*N;
      out.priceTiming=out.priceAsOfClose?'TradeStats опубликован к закрытию M5.':'Ретроспектива: TradeStats опубликован позже закрытия M5.';
    }
    out.input.volume=quantity(a[4]);
    const ret=(a[3]/b[3]-1)*10000;
    if(a[4]>0&&b[4]>0&&Number.isFinite(ret))out.input.priceReturnBps=ret;
    else out.priceTiming+=' Доходность не рассчитана: нужен положительный объём обоих M5.';
  }
  const idx=(x,n,def)=>Number.isInteger(x)?Math.max(0,Math.min(n,x)):def;
  function projectIndexed(ticker,slots,rows,chart,opts){
    const points=[],a=idx(opts.from,rows.length,0),z=idx(opts.until,rows.length,rows.length), fam=family(ticker);
    const now=timeCut(opts.now===undefined?Date.now():opts.now), replay=!!opts.replay;
    const bound=typeof opts.replay==='object'&&opts.replay!==null&&Object.hasOwn(opts.replay,'cutoff');
    const edge=bound?timeCut(opts.replay.cutoff):null;
    for(let i=a;i<z;i++){
      const r=rows[i],t=stamp(r),ms=closeMs(t),ns=ms===null?null:BigInt(ms)*N;
      const input={family:fam,signalDate:ms===null?null:t.slice(0,10),current:null,previous:null,priorPrevious:null,priceReturnBps:null,volume:null,observedPair:false,exactPair:false,exactTriple:false};
      const out={t:t??null,input,timing:'',source:null,sourceId:null,publishedAt:null,asOfClose:false,pricePublishedAt:null,priceAsOfClose:false,priceTiming:'Нет проверенной цены M5.',reason:''};points.push(out);
      if((opts.frame??5)!==5){out.reason='Для исследования нужен график 5М.';continue;}
      if(!fam||opts.feed&&opts.feed.ticker!==ticker||!hasTicker(r,ticker)){out.reason='Источник не подтвердил выбранный контракт.';continue;}
      if(ms===null||chart.times.get(t)!==1){out.reason='Время ценового бара не является однозначным закрытием M5.';continue;}
      if(now===null||ns>now||bound&&(edge===null||ns>edge)){out.reason='Закрытие M5 ещё не достигнуто.';continue;}
      const cut=replay?ns:now, cur=pick(slots,ms,cut,replay);
      if(!cur){out.reason=replay?'Нет однозначного снимка FUTOI, опубликованного к закрытию этого M5.':'Нет однозначного опубликованного снимка FUTOI точно на закрытии M5.';continue;}
      input.current=cur.v.slice();out.source=labels[cur.id];out.sourceId=cur.id;out.publishedAt=cur.publishedAt;out.family=fam;out.secid=ticker;out.tradeSessionDate=cur.tradingDay;out.session=cur.session;out.seq=cur.seq;
      out.asOfClose=!cur.archive&&cur.pub<=ns;
      out.timing=cur.archive?'Ретроспектива: время публикации и сессия FUTOI не подтверждены.':out.asOfClose?'FUTOI опубликован к закрытию M5.':'Ретроспектива: FUTOI опубликован позже закрытия M5.';
      if(cur.archive){
        const prev=pick(slots,ms-M5,cut,replay);
        if(prev?.archive&&prev.tradeDate===cur.tradeDate){
          input.observedPair=true;input.previous=prev.v.slice();out.previousPublishedAt=prev.publishedAt;
          out.reason=safeBalance(cur.v)&&safeBalance(prev.v)?'Два соседних архивных среза: только описательные ΔG и изменение среднего размера; без событий и обученных оценок.':'Наблюдаемые срезы есть, но суммы длинных и коротких позиций не сбалансированы. Изменения не рассчитаны.';
        }else out.reason='Архив без проверенной соседней отметки: только описательные уровни.';
        if(opts.positionsOnly===true&&prev?.archive&&prev.tradeDate===cur.tradeDate&&(balanceDiff(cur.v)!==0||balanceDiff(prev.v)!==0)){
          out.balanceIssue={before:balanceDiff(prev.v),current:balanceDiff(cur.v)};
          out.reason='Архивные срезы не сбалансированы. Диагностика без проверенной публикации и сессии недоступна.';
        }
        continue;
      }
      const prev=pick(slots,ms-M5,cut,replay), positionsOnly=opts.positionsOnly===true, eligible=p=>positionsOnly?p?.positionEligible:p?.eligible;
      if(positionsOnly&&(balanceDiff(cur.v)!==0||prev&&balanceDiff(prev.v)!==0)){
        const before=prev?balanceDiff(prev.v):null,current=balanceDiff(cur.v);out.balanceIssue={before,current};
        out.reason='Нарушен баланс FUTOI (Σлонг − Σшорт): '+(before??'—')+' → '+(current??'—')+'.';
        if(opts.positionsDiagnostic===true&&!replay&&before!==null&&current!==null&&rawSequence(cur,prev)){
          input.diagnosticPair=true;input.previous=prev.v.slice();out.previousPublishedAt=prev.publishedAt;
          out.timing='Сырые опубликованные изменения, несбалансированные срезы; только диагностика.';
        }
        continue;
      }
      if(positionsOnly&&!day(cur.tradingDay)){
        if(!replay&&sequence(cur,prev,true)){
          input.observedPair=true;input.previous=prev.v.slice();out.previousPublishedAt=prev.publishedAt;
          out.timing='Ретроспектива: дата торговой сессии не подтверждена.';
          out.reason='Совпали ID сессии и соседние SEQNUM; календарная дата не заменяет торговую.';
        }else out.reason='Нет подтверждённой торговой даты для пары FUTOI.';
        continue;
      }
      if(!replay&&sequence(cur,prev,positionsOnly)&&(!eligible(cur)||!eligible(prev))){
        input.observedPair=true;input.previous=prev.v.slice();out.previousPublishedAt=prev.publishedAt;
        out.timing='Ретроспектива: FUTOI опубликован вне пятиминутного окна исследования.';
        out.reason='Соседние срезы известны ретроспективно: только описательные изменения, без событий и обученных оценок.';
        out.asOfClose=false;continue;
      }
      if(!eligible(cur)){out.reason='Только уровни: не подтверждены полнота, баланс, торговая дата или публикация до следующего M5.';continue;}
      if(!adjacent(cur,prev,positionsOnly)){out.reason='Нет точной соседней пары M5 одного источника, торговой даты и сессии с SEQNUM +1.';continue;}
      input.previous=prev.v.slice();input.exactPair=true;out.previousPublishedAt=prev.publishedAt;
      const lag=pick(slots,ms-2*M5,cut,replay);
      if(adjacent(prev,lag,positionsOnly)){input.priorPrevious=lag.v.slice();input.exactTriple=true;}
      out.reason=input.exactTriple?'Три последовательных проверенных снимка M5.':'Два последовательных проверенных снимка M5; тройка не подтверждена.';
      priceFor(out,rows,i,opts,chart,cur,cut,replay);
    }
    return points;
  }
  function build(ticker,observations,rows,opts={}){
    if(!Array.isArray(rows))return [];
    const chart=chartIndex(rows,opts.raw??rows,ticker,opts.feed?.kind);
    return projectIndexed(ticker,observed(ticker,observations),rows,chart,opts);
  }
  let cache=null;
  function invalidate(){cache=null;}
  function project(ticker,rows,from,until,opts={}){
    if(!Array.isArray(rows))return [];
    const hub=globalThis.siLocalFeed,state=hub?.getState?.(),requested=opts.feed;
    const valid=state?.ticker===ticker&&['archive','moex','local'].includes(state.kind)&&(!requested||requested.kind===state.kind&&requested.ticker===ticker);
    const feed=valid?{ticker,kind:state.kind}:{ticker:null,kind:null};
    const rawRows=opts.raw??(typeof raw!=='undefined'&&Array.isArray(raw)?raw:rows);
    if(!cache||cache.ticker!==ticker||cache.rows!==rows||cache.kind!==feed.kind||cache.rawRows!==rawRows){
      const observations=[];
      if(valid){
        const layer=globalThis.siFutoiLayer;
        for(const r of hub?.futoiContextInput?.(ticker)||[])observations.push(r);
        if(feed.kind==='archive'&&family(ticker)==='Si'){globalThis.siGtcFutoiArchiveV13?.prepare();for(const r of globalThis.siGtcFutoiArchiveV13?.observations?.()||[])observations.push(r);}
        for(const r of layer?.historyObservations?.(ticker)||[])observations.push({...r,sourceId:'cache'});
        for(const r of layer?.observations?.(ticker)||[])observations.push({...r,sourceId:'layer'});
      }
      cache={ticker,rows,kind:feed.kind,rawRows,slots:observed(ticker,observations),chart:chartIndex(rows,rawRows,ticker,feed.kind)};
    }
    return projectIndexed(ticker,cache.slots,rows,cache.chart,{...opts,feed,from,until});
  }
  if(typeof window!=='undefined'){for(const name of ['si-feed-changed','si-v11-futoi-changed','pagehide'])window.addEventListener(name,invalidate);}
  // v22: as-of the VIEWER's cutoff, not necessarily as-of the candle close.
  // Never infer a trade-session date from a civil date or a family from a price.
  function familyWindow(ticker,observations,close,session,asOf){
    const fam=family(ticker), missing=reason=>({available:false,family:fam,reason,attribution:false});
    const ms=closeMs(close),cut=timeCut(asOf);
    if(!fam||!day(session)||ms===null||cut===null||BigInt(ms)*N>cut)return missing('Не подтверждены семейство, сессия или закрытие M5.');
    const slots=observed(ticker,observations),current=pick(slots,ms,cut,true),previous=pick(slots,ms-M5,cut,true);
    if(!current||!previous)return missing('Нет двух однозначных опубликованных снимков ФИЗ/ЮР ровно через 5 минут к выбранному моменту. Архив без SYSTIME не подставляется.');
    if(current.tradingDay!==session||previous.tradingDay!==session)return missing('Дата торговой сессии FUTOI не подтверждена или не совпадает с сессией ленты. TRADEDATE не заменяет её.');
    if(current.tradeDate!==previous.tradeDate||current.id!==previous.id||current.session!==previous.session||current.seq!==previous.seq+1||current.pub<previous.pub)return missing('Граница сессии, источника или разрыв последовательности SEQNUM; сравнение недоступно.');
    if(!safeBalance(current.v)||!safeBalance(previous.v))return missing('Не совпадают итоги лонгов и шортов двух групп.');
    const names=['ФИЗ · лонг','ФИЗ · шорт','ЮР · лонг','ЮР · шорт'],count=(v,i)=>{const n=v[i+4];return nonneg(n)&&n<=v[i]&&((n===0)===(v[i]===0))?n:null;};
    const changes=names.map((name,i)=>{const a=count(previous.v,i),b=count(current.v,i);return {name,previous:previous.v[i],current:current.v[i],delta:current.v[i]-previous.v[i],holdersBefore:a,holdersAfter:b,holderDelta:a===null||b===null?null:b-a};});
    const nets=[0,2].map(i=>({name:i===0?'ФИЗ':'ЮР',previous:previous.v[i]-previous.v[i+1],current:current.v[i]-current.v[i+1],delta:changes[i].delta-changes[i+1].delta}));
    if(nets.some(g=>!Number.isSafeInteger(g.delta)))return missing('Нетто вне точного диапазона.');
    return {available:true,family:fam,attribution:false,source:labels[current.id],sourceId:current.id,previousPublishedAt:previous.publishedAt,publishedAt:current.publishedAt,session,seq:current.seq,timing:current.pub<=BigInt(ms)*N?'К закрытию M5':'Ретроспектива: опубликовано после закрытия M5',changes,nets};
  }
  globalThis.siGtcDataV12=Object.freeze({project,build,capturePriceRows,nativePriceObservation,invalidate,timeCut,familyWindow});
})();
