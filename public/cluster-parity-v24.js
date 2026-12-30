/* Cluster workspace: observed controls. Price-tick categories and FUTOI family
   observations are deliberately different. No network request or order. */
(() => {
 'use strict';
 const natural=x=>Number.isSafeInteger(x)&&x>=0,validDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const cat=['bid +','ask +','bid −','ask −'],groups=['Физики','Юрики','Не определено'],shortGroups=['Ф','Ю','?'],arrows=['Ф. лонг +','Ф. лонг −','Ф. шорт +','Ф. шорт −'];
 const fmt=x=>Number.isFinite(x)?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:4}).format(x):'—';
 const sign=x=>x==null?'—':(x>0?'+':x<0?'−':'')+fmt(Math.abs(x));
 function accountPoint(p,fy){
   if(!p||!fy?.available||fy.quality==='diagnostic')return [null,null];
   const account=(a,i)=>natural(a?.[i+4])&&natural(a?.[i])&&a[i+4]<=a[i]&&((a[i+4]===0)===(a[i]===0))?a[i+4]:null;
   return [0,1].map(i=>{const before=account(p.input?.previous,i),after=account(p.input?.current,i);return before===null||after===null?null:after-before;});
 }
 // Transparent existing coincidence heuristic; never a trade category. Only
 // the lesser simultaneous increase of two family sides, not attributed to price.
 function approximate(fy){
   if(!fy?.available||fy.quality==='diagnostic'||!Array.isArray(fy.values)||fy.values.length!==4||!fy.values.every(Number.isSafeInteger))return null;
   const [fl,fs,yl,ys]=fy.values,v=[Math.min(fl,ys),Math.min(fs,yl),Math.min(yl,ys)],n=Math.max(...v);
   return n>0?{i:v.indexOf(n),n,quality:fy.quality,family:fy.family,t:fy.t}:null;
 }
 function summary(rows){
   if(!Array.isArray(rows)||!rows.length)return null;
   const a=rows[0],z=rows.at(-1),sum=k=>rows.every(r=>Number.isFinite(r[k]))?rows.reduce((s,r)=>s+r[k],0):null;
   return {n:rows.length,start:a.t,end:z.t,change:Number.isFinite(a.o)&&Number.isFinite(z.p)?z.p-a.o:null,
     pct:Number.isFinite(a.o)&&a.o>0&&Number.isFinite(z.p)?100*(z.p/a.o-1):null,
     high:rows.every(r=>Number.isFinite(r.h))?rows.reduce((m,r)=>Math.max(m,r.h),-Infinity):null,
     low:rows.every(r=>Number.isFinite(r.l))?rows.reduce((m,r)=>Math.min(m,r.l),Infinity):null,
     volume:sum('v'),delta:sum('delta'),oi:Number.isFinite(a.oi0)&&Number.isFinite(z.oi)?z.oi-a.oi0:null};
 }
 if(typeof document==='undefined'){globalThis.siClusterParityMathV24={accountPoint,approximate,summary};if(typeof module!=='undefined')module.exports=globalThis.siClusterParityMathV24;return;}
 const id=s=>document.getElementById(s),node=(tag,s,cls)=>{const a=document.createElement(tag);if(s!=null)a.textContent=s;if(cls)a.className=cls;return a;};
 let cache=null;function invalidate(){cache=null;}
 function points(ticker,rows,a,z,frame,replay,rawRows){
   const api=globalThis.siGtcDataV12,m=globalThis.siFyDualV23,demo=globalThis.siReleaseMarkerDemo?.active?.()===true,edge=replay?rows[z-1]?.t:null,bucket=Math.floor(Date.now()/1000);
   if(!api||!m||frame!==5)return [];
   if(cache&&cache.api===api&&cache.rows===rows&&cache.rawRows===rawRows&&cache.a===a&&cache.z===z&&cache.ticker===ticker&&cache.frame===frame&&cache.replay===replay&&cache.demo===demo&&cache.edge===edge&&cache.bucket===bucket)return cache.points;
   const ps=demo&&!replay?globalThis.siReleaseMarkerDemo.project(rows,a,z):demo?[]:api.project(ticker,rows,a,z,{frame,raw:rawRows,positionsOnly:true,replay:replay?{cutoff:edge}:false});
   const result=rows.slice(a,z).map((b,j)=>{const p=ps[j],fy=m.point(p,b.t,{replay});return {fy,accounts:accountPoint(p,fy),approx:approximate(fy)};});
   cache={api,rows,rawRows,a,z,ticker,frame,replay,demo,edge,bucket,points:result};return result;
 }
 function approxFrame(ticker,rows,a,z,frame,replay,rawRows){
   if(typeof participant==='undefined'||!participant)return null;
   return points(ticker,rows,a,z,frame,replay,rawRows).map(p=>p.approx).map(m=>m&&signalTypes[m.i]&&m.n>=threshold?m:null);
 }
 const approxNames=['≈ФЛ','≈ФШ','≈Ю'];
 function paintApprox(ctx,mm,{width,step,top,height,selected=-1}){
   if(!mm)return;ctx.save();ctx.beginPath();ctx.rect(0,top,width,height);ctx.clip();ctx.fillStyle='#252b36';ctx.fillRect(0,top,width,height);
   ctx.font='10px Arial';ctx.textBaseline='middle';ctx.textAlign='center';let last=-30;
   for(let j=0;j<mm.length;j++){const m=mm[j],x=(j+.5)*step;if(!m||x-last<31||x+12>width)continue;last=x;ctx.fillStyle=m.quality==='verified'?'#ffcd79':'#c6a46f';ctx.fillText(approxNames[m.i],x,top+height/2);}
   if(last<0){ctx.fillStyle='#9caaba';ctx.textAlign='left';ctx.fillText('≈ Совпадения групп: нет данных / фильтр',5,top+height/2);}ctx.restore();
 }
 function approxDetail(m){return m?'<br>≈ Совпадение групп '+approxNames[m.i]+' · '+fmt(m.n)+' контр. (меньший одновременный рост двух сторон семейства). Не категория контрагента и не цена исполнения.':'';}
 const controls=()=>globalThis.siClusterFiltersV24,button=(s,on,fn)=>{const b=node('button',s,'v24-filter');b.type='button';b.setAttribute('aria-pressed',String(!!on));b.classList.toggle('active',!!on);b.onclick=fn;return b;};
 function config(which){
   const api=controls();if(!api)return;const title={clusters:'Фильтры кластеров',accounts:'Счета физлиц',parties:'Физики/юрики'}[which];
   dialog(title,'<section id="cluster-filter-v24"></section>',true);const root=id('cluster-filter-v24');
   function render(focus){
     const s=api.state();root.replaceChildren();let j=0;
     const togg=(label,on,fn)=>{const i=j++,b=button(label,on,()=>{fn();render(i);});b.dataset.control=String(i);return b;};
     const grid=(title,bs)=>{const a=node('section',null,'v24-filter-group');if(title)a.append(node('h4',title));const b=node('div',null,'v24-filter-grid');b.append(...bs);a.append(b);root.append(a);};
     if(which==='clusters'){
       grid('Четыре типа изменения ОИ',cat.map((n,k)=>togg(n,s.flags[k],()=>api.toggleFlag(k))));
       root.append(node('p','Bid — агрессивная продажа; Ask — агрессивная покупка. + рост, − сокращение открытого интереса. Метки строятся только по известному ΔОИ сделки.'));
       grid('Лента', [togg('Показывать на графике',s.ticksOn,api.toggleTape),button('Лента / импорт',false,()=>{D.close();tapeMenu();})]);
     }else if(which==='accounts'){
       grid('',arrows.map((n,k)=>togg(n,s.accounts[k],()=>api.toggleAccount(k))));
       root.append(node('p','ФИЗ · изменение держателей соответствующей стороны по FUTOI семейства в соседних M5; не число новых людей или сделок. Вверх — рост, вниз — сокращение.'));
       const l=node('label','Мин. |Δ держателей| '),input=node('input');input.type='number';input.min='1';input.step='1';input.value=String(s.accountMin);input.onchange=()=>{api.setAccountMin(input.valueAsNumber);input.value=String(api.state().accountMin);};l.append(input);root.append(l);
     }else{
       for(let i=0;i<3;i++)grid(groups[i],cat.map((n,k)=>togg(shortGroups[i]+' '+n,s.masks[i][k],()=>api.toggleParty(i,k))));
       root.append(node('p','Ф/Ю на цене возможны только при явной маркировке пассивной стороны в импортированной ленте. В MOEX ISS категория неизвестна: все её сделки относятся к «?». FUTOI не распределяется по ценам.'));
       grid('Семейство · отдельная ось времени', [togg('≈ Совпадения групп',s.approx,api.toggleApprox)]);
       root.append(node('small','≈ФЛ, ≈ФШ, ≈Ю — существующее условное совпадение одновременного роста двух сторон семейства. Не классификация сделки; алгоритм оригинального сервиса не подтверждён.'));
     }
     if(focus!==undefined)root.querySelector('[data-control="'+focus+'"]')?.focus({preventScroll:true});
   }render();
 }
 let analysis=null,analysisWasOpen=false,analysisScheduled=false;
 function analysisClose(closeDock=true){
   if(!analysis)return;analysis.remove();analysis=null;const old=id('v10-instrument-data');if(old)old.hidden=false;
   const t=id('v10-right-title');if(t)t.textContent='Данные инструмента';
   if(closeDock&&!analysisWasOpen)globalThis.siWorkspaceV10?.close?.('right');
 }
 function refreshAnalysis(){
   if(!analysis)return;const content=analysis.querySelector('[data-a="content"]'),v=typeof bars!=='undefined'?bars.slice(first,Math.min(first+span,limit)):[],m=summary(v);content.replaceChildren();
   analysis.querySelector('[data-a="ticker"]').textContent=typeof contract==='string'?contract:'—';
   if(!m){content.append(node('p','Нет загруженных баров.'));return;}
   const source=globalThis.siLocalFeed?.getState?.();content.append(node('p',(source?.label||'Источник графика')+' · '+m.start+' → '+m.end+' МСК'));
   const fields=[['Свечей',fmt(m.n)],['Цена',sign(m.change)+' ('+(m.pct==null?'—':sign(m.pct)+'%')+')'],['Максимум',fmt(m.high)],['Минимум',fmt(m.low)],['Объём',fmt(m.volume)],['ΔV',sign(m.delta)],['Разность крайних уровней ОИ',sign(m.oi)]];
   if(tf===5){const x=globalThis.siFyDualV23?.frame(contract,bars,first,Math.min(first+span,limit),tf,!id('replay').hidden,raw);fields.push(['Пары ФИЗ/ЮР',fmt(x?.coverage?.available)+' / '+fmt(x?.coverage?.total)]);}
   const dl=node('dl');for(const [k,val] of fields)dl.append(node('dt',k),node('dd',val));content.append(dl,node('p','Расчёт использует только видимые загруженные бары. Разность крайних уровней ОИ — не тиковый профиль; отсутствующие значения не дополняются. Обновить — перерасчёт без запросов к бирже.'));
 }
 function openAnalysis(){
   const w=globalThis.siWorkspaceV10,host=w?.getDock?.('right');if(!host){menu('analysis');return;}
   if(analysis){refreshAnalysis();w.open('right');return;}
   analysisWasOpen=w.getState().rightOpen;w.open('right');const old=id('v10-instrument-data');if(old)old.hidden=true;
   analysis=node('section',null,'v24-analysis');analysis.setAttribute('role','complementary');analysis.setAttribute('aria-label','Анализ');const head=node('header');
   const title=node('strong','▥ АНАЛИЗ'),ticker=node('span');ticker.dataset.a='ticker';const update=button('↻',false,refreshAnalysis);update.title='Обновить анализ видимого диапазона';const close=button('×',false,()=>analysisClose());close.title='Закрыть анализ';head.append(title,ticker,update,close);const content=node('div');content.dataset.a='content';analysis.append(head,content);host.prepend(analysis);
   refreshAnalysis();
 }
 id('v10-right-close')?.addEventListener('click',()=>analysisClose(false));
 const baseDraw=draw;draw=function(...args){const result=baseDraw.apply(this,args);if(analysis&&!analysisScheduled){analysisScheduled=true;requestAnimationFrame(()=>{analysisScheduled=false;if(analysis)refreshAnalysis();});}return result;};
 for(const ev of ['si-feed-changed','si-v11-futoi-changed'])window.addEventListener(ev,()=>{invalidate();if(analysis)refreshAnalysis();});

 const actions=globalThis.siUpgradeActions??={};Object.assign(actions,{clusters:()=>config('clusters'),accounts:()=>config('accounts'),clusterPartiesV24:()=>config('parties'),analysis:openAnalysis,clusterOTCV24:()=>globalThis.siOtcPaneV24?.open?.(),clusterFlowV24:()=>actions.cumulative?.()});
 globalThis.siClusterParityV24=Object.freeze({points,approxFrame,paintApprox,approxDetail,openAnalysis,config});
})();
