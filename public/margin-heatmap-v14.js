/*
 * M04. Pure scenario ledger; never a feed of liquidations. One selected P0/t0.
 * A cohort is a conditional allocation to ONE reference-band bucket; prices of
 * the participants' entries and real leverage are not observed. Net additions
 * are not all gross openings. Alternative losses/attrition rules do not add OI.
 *
 * compute(verified V13 FO TradeStats rows OR original V9 MOEX ISS/RFUD ticks,
 * {anchor:{ticker,price,anchorTime},params:M03,bandTicks=0,oiUnit=null,
 *  method='pro-rata'|'unknown-first'|'modelled-first'|'fifo',
 *  weights:[{fraction,weight}],allowM5Proxy:false,allowTickEstimate:false,
 *  asOf?:date/epoch-ms}).
 * V16 alternative: levelMode:'leverage', leverages:[2,3,4,5,6],
 * weights?:[{leverage,weight}]. Without weights share the reference cohort
 * equally among REQUESTED leverage values, not just admissible levels.
 * Explicit weights are absolute, unlisted choices have weight zero. These
 * are always hypothetical shares, not observed trader leverage. For a side,
 * an ineligible or unassigned share stays in unknown. maxLeverage is not a
 * cohort. In this mode modelled/coverage/unknown are NET of excluded shares,
 * and cohortMass is the in-band mass before weighting (when geometry active).
 * The scalar allocated is an addition to that reference band, not to a side;
 * allocatedBySide gives the side allocation after eligibility/weighting.
 * oiUnit={kind:'pairs'|'both-sides',source:'field-specific external convention'}
 * from a verified adapter, or a separately labelled user hypothesis
 * {kind:'assume-pairs'|'assume-both-sides'}. Even raw OI does not prove a basis.
 * No unit => no normalized OI, mass or intensity. Hypotheses are never evidence.
 *
 * One MSK calendar day at a time (the anchor day), same SECID/source/phase.
 * Official exchange date and session phase must match for verified M5 adjacency.
 * Exception: explicit hypothetical units + M5 proxy permits a labelled clock-only
 * series within the same date, exact M5 spacing and unchanged missing metadata.
 * M5 admits only a completely in-band candle of known volume (not close-only).
 * Partial overlap: report bounds only, positive delta remains unknown.
 * If raw MOEX tick oi_delta=null (as in current feeds), no per-print OI is
 * invented. An explicit between-observations estimate is at most the quantity
 * of the in-band second print; its lower bound is zero, coverage is a fragment.
 * SYSTIME is a lower bound for availability, not a contemporaneous receipt.
 * Under asOf a tick lacking such a stamp cannot be used. Market clock and
 * publication (availableAt) are both recorded, not silently equated.
 *
 * Columns contain weighted mass and intensity=mass/normalized I PER SIDE.
 * Sum <= 1 per cohort/side. Rounding-colliding prices coalesce without duplicating
 * weights. Null is not a measured zero. Initial OI is wholly unlocated.
 * Gap/missing OI => reset to unknown. Touch only flags a print at the threshold
 * or range overlap in an M5; it NEVER removes mass. Thresholds based on P0 only.
 * Limits: at most 1M input rows, 32 weights, 8192 FIFO runs; after first 2048
 * ticks emit at most one snapshot/minute (all eligible rows still update ledger).
 * summary.latest is final processed snapshot; emitted columns never look ahead.
 */
(() => {
  'use strict';
  const M5=300000, NS=1000000n, M5NS=BigInt(M5)*NS, MAX_ROWS=1_000_000, MAX_RUNS=8192, DENSE=2048;
  const DEFAULT=[.25,.5,.75,1,2].map(fraction=>({fraction,weight:.2}));
  const DEFAULT_LEVERAGES=Object.freeze([2,3,4,5,6]);
  const METHODS=['pro-rata','modelled-first','unknown-first','fifo'];
  const M5SRC=new Set(['tradestats-moex','tradestats-archive']);
  const quantity=x=>Number.isSafeInteger(x)&&x>=0, pos=x=>Number.isFinite(x)&&x>0;
  const symmetric=x=>({long:x,short:x});
  const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  const reStamp=/^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/;
  function stamp(v){
    if(Number.isSafeInteger(v)&&Math.abs(v)<8e15)return BigInt(v)*NS;
    const m=typeof v==='string'&&v.length<=45&&reStamp.exec(v);if(!m||!day(m[1]))return null;
    const z=m[6]||'+03:00';
    if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||+z.slice(1,3)===14&&+z.slice(4)>0))return null;
    const ms=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+z);
    return Number.isFinite(ms)?BigInt(ms)*NS+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  const mskDay=ns=>new Date(Number(ns/NS)+10800000).toISOString().slice(0,10);
  const rec=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x);
  const cmp=(a,b)=>a.length-b.length||(a>b?1:a<b?-1:0);
  function grid(p,step){
    if(!pos(p))return null;
    const q=p/step,i=Math.round(q);
    return Number.isSafeInteger(i)&&i>0&&Math.abs(q-i)<=Math.min(.000001,12*Number.EPSILON*Math.max(1,q))?i:null;
  }
  function units(x) {
    if(!x||typeof x!=='object')return null;
    const k=x.kind,assumed=['assume-pairs','assume-both-sides'].includes(k);
    if(!assumed&&(!['pairs','both-sides'].includes(k)||typeof x.source!=='string'||!x.source.trim()||x.source.length>1024))return null;
    return {kind:k,basis:assumed?'hypothetical':'documented',factor:k.endsWith('both-sides')?2:1,source:assumed?null:x.source,
      sourceId:x.sourceId??null,ticker:x.ticker??null};
  }
  function levelWeights(w,key='fraction'){
    if(!Array.isArray(w)||!w.length||w.length>32)return null;
    const map=new Map();let total=0;
    for(const p of w){if(!p||!pos(p[key])||!Number.isFinite(p.weight)||p.weight<0||p.weight>1||map.has(p[key]))return null;
      map.set(p[key],p.weight);total+=p.weight;}
    if(total>1+8*Number.EPSILON)return null;
    if(total>1){let last=[...map.keys()].reverse().find(k=>map.get(k)>=total-1);if(last!=null)map.set(last,map.get(last)-(total-1));}
    return map;
  }
  function leverageWeights(choices,explicit){
    if(!Array.isArray(choices)||!choices.length||choices.length>32||
       !choices.every(pos)||new Set(choices).size!==choices.length)return null;
    const w=levelWeights(explicit??choices.map(leverage=>({leverage,weight:1/choices.length})),'leverage');
    if(!w||[...w.keys()].some(k=>!choices.includes(k)))return null;
    return new Map(choices.map(k=>[k,w.get(k)??0]));
  }
  function geometryBuckets(levels,weights,key){
    const map=new Map();
    for(const l of levels){
      const k=l.side+'/'+l.priceText;
      const b=map.get(k)||{side:l.side,price:l.price,choices:[],weight:0};
      b.choices.push(l[key]);b.weight+=weights.get(l[key]);map.set(k,b);
    }
    return [...map.values()];
  }
  function marketRow(r,step) {
    if(M5SRC.has(r.sourceId)&&r.oiBasis==='exchange-reported'){
      if(typeof r.t!=='string'||!/^\d{4}-\d\d-\d\d [0-2]\d:[0-5][05]$/.test(r.t)||r.tradeDate!==r.t.slice(0,10))return null;
      const ns=stamp(r.t),pub=stamp(r.publishedAt);
      if(ns===null||pub===null||pub<ns||r.closeMs!=null&&(stamp(r.closeMs)!==ns)||
         r.sessionDate!=null&&!day(r.sessionDate)||r.session!=null&&!quantity(r.session))return null;
      const [o,h,l,c]=[r.o,r.h,r.l,r.c].map(x=>grid(x,step));
      const valid=[o,h,l,c].every(x=>x!==null)&&h>=Math.max(o,c)&&l<=Math.min(o,c)&&l<=h&&quantity(r.v)&&
        (r.tick==null||r.tick===step)&&r.is_roll!==true;
      return {k:'m5',src:r.sourceId,day:r.tradeDate,session:r.session??null,sessionDate:r.sessionDate??null,
        official:r.sessionDate!=null&&r.session!=null,ns,pub,availableAt:r.publishedAt,t:r.t,raw:r.oi,lo:l,hi:h,close:c,volume:r.v,
        gap:r.gapBefore===true||r.gap_before===true,valid,late:pub>=ns+M5NS,access:null,capture:null};
    }
    if(r.source==='MOEX ISS'&&r.board==='RFUD'&&day(r.trade_session_date)&&day(r.tradedate)&&rec(r.recno)&&rec(r.tradeno)&&
        typeof r.tradetime==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/.test(r.tradetime)){
      const t=r.tradedate+' '+r.tradetime,ns=stamp(t),availableAt=r.publishedAt??r.systime??null,pub=stamp(availableAt);
      if(ns===null||availableAt!==null&&(pub===null||pub<ns))return null;
      const p=grid(r.price,step);
      return {k:'tick',src:'MOEX ISS',day:r.tradedate,session:null,sessionDate:r.trade_session_date,official:true,ns,pub,availableAt,t,
        rec:r.recno,id:r.tradeno,raw:r.openposition,lo:p,hi:p,close:p,volume:r.quantity,exact:r.oiDeltaEvidence==='verified-print'&&Number.isSafeInteger(r.oi_delta)?r.oi_delta:null,
        gap:r.gap_before===true,valid:r.offmarketdeal===0&&p!==null&&quantity(r.quantity)&&r.quantity>0,late:false,
        access:r.provider_access??null,capture:r.capture_mode??null};
    }
    return null;
  }
  const sameSeries=(a,b)=>a.k===b.k&&a.src===b.src&&a.day===b.day&&a.session===b.session&&a.sessionDate===b.sessionDate&&a.access===b.access&&a.capture===b.capture;
  // FIFO in event order, including unlocated additions made AFTER the chosen cohort.
  // Collapsing equal adjacent labels is exact because all modelled entries share P0.
  function ledger(method){
    let m=0,total=null,observed=false,q=[],head=0;
    function put(model,n){
      if(n===0)return;
      if(q.length>head&&q.at(-1).model===model){q.at(-1).n+=n;return;}
      q.push({model,n});
    }
    function reset(I){total=I;m=0;observed=false;q=[];head=0;if(method==='fifo'&&I!==null)put(false,I);}
    function advance(I,d,add){
      if(d>0){
        m+=add;if(method==='fifo'){put(true,add);put(false,d-add);}
        if(add>0)observed=true;
      }else if(d<0){
        const amt=-d;
        if(method==='pro-rata')m=total>0?m*(I/total):0;
        else if(method==='modelled-first')m=Math.max(0,m-amt);
        else if(method==='unknown-first')m=Math.min(m,I);
        else{
          let left=amt;
          while(left>0&&head<q.length){const a=q[head],take=Math.min(left,a.n);a.n-=take;left-=take;if(a.model)m-=take;if(!a.n)head++;}
          if(left!==0){reset(I);return false;}
          if(head>1024&&head*2>q.length){q=q.slice(head);head=0;}
        }
      }
      m=Math.max(0,Math.min(m,I));total=I;
      if(q.length-head>MAX_RUNS){reset(I);return false;}return true;
    }
    return {reset,advance,get modelled(){return total===null?null:m},get tracked(){return observed},get total(){return total}};
  }
  function compute(rows,opts={}) {
    opts=opts&&typeof opts==='object'?opts:{};
    const a=opts.anchor,method=opts.method??'pro-rata',band=opts.bandTicks??0,unit=units(opts.oiUnit),hyp=unit?.basis==='hypothetical';
    const s={rowCount:0,pairedCount:0,attributedRows:0,gapCount:0,clockOnlyCount:0,truncated:false,sampled:false,
      sourceId:null,method,unit:unit?.kind??null,unitBasis:unit?.basis??'unknown',unitSource:unit?.source??null,hypotheticalUnit:hyp,
      bandTicks:band,bandLow:null,bandHigh:null,latest:null,ambiguousIntervals:0,volumeConflicts:0,fifoResets:0,ignoredOtherSeries:0,expiredColumns:0};
    const out={ok:false,reason:null,message:null,mode:'geometry',anchor:null,geometry:[],columns:[],summary:s,warnings:[]};
    const fail=(why,msg)=>Object.assign(out,{reason:why,message:msg,warnings:[msg]});
    if(!Array.isArray(rows))return fail('invalid_rows','Нужен массив наблюдений одного фрагмента.');
    if(!a||stamp(a.anchorTime)===null)return fail('anchor_required','Выберите контракт, цену P₀ и время t₀.');
    if(!METHODS.includes(method)||!quantity(band)||band>1000000)return fail('invalid_settings','Некорректны правило выбытия или ширина полосы.');
    const lev=opts.levelMode==='leverage',key=lev?'leverage':'fraction',plural=lev?'leverages':'fractions';
    if(opts.levelMode!=null&&!['leverage','fraction'].includes(opts.levelMode))return fail('invalid_level_mode','Неизвестный режим уровней.');
    const w=lev?leverageWeights(opts.leverages===undefined?DEFAULT_LEVERAGES:opts.leverages,opts.weights):levelWeights(opts.weights??DEFAULT);
    if(!w)return fail('invalid_weights',lev?'Нужны разные положительные плечи. Веса задаются только для выбранных плеч, неотрицательны и в сумме не превышают 1.':'Нужны разные положительные доли ГО; веса неотрицательны, их сумма не больше 1.');
    if(!globalThis.siMarginMathV14?.compute)return fail('geometry_unavailable','Модуль сценарных уровней не загружен.');
    const request={...a,params:opts.params,[plural]:[...w.keys()]};
    if(lev)request.levelMode='leverage';
    const g=globalThis.siMarginMathV14.compute(request);
    const emptyByEligibility=lev&&g.reason==='no_admissible_levels'&&g.reference&&g.provenance;
    if(!g.ok&&!emptyByEligibility)return fail(g.reason,g.message??'Параметры на t₀ недоступны.');
    // Fail closed on incompatible module versions. Never substitute loss fractions.
    if(lev&&(g.levelMode!=='leverage'||g.levels.some(l=>!w.has(l.leverage)||!['long','short'].includes(l.side))))
      return fail('geometry_unavailable','Модуль сценарных уровней не поддерживает выбранные плечи.');
    const t0=stamp(a.anchorTime),anchorDay=mskDay(t0),cut=opts.asOf==null?null:stamp(opts.asOf),end=g.provenance.validTo!=null?stamp(g.provenance.validTo):null;
    if(opts.asOf!=null&&cut===null)return fail('invalid_asof','Неизвестен момент отсечения данных.');
    if(cut!==null&&t0>cut)return fail('future_anchor','Якорь ещё не наступил на выбранный момент.');
    const ix=grid(g.reference.price,g.tickSize);if(ix===null||!Number.isSafeInteger(ix+band))return fail('invalid_band','Границы полосы не представимы в тиках.');
    const lo=ix-band,hi=ix+band,buckets=geometryBuckets(lev?g.levels.filter(l=>l.alreadyReached!==true):g.levels,w,key).map(b=>({...b,ix:grid(b.price,g.tickSize)}));
    s.bandLow=Math.max(1,lo)*g.tickSize;s.bandHigh=hi*g.tickSize;
    out.ok=true;out.anchor=g.reference;out.geometry=g.levels;out.warnings=[...g.warnings];
    const sideWeights=symmetric(0);
    if(lev){
      for(const b of buckets)sideWeights[b.side]+=b.weight;
      for(const k of ['long','short'])sideWeights[k]=Math.min(1,sideWeights[k]);
      Object.assign(out,{levelMode:'leverage',maxLeverage:g.maxLeverage,omitted:g.omitted});
      Object.assign(s,{weightBasis:'hypothetical',weightRule:opts.weights==null?'equal-requested':'explicit',
        requestedWeights:[...w].map(([leverage,weight])=>({leverage,weight})),sideWeights});
      out.warnings.push((s.weightRule==='equal-requested'?'Равные веса выбранных плеч':'Заданные веса выбранных плеч')+
        ' — гипотеза, не распределение реальных позиций. Недопустимый и нераспределённый вес остаётся неизвестным; порог на P₀ и справочный максимум не получают веса. Уровни не показывают реальные ликвидации.');
    }
    const anyWeight=sideWeights.long>0||sideWeights.short>0;
    if(!unit)out.warnings.push('Единицы ОИ источника не подтверждены: только геометрия, без количества и интенсивности.');
    if(hyp)out.warnings.push('Единицы ОИ заданы гипотетически. Все массы и доли условны, это не подтверждённое количество парных контрактов.');
    if(opts.allowM5Proxy===true)out.warnings.push('≈ M5: привязка изменения ОИ к полосе только для целиком попавшего в неё бара; P₀ — выбранная цена, не установленная цена входа.');
    if(opts.allowTickEstimate===true)out.warnings.push('≈ Разница между наблюдениями, а не доказанное изменение ОИ сделки. Покрытие — фрагмент.');
    out.warnings.push('Цвет — доля сценарной массы в ОИ каждой стороны. Не складывать лонг и шорт. Касание модели не означает закрытие.');
    let prev=null,blocked=false,activeSeries=null,highWater=null,priorMinute=null,lastPrint=null;
    const L=ledger(method),seenTickIds=new Set();
    for(let i=0;i<Math.min(rows.length,MAX_ROWS);i++){
      const r=rows[i];if(!r||typeof r!=='object'||(r.ticker??r.secid)!==a.ticker||r.secid!=null&&r.secid!==a.ticker)continue;
      if(r.tradeDate&&r.tradeDate!==anchorDay||r.tradedate&&r.tradedate!==anchorDay)continue;
      const x=marketRow(r,g.tickSize);
      if(!x){if((activeSeries?.src===r.sourceId||activeSeries?.src===r.source)&&
          (r.ticker===a.ticker||r.secid===a.ticker))blocked=true;continue;}
      if(x.day!==anchorDay||x.ns<t0||cut!==null&&(x.ns>cut||x.pub===null||x.pub>cut))continue;
      if(a.sessionDate!=null&&a.sessionDate!==x.sessionDate||a.session!=null&&a.session!==x.session)continue;
      if(activeSeries&&!sameSeries(x,activeSeries)){s.ignoredOtherSeries++;blocked=true;continue;}
      if(!activeSeries){activeSeries=x;s.sourceId=x.src;}
      // Ignore repeated identical current observations. Conflicts invalidate the
      // NEXT bridge, never rewrite an earlier emitted decision using a later row.
      if(highWater!==null&&x.ns<highWater){blocked=true;continue;}
      if(prev&&x.ns===prev.ns&&(x.k==='m5'||cmp(x.rec,prev.rec)===0)){
        if(x.raw!==prev.raw||x.pub!==prev.pub||x.lo!==prev.lo||x.hi!==prev.hi||x.close!==prev.close||x.volume!==prev.volume||x.valid!==prev.valid||x.gap!==prev.gap||x.id!==prev.id||x.exact!==prev.exact)blocked=true;
        continue;
      }
      if(x.k==='tick'&&lastPrint&&(cmp(x.rec,lastPrint.rec)<=0||x.id===lastPrint.id)){blocked=true;continue;}
      if(x.k==='tick'){if(seenTickIds.has(x.id)){blocked=true;continue;}seenTickIds.add(x.id);lastPrint=x;}
      highWater=x.ns;
      const clockOnly=x.k==='m5'&&!x.official;
      const unitOK=!!unit&&(!unit.sourceId||unit.sourceId===x.src)&&(!unit.ticker||unit.ticker===a.ticker);
      const raw=quantity(x.raw)?x.raw:null,I=unitOK&&raw!==null&&raw%unit.factor===0?raw/unit.factor:null;
      const allowed=x.valid&&!x.late,comparable=!!prev&&!blocked&&!x.gap&&allowed&&prev.valid&&!prev.late&&
        (x.pub===null||prev.pub===null||x.pub>=prev.pub)&&(x.k==='m5'?x.ns-prev.ns===M5NS:cmp(x.rec,prev.rec)>0);
      const pair=comparable&&(!clockOnly||hyp&&opts.allowM5Proxy===true)&&I!==null&&L.total!==null;
      const rawDelta=comparable&&raw!==null&&quantity(prev.raw)?raw-prev.raw:null;
      let d=pair?I-L.total:null,add=null,lower=null,upper=null,evidence,br=!pair,conflict=false;
      const inBand=x.valid&&x.lo>=lo&&x.hi<=hi,overlap=x.valid&&x.hi>=lo&&x.lo<=hi;
      if(!pair){
        L.reset(I);evidence=!allowed?'invalid_observation':I===null?'unit_or_oi_unknown':clockOnly&&!(hyp&&opts.allowM5Proxy===true)?'session_unverified':'initial_unknown';
      }else{
        // A complete reported M5 cannot gain/lose more pairs than its volume.
        // On inconsistency, never attribute a conveniently clamped number.
        conflict=x.k==='m5'&&Math.abs(d)>x.volume;
        if(x.k==='tick'&&x.exact!==null&&(x.exact!==rawDelta||Math.abs(d)>x.volume))conflict=true;
        if(conflict){s.volumeConflicts++;L.reset(I);br=true;d=null;evidence='inconsistent_volume_or_delta';}
        else{
          let okPrice=false,eligibleUpper=null;
          if(x.k==='m5'){
            okPrice=opts.allowM5Proxy===true&&inBand;
            eligibleUpper=opts.allowM5Proxy===true&&overlap?Math.min(Math.max(d,0),x.volume):null;
            evidence=!opts.allowM5Proxy?'m5_no_price_attribution':inBand?(clockOnly?'m5_band_proxy_clock_only':'m5_band_proxy'):overlap?'m5_partial_band_bounds':'outside_band';
          }else{
            const exact=x.exact!==null;
            okPrice=inBand&&(exact||opts.allowTickEstimate===true);
            eligibleUpper=inBand&&(exact||opts.allowTickEstimate===true)?Math.min(Math.max(d,0),x.volume):null;
            evidence=!inBand?'outside_band':exact?'verified_print':opts.allowTickEstimate===true?'tick_interval_estimate':'tick_no_price_attribution';
          }
          // No quantity goes to the price bucket for a partly overlapping OHLC.
          add=okPrice?Math.min(Math.max(d,0),x.volume):0; lower=0;
          upper=eligibleUpper??(!overlap?0:null);
          if(evidence==='m5_partial_band_bounds'&&d>0)s.ambiguousIntervals++;
          if(!L.advance(I,d,add)){s.fifoResets++;evidence='fifo_capacity_reset';br=true;add=null;lower=null;upper=null;}
          if(add>0&&!lev)s.attributedRows++;
        }
      }
      // Paired OI can be known at reset; support is still zero, not a guessed intensity.
      const m=L.modelled,u=I===null?null:I-m,cov=I>0?m/I:null;
      const paramsBeyondObservationWindow=end!==null&&(x.ns>=end||x.pub!==null&&x.pub>=end);
      const activeGeometry=!paramsBeyondObservationWindow||opts.freezeParamsAtAnchor===true;
      const paramsBasis=paramsBeyondObservationWindow?(activeGeometry?'frozen_at_anchor':'expired'):g.provenance.sourceKind;
      const touchWindow=x.k==='tick'||x.ns-M5NS>=t0;
      const tracked=activeGeometry&&I!==null&&L.tracked;
      const c={t:x.t,ms:Number(x.ns/NS),availableAt:x.availableAt,retrospective:x.pub===null||x.late,rawOi:raw,oi:I,rawDeltaOi:rawDelta,
        deltaOi:d,allocated:add,allocationBounds:lower===null?null:{min:lower,max:upper},modelled:symmetric(m),unknown:symmetric(u),coverage:symmetric(cov),
        hypotheticalUnit:hyp,unitBasis:s.unitBasis,sourceId:x.src,sessionDate:x.sessionDate,session:x.session,clockOnly,breakBefore:br,
        evidence,withinBand:inBand,geometryActive:activeGeometry,paramsBeyondObservationWindow,paramsBasis,cells:[]};
      if(lev){
        c.weightBasis='hypothetical';c.cohortMass=activeGeometry?m:null;c.allocatedBySide=symmetric(null);
        if(!activeGeometry||!anyWeight){c.allocated=null;c.allocationBounds=null;}
        else if(add>0)s.attributedRows++;
        for(const side of ['long','short']){
          const share=activeGeometry?sideWeights[side]:0;
          c.modelled[side]=I===null?null:m*share;
          c.unknown[side]=I===null?null:I-c.modelled[side];
          c.coverage[side]=I>0?c.modelled[side]/I:null;
          if(c.allocated!==null)c.allocatedBySide[side]=c.allocated*share;
        }
      }
      if(s.rowCount>0&&br)s.gapCount++;if(I!==null)s.pairedCount++;if(clockOnly)s.clockOnlyCount++;if(paramsBeyondObservationWindow)s.expiredColumns++;
      s.rowCount++;
      // Allocate cell objects for rendered observations only. Preserve the final
      // true ledger separately even if downsampling omits the last market tick.
      const minute=Math.floor(c.ms/60000),emit=x.k!=='tick'||s.rowCount<=DENSE||minute!==priorMinute;
      priorMinute=minute;
      if(emit&&activeGeometry)for(const b of buckets){
        const mass=tracked&&(!lev||b.weight>0)?m*b.weight:null,touch=allowed&&touchWindow&&b.ix!==null?x.lo<=b.ix&&x.hi>=b.ix:null;
        c.cells.push({side:b.side,price:b.price,[plural]:b.choices,...(lev?{weightBasis:'hypothetical'}:{}),weight:b.weight,mass,intensity:mass!==null&&I>0?mass/I:null,
          touched:touch,touchBasis:touch===null?null:x.k==='tick'?'observed_price':'m5_range',hypotheticalUnit:hyp,unitBasis:s.unitBasis,paramsBeyondObservationWindow,paramsBasis});
      }
      if(emit)out.columns.push(c);else s.sampled=true;
      const {cells,...last}=c;s.latest=last;
      if(tracked&&(!lev||anyWeight))out.mode='model';
      prev=x;blocked=false;
    }
    if(rows.length>MAX_ROWS){s.truncated=true;out.warnings.push('Лимит чтения входа: результат относится только к обработанному префиксу.');}
    if(s.expiredColumns&&opts.freezeParamsAtAnchor===true)out.warnings.push('После окончания срока параметров показан только сценарий с ГО, зафиксированным на t₀. Действующее ГО не подтверждено.');
    if(s.sampled)out.warnings.push('На плотной ленте прорежены столбцы, но не операции учёта; актуальный остаток указан отдельно.');
    if(s.clockOnlyCount)out.warnings.push('По часам M5; биржевые дата сессии и/или фаза не подтверждены. Перенос между сессиями не доказан.');
    if(s.volumeConflicts)out.warnings.push('Изменение ОИ противоречит объёму/отметке принта: привязка сброшена в неизвестный остаток.');
    return out;
  }
  globalThis.siMarginHeatmapV14=Object.freeze({version:'14.0',compute});
})();
