/* GTC-Si v14 — M01/M02, descriptive analytics on ONE contract. No I/O.
   Feed compute() the exact observations returned by siGtcFlowDataV13.project,
   not chart candles, family OI, a stitched continuous contract or the tape.
   M01: measured difference of two exchange close OI levels, in their original
   units. Attribution to the second close is approximate, not a transaction.
   M02: a coincidence of observable conditions, not proof of a forced exit.
   Null means unmeasured; zero/none are only used for measured results. */
(() => {
  'use strict';
  const M5=300000, N=1000000n, SOURCES=new Set(['tradestats-archive','tradestats-moex']);
  const qty=x=>Number.isSafeInteger(x)&&x>=0, pos=x=>Number.isFinite(x)&&x>0;
  const tickerOK=t=>typeof t==='string'&&(/^(?:Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.test(t)||['USDRUBF','CNYRUBF'].includes(t));
  const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  // V13 treats timestamps without offset as MSK. Never allow an ns-late input
  // by truncating its timestamp to milliseconds.
  function ns(x){
    if(Number.isSafeInteger(x))return BigInt(x)*N;
    const m=typeof x==='string'&&/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/.exec(x);
    if(!m||!day(m[1]))return null;
    const zone=m[6]||'+03:00';
    if(zone!=='Z'&&(+zone.slice(1,3)>14||+zone.slice(4)>59||+zone.slice(1,3)===14&&+zone.slice(4)>0))return null;
    const ms=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+zone);
    return Number.isSafeInteger(ms)?BigInt(ms)*N+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  const gapKnown=v=>v===undefined||v===false||v===true;
  function tickIndex(price,tick){
    if(!pos(price)||!pos(tick))return null;
    const x=price/tick,k=Math.round(x);
    return Number.isSafeInteger(k)&&Math.abs(x-k)<=Math.min(.000001,32*Number.EPSILON*Math.max(1,Math.abs(x)))?k:null;
  }
  function body(r){
    const a=tickIndex(r.o,r.tick),b=tickIndex(r.c,r.tick);
    if(a===null||b===null||!pos(r.h)||!pos(r.l)||r.h<Math.max(r.o,r.c)||r.l>Math.min(r.o,r.c)||!pos(r.v))return null;
    return b-a;
  }
  function quantile(a,p){                         // Hyndman–Fan type 7
    if(!a.length)return null;
    const b=a.slice().sort((x,y)=>x-y),k=(b.length-1)*p,i=Math.floor(k);
    return b[i]+(k-i)*(b[Math.ceil(k)]-b[i]);
  }
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  function z(value,a){
    if(!Number.isFinite(value)||a.length<2||a.every(x=>x===a[0]))return null;
    const m=mean(a),sd=Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1)),v=(value-m)/sd;
    return sd>0&&Number.isFinite(v)?v:null;
  }
  function decide(d,z,rv,body,threshold,delta){
    if(![d,z,rv,body,threshold,delta].every(Number.isFinite))return null;
    if(d>=0||z> -2||rv<3||body===0||Math.abs(body)<threshold)return 'none';
    return body<0&&delta<0?'long_pressure':body>0&&delta>0?'short_pressure':'none';
  }
  const family=t=>['CNYRUBF','USDRUBF'].includes(t)?t:/^(Si|CR|RI)/.exec(t)?.[1];
  function indexFutoi(a){
    const m=new Map();for(const x of Array.isArray(a)?a:[])if(typeof x?.t==='string'){
      const v=m.get(x.t)||[];v.push(x);m.set(x.t,v);
    }return m;
  }
  function familyContext(records,f,pub){
    if(!f.sessionVerified||!records||pub===null)return null;
    const visible=records.filter(x=>{const p=ns(x.publishedAt);return p!==null&&p<=pub;});
    if(visible.length!==1)return null;
    const x=visible[0],input=x.input,p=ns(x.publishedAt),close=ns(f.t);
    if(x.secid!==f.ticker||x.family!==family(f.ticker)||input?.family!==x.family||x.session!==f.session||
      x.tradeSessionDate!==f.sessionDate||!qty(x.seq)||input.exactPair!==true||p<close||p>=close+BigInt(M5)*N||
      !['research','cache','moex','layer'].includes(x.sourceId))return null;
    const a=input.previous,b=input.current;
    const balanced=v=>Array.isArray(v)&&v.length===8&&v.every(qty)&&qty(v[0]+v[2])&&v[0]+v[2]===v[1]+v[3]
      &&v.slice(4).every((n,i)=>n<=v[i]&&(n===0)===(v[i]===0));
    if(!balanced(a)||!balanced(b))return null;
    return {family:x.family,scope:'family_m5_only',t:f.t,publishedAt:x.publishedAt,sourceId:x.sourceId,
      // order: FIZ long, FIZ short, YUR long, YUR short.
      positionChanges:b.slice(0,4).map((v,i)=>v-a[i]),holderChanges:b.slice(4).map((v,i)=>v-a[i+4])};
  }
  function empty(r){
    return {t:r?.t??null,ticker:r?.ticker??null,sourceId:r?.sourceId??null,sessionDate:r?.sessionDate??null,session:r?.session??null,
      oi:null,previousOi:null,deltaOi:null,reduction:null,oiKind:'missing',unit:'source_oi',
      intervalStart:null,intervalEnd:null,price:null,priceAttribution:null,publishedAt:null,retrospective:null,timely:false,
      sessionVerified:false,flowStatus:'missing',candidate:null,reason:'Нет подтверждённых наблюдений TradeStats.',
      zOi:null,rvol:null,bodyTicks:null,bodyQ90:null,zOiN:0,rvolN:0,bodyN:0,flowDelta:null,
      futoiContext:null,rolling:null,coverage:{oiPair:false,flowComplete:false,thresholdsReady:false,observedDays:0}};
  }
  const allowed=r=>r&&SOURCES.has(r.sourceId)&&r.oiBasis==='exchange-reported'&&(r.isRoll===false||r.isRoll===undefined)&&(r.is_roll===false||r.is_roll===undefined)&&
    gapKnown(r.gapBefore)&&gapKnown(r.gap_before)&&(!Object.hasOwn(r,'secid')||r.secid===r.ticker);
  const sameSeries=(a,b)=>a&&b&&a.ticker===b.ticker&&a.tradeDate===b.tradeDate&&a.sourceId===b.sourceId&&
    (a.session??null)===(b.session??null)&&(a.sessionDate??null)===(b.sessionDate??null);
  function compute(rows,opts={}){
    const ticker=opts?.ticker,api=globalThis.siGtcFlowV13;
    if(!tickerOK(ticker)||!Array.isArray(rows)||!api?.compute)return [];
    const originals=rows.filter(r=>r?.ticker===ticker);
    const input=originals.map(r=>!allowed(r)?{...r,isRoll:true}:r.gap_before===true&&!r.gapBefore?{...r,gapBefore:true}:r);
    const flows=api.compute(input,Object.hasOwn(opts,'asOf')?{asOf:opts.asOf}:{});
    const byFamily=indexFutoi(opts.futoiRows),seasons=new Map();
    let prev=null,rolling=[],latestMs=-Infinity,lastBar=null;
    return flows.map((f,i)=>{
      const r=input[i],out=empty(r),close=ns(r.t),pub=ns(r.publishedAt);
      if(close===null){prev=null;rolling=[];return out;}
      const ms=Number(close/N);
      // The normalized adapter has unique times. For defensive direct callers
      // ignore a duplicate in the output, and invalidate its historical body
      // as soon as a conflicting published revision can actually be known.
      if(ms<=latestMs){
        if(ms===latestMs&&lastBar&&pub!==null&&pub>=close&&
          [ 'o','c','h','l','tick','v','oi','b','s','session','sessionDate','sourceId','gapBefore','publishedAt' ].some(k=>(r[k]??null)!==(lastBar.row[k]??null))){
          if(lastBar.conflict===null||lastBar.conflict>pub)lastBar.conflict=pub;
        }
        return out;
      }
      latestMs=ms;lastBar=null;
      if(f.publicationProven!==true||pub===null||!allowed(r)){prev=null;rolling=[];return out;}
      out.publishedAt=r.publishedAt;out.sessionVerified=f.sessionVerified;out.flowStatus=f.flowStatus;out.timely=f.timely;
      out.retrospective=r.sourceId==='tradestats-archive'||pub>close||!f.sessionVerified;
      out.oi=qty(r.oi)?r.oi:null;
      const pair=prev&&sameSeries(prev.row,r)&&ms-prev.ms===M5&&r.gapBefore!==true&&prev.pub<=pub&&
        (prev.conflict===null||prev.conflict>pub)&&qty(prev.row.oi)&&qty(out.oi)&&Number.isSafeInteger(f.deltaOi)&&
        f.deltaOi===out.oi-prev.row.oi;
      if(pair){
        out.previousOi=prev.row.oi;out.deltaOi=f.deltaOi;out.reduction=Math.max(0,-f.deltaOi);
        out.intervalStart=prev.row.t;out.intervalEnd=r.t;out.oiKind='interval_estimate';
        out.price=pos(r.c)?r.c:null;out.priceAttribution=out.price===null?null:'second_observation_only';
        out.coverage.oiPair=true;
      }
      if(!pair)rolling=[];
      out.coverage.flowComplete=f.coverageComplete===true;
      out.flowDelta=out.coverage.flowComplete?f.delta:null;
      out.zOi=Number.isFinite(f.zOi)&&pair?f.zOi:null;out.rvol=Number.isFinite(f.rvol)?f.rvol:null;
      out.rvolN=f.rvolN;out.zOiN=f.zOiN;
      const q=body(r),signed=Number.isFinite(q)?q:null;
      out.bodyTicks=signed===null?null:Math.abs(signed);
      const sd=r.sessionDate??r.tradeDate,baseKey=JSON.stringify([r.sourceId,r.sessionDate!=null]);
      let days=seasons.get(baseKey);if(!days){days=new Map();seasons.set(baseKey,days);}
      // Count days with missing slot as days, not as permission to look back further.
      const all=[...days.keys()].filter(d=>d<sd).sort().slice(-20),slot=JSON.stringify([r.session??null,r.t.slice(-5)]);
      const past=[];
      for(const d of all){
        const p=days.get(d).get(slot);
        if(p&&p.pub<=pub&&(p.conflict===null||p.conflict>pub)&&p.row.tick===r.tick&&p.body!==null)past.push(p.body);
      }
      out.bodyN=past.length;out.coverage.observedDays=all.length;
      out.bodyQ90=past.length>=12?quantile(past,.90):null;
      out.candidate=decide(out.deltaOi,out.zOi,out.rvol,signed,out.bodyQ90,out.flowDelta);
      out.coverage.thresholdsReady=out.candidate!==null;
      out.reason=out.candidate===null?(!pair?'Нет двух сопоставимых соседних наблюдений ОИ.':'Недостаточно данных потока или сезонной базы (не менее 12 из 20 предыдущих дней).'):
        !f.sessionVerified?'Описательная проверка по времени M5: официальная сессия не подтверждена.':
        !f.timely?'Ретроспектива: публикация после следующего M5.':'Проверка условий по опубликованному M5; причина закрытия неизвестна.';
      out.futoiContext=familyContext(byFamily.get(r.t),f,pub);
      // A separate optional diagnostic. Never use its value to fill a missing
      // seasonal M02. All 48 prior adjacent, observed returns must be available.
      const rec={row:r,pub,ms,body:out.bodyTicks,conflict:null,ret:pair?f.oiReturn:null};
      if(opts.rolling===true){
        const n=rolling.length,available=n===48&&rolling.every(p=>p.pub<=pub&&(p.conflict===null||p.conflict>pub)&&p.row.tick===r.tick&&
          qty(p.row.v)&&Number.isFinite(p.ret)&&p.body!==null);
        const rvBase=available?mean(rolling.map(p=>p.row.v)):null,rv=pos(rvBase)&&qty(r.v)?r.v/rvBase:null;
        const rz=available?z(rec.ret,rolling.map(p=>p.ret)):null,qt=available?quantile(rolling.map(p=>p.body),.9):null;
        out.rolling={basis:'prior_48_bars_diagnostic',n,zOi:rz,rvol:rv,bodyQ90:qt,candidate:decide(out.deltaOi,rz,rv,signed,qt,out.flowDelta)};
        if(rec.ret!==null&&rec.body!==null&&qty(r.v))rolling.push(rec);else rolling=[];
        if(rolling.length>48)rolling.shift();
      }
      if(!days.has(sd))days.set(sd,new Map());
      const slots=days.get(sd);slots.set(slot,slots.has(slot)?null:rec);
      if(days.size>21){const oldest=[...days.keys()].sort()[0];days.delete(oldest);}
      prev=lastBar=rec;return out;
    });
  }
  // Optional tick path, deliberately separate from M5. Use the actual, single-
  // source export of the selected fragment. No day/time or replay padding.
  // ISS supplies OPENPOSITION, not an explicit transaction delta, so even a
  // populated oi_delta on the hub's normalized ISS records is not a print.
  const recno=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
  const knownID=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x)||qty(x);
  const issLabel=s=>/^Диск · MOEX ISS Promo · \d{4}-\d\d-\d\d$/.test(s)||['ISS Promo · опрос','ISS Promo · снимок','MOEX ISS · задержка 15 мин'].includes(s);
  function ticks(snapshot,opts={}){
    const ticker=opts.ticker;
    const records=Array.isArray(snapshot)?snapshot:snapshot?.records;
    const label=Array.isArray(snapshot)?opts.sourceId:snapshot?.label;
    if(!tickerOK(ticker)||!Array.isArray(records)||records.length>150000||!Array.isArray(snapshot)&&snapshot?.ticker!==ticker||
      typeof label!=='string'||/demo|демо|синтети|synthetic|FINAM\s*[_+]\s*(?:MOEX\s*)?ISS|ISS\s*[_+]\s*FINAM/i.test(label)||snapshot?.demo===true)return [];
    const iss=issLabel(label),csv=/^CSV\b/i.test(label);
    if(!iss&&!csv)return [];
    const capSet=Object.hasOwn(opts,'asOf'),cap=capSet?ns(opts.asOf):null;
    const startSet=Object.hasOwn(opts,'from'),start=startSet?ns(opts.from):null,endSet=Object.hasOwn(opts,'to'),end=endSet?ns(opts.to):null;
    if(capSet&&cap===null||startSet&&start===null||endSet&&end===null)return [];
    const result=[],seen=new Set();let prev=null,lastNs=null;
    for(const r of records){
      const t=typeof r?.tradetime==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.,]\d{1,9})?$/.test(r.tradetime)?r.tradedate+' '+r.tradetime:null,at=ns(t);
      if(!r||r.secid!==ticker||at===null||startSet&&at<start||endSet&&at>end){prev=null;continue;}
      // For replay/as-of the trade timestamp is not proof of publication; never
      // turn a retrospective tape into a reconstruction of when it was visible.
      const published=r.systime??r.publishedAt,atPub=ns(published);
      if(capSet&&(atPub===null||atPub<at||atPub>cap||at>cap)){prev=null;continue;}
      const source=r.source??(csv?'CSV':null), sess=r.trade_session_date??null;
      const out={ticker,t,price:pos(r.price)?r.price:null,sourceId:source,unit:'source_oi',
        oiKind:'missing',deltaOi:null,reduction:null,intervalStart:null,intervalEnd:null,priceAttribution:null,
        sessionVerified:day(sess),sessionDate:sess,retrospective:true,publishedAt:atPub===null?null:published,candidate:null};
      result.push(out);
      const id=r.recno??r.tradeno??r.trade_id, key=JSON.stringify([source,sess,r.tradedate,String(id)]);
      if(!pos(r.price)||!qty(r.quantity)||r.quantity===0||!knownID(id)||!gapKnown(r.gap_before)||
        lastNs!==null&&at<lastNs||seen.has(key)||typeof source!=='string'||/demo|демо|synthetic|синтети|[+]|FINAM_ISS/i.test(source)){
        prev=null;continue;
      }
      seen.add(key);lastNs=at;
      let d=null;
      if(csv&&r.oi_delta_kind==='explicit'&&r.oi_delta_estimated!==true&&r.oi_delta_estimated!==1&&
        (r.oi_delta_estimated===false||r.oi_delta_estimated==null)&&!r.gap_before&&Number.isSafeInteger(r.oi_delta)){
        // Provenance is the explicit field in the source file, NOT an
        // independent exchange certification of user-supplied CSV contents.
        d=r.oi_delta;out.oiKind='source_explicit_tick';out.intervalStart=t;out.intervalEnd=t;out.priceAttribution='source_print';
      }
      const valid=iss&&source==='MOEX ISS'&&r.board==='RFUD'&&r.offmarketdeal===0&&day(sess)&&qty(r.openposition)&&recno(r.recno);
      const series=JSON.stringify([source,sess,r.tradedate,r.provider_access??null,r.capture_mode??null,r.sess_id??null]);
      if(valid&&prev&&prev.series===series&&!r.gap_before){
        if(BigInt(r.recno)<=BigInt(prev.recno)){prev=null;continue;}
        d=r.openposition-prev.oi;out.oiKind='interval_estimate';out.intervalStart=prev.t;out.intervalEnd=t;
        out.priceAttribution='second_observation_only';
      }
      if(Number.isSafeInteger(d)){out.deltaOi=d;out.reduction=Math.max(0,-d);}
      prev=valid?{series,oi:r.openposition,t,recno:r.recno}:null;
    }
    return result;
  }
  // Convenience for a consumer owning chart rows; the archive should have
  // completed prepare(ticker). Pass asOf to both normalization and calculation.
  function project(ticker,chartRows,options={}){
    const opts={...options,ticker},feed=globalThis.siGtcFlowDataV13;
    if(!feed?.project)return [];
    if(Object.hasOwn(opts,'asOf'))opts.now=opts.asOf;
    return compute(feed.project(ticker,chartRows,opts),opts);
  }
  globalThis.siMarginUnwindV14=Object.freeze({version:'14.1',compute,project,ticks});
})();
