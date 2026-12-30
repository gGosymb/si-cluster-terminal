/* Local single-ticker, single-source scan of executed ticks only. Moscow civil time.
   No candle -> tick reconstruction, imputation, participant attribution or network I/O. */
(() => {
  'use strict';
 if(!globalThis.siOiKindV20&&typeof require==='function')require('./upgrade-cluster.js');

  const CODES=new Set(['SiH7','CRH7','CNYRUBF','USDRUBF']), MAX=150000;
  const DAYS=/^\d{4}-\d\d-\d\d$/, HM=/^(?:[01]\d|2[0-3]):[0-5]\d$/, HMS=/^((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:[.,](\d{1,9}))?$/;
  const cmp=(a,b)=>a<b?-1:a>b?1:0, none=x=>x==null||x==='', fail=s=>{throw Error(s)};
  const dayOk=s=>typeof s==='string'&&DAYS.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  function canonicalCutoff(value) {
    if(none(value))return null;
    const s=typeof value==='string'?value.trim().replace('T',' '):'';
    const d=s.slice(0,10),t=s.slice(11),m=HMS.exec(HM.test(t)?t+':00':t);
    if(!dayOk(d)||s[10]!==' '||!m)fail('Неверная граница повтора: нужны дата и местное время МСК.');
    return d+' '+m[1]+'.'+(m[2]||'').padEnd(9,'0');
  }
  function num(v,key,def=0,min=0,max=Number.MAX_SAFE_INTEGER) {
    if(none(v))return def;
    if(typeof v!=='number' && !(typeof v==='string'&&v.trim()&&/^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?$/.test(v.trim())))fail('Неверный фильтр: '+key+'.');
    const n=Number(v); if(!Number.isFinite(n)||n<min||n>max)fail('Неверный фильтр: '+key+'.');return n;
  }
  function optDate(v){if(none(v))return '';if(!dayOk(v))fail('Неверная дата фильтра.');return v}
  function optTime(v,def){if(none(v))return def;if(!HM.test(v))fail('Неверное время фильтра.');return v}
  function choice(v,allowed,def){if(none(v))return def;if(!allowed.includes(v))fail('Неизвестный режим фильтра или сортировки.');return v}
  function dateNext(d){const n=new Date(Date.parse(d)+86400000).toISOString().slice(0,10);if(!dayOk(n))fail('Дата вне диапазона.');return n;}
  function closeTime(d,hm) {
    const m=Math.floor((+hm.slice(0,2)*60 + +hm.slice(3,5))/5)*5+5;
    return m===1440?dateNext(d)+' 00:00':d+' '+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  }
  // Decimal-string -> integer/exponent, not floating p/step. E.g. 10.15/0.05
  // is a low edge of 10.15, never the previous bin. Cache by actual price.
  function decimal(x){
    const [digits,exp='0']=String(x).toLowerCase().split('e'),[whole,frac='']=digits.split('.');
    return {n:BigInt(whole+frac),e:Number(exp)-frac.length};
  }
  function binner(step){
    if(!step)return null;
    const w=decimal(step),cache=new Map();
    return p=>{
      let b=cache.get(p);if(b)return b;
      const a=decimal(p),e=a.e-w.e,idx=e>=0?(a.n*10n**BigInt(e))/w.n:a.n/(w.n*10n**BigInt(-e));
      const cv=i=>Number(String(i*w.n)+'e'+w.e);
      b=[cv(idx),cv(idx+1n)];
      if(!Number.isFinite(b[1])||!(b[1]>b[0])||p<b[0]||p>=b[1])fail('Выбранная ширина ценового интервала теряет точность.');
      cache.set(p,b);return b;
    };
  }
  function sid(x){
    if(none(x))return '';
    if((typeof x!=='string'&&!(Number.isSafeInteger(x)&&x>=0))||!/^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,127}$/.test(String(x)))fail('Неточный или недопустимый идентификатор сделки.');
    return String(x);
  }
  function eqTick(a,b){return ['tradetime','price','quantity','buysell','oi_delta','openposition','board','trade_session_date','offmarketdeal','oi_delta_estimated','oi_delta_kind','gap_before'].every(k=>(a[k]??null)===(b[k]??null))&&sid(a.recno)===sid(b.recno)&&sid(a.tradeno??a.trade_id)===sid(b.tradeno??b.trade_id)}
  const estimateSource=s=>/^Диск · MOEX ISS Promo · \d{4}-\d\d-\d\d$/.test(s)||['ISS Promo · опрос','ISS Promo · снимок','MOEX ISS · задержка 15 мин'].includes(s);
  function eligiblePairMember(r){
    return r.source==='MOEX ISS' && r.board==='RFUD' && r.offmarketdeal===0 && typeof r.recno==='string' && /^[1-9]\d{0,18}$/.test(r.recno)
      && dayOk(r.trade_session_date) && Number.isSafeInteger(r.openposition) && r.openposition>=0;
  }
  const increasing=(a,b)=>a.length===b.length?a<b:a.length<b.length;
  const mixed=s=>/FINAM\s*[_+]\s*(?:MOEX\s*)?ISS|ISS\s*[_+]\s*FINAM/i.test(s);
  function scan(snapshot, o={}) {
    if(!snapshot||!Array.isArray(snapshot.records))fail('Для поиска нужна загруженная тиковая лента.');
    const {ticker,records}=snapshot,source=snapshot.label;
    if(!CODES.has(ticker)||!CODES.has(o.ticker)||ticker!==o.ticker)fail('Выбранный контракт и тикер ленты не совпадают.');
    if(records.length>MAX)fail('Ограничение: 150 000 сделок в одном фрагменте.');
    if(typeof source!=='string'||!source.trim())fail('Источник загруженного фрагмента не указан.');
    if(/ДЕМО|DEMO|SYNTHETIC|СИНТЕТИЧ/i.test(source)||snapshot.demo===true)fail('Поиск принимает рыночную ленту, не демонстрационные сделки.');
    if(mixed(source))fail('Нужен один источник: совмещённую ленту сканировать нельзя.');
    const csv=/CSV/i.test(source),pc=/ProfitChart/i.test(source);
    const dateFrom=optDate(o.dateFrom),dateTo=optDate(o.dateTo),session=optDate(o.sessionDate);
    const timeFrom=optTime(o.timeFrom,'00:00'),timeTo=optTime(o.timeTo,'23:59'),cut=canonicalCutoff(o.cutoff);
    const p0=num(o.priceFrom,'цена от',-Infinity),p1=num(o.priceTo,'цена по',Infinity);
    if((dateFrom&&dateTo&&dateTo<dateFrom)||timeTo<timeFrom||p1<p0)fail('Конец диапазона раньше начала.');
    const mode=choice(o.oiMode,['observed','between'],'observed'),useEst=mode==='between',allowPartialEstimate=useEst&&o.allowPartialEstimate===true;
    if(useEst&&!estimateSource(source))fail('Для оценки между наблюдениями нужна исходная одиночная лента ISS с проверяемыми данными RFUD; импорт и совмещённые снимки не подходят.');
    const bin=binner(num(o.priceStep,'ширина цены')),limit=num(o.limit,'лимит',100,1,1000);
    if(!Number.isInteger(limit))fail('Лимит должен быть целым.');
    const vol=num(o.minVolume,'объём'),delta=num(o.minAbsDelta,'|Δ|'),oi=num(o.minAbsOi,'|ΔОИ|'),imb=num(o.minImbalancePct,'дисбаланс',0,0,100),cov=num(o.minOiCoveragePct,'покрытие ΔОИ',0,0,100);
    const direction=(v)=>choice(v,['any','up','down'],'any'),dv=direction(o.deltaDirection),od=direction(o.oiDirection),sort=choice(o.sort,['volume','absDelta','absOi','imbalance','time','price'],'volume');
    for(const fn of ['acceptRow','compareRows'])if(o[fn]!=null&&typeof o[fn]!=='function')fail('Неверная настройка поиска: '+fn+'.');
    const days=new Set(),closes=new Map(),groups=new Map(),seen=new Map();
    let declaredSource=null,eligibleTicks=0,duplicates=0,prev=null,prevStamp='';
    for(let i=0;i<records.length;i++){
      const r=records[i],day=r?.tradedate;
      if(!days.has(day)){if(!dayOk(day))fail('Некорректная дата сделки в ленте.');days.add(day);}
      if(dateFrom&&day<dateFrom||dateTo&&day>dateTo||cut&&day>cut.slice(0,10)){prev=null;continue;}
      const mt=HMS.exec(r.tradetime),hm=mt?.[1].slice(0,5);
      if(!mt)fail('Некорректное время сделки в ленте.');
      if(hm<timeFrom||hm>timeTo||session&&session!==r.trade_session_date){prev=null;continue;}
      const stamp=(useEst||cut)?day+' '+mt[1]+'.'+(mt[2]||'').padEnd(9,'0'):null;
      if(cut && stamp>cut){prev=null;continue;}
      if(r.secid!==ticker)fail('В ленте отсутствует точный контракт или присутствует другой тикер.');
      const rawSource=String(r.source??'').trim().toUpperCase();
      if(declaredSource!==null&&declaredSource!==rawSource||mixed(rawSource))fail('Нужна лента одного источника. Разные источники не складываются.');
      if(/DEMO|ДЕМО|SYNTHETIC|СИНТЕТИЧ/i.test(rawSource))fail('Поиск принимает рыночную ленту, не демонстрационные сделки.');
      declaredSource=rawSource;
      const p=r.price,q=r.quantity;
      if(!Number.isFinite(p)||p<=0||!Number.isSafeInteger(q)||q<=0)fail('В ленте неверная цена или количество контрактов.');
      const rec=sid(r.recno),trade=sid(r.tradeno??r.trade_id);
      // A repeated exchange RECNO is a duplicate only if its payload agrees.
      // No ID -> retain even visually identical prints; a clock is not an ID.
      if(rec||trade){
        const stem=day+'|'+(r.trade_session_date||'')+'|',id1=rec&&stem+'R'+rec,id2=trade&&stem+'T'+trade;
        const prior=(id1?seen.get(id1):undefined)??(id2?seen.get(id2):undefined);
        if(prior!==undefined){
          if(!eqTick(records[prior],r))fail('Один идентификатор сделки соответствует разным данным.');
          duplicates++;continue;
        }
        if(id1)seen.set(id1,i);if(id2)seen.set(id2,i);
      }
      if(p<p0||p>p1){prev=null;continue;}
      const clockKey=day+' '+hm;
      let close=closes.get(clockKey);if(!close){close=closeTime(day,hm);closes.set(clockKey,close);}
      const range=bin?bin(p):null,price=range?range[0]:p,priceEnd=range?range[1]:p;
      let byPrice=groups.get(close);if(!byPrice){byPrice=new Map();groups.set(close,byPrice);}
      let g=byPrice.get(price);if(!g){g={ticker,source,closeTime:close,price,priceEnd,anchorPrice:p,count:0,volume:0,buy:0,sell:0,unknownVolume:0,sideKnown:0,oiKnown:0,oiSum:0,estimatedOiKnown:0,estSum:0};byPrice.set(price,g);}
      g.count++;eligibleTicks++;g.volume+=q;if(!Number.isSafeInteger(g.volume))fail('Суммарный объём вне безопасного диапазона.');
      g.anchorPrice=Math.min(p,g.anchorPrice);
      if(r.buysell==='B'){g.buy+=q;g.sideKnown++;}else if(r.buysell==='S'){g.sell+=q;g.sideKnown++;}else g.unknownVolume+=q;
      if(useEst){
        let ok=eligiblePairMember(r);
        if(ok && prev && r.tradedate===prev.tradedate && r.trade_session_date===prev.trade_session_date && r.provider_access===prev.provider_access && r.capture_mode===prev.capture_mode){
          if(stamp<prevStamp||!increasing(prev.recno,r.recno))ok=false;
          else if(r.gap_before===false||r.gap_before==null){
            const est=r.openposition-prev.openposition;
            g.estimatedOiKnown++;g.estSum+=est;if(!Number.isSafeInteger(g.estSum))fail('Оценка ΔОИ вне безопасного диапазона.');
          }
        }
        prev=ok?r:null;prevStamp=stamp;
      }
      const d=r.oi_delta;
      // Do not turn snapshots/changes on an assumed continuous file into observed
      // exchange deltas. Older CSV snapshots without explicit-method metadata fail closed.
      if(Number.isSafeInteger(d) && ['explicit','strict_derived'].includes(globalThis.siOiKindV20(r,source))){
        g.oiKnown++;g.oiSum+=d;if(!Number.isSafeInteger(g.oiSum))fail('Суммарная ΔОИ вне безопасного диапазона.');
      }
    }
    const effective=g=>useEst?(allowPartialEstimate?g.knownEstimatedDoi:g.estimatedDoi):g.doi;
    const matchDir=(n,mode)=>mode==='any'||n!==null&&(mode==='up'?n>0:n<0);
    const rows=[];
    for(const levels of groups.values())for(const g of levels.values()){
      g.knownDelta=g.sideKnown?g.buy-g.sell:null;g.delta=g.sideKnown===g.count?g.knownDelta:null;
      g.knownDoi=g.oiKnown?g.oiSum:null;delete g.oiSum;g.doi=g.oiKnown===g.count?g.knownDoi:null;
      g.knownEstimatedDoi=g.estimatedOiKnown?g.estSum:null;delete g.estSum;g.estimatedDoi=g.estimatedOiKnown===g.count?g.knownEstimatedDoi:null;
      const activeOi=effective(g),covered=useEst?g.estimatedOiKnown:g.oiKnown;
      g.imbalancePct=g.delta===null?null:Math.abs(g.delta)/g.volume*100;
      if(g.volume<vol||delta>0&&(g.delta===null||Math.abs(g.delta)<delta)||oi>0&&(activeOi===null||Math.abs(activeOi)<oi)||imb>0&&(g.imbalancePct===null||g.imbalancePct<imb)||covered/g.count*100<cov||!matchDir(g.delta,dv)||!matchDir(activeOi,od))continue;
      if(!o.acceptRow||o.acceptRow(g))rows.push(g);
    }
    const score=r=>sort==='volume'?r.volume:sort==='imbalance'?r.imbalancePct:sort==='absDelta'?(r.delta==null?null:Math.abs(r.delta)):(effective(r)==null?null:Math.abs(effective(r)));
    rows.sort((a,b)=>{
      let k=0;
      if(o.compareRows){k=o.compareRows(a,b);if(!Number.isFinite(k))fail('Неверный результат сортировки.');}
      if(!k&&sort==='price')k=cmp(a.price,b.price);
      else if(!k&&sort==='time')k=cmp(b.closeTime,a.closeTime);
      else if(!k){const s=score(a),t=score(b);k=s===null?(t===null?0:1):t===null?-1:cmp(t,s);}
      return k||cmp(b.closeTime,a.closeTime)||cmp(a.price,b.price);
    });
    const totalMatches=rows.length;if(totalMatches>limit)rows.length=limit;
    return {rows,totalMatches,eligibleTicks,scannedTicks:records.length,duplicates,ticker,source,oiMode:mode,limited:totalMatches>limit};
  }
  globalThis.siClusterSearchMathV11=Object.freeze({scan});
})();

