(() => {
 'use strict';
 let current=null;
 const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
 const vec=(a,n,min=-Infinity)=>Array.isArray(a)&&a.length===n&&a.every(x=>Number.isFinite(x)&&x>=min);
 function map(x,max){if(!x||typeof x!=='object'||Array.isArray(x))throw Error('Неверная таблица');const y=Object.create(null);for(const [k,v] of Object.entries(x)){if(!/^(?:0|[1-9]\d*)$/.test(k)||+k>max||!Number.isFinite(v))throw Error('Неверная запись таблицы');y[k]=v;}return Object.freeze(y);}
 function read(x){if(x?.schema!=='si-calibration/1'||!['local','synthetic'].includes(x.kind)||!validDay(x.cutoff)||!vec(x.betaFlow,5)||!vec(x.largeSi,2,0))throw Error('Неверная схема калибровки');return Object.freeze({kind:x.kind,cutoff:x.cutoff,state:map(x.state,80),pair:map(x.pair,6560),betaFlow:Object.freeze([...x.betaFlow]),largeSi:Object.freeze([...x.largeSi])});}
 function set(x){const m=read(x);if(m.kind!=='local')throw Error('Учебный пример не применяется к рыночному графику');current=m;return m;}
 function get(input){if(input?.syntheticCalibrationDemo===true&&input?.calibration?.kind==='synthetic')return read(input.calibration);return current;}
 globalThis.siGtcFits=Object.freeze({read,set,get,clear:()=>{current=null;}});
})();
