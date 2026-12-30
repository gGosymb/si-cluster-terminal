/*
 * Pure FUTOI calculations, GTC Research 01–03. No network, persistence, price levels,
 * fitted-on-the-fly parameters, or future observations. A family snapshot is not the
 * position of a particular trader or a particular contract, tick, or price cluster.
 * The caller certifies publication, common family/source/session/date/contract, exact
 * M5 adjacency, same-period traded volume, and same-contract consecutive M5 closes.
 * The archive may certify observedPair only: ΔG and log-mean-size variation then
 * describe two observed adjacent snapshots, not a historically actionable signal.
 * Pass absent quantities as null (not 0). Frozen Si fits require a post-fit signalDate.
 */
(() => {
  'use strict';
  // Optional user-owned model; a missing fit is not a zero signal.
  const blank = () => ({
    gtcFiz:null, gtcYur:null,
    avgFizLong:null, avgFizShort:null, avgYurLong:null, avgYurShort:null,
    sizeFizLong:null, sizeFizShort:null, largeFizLong:null, largeFizShort:null,
    divergence:null, anomaly:null, transition:null,
    stateCode:null, previousStateCode:null, transitionBasis:null
  });
  const NAMES = ['FizLong','FizShort','YurLong','YurShort'];
  const finite = Number.isFinite;
  function afterTraining(day,cutoff) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day <= cutoff) return false;
    const time = Date.parse(day + 'T00:00:00Z');
    return finite(time) && new Date(time).toISOString().slice(0,10) === day;
  }
  function snap(a) {
    if (!Array.isArray(a) || a.length !== 8) return null;
    const q = [], n = [], mean = [];
    for (let i=0; i<4; i++) {
      if (!Number.isSafeInteger(a[i])) return null; // in particular null !== known zero
      const x = (i===1 || i===3) ? Math.abs(a[i]) : a[i];
      if (x < 0) return null;
      q.push(x);
      const ni = a[i+4];
      const valid = Number.isSafeInteger(ni) && ni > 0 && ni <= x;
      n.push(valid ? ni : null);
      mean.push(valid ? x/ni : null);
    }
    const oi=q[0]+q[2], shortSum=q[1]+q[3];
    if (!Number.isSafeInteger(oi) || oi<=0 || !Number.isSafeInteger(shortSum) || oi!==shortSum) return null;
    return {q,n,mean,oi};
  }
  const imbalance = (l,s) => (l-s)/(l+s);
  function g(s,i) {
    if (s.n[i]===null || s.n[i+1]===null) return null;
    return 100 * (imbalance(s.q[i],s.q[i+1])-imbalance(s.n[i],s.n[i+1]));
  }
  function state(a,b) {
    let code=0;
    for (let i=0; i<4; i++) code = code*3 + 1 + Math.sign(b.q[i]-a.q[i]);
    return code;
  }
  const sat = x => x/(1+x);
  function score(input={}) {
    const out=blank();
    if (!input || typeof input !== 'object') return out;
    const now=snap(input.current);
    if (!now) return out;
    for (let i=0; i<4; i++) out['avg'+NAMES[i]]=now.mean[i];
    const exact=input.exactPair===true;
    const prev=(exact || input.observedPair===true) ? snap(input.previous) : null;
    if (!prev) return out;
    for (let i=0; i<=2; i+=2) {
      const currentG=g(now,i), previousG=g(prev,i);
      if (currentG!==null && previousG!==null) out[i===0?'gtcFiz':'gtcYur']=currentG-previousG;
    }
    const family=typeof input.family==='string' ? input.family.trim().toUpperCase() : '';
    const fit=globalThis.siGtcFits?.get(input);const si=family==='SI', trained=si && fit && afterTraining(input.signalDate,fit.cutoff);
    const STATE=fit?.state,PAIR=fit?.pair,LARGE_SI=fit?.largeSi,BETA_FLOW=fit?.betaFlow;
    for (let i=0; i<2; i++) {
      if (prev.mean[i]===null || now.mean[i]===null) continue;
      // Original event research uses difference of logs, including its >= boundary.
      const growth=Math.log(now.mean[i])-Math.log(prev.mean[i]);
      out['size'+NAMES[i]]=100*growth;
      if (!exact || !family || (si && !trained)) continue;
      const event=now.q[i]>prev.q[i] && now.n[i]<=prev.n[i] && growth>0
                    && (!si || growth>=LARGE_SI[i]);
      out['large'+NAMES[i]]=event ? 100*growth : 0;
    }
    if (!exact) return out;
    if (trained) {
      const s=state(prev,now);
      out.stateCode=s;
      out.transition=STATE[s] ?? 0;
      out.transitionBasis=Object.hasOwn(STATE,s)?'state':'unsupported';
      const prev2=input.exactTriple===true ? snap(input.priorPrevious) : null;
      if (prev2) {
        const s0=state(prev2,prev);
        out.previousStateCode=s0;
        const id=81*s0+s;
        if (Object.hasOwn(PAIR,id)) {
          out.transition=PAIR[id];
          out.transitionBasis='pair';
        }
      }
    }
    const r=input.priceReturnBps, volume=input.volume;
    // The research model requires contemporaneous positive turnover even for its
    // fixed score. The adapter supplies a validated full bar, not partial tick sums.
    if (!finite(r) || !finite(volume) || volume<=0) return out;
    const f=10000*((now.q[2]-now.q[3])-(prev.q[2]-prev.q[3]))/prev.oi;
    const o=10000*(now.oi-prev.oi)/prev.oi, v=10000*volume/prev.oi;
    if (!finite(f) || !finite(o) || !finite(v)) return out;
    out.divergence=Math.sign(r)*Math.sign(f)<0
      ? Math.sign(f)*Math.sqrt(sat(Math.abs(r))*sat(Math.abs(f))) : 0;
    if (trained) {
      const h=Math.asinh(o), z=Math.asinh(r), q=v/(10+v), b=BETA_FLOW;
      out.anomaly=Math.asinh(f)-(b[0]+z*b[1]+h*b[2]+q*b[3]+z*q*b[4]);
    }
    return out;
  }
  globalThis.siGtcMathV12=Object.freeze({score});
})();
