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
  window.siOpenReleaseDemo=()=>window.siLocalFeed.apply(makeDemo());
  if(!window.siLocalFeed.getState())window.siOpenReleaseDemo();
})();
