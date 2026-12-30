/*
 * GTC A · G01–G04 (family FUTOI). Pure calculation; no subscriptions, persistence,
 * forward fill, learned coefficients outside their scope, or direction vote.
 *
 * score(point.input, flow): point.input is the existing v12 AS-OF projection.
 * Its current/previous are normalized absolute integer levels, in order
 * [FL, FS, YL, YS, nFL, nFS, nYL, nYS]. Never pass raw ticks or signed shorts.
 * exactPair certifies M5 adjacency, same source/family/session/series context,
 * SEQNUM+1, eligible SYSTIMEs and that both snapshots were available at the
 * selected cutoff. observedPair permits G01 differences only, retrospectively.
 * A single balanced current snapshot can support G04; no pair is inferred here.
 *
 * Caller must set flow.sameBar=true ONLY for a proven same SECID, M5 close,
 * trading session/date and as-of from the official series TradeStats projection.
 * Additionally the flow row must be publicationProven, timely, session_verified.
 * Family OI and contract OI are never interchangeable. Context describes an
 * association, not proof of the identity or action of a market participant.
 *
 * Group array order [FL, FS, YL, YS]. Q,n,avgQ refer to the current endpoint.
 * E/I/dQ are contracts; dN is holders; logSize is ln change in Q/n (raw units).
 * largeThreshold uses those unscaled ln units; largeScore=100*logSize on event
 * else 0 only for eligible groups. Null is not a negative event or zero.
 * HHI bounds and relativeWidth are fractions; [xMin,xMax] cells in contracts;
 * count counts possible aggregate 2x2 integer tables, not trades or traders.
 */
(() => {
  'use strict';
  // Large-side thresholds are optional user-owned calibrations.
  const MAX=BigInt(Number.MAX_SAFE_INTEGER);
  const FIELDS=['Q','n','avgQ','dQ','dN','E','I','logSize','growthCandidate',
    'controlCandidate','largeFlag','largeScore','largeThreshold','flowRelation','hhiMin','hhiMax'];
  const PRICE_STATES=new Set(['up_up','down_up','up_down','down_down','neutral']);
  const blank=()=>Object.assign(Object.fromEntries(FIELDS.map(k=>[k,[null,null,null,null]])),{
    C:null,N:null,R:null,oi:null,xMin:null,xMax:null,width:null,count:null,relativeWidth:null,
    pairKind:null,context:{imbVol:null,zOi:null,rvol:null,absorption:null,priceOi:null}
  });
  const clean=x=>x===0?0:x;
  const validNat=x=>Number.isSafeInteger(x)&&x>=0;
  const representable=x=>x>=-MAX&&x<=MAX;
  function postFit(d,cutoff){
    if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||d<=cutoff)return false;
    const t=Date.parse(d+'T00:00:00Z');
    return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===d;
  }
  function snap(a){
    if(!Array.isArray(a)||a.length!==8)return null;
    const q=[],n=[];let complete=true;
    for(let i=0;i<4;i++){
      if(!validNat(a[i]))return null;
      q.push(clean(a[i]));
      const h=a[i+4],known=validNat(h)&&h<=a[i]&&((h===0)===(a[i]===0));
      n.push(known?clean(h):null);if(!known)complete=false;
    }
    const oi=q[0]+q[2], short=q[1]+q[3];
    if(!Number.isSafeInteger(oi)||!Number.isSafeInteger(short)||oi!==short)return null;
    return {q,n,oi,complete};
  }
  function bounds(out,s){
    const [fl,fs,yl]=s.q;
    // max(0,FL+FS-O) = max(0,FS-YL); avoids an overflowing intermediate sum.
    out.oi=s.oi;out.xMin=Math.max(0,fs-yl);out.xMax=Math.min(fl,fs);
    out.width=out.xMax-out.xMin;out.count=out.width+1;
    out.relativeWidth=s.oi>0?out.width/s.oi:null;
    for(let j=0;j<4;j++){
      const q=s.q[j],n=s.n[j];out.Q[j]=q;out.n[j]=n;
      if(n===null||n===0)continue;
      out.avgQ[j]=q/n;
      const Q=BigInt(q),H=BigInt(n),k=Q/H,r=Q%H,one=Q-H+1n,den=Q*Q;
      out.hhiMin[j]=Number((H-r)*k*k+r*(k+1n)*(k+1n))/Number(den);
      out.hhiMax[j]=Number(one*one+H-1n)/Number(den);
    }
  }
  function context(f){
    const ok=f?.sameBar===true&&f.publicationProven===true&&f.timely===true&&f.flowStatus==='session_verified';
    const chk=(v,lo,hi)=>ok&&Number.isFinite(v)&&v>=lo&&v<=hi?clean(v):null;
    return {
      imbVol:chk(f?.imbVol,-1,1),zOi:chk(f?.zOi,-Infinity,Infinity),
      rvol:chk(f?.rvol,0,Infinity),absorption:chk(f?.absorption,0,Infinity),
      priceOi:ok&&PRICE_STATES.has(f.oiPriceState)?f.oiPriceState:null
    };
  }
  function effects(out,j,q0,n0,q1,n1){
    const p0=BigInt(q0),h0=BigInt(n0),p1=BigInt(q1),h1=BigInt(n1);
    // Exact rationals through the last division. Avoid subtracting two rounded
    // per-holder averages; their very small difference sometimes has real sign.
    const a=p1*h0,b=p0*h1,den=2n*h0*h1;
    const e=(h1-h0)*(a+b),i=(a-b)*(h1+h0);
    // If effects themselves exceed the representable contracts range, preserve
    // the exact observed dQ, rather than returning apparently precise numbers.
    if(e< -MAX*den||e>MAX*den||i< -MAX*den||i>MAX*den)return;
    out.E[j]=clean(Number(e)/Number(den));out.I[j]=clean(Number(i)/Number(den));
  }
  function score(input={},flow={}){
    const out=blank(),cur=snap(input?.current);if(!cur)return out;
    bounds(out,cur);
    const prev=snap(input?.previous);
    if(!prev)return out;
    const exact=input.exactPair===true&&prev.complete&&cur.complete;
    if(!exact&&input.observedPair!==true)return out;
    out.pairKind=exact?'exact':'observed';
    if(exact)out.context=context(flow);
    const fit=globalThis.siGtcFits?.get(input),THRESH=fit?.largeSi;
    const trained=exact&&fit&&typeof input.family==='string'&&input.family.toUpperCase()==='SI'&&postFit(input.signalDate,fit.cutoff);
    for(let j=0;j<4;j++){
      const q0=prev.q[j],q1=cur.q[j],n0=prev.n[j],n1=cur.n[j],dq=q1-q0;
      out.dQ[j]=dq;
      if(n0===null||n1===null)continue;
      const dn=n1-n0;out.dN[j]=dn;
      if(n0===0||n1===0)continue; // a=Q/n is undefined, even for known 0/0
      effects(out,j,q0,n0,q1,n1);
      const growth=Math.log(q1/n1)-Math.log(q0/n0); // frozen Research 03 definition
      out.logSize[j]=clean(growth);
      if(!exact)continue;
      // Since Q grows and n does not, the true ratio Q/n strictly increases
      // even when floating-point log means coincide at extreme safe integers.
      const candidate=dq>0&&dn<=0;
      out.growthCandidate[j]=candidate;
      out.controlCandidate[j]=dq>0&&dn>0; // raw control pool, NOT a matched return
      if(!trained||j>=2)continue;
      const hit=candidate&&growth>=THRESH[j];
      out.largeThreshold[j]=THRESH[j];out.largeFlag[j]=hit;out.largeScore[j]=hit?100*growth:0;
      if(hit){
        const x=out.context.imbVol, side=j===0?1:-1;
        out.flowRelation[j]=x===null?'missing':x===0?'neutral':Math.sign(x)===side?'aligned':'opposed';
      }
    }
    if(exact){
      const [dfl,dfs,dyl]=out.dQ.map(BigInt);
      const c=BigInt(cur.oi)-BigInt(prev.oi),n=dfl-dfs,r=dfs-dyl;
      if([c,n,r].every(representable)){out.C=Number(c);out.N=Number(n);out.R=Number(r);}
    }
    return out;
  }
  globalThis.siGtcPositionV13=Object.freeze({score});
})();
