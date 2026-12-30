/* Verified strict research packet subset. Private local file; no optional
   live access, account access, token handling, or forward/back fill. */
(() => {
  'use strict';
  let packets=[],phase='idle',promise=null;
  const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  const ms=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d [0-2]\d:[0-5]\d(?::[0-5]\d)?$/.test(s)&&validDay(s.slice(0,10))?Date.parse(s.replace(' ','T')+(s.length===16?':00':'')+'+03:00'):NaN;
  const nat=n=>Number.isSafeInteger(n)&&n>=0;
  function decode(doc){
    if(doc?.schema!=='si-futoi-research-v13.1'||!Array.isArray(doc.rows)||doc.rows.length>100000) throw Error('Invalid verified FUTOI archive');
    let last=-Infinity;const out=[];
    for(const a of doc.rows){
      if(!Array.isArray(a)||a.length!==13)throw Error('Invalid FUTOI packet');
      const [t,p,td,session,seq,...v]=a,tm=ms(t),pub=ms(p);
      if(t.length!==16||!/[0-5][05]$/.test(t)||!Number.isFinite(tm)||tm<=last||!Number.isFinite(pub)||pub<tm||pub>=tm+300000||!validDay(td)||!nat(session)||!nat(seq)||v.length!==8||!v.every(nat)||v[0]+v[2]!==v[1]+v[3]||!nat(v[0]+v[2])||v.slice(4).some((n,i)=>n>v[i]||(n===0)!==(v[i]===0)))throw Error('Invalid FUTOI data');
      last=tm;out.push(Object.freeze({family:'Si',closeTime:t,tradeDate:t.slice(0,10),tradeSessionDate:td,session,seq,publishedAt:p,values:Object.freeze(v),sourceId:'research'}));
    }
    return Object.freeze(out);
  }
  function prepare(){
    if(promise||phase!=='idle')return promise;
    phase='loading';promise=(async()=>{
      try{const res=await fetch('/data/v13-futoi-research.bin',{cache:'no-store',credentials:'same-origin'});if(!res.ok||!res.body)throw Error('Missing local research archive');const stream=res.body.pipeThrough(new DecompressionStream('gzip'));const doc=await new Response(stream).json();packets=decode(doc);phase='ready';}
      catch{packets=[];phase='missing';}
      finally{if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('si-v11-futoi-changed'));}
    })();return promise;
  }
  globalThis.siGtcFutoiArchiveV13=Object.freeze({prepare,decode,observations:()=>packets,status:()=>phase});
})();
