/* Independent, read-only comparison pane. Primary candles are the only time axis.
   Never switches the main data feed, changes its viewport, or initiates recording. */
(() => {
 'use strict';
 const CODES=Object.freeze(['SiH7','CRH7','CNYRUBF','USDRUBF']),MAX=12000,frames=[5,15,30,60,240,1440];
 const number=Number.isFinite,integer=n=>Number.isSafeInteger(n)&&n>=0,validID=s=>typeof s==='string'&&/^[1-9]\d{0,18}$/.test(s);
 const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 const must=x=>{if(!x)throw Error('Источник вернул несогласованные данные.');};
 const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
 function slot(stamp,frame){
  if(typeof stamp!=='string'||stamp.length!==16||!frames.includes(frame)||!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-4]):[0-5]\d$/.test(stamp))return null;
  const day=stamp.slice(0,10),minute=+stamp.slice(11,13)*60 + +stamp.slice(14,16);
  if(minute>1440)return null;
  const bucket=Math.floor((minute-1)/frame);return {day,minute,bucket,key:day+'/'+bucket};
 }
 function sessionsFor(response,code){
  must(CODES.includes(code)&&Array.isArray(response?.sessions));
  const found=new Set();
  for(const s of response.sessions){
   must(validDay(s?.sessionId)&&s.sessionDate===s.sessionId&&s.coverage==='fragment'&&integer(s.byTicker?.[code]));
   if(s.byTicker[code]>0)found.add(s.sessionId);
  }
  return [...found].sort().reverse();
 }
 function parseDisk(data,code,session){
  must(CODES.includes(code)&&validDay(session)&&data?.ticker===code&&data.sessionId===session&&data.sessionDate===session&&data.coverage==='fragment'&&Array.isArray(data.records)&&data.records.length<=MAX&&integer(data.total)&&data.total>=data.records.length);
  const five=new Map();let prev=null,lastID=null;
  for(const r of data.records){
   must(r?.source==='MOEX ISS'&&r.board==='RFUD'&&r.secid===code&&r.trade_session_date===session&&validDay(r.tradedate)&&typeof r.tradetime==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[.]\d{1,9})?$/.test(r.tradetime)&&validID(r.recno)&&validID(r.tradeno)&&number(r.price)&&r.price>0&&integer(r.quantity)&&r.quantity>0&&(r.openposition===null||integer(r.openposition)));
   const rec=BigInt(r.recno);must(lastID===null||lastID<rec);
   const at=r.tradedate+' '+r.tradetime.slice(0,8)+'.'+(r.tradetime.split('.')[1]||'').padEnd(9,'0');
   const minute=+r.tradetime.slice(0,2)*60 + +r.tradetime.slice(3,5);
   const stamp=r.tradedate+' '+hhmm(5*Math.floor(minute/5)+5);
   let v=five.get(stamp);if(!v)five.set(stamp,v={t:stamp,at:'',p:null,doi:0,known:0,n:0});
   // RECNO is the sequencing key, not TRADENO. Keep the last actual print in clock time.
   if(at>=v.at){v.at=at;v.p=r.price;}v.n++;
   if(prev&&prev.at<=at&&prev.day===r.tradedate&&prev.off===0&&r.offmarketdeal===0&&r.gap_before!==true&&lastID+1n===rec&&integer(prev.oi)&&integer(r.openposition)){
    v.known++;v.doi+=r.openposition-prev.oi;
   }
   prev={at,day:r.tradedate,off:r.offmarketdeal,oi:r.openposition};lastID=rec;
  }
  return {bars:[...five.values()].sort((a,b)=>a.t.localeCompare(b.t)).map(v=>({t:v.t,p:v.p,doi:v.n===v.known?v.doi:null})),count:data.records.length,total:data.total};
 }
 function parseArchive(rows){
  must(Array.isArray(rows)&&rows.length>0&&rows.length<=25000);
  let prev='';
  return rows.map(r=>{must(Array.isArray(r)&&!!slot(r[0],5)&&validDay(r[0].slice(0,10))&&r[0]>prev&&number(r[4])&&r[4]>0);prev=r[0];return {t:r[0],p:r[4],oi0:integer(r[8])?r[8]:null,oi:integer(r[9])?r[9]:null};});
 }
 function indexFive(rows,frame){
  const out=new Map();for(const b of rows){const s=slot(b.t,frame);if(!s)continue;let group=out.get(s.key);if(!group)out.set(s.key,group=[]);group.push(b);}return out;
 }
 function align(base,frame,index,metric){
  return base.map(b=>{
   if(!index){const v=b?.[metric];return number(v)?v:null;}
   const s=slot(b?.t,frame),list=s&&index.get(s.key);if(!list)return null;
   let first=null,last=null,sum=0,all=true;
   // Higher frame labels in the original chart are the latest OBSERVED M5 close.
   // Do not leak later observations into a truncated frame (or historical replay).
   for(const v of list){if(v.t>b.t)break;first??=v;last=v;if(number(v.doi))sum+=v.doi;else all=false;}
   if(!last)return null;if(metric==='p')return last.p;
   if(Object.hasOwn(first,'oi0'))return integer(first.oi0)&&integer(last.oi)?last.oi-first.oi0:null;
   return all?sum:null;
  });
 }
 function chooseSource(code,days,session,baseDay){
  if(days.includes(session))return session;
  // A session date is a label, NOT the calendar date of all its prints. The join
  // always uses TRADEDATE+TRADETIME. This heuristic only selects the initial menu item.
  if(days.includes(baseDay))return baseDay;
  if(code==='SiH7'&&baseDay>='2026-12-17'&&baseDay<='2026-12-28')return 'builtin';
  return days[0]||(code==='SiH7'?'builtin':'');
 }
 const helpers={slot,parseDisk,parseArchive,sessionsFor,indexFive,align,chooseSource};
 if(typeof document==='undefined'){globalThis.siCompareV10Math=helpers;return;}
 const $=s=>document.getElementById(s),fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:5}),f=n=>number(n)?fmt.format(n):'—';
 const options=(select,items)=>{select.replaceChildren(...items.map(([v,t])=>new Option(t,v)));};
 const pane=()=>$('v10-compare-dock');
 const el=(tag,cls)=>Object.assign(document.createElement(tag),cls?{className:cls}:{});
 const app={host:null,open:false,code:'base',metric:'doi',baseCode:'',session:'',dataset:null,index:null,ifrm:0,req:0,ctrl:null,phase:'',note:'',days:[],timer:0,raf:0,owner:null,mouse:null,model:null,last:null,builtin:null};
 let barsEl,codeEl,metricEl,sessionEl,refreshEl,metaEl,infoEl,liveEl,grid,cross,obs;
 function build(){
  const host=pane();if(!host)return false;if(app.host===host)return true;app.host=host;
  host.innerHTML='<div class="v10-c-head"><strong>Сравнение</strong><label><span class="v10-c-sr">Второй контракт</span><select id="v10-c-ticker"></select></label><label><span class="v10-c-sr">Показатель</span><select id="v10-c-metric"><option value="doi">ΔОИ</option><option value="p">Цена</option></select></label><label><span class="v10-c-sr">Источник второго контракта</span><select id="v10-c-session" hidden></select></label><button id="v10-c-refresh" title="Перечитать локальный архив" aria-label="Перечитать локальный архив" hidden>↻</button><span id="v10-c-readout"></span></div><div class="v10-c-box"><canvas id="v10-c-chart" tabindex="0" aria-label="Второй график. Курсор времени связан с основным. Стрелки вправо и влево выбирают бар."></canvas><div id="v10-c-empty"></div></div><div id="v10-c-meta"></div>';
  barsEl=$('v10-c-chart');codeEl=$('v10-c-ticker');metricEl=$('v10-c-metric');sessionEl=$('v10-c-session');refreshEl=$('v10-c-refresh');metaEl=$('v10-c-meta');infoEl=$('v10-c-empty');liveEl=$('v10-c-readout');grid=barsEl.getContext('2d');
  options(codeEl,[['base','Основной тикер'],...CODES.map(v=>[v,v])]);codeEl.value=app.code;metricEl.value=app.metric;
  codeEl.onchange=()=>{app.code=codeEl.value;app.session='';app.metric=app.code==='base'||app.code===app.baseCode?'doi':'p';metricEl.value=app.metric;source(true);};
  metricEl.onchange=()=>{app.metric=metricEl.value;dirty();};
  sessionEl.onchange=()=>{app.session=sessionEl.value;loadDataset();};
  refreshEl.onclick=()=>source(true);
  const main=$('chart');cross=el('div','v10-c-guide');cross.hidden=true;cross.setAttribute('aria-hidden','true');main?.after(cross);
  main?.addEventListener('pointermove',e=>{if(!app.open)return;setCursor('main',e.clientX);schedule();},{passive:true});
  main?.addEventListener('pointerleave',()=>clearCursor('main'));
  main?.addEventListener('pointercancel',()=>clearCursor('main'));
  barsEl.addEventListener('pointermove',e=>setCursor('secondary',e.clientX),{passive:true});
  barsEl.addEventListener('pointerleave',()=>clearCursor('secondary'));
  barsEl.addEventListener('pointercancel',()=>clearCursor('secondary'));
  barsEl.addEventListener('blur',()=>clearCursor('secondary'));
  barsEl.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;e.preventDefault();if(e.key==='Escape')return clearCursor('secondary');const n=app.model?.values.length;if(!n)return;app.owner='secondary';app.mouse=Math.min(n-1,Math.max(0,(app.mouse??(n-1))+(e.key==='ArrowRight'?1:-1)));paint();});
  for(const t of ['wheel','pointerup'])main?.addEventListener(t,schedule,{passive:true});
  for(const t of ['si-feed-changed','si-disk-recorder-changed'])window.addEventListener(t,()=>{if(app.open)dirty();});
  obs=new ResizeObserver(()=>{if(app.open)dirty();});obs.observe(barsEl);if(main)obs.observe(main);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){clearCursor();stopTimer();}else if(app.open){timer();dirty();}});
  return true;
 }
 function timer(){stopTimer();if(app.open&&!document.hidden)app.timer=setInterval(schedule,180);}
 function stopTimer(){clearInterval(app.timer);app.timer=0;}
 function dirty(){app.last=null;schedule();}
 function schedule(){if(!app.open||app.raf||document.hidden)return;app.raf=requestAnimationFrame(()=>{app.raf=0;update();});}
 function visible(){return app.open&&app.host&&!app.host.hidden&&barsEl.clientWidth>0&&barsEl.clientHeight>0;}
 const current=()=>typeof contract==='string'?contract:'';
 const same=()=>app.code==='base'||app.code===current();
 const label=()=>document.getElementById('source')?.textContent?.trim().slice(0,95)||'Загруженные бары';
 const baseEnd=()=>typeof bars!=='undefined'&&typeof first==='number'&&typeof span==='number'?bars[Math.min(bars.length,first+span,typeof limit==='number'?limit:bars.length)-1]?.t?.slice(0,10):'';
 function abort(){app.req++;if(app.ctrl)app.ctrl.abort();app.ctrl=null;}
 async function localRead(command,signal){
  if(location.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(location.hostname))throw Error('Доступно только через локальный сервер.');
  const r=await fetch('/api/recorder',{method:'POST',mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
  if(!r.ok)throw Error('Архив записи недоступен (HTTP '+r.status+').');return r.json();
 }
 function setPhase(phase,note){app.phase=phase;app.note=note||'';app.dataset=null;app.index=null;app.ifrm=0;dirty();}
 function listSources(){
  const items=app.days.map(s=>[s,'Диск · '+s]);if(app.code==='SiH7')items.push(['builtin','Архив M5 · SiH7']);
  options(sessionEl,items.length?items:[['','Нет архива']]);sessionEl.value=app.session;sessionEl.disabled=items.length===0;
 }
 async function source(force=false){
  if(!app.open||!build())return;
  app.baseCode=current();const self=same();sessionEl.hidden=refreshEl.hidden=self;clearCursor();
  abort();if(self){setPhase('main','');return;}
  if(!force&&app.dataset){dirty();return;}
  const code=app.code,seq=app.req,ctl=new AbortController();app.ctrl=ctl;app.days=[];options(sessionEl,[['','Чтение…']]);sessionEl.disabled=true;
  setPhase('loading','Читаем список локальных сессий…');
  let error='',days=[];try{days=sessionsFor(await localRead({action:'sessions'},ctl.signal),code);}catch(e){if(seq!==app.req)return;error='Не удалось прочитать список сессий.';}
  if(seq!==app.req||!app.open||same())return;app.days=days;
  const old=app.session;app.session=old==='builtin'&&code==='SiH7'?'builtin':chooseSource(code,app.days,old,baseEnd());
  listSources();if(!app.session)return setPhase('empty',error||'На диске пока нет записей по '+code+'.');await loadDataset();
 }
 async function loadDataset(){
  abort();const code=app.code,sid=app.session,seq=app.req,ctl=new AbortController();app.ctrl=ctl;
  setPhase('loading','Загрузка второго ряда…');
  try{
   let d;
   if(sid==='builtin'&&code==='SiH7'){
    if(!app.builtin){
     const r=await fetch('data/SiH7.bin',{mode:'same-origin',credentials:'omit',redirect:'error',signal:AbortSignal.any([ctl.signal,AbortSignal.timeout(20000)])});must(r.ok&&r.body);
     const arr=parseArchive(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json());app.builtin={bars:arr,source:'Встроенный архив SiH7 · M5 · '+f(arr.length)+' баров'};
    }d=app.builtin;
   }else{
    const archive=await localRead({action:'read',sessionId:sid,ticker:code,limit:MAX},ctl.signal);
    d=parseDisk(archive,code,sid);d.source='Диск MOEX ISS · сессия '+sid+' · последние '+f(d.count)+' из '+f(d.total)+' записанных сделок · фрагмент';
   }
   if(seq!==app.req||!app.open||same())return;
   app.dataset=d;app.phase='ready';app.note='';app.index=null;app.ifrm=0;dirty();
  }catch{if(seq===app.req&&app.open)setPhase('error','Не удалось прочитать выбранный архив. Обновите список или выберите другую сессию.');}
 }
 function update(){
  if(!visible()){if(cross)cross.hidden=true;return;}
  const code=current();if(code!==app.baseCode){app.baseCode=code;source(true);return;}
  const primary=typeof bars!=='undefined'?bars:null,start=typeof first==='number'?first:0,frame=typeof tf==='number'?tf:5;
  const length=primary?Math.min(typeof span==='number'?span:0,Math.min(primary.length,typeof limit==='number'?limit:primary.length)-start):0;
  const w=barsEl.clientWidth,h=barsEl.clientHeight,dpr=Math.min(window.devicePixelRatio||1,3),mainW=$('chart')?.clientWidth||w;
  const props=[primary,start,length,frame,w,h,mainW,dpr,app.code,app.metric,app.session,app.phase,app.dataset,label()];
  if(app.last&&props.every((v,i)=>v===app.last[i]))return;
  app.last=props;
  const view=primary&&length>0?primary.slice(start,start+length):[];
  const dataset=app.dataset,isMain=same();
  if(dataset&&frame!==app.ifrm){app.index=indexFive(dataset.bars,frame);app.ifrm=frame;}
  const values=isMain||dataset?align(view,frame,isMain?null:app.index,app.metric):[];
  const avail=values.reduce((n,v)=>n+Number(number(v)),0);
  const noun=app.metric==='doi'?'ΔОИ':'Цена',symbol=isMain?code:app.code,source=isMain?label()+' · бары основного графика':dataset?.source||'Локальный источник';
  const dateRange=dataset?.bars?.length?dataset.bars[0].t+' … '+dataset.bars.at(-1).t+' МСК':'';
  const origin=source+(dateRange?' · '+dateRange:'');
  metaEl.textContent=(symbol||'—')+' · '+origin+(view.length?' · '+avail+'/'+view.length+' баров в окне':'');
  metaEl.title=metaEl.textContent+(app.metric==='doi'?' · Неизвестная ΔОИ не равна нулю.':' · Пропуски не заполняются.');
  let message='';if(!view.length)message='На основном графике нет баров.';
  else if(!isMain&&app.phase!=='ready')message=app.note;
  else if(!avail)message=app.metric==='doi'?'Нет известных ΔОИ в этом окне. Попробуйте «Цена».':'Нет цен в выбранном интервале основного графика.';
  infoEl.textContent=message;infoEl.hidden=!message;
  const plot=Math.max(1,w*(mainW-(mainW<650?55:74))/Math.max(1,mainW));
  const index=Math.max(0,Math.min((app.mouse??(values.length-1)),values.length-1));if(app.mouse!==null)app.mouse=index;
  barsEl.width=Math.max(1,Math.round(w*dpr));barsEl.height=Math.max(1,Math.round(h*dpr));
  app.model={view,values,plot,w,h,dpr,noun,frame,avail,code:symbol};paint();
 }
 function clearCursor(owner){if(owner&&owner!==app.owner)return;app.owner=null;app.mouse=null;if(cross)cross.hidden=true;if(app.open&&app.model)paint();}
 function setCursor(owner,x){
  if(!visible()||!app.model)return;
  const m=app.model,where=owner==='main'?$('chart'):barsEl;if(!where)return;
  const box=where.getBoundingClientRect(),at=(x-box.left)/Math.max(1,box.width);
  if(at<0||at>=m.plot/m.w)return clearCursor(owner);
  app.mouse=Math.min(m.view.length-1,Math.floor(at*m.w/m.plot*m.view.length));app.owner=owner;paint();
 }
 function paint(){
  const m=app.model;if(!m||!grid||!visible())return;
  const {w,h,plot,dpr,view,values,avail}=m,delta=app.metric==='doi',n=view.length,ctx=grid;
  const bottom=Math.max(12,h-20),top=10;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);ctx.font='11px system-ui, sans-serif';ctx.textBaseline='middle';
  let lo=delta?0:Infinity,hi=delta?0:-Infinity;for(const v of values)if(number(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}
  const line=(x,y,x2,y2,c)=>{ctx.beginPath();ctx.strokeStyle=c;ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();};
  const text=(s,x,y,color,align='left')=>{ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(s,x,y);};
  if(avail){
   if(lo===hi){const eps=delta?Math.max(1,Math.abs(lo)*.01):Math.max(Math.abs(lo)*.00005,.00001);lo-=eps;hi+=eps;}
   const y=v=>bottom-(v-lo)/(hi-lo)*Math.max(1,bottom-top);
   for(const v of [hi,lo]){line(0,y(v),plot,y(v),'#283649');text(f(+v.toPrecision(8)),w-3,y(v),'#a6b1c6','right');}
   const x=i=>(i+.5)*plot/n;if(delta)line(0,y(0),plot,y(0),'#3c4a60');
   ctx.save();ctx.beginPath();ctx.rect(0,0,plot,bottom+1);ctx.clip();
   // Rendering is pixel-bounded even at "show all"; preserve extremes, holes and unknown vs 0.
   let bucket=null;const flush=()=>{if(!bucket)return;const {x:a,lo:l,hi:k,last}=bucket;
    if(delta){for(const v of (k===l?[k]:[k,l])){if(v===0)continue;ctx.fillStyle=v>0?'#44c4ad':'#ee818e';ctx.fillRect(a-Math.min(11,plot/n*.34),Math.min(y(v),y(0)),Math.max(1,Math.min(22,plot/n*.68)),Math.max(1,Math.abs(y(v)-y(0))));}if(l===0&&k===0){ctx.fillStyle='#adb9cd';ctx.fillRect(a-1,y(0)-.5,2,1);}}
    else{if(k!==l)line(a,y(l),a,y(k),'#77b9ff');ctx.fillStyle='#77b9ff';ctx.fillRect(a-.8,y(last)-.8,1.6,1.6);}
   };
   let prior=null;for(let i=0;i<values.length;i++){const v=values[i];
    if(!number(v)){flush();bucket=null;prior=null;continue;}
    const xx=x(i),pixel=Math.floor(xx),timestamp=view[i].t;
    if(!bucket||bucket.pixel!==pixel){const next={pixel,x:xx,lo:v,hi:v,last:v};if(bucket){flush();
       if(!delta&&prior){const ka=slot(prior,m.frame),kb=slot(timestamp,m.frame);if(ka&&kb&&ka.day===kb.day&&kb.bucket===ka.bucket+1)line(bucket.x,y(bucket.last),xx,y(v),'#77b9ff');}}
     bucket=next;
    }else{bucket.lo=Math.min(bucket.lo,v);bucket.hi=Math.max(bucket.hi,v);bucket.last=v;}prior=timestamp;
   }flush();ctx.restore();
  }
  if(n){text(view[0].t,3,h-9,'#94a6c1');if(plot>310)text(view.at(-1).t,plot-3,h-9,'#94a6c1','right');}
  const i=app.mouse!==null&&app.mouse>=0&&app.mouse<n?app.mouse:n-1;
  liveEl.textContent=i<0?'':(app.mouse===null?'':view[i].t+' · ')+m.noun+' '+f(values[i]);
  if(app.mouse!==null&&i>=0){
   const x=(i+.5)*plot/n;ctx.setLineDash([3,3]);line(x,0,x,bottom,'#a4b9d1');ctx.setLineDash([]);
   if(cross&&app.owner==='secondary'){const main=$('chart');cross.hidden=false;cross.style.left=main.offsetLeft+x/w*main.clientWidth+'px';}else if(cross)cross.hidden=true;
  }else if(cross)cross.hidden=true;
 }
 function open(){if(!build())return false;app.open=true;app.host.hidden=false;source(true);timer();dirty();window.dispatchEvent(new CustomEvent('si-compare-v10-change',{detail:{open:true}}));return true;}
 function close(){abort();stopTimer();if(app.raf)cancelAnimationFrame(app.raf);app.raf=0;app.open=false;clearCursor();if(app.host)app.host.hidden=true;app.model=null;app.last=null;window.dispatchEvent(new CustomEvent('si-compare-v10-change',{detail:{open:false}}));}
 window.siCompareV10=Object.freeze({open,close,refresh:()=>{if(app.open)source(true);},isOpen:()=>app.open});
})();
