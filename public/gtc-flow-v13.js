/*
 * GTC A · v13.1 — completed M5 TradeStats, one contract/source per series.
 * Pure calculator; no I/O, system clock or fitted weights. Input in exchange
 * time ascending (different tickers may interleave). t = M5 close in MSK,
 * tradeDate = its calendar date; sessionDate/session = official date/phase
 * or null (NEVER inferred). publishedAt = original SYSTIME, not bar close.
 * oi = documented CONTRACT closing OI, never family OI/2 or forward-fill.
 * Missing numbers are null, not zero. Each row is evaluated at its own
 * publication (opts.asOf, if set, is an additional global visibility cap).
 * "clock_only": same calendar date, exact M5 spacing and same source, but
 * official phase/date unverified; this is descriptive, not a validated signal.
 * "retrospective": publication at/after next M5, run only as retrospective.
 * Seasonal norms use last 20 OBSERVED trading dates (calendar date only if
 * missing, explicitly labelled); no fabricated exchange calendar. Missing
 * slots consume a day. Pool by phase and clock slot; never pool a known and
 * unknown phase or official-date stream with an unknown-date stream.
 * An upstream revision must arrive as a new snapshot/compute, not overwrite
 * an earlier observation. Conflicting same-time rows fail closed going
 * forward; an appended row never rewrites an earlier emitted decision.
 */
(() => {
  'use strict';
  const M5=300000, MILLION=1000000n, M5NS=BigInt(M5)*MILLION;
  const finite=Number.isFinite, pos=x=>finite(x)&&x>0, qty=x=>Number.isSafeInteger(x)&&x>=0;
  const id=x=>(typeof x==='string'&&x.trim()!=='')||(Number.isSafeInteger(x)&&x>=0);
  const finiteOrNull=x=>finite(x)?x:null;
  const reTime=/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,9}))?)?(Z|[+-]\d\d:\d\d)?$/;
  function day(s) {
    if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d$/.test(s)) return false;
    const n=Date.parse(s+'T00:00:00Z');
    return finite(n)&&new Date(n).toISOString().slice(0,10)===s;
  }
  function stamp(x){
    if(Number.isSafeInteger(x))return BigInt(x)*MILLION;
    const m=typeof x==='string'&&reTime.exec(x);
    if(!m||!day(m[1]))return null;
    const z=m[6]||'+03:00';
    if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||(+z.slice(1,3)===14&&+z.slice(4)>0)))return null;
    const n=Date.parse(m[1]+'T'+m[2]+':'+m[3]+':'+(m[4]||'00')+z);
    return finite(n)?BigInt(n)*MILLION+BigInt((m[5]||'').padEnd(9,'0')):null;
  }
  function blank(r) {
    return {...r,publicationProven:false,timely:false,flowStatus:'missing',sessionVerified:false,
      seasonBasis:null,delta:null,imbVol:null,imbTrades:null,cvd:null,avgBuy:null,avgSell:null,asym:null,
      volumeCheck:null,tradeCountCheck:null,coverageComplete:false,rvol:null,rvolN:0,rollingRvol:null,rollingRvolN:0,
      zOi:null,zLevel:null,zOiN:0,zLevelN:0,deltaOi:null,oiReturn:null,deltaTotalVol:null,
      oiPriceState:null,oiVolumeState:null,momentum:null,oiStreak:null,oiStreakComplete:false,streakMark:null,
      absorption:null,absorptionRolling:null,absorptionDirection:null,responseAgreement:null,absorptionN:0,
      lambda:null,lambdaR2:null,lambdaSE:null,lambdaN:0,stress:null,stressSigned:null,stressRolling:null,stressSignedRolling:null,stressN:0,
      returnBps:null,anchorPrice:null,rejection:null};
  }
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  function med(a){
    if(!a.length)return null;
    const x=a.slice().sort((a,b)=>a-b),k=x.length>>1;
    return x.length%2?x[k]:(x[k-1]+x[k])/2;
  }
  function zscore(value,base){
    if(!finite(value)||base.length<12)return null;
    const mu=mean(base),v=base.reduce((s,x)=>s+(x-mu)**2,0)/(base.length-1);
    // Exact constant base must remain undefined even if its floating-point
    // average rounded differently from the equal inputs.
    return base.some(x=>x!==base[0])&&v>0?finiteOrNull((value-mu)/Math.sqrt(v)):null;
  }
  function ols(out,a){
    out.lambdaN=a.length;
    if(a.length!==30)return;
    const mx=mean(a.map(p=>p.x)),my=mean(a.map(p=>p.y));
    let xx=0,yy=0,xy=0;
    for(const {x,y} of a){xx+=(x-mx)**2;yy+=(y-my)**2;xy+=(x-mx)*(y-my);}
    if(!(xx>0)||a.every(p=>p.x===a[0].x))return;
    if(a.every(p=>p.y===a[0].y)){out.lambda=0;out.lambdaSE=0;return;}
    if(!(yy>0))return;
    const slope=xy/xx;
    const residual=a.reduce((s,{x,y})=>s+(y-my-slope*(x-mx))**2,0);
    out.lambda=finiteOrNull(slope);
    out.lambdaR2=finiteOrNull(Math.max(0,Math.min(1,1-residual/yy)));
    out.lambdaSE=finiteOrNull(Math.sqrt(residual/(a.length-2)/xx)); // descriptive OLS, not a trading CI
  }
  function scaled(x,tick){
    const y=x/tick,k=Math.round(y),tol=32*Number.EPSILON*Math.max(1,Math.abs(y));
    return Number.isSafeInteger(k)&&Math.abs(y-k)<=Math.min(.000001,tol)?k:null;
  }
  function applyAnchor(out,r,anchor,aTime,closeNs,tick){
    if(!anchor||anchor.ticker!==r.ticker||!pos(anchor.price)||!pos(tick)||aTime===null||closeNs-M5NS<aTime)return;
    const rawLevel=anchor.price/tick,half=Math.floor(rawLevel)+.5;
    // Decimal half-ticks such as 1.005 / .01 can land one ULP below .5.
    // Nearest grid point, ties up, without rounding arbitrary sub-tick values.
    const level=Math.round(Math.abs(rawLevel-half)<=Math.min(.000001,8*Number.EPSILON*Math.max(1,Math.abs(rawLevel)))?half:rawLevel);
    if(!Number.isSafeInteger(level)||level<=0)return;
    const quote=n=>Number((n*tick).toPrecision(15));
    out.anchorPrice=quote(level);
    if(![r.o,r.h,r.l,r.c].every(pos))return;
    const [o,h,l,c]=[r.o,r.h,r.l,r.c].map(x=>scaled(x,tick));
    if([o,h,l,c].some(x=>x===null)||h<Math.max(o,c)||l>Math.min(o,c))return;
    const body=Math.max(Math.abs(c-o),1);
    // Use ticks and integer ratio 6/5 to preserve strict 1.2 equality.
    if(h>=level+1&&o<=level&&c<=level-1&&5*(h-Math.max(o,c))>6*body)out.rejection='upper';
    else if(l<=level-1&&o>=level&&c>=level+1&&5*(Math.min(o,c)-l)>6*body)out.rejection='lower';
    else out.rejection='none';
  }
  function direct(out,r){
    const hasB=qty(r.b),hasS=qty(r.s),hasNb=qty(r.nb),hasNs=qty(r.ns);
    const totalN=r.n??r.trades??null;
    const validB=hasB&&(!hasNb||((r.b===0)===(r.nb===0)&&r.nb<=r.b));
    const validS=hasS&&(!hasNs||((r.s===0)===(r.ns===0)&&r.ns<=r.s));
    const hasVol=qty(r.v),vt=r.b+r.s,nt=r.nb+r.ns;
    if(hasB&&hasS&&hasVol)out.volumeCheck=qty(vt)&&vt===r.v;
    if(hasNb&&hasNs&&totalN!==null)out.tradeCountCheck=qty(totalN)&&qty(nt)&&nt===totalN;
    // Without a total V, an observed pair of sides is descriptive only.
    // Known inconsistent totals hide the relevant measure, not another valid measure.
    out.coverageComplete=out.volumeCheck===true&&out.tradeCountCheck===true&&validB&&validS;
    if(hasB&&hasS&&qty(vt)&&out.volumeCheck!==false){
      out.delta=r.b-r.s;
      if(vt>0)out.imbVol=out.delta/vt;
    }
    if(hasNb&&hasNs&&qty(nt)&&out.tradeCountCheck!==false&&nt>0)out.imbTrades=(r.nb-r.ns)/nt;
    if(out.volumeCheck!==false&&out.tradeCountCheck!==false){
      if(validB&&hasNb&&r.nb>0)out.avgBuy=r.b/r.nb;
      if(validS&&hasNs&&r.ns>0)out.avgSell=r.s/r.ns;
      if(pos(out.avgBuy)&&pos(out.avgSell))out.asym=Math.log(out.avgBuy/out.avgSell);
    }
  }
  const samePhase=(a,b)=>a==null?b==null:a===b;
  function adjacent(p,q){
    return p&&q.ms-p.ms===M5&&q.r.gapBefore!==true&&q.r.isRoll!==true&&p.r.isRoll!==true&&p.r.ticker===q.r.ticker&&
      p.r.tradeDate===q.r.tradeDate&&p.r.sourceId===q.r.sourceId&&
      samePhase(p.r.sessionDate,q.r.sessionDate)&&samePhase(p.r.session,q.r.session);
  }
  // history contains only physically adjacent, valid bar observations. Stop at
  // the first missing value OR unavailable publication, never bridge the hole.
  function window(history,cut,n,get){
    const a=[];
    for(let i=history.length-1;i>=0&&a.length<n;i--){
      const p=history[i];if(p.pub>cut)break;
      const v=get(p);if(v==null)break;a.push(v);
    }
    return a;
  }
  function seasonal(seasons,q,withCurrent=false){
    const r=q.r,out=q.out,sd=r.sessionDate??r.tradeDate;
    const key=JSON.stringify([r.ticker,r.sourceId,r.sessionDate!=null]);
    let days=seasons.get(key);if(!days){days=new Map();seasons.set(key,days);}
    const slot=JSON.stringify([r.session??null,r.t.slice(11,16)]);
    if(withCurrent){
      if(!days.has(sd))days.set(sd,new Map());
      const inn=days.get(sd);
      // A repeated date/slot cannot count as two separate historical days.
      inn.set(slot,inn.has(slot)?null:q);
      while(days.size>21){const oldest=[...days.keys()].sort()[0];days.delete(oldest);}
      return;
    }
    const vol=[],oi=[];
    const priorDays=[...days.keys()].filter(d=>d<sd).sort().slice(-20);
    for(const d of priorDays){
      const p=days.get(d).get(slot);if(!p||p.pub===null||p.pub>q.pub||p.conflict!=null&&p.conflict<=q.pub)continue;
      if(qty(p.r.v))vol.push(p.r.v);
      if(finite(p.out.oiReturn))oi.push(p.out.oiReturn);
    }
    out.rvolN=vol.length;out.zOiN=oi.length;
    const base=vol.length>=12?med(vol):null;
    if(qty(r.v)&&pos(base))out.rvol=r.v/base;
    out.zOi=zscore(out.oiReturn,oi);
  }
  function pair(out,q,p) {
    if(!p||p.pub>q.pub)return;
    const a=p.r,b=q.r;
    if(qty(a.oi)&&qty(b.oi)){
      out.deltaOi=b.oi-a.oi;
      if(a.oi>0)out.oiReturn=out.deltaOi/a.oi;
      // Counts the observed consecutive increases, not a streak across a hole.
      out.oiStreak=out.deltaOi>0?(p.out.oiStreak??0)+1:0;
      out.oiStreakComplete=out.deltaOi<=0||p.out.oiStreakComplete;
    }
    if(qty(a.v)&&qty(b.v))out.deltaTotalVol=b.v-a.v;
    if(pos(a.c)&&pos(b.c)){
      out.returnBps=finiteOrNull(1e4*Math.log(b.c/a.c));
      if(out.deltaOi!==null){
        const u=Math.sign(b.c-a.c),d=Math.sign(out.deltaOi);
        out.oiPriceState=u===0||d===0?'neutral':(u>0?'up':'down')+'_'+(d>0?'up':'down');
      }
      if(out.delta!==null&&out.volumeCheck===true&&pos(q.tick)){
        const y=(b.c-a.c)/q.tick;
        if(finite(y))q.xy={x:out.delta/100,y};
      }
    }
  }
  function regime(out){
    const d=out.deltaOi,dv=out.deltaTotalVol,rv=out.rvol,z=out.zOi;
    if(d===null)return;
    if(d<0&&rv!==null)out.oiVolumeState=rv>=3?'oi_cut_spike':'none';
    else if(d===0)out.oiVolumeState='none';
    else if(d>0&&dv!==null)out.oiVolumeState=dv>0?'oi_up_vol_up':'oi_up_vol_flat_down';
    if(d===0)out.momentum='none';
    if(d!==0&&z!==null&&rv!==null)out.momentum=d>0&&z>=2&&rv>=2?'build':d<0&&z<=-2&&rv>=3?'cut':'none';
    if(dv!==null&&out.oiStreak!==null){
      // A partial warm-up cannot prove that the preceding two increases were absent.
      if(out.oiStreak>=3)out.streakMark=dv<=0;
      else if(d<=0||dv>0||out.oiStreakComplete)out.streakMark=false;
    }
  }
  function calculate(q,hist){
    const {r,out,pub}=q,p=hist.at(-1),past=(n,get)=>window(hist,pub,n,get);
    direct(out,r);pair(out,q,p);
    if(out.delta!==null){
      const carry=p&&p.pub<=pub?p.out.cvd:null,s=(carry??0)+out.delta;
      if(Number.isSafeInteger(s))out.cvd=s;
    }
    const vs=past(48,p=>qty(p.r.v)?p.r.v:null),os=past(72,p=>qty(p.r.oi)?p.r.oi:null);
    out.rollingRvolN=vs.length;out.zLevelN=os.length;
    if(qty(r.v)&&vs.length>=12){const m=mean(vs);if(pos(m))out.rollingRvol=r.v/m;}
    out.zLevel=zscore(qty(r.oi)?r.oi:null,os);
    const rs=past(30,p=>p.out.returnBps);
    if(out.returnBps!==null&&rs.length>=5){
      const rms=Math.sqrt([out.returnBps,...rs.slice(0,5)].reduce((s,v)=>s+v*v,0)/6);
      q.sigma=finiteOrNull(rms);
    }
    // Previous 30 valid windows/returns, all observed, contiguous and prior-only.
    q.sigmas=past(30,p=>p.sigma);
    q.absReturns=rs.map(Math.abs);
    if(q.xy)ols(out,[q.xy,...past(29,p=>p.tick===q.tick?p.xy:null)]);
    q.prevClose=p&&p.pub<=pub?p.r.c:null;
  }
  function lab(q){
    const {out}=q,x=out.imbVol,rv=out.rvol,ret=out.returnBps;
    out.absorptionN=q.absReturns.length;out.stressN=q.sigmas.length;
    if(x===null||(rv===null&&out.rollingRvol===null)||out.volumeCheck!==true)return;
    if(q.absReturns.length===30&&ret!==null&&pos(q.prevClose)&&pos(q.tick)){
      const s=Math.max(med(q.absReturns),1e4*Math.log1p(q.tick/q.prevClose));
      if(pos(s)){
        const weight=Math.abs(x)/(1+Math.abs(ret)/s);
        if(rv!==null)out.absorption=finiteOrNull(weight*rv);
        if(out.rollingRvol!==null)out.absorptionRolling=finiteOrNull(weight*out.rollingRvol);
        out.absorptionDirection=Math.sign(x)||0;
        out.responseAgreement=Math.sign(x)*Math.sign(ret)||0;
      }
    }
    if(q.sigma!==null&&q.sigmas.length===30){
      const m=med(q.sigmas);
      if(pos(m)){
        const weight=Math.abs(x)*q.sigma/m;
        if(rv!==null)out.stress=finiteOrNull(weight*rv);
        if(out.stress!==null)out.stressSigned=Math.sign(x)*out.stress||0;
        if(out.rollingRvol!==null)out.stressRolling=finiteOrNull(weight*out.rollingRvol);
        if(out.stressRolling!==null)out.stressSignedRolling=Math.sign(x)*out.stressRolling||0;
      }
    }
  }
  function compute(rows,opts={}){
    if(!Array.isArray(rows))return [];
    opts=opts||{};
    const capSet=Object.hasOwn(opts,'asOf'),cap=capSet?stamp(opts.asOf):null;
    const anchor=opts.anchor,aTime=anchor?stamp(anchor.t):null;
    const streams=new Map(),seasons=new Map();
    const flags=['session','sessionDate','tradeDate','sourceId','publishedAt','o','h','l','c','oi','b','s','nb','ns','v','n','trades','gapBefore','tick','isRoll'];
    return rows.map(raw=>{
      const r=raw&&typeof raw==='object'?raw:{},out=blank(r);
      if(typeof r.ticker!=='string'||!r.ticker.trim())return out;
      let s=streams.get(r.ticker);if(!s){s={h:[],last:null,record:null,pending:[],ms:-Infinity};streams.set(r.ticker,s);}
      const ms=typeof r.t==='string'&&/^\d{4}-\d\d-\d\d [0-2]\d:[0-5][05]$/.test(r.t)?stamp(r.t):null;
      if(ms===null){s.h=[];return out;}
      const t=Number(ms/MILLION);
      if(t<=s.ms){
        // Idempotent duplicate: skip the extra bar; conflicting duplicate
        // prevents carrying its ambiguous slot into a later calculation.
        if(t===s.ms&&s.last&&!flags.some(k=>(s.last[k]??null)!==(r[k]??null)))return out;
        if(t===s.ms&&s.record){
          const when=stamp(r.publishedAt);
          if(when===null||when<ms||(capSet&&(cap===null||when>cap)))return out;
          // Only visible revisions count. Bar t+1 must not change merely
          // because tomorrow's revision of t is already in the input file.
          const q=s.record;
          q.conflict=q.conflict==null||when<q.conflict?when:q.conflict;
          s.pending.push({when,day:r.tradeDate,source:r.sourceId});
        }
        // Out-of-order input is rejected without disturbing accepted history.
        return out;
      }
      s.ms=t;s.last=r;s.record=null;
      const pub=stamp(r.publishedAt);
      if(!id(r.sourceId)||!day(r.tradeDate)||r.tradeDate!==r.t.slice(0,10)||
        (r.sessionDate!=null&&!day(r.sessionDate))||(r.session!=null&&!id(r.session))||r.isRoll===true){s.h=[];return out;}
      const q={r,out,ms:t,pub,tick:r.tick==null?(opts.tick??null):r.tick,xy:null,sigma:null};
      if(capSet&&(cap===null||ms>cap)){s.h=[];return out;}
      const visible=pub!==null&&pub>=ms&&(!capSet||pub<=cap);
      if(visible){
        out.publicationProven=true;out.timely=pub<ms+M5NS;
        out.sessionVerified=r.session!=null&&r.sessionDate!=null;
        out.flowStatus=out.timely?(out.sessionVerified?'session_verified':'clock_only'):'retrospective';
        out.seasonBasis=out.sessionVerified?'session_slot':'clock_slot';
        if(!adjacent(s.h.at(-1),q))s.h=[];
        if(s.pending.some(k=>k.when<=pub&&k.day===r.tradeDate&&k.source===r.sourceId))s.h=[];
        s.pending=s.pending.filter(k=>k.when>pub&&k.day===r.tradeDate);
        if(s.h.some(k=>k.conflict!=null&&k.conflict<=pub))s.h=[];
        calculate(q,s.h);
        seasonal(seasons,q);regime(out);lab(q);applyAnchor(out,r,anchor,aTime,ms,q.tick);
        // Keep only small reusable fields in rolling/seasonal records.
        delete q.absReturns;delete q.sigmas;delete q.prevClose;
        s.h.push(q);if(s.h.length>72)s.h.shift();
      }else{s.h=[];q.pub=null;}
      seasonal(seasons,q,true);
      s.record=q;
      return out;
    });
  }
  globalThis.siGtcFlowV13=Object.freeze({version:'13.1',compute});
})();
