/* Deterministic teaching data. No exchange or broker data; no network or disk access. */
(() => {
  'use strict';
  function makeDemo() {
    const records=[]; let interest=500;
    for(let i=0;i<240;i++) {
      const t=10*3600+i*15, side=i%7<4?'B':'S';
      const n=(i%9===6?2:i%3===0?-1:0); interest+=n;
      const clock=[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(x=>String(x).padStart(2,'0')).join(':');
      records.push({source:'DEMO', secid:'SiH7', tradedate:'2000-01-03', tradetime:clock,
        price:10000+Math.round(15*Math.sin(i/15)+5*Math.cos(i/6)), quantity:2+i%8,
        buysell:side, openposition:interest, oi_delta:n, oi_delta_kind:'explicit'});
    }
    return {ticker:'SiH7',label:'ДЕМО · синтетические сделки',archived:true,
      warning:'Учебный пример. Это не рыночные котировки и не история контракта.',records};
  }
  if(typeof module!=='undefined' && module.exports)module.exports={makeDemo};
  if(typeof window==='undefined')return;
  window.siLoadReleaseFit=()=>{const f=document.createElement('input');f.type='file';f.accept='.json,application/json';f.onchange=async()=>{try{const file=f.files[0];if(!file||file.size>512000)throw Error('Выберите JSON до 500 КБ');const fit=window.siGtcFits.set(JSON.parse(await file.text()));D.close();draw();notify('Локальная калибровка Si, обучение по '+fit.cutoff);}catch(e){notify(e.message);}};f.click();};
  // This fixture is isolated from live/archived FUTOI. Bind to the actual in-memory
  // demo tape, not just its ticker/label. No synthetic row enters the market feed.
  let demoTape=null;
  window.siReleaseMarkerDemo=Object.freeze({
    active:()=>demoTape!==null&&window.siLocalFeed.qualitySnapshot()?.records===demoTape,
    project:(rows,a,z)=>{
      const obs=Array.from({length:13},(_,i)=>{
        const t='2000-01-03 '+String(10+Math.floor(i/12)).padStart(2,'0')+':'+String(i*5%60).padStart(2,'0');
        const q=[90+(i*3)%11,88+(i*5)%9,105+(i*7)%13,0];q[3]=q[0]+q[2]-q[1];
        return {sourceId:'archive',family:'Si',closeTime:t,tradeDate:'2000-01-03',values:[...q,20+i%3,18+i%2,9+i%3,10+i%2]};
      });
      return window.siGtcDataV12.build('SiH7',obs,rows,{feed:{ticker:'SiH7',kind:'archive'},from:a,until:z}).map(p=>({...p,demo:true}));
    }
  });
  window.siOpenReleaseDemo=()=>{const r=window.siLocalFeed.apply(makeDemo());demoTape=window.siLocalFeed.qualitySnapshot()?.records??null;draw();return r};
  if(!window.siLocalFeed.getState())window.siOpenReleaseDemo();
})();
