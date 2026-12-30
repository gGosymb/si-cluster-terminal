/* Independently implemented local history player. All clocks in Moscow time (UTC+03). */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.siHistoryCoreV24=api;})(globalThis,()=>{
  'use strict';
  const STEP=300000, OFFSET=10800000, TYPES=['future','weekly','monthly','quarterly'], KINDS=['clusters','accounts','positions','options'];
  const fail=m=>{throw Error(m)}, finite=x=>typeof x==='number'&&Number.isFinite(x), positive=x=>finite(x)&&x>0;
  const stamp=ms=>Number.isSafeInteger(ms)?new Date(ms+OFFSET).toISOString().slice(0,19):'';
  function time(x){if(typeof x!=='string'||!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?$/.test(x))return NaN;let t=x.replace(' ','T');if(t.length===16)t+=':00';const ms=Date.parse(t+'+03:00');return Number.isSafeInteger(ms)&&stamp(ms)===t?ms:NaN;}
  function bounded(a,n){if(!Array.isArray(a)||a.length>n)fail('Неверный размер массива записи.');return a;}
  const symbol=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,40}$/.test(x);
  const day=d=>typeof d==='string'&&d.length===10&&Number.isFinite(time(d+'T00:00'));
  const nats=a=>Array.isArray(a)&&a.length===4&&a.every(v=>Number.isSafeInteger(v)&&v>=0);
  function decode(input){
    if(input?.format!=='si-replay-v1'||!symbol(input.underlying))fail('Ожидается архив si-replay-v1 с кодом базового фьючерса.');
    const instruments=new Map();
    for(const s of bounded(input.series,3000)){
      if(!s||!symbol(s.id)||!TYPES.includes(s.type)||instruments.has(s.id)||(s.expiry!=null&&!day(s.expiry))||
        (s.type==='future'&&s.id!==input.underlying)||(s.type!=='future'&&!day(s.expiry)))fail('Проверьте код, тип и экспирацию серии.');
      instruments.set(s.id,Object.freeze({id:s.id,type:s.type,expiry:s.expiry||null}));
    }
    if(instruments.get(input.underlying)?.type!=='future')fail('Базовый фьючерс не найден.');
    const seen=new Set(),bars=[];
    for(const b of bounded(input.bars,150000)){
      const at=time(b?.close),pub=b?.publishedAt==null?at:time(b.publishedAt);
      if(!Number.isFinite(at)||at%STEP||!Number.isFinite(pub)||pub<at||seen.has(at)||![b.open,b.high,b.low,b.last].every(positive)||
        b.high<Math.max(b.open,b.last)||b.low>Math.min(b.open,b.last)||!Number.isSafeInteger(b.volume)||b.volume<0)fail('Некорректный или дублированный бар M5.');
      seen.add(at);bars.push({at,pub,retrospective:b.publishedAt==null,open:b.open,high:b.high,low:b.low,last:b.last,volume:b.volume});
    }
    bars.sort((a,b)=>a.at-b.at);if(!bars.length)fail('В записи нет завершённых баров M5.');
    const layers=[],uniq=new Set();for(const r of bounded(input.layers??[],150000)){
      const at=time(r?.at),pub=time(r?.publishedAt),s=instruments.get(r?.id),data=r?.data;
      if(!s||!KINDS.includes(r.kind)||!Number.isFinite(at)||!Number.isFinite(pub)||pub<at||((r.kind==='options')===(s.type==='future')))fail('Некорректная серия, слой или время публикации.');
      const key=[r.id,r.kind,at,pub].join('|');if(uniq.has(key))fail('Дублированный снимок слоя.');uniq.add(key);
      if(r.kind==='clusters'&&!(Array.isArray(data)&&data.length<=1500&&data.every(p=>Array.isArray(p)&&p.length===2&&positive(p[0])&&Number.isSafeInteger(p[1])&&p[1]>=0)&&new Set(data.map(p=>p[0])).size===data.length))fail('Некорректный профиль объёма.');
      if(['positions','accounts'].includes(r.kind)&&!nats(data))fail('Ожидались четыре отдельных значения ФИЗ/ЮР.');
      if(r.kind==='options'&&!(Array.isArray(data)&&data.length===2&&data.every(positive)&&data[0]<=data[1]))fail('Некорректные двусторонние котировки.');
      layers.push({id:r.id,kind:r.kind,at,pub,data});
    }
    layers.sort((a,b)=>a.at-b.at||a.pub-b.pub);
    return {demo:input.demo===true,underlying:input.underlying,instruments,bars,layers};
  }
  function list(record,type){return [...record.instruments.values()].filter(s=>type==='all'?s.type!=='future':s.type===type).sort((a,b)=>(a.expiry||'').localeCompare(b.expiry||'')||a.id.localeCompare(b.id));}
  const endTime=record=>Math.max(record.bars.at(-1).at,record.bars.reduce((m,b)=>Math.max(m,b.pub),0),record.layers.reduce((m,l)=>Math.max(m,l.pub),0));
  function newRun(record,id,start,end){
    if(!record.instruments.has(id)||![start,end].every(Number.isSafeInteger)||start>end||start<record.bars[0].at||end>endTime(record))fail('Выберите начало и конец внутри диапазона записи.');
    const r={record,id,start,end,now:start,book:[],actionsAt:null};return r;
  }
  function seek(r,value){if(!Number.isSafeInteger(value))fail('Неверное виртуальное время.');r.now=Math.max(r.start,Math.min(r.end,value));return r.now;}
  function step(r){const b=r.record.bars;let low=0,high=b.length;while(low<high){const i=(low+high)>>>1;if(b[i].at<=r.now)low=i+1;else high=i;}return seek(r,low<b.length?Math.min(r.end,b[low].at):r.end);}
  function view(r){
    const visible=[];for(const b of r.record.bars){if(b.at>r.now)break;if(b.pub<=r.now)visible.push(b);}
    const last=visible.at(-1), layers={};for(const l of r.record.layers){if(l.at>r.now)break;
      if(l.pub>r.now||l.id!==(l.kind==='options'?r.id:r.record.underlying))continue;
      if(!last||l.at<last.at||l.at>=last.at+STEP||r.now-last.at>=STEP)continue;
      layers[l.kind]=l;
    }
    const book=r.book.filter(p=>p.enter<=r.now).map(p=>({...p,exit:p.exit!=null&&p.exit<=r.now?p.exit:null,close:p.exit!=null&&p.exit<=r.now?p.close:null}));
    return {visible,last,layers,book};
  }
  function manual(r,op,side='long'){
    if(r.actionsAt!==null&&r.now<r.actionsAt)fail('Сначала вернитесь к времени последнего действия или очистите учебную конструкцию.');
    const v=view(r),future=r.id===r.record.underlying, q=v.layers.options?.data;
    if(future?(!v.last||r.now-v.last.at>=STEP):!q)fail('Нет свежей записанной цены на виртуальное время.');
    const price=way=>future?v.last.last:q[way==='buy'?1:0];
    if(op==='open'){
      if(!['long','short'].includes(side)||r.book.some(p=>p.exit===null))fail('Уже есть открытая учебная позиция.');
      r.book.push({enter:r.now,side,open:price(side==='long'?'buy':'sell'),exit:null,close:null});
    }else if(op==='close'){
      const p=r.book.find(p=>p.exit===null);if(!p)fail('Нет открытой учебной позиции.');p.exit=r.now;p.close=price(p.side==='long'?'sell':'buy');
    }else fail('Неизвестное действие.');
    r.actionsAt=r.now;
  }
  function demo(){
    const base=time('2000-01-03T10:00'), f='Si-DEMO', opts=[['W-DEMO','weekly','2000-01-07'],['M-DEMO','monthly','2000-01-28'],['Q-DEMO','quarterly','2000-03-31']];
    const x={format:'si-replay-v1',demo:true,underlying:f,series:[{id:f,type:'future',expiry:null},...opts.map(([id,type,expiry])=>({id,type,expiry}))],bars:[],layers:[]};
    for(let i=1;i<=16;i++){if(i===7||i===8)continue;const ms=base+i*STEP,at=stamp(ms),late=stamp(ms+7000),v=99+(i*3)%11;
      x.bars.push({close:at,publishedAt:at,open:v,high:v+5,low:v-1,last:v+2,volume:32+i});
      for(const [kind,data] of [['clusters',[[v,16],[v+2,16+i]]],['positions',[50+i,48+i,55+i,57+i]],['accounts',[10,12,8,7]]])x.layers.push({id:f,kind,at,publishedAt:late,data});
      opts.forEach(([id],j)=>x.layers.push({id,kind:'options',at,publishedAt:late,data:[3+j+i/10,3.5+j+i/10]}));
    }return x;
  }
  return Object.freeze({time,stamp,decode,list,endTime,newRun,seek,step,view,manual,demo,STEP});
});
