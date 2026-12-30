'use strict';
const $=s=>document.querySelector(s), id=s=>$('#'+s),c=id('chart'),ctx=c.getContext('2d'),up='#26b5a4',down='#f25b66',blue='#71adff',grid='#242a38',mute='#97a3ba';
const icons={
history:'M4 5v5h5 M4 10a8.6 8.6 0 1 1 .8 6M12 7v5l3 2',
risk:'M3 19h18M5 15l5-6 4 3 6-8M15 4h5v5',
ruler:'M2 16L16 2l6 6L8 22zM7 11l3 3m1-7 3 3m1-7 3 3',
rect:'M3 5h18v14H3z',level:'M3 6h18M3 12h18M3 18h18',
clusters:'M10 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0M13 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M10 7l5 1M8 9l2 6m3 1 4-5',
accounts:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 20a7 7 0 0 1 14 0M17 7h5m-2.5-2.5v5',
fy:'M3 4h7v16H3zM14 4h7v16h-7zM3 10h7m4 5h7',
analysis:'M2 20h20M5 17V9h3v8m3 0V4h3v13m3 0v-6h3v6',
more:'M4 12h1m6 0h1m6 0h1'};
const tools={history:'История',risk:'Риск / прибыль',ruler:'Линейка',rect:'Прямоугольник',level:'Уровни',clusters:'Кластеры',accounts:'Счета',fy:'Ф/Ю',analysis:'Анализ',more:'Ещё'};
const labels=['Объём','Дельта','Δ ОИ','ОИ','Ф/Ю 1 · ретро','Счета · ретро','OTC','Ф/Ю ×2'],groups=['Физики · лонг','Физики · шорт','Юрики · лонг','Юрики · шорт'];
const fmt=x=>x==null||!Number.isFinite(x)?'—':x.toLocaleString('ru-RU',{maximumFractionDigits:4}),sg=x=>x>0?'+'+fmt(x):fmt(x),short=x=>Math.abs(x)>=1e6?+(x/1e6).toFixed(2)+'м':Math.abs(x)>=1000?+(x/1000).toFixed(1)+'к':fmt(x),clamp=(n,a,b)=>Math.max(a,Math.min(n,b)),color=v=>v<0?down:up,dt=s=>s.slice(8,10)+'.'+s.slice(5,7)+(s.length>10?' '+s.slice(11):''),nfmt=(x)=>x.toFixed(2).replace('.',',');
let raw=[],bars=[],contract='',limit=0,span=1,first=0,tf=5,mode=globalThis.siFyDualV23?7:0,group=0,cumu=false,flags=[true,true,true,true],threshold=0,marks=[],active='',popup='',drag=null,pointer=null,timer,toastTimer,serial=0;
let W,H,X,Y,T,B,dx,lo,hi,px,py,ix,price;
const notify=t=>{clearTimeout(toastTimer);id('toast').textContent=t;id('toast').hidden=false;toastTimer=setTimeout(()=>id('toast').hidden=true,3200)};
id('tools').innerHTML=Object.entries(tools).map(([k,v])=>(['ruler','clusters','analysis'].includes(k)?'<hr>':'')+'<button id="'+k+'" title="'+v+'" aria-label="'+v+'"><svg viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>'+(['ruler','rect','level'].includes(k)?'':v)+'</button>').join('');
id('ticker').innerHTML=catalog.map(([k,a,b])=>'<option title="'+a+' — '+b+'">'+k+'</option>').join('');
function range(){if(online)return providerDates();const item=catalog[id('ticker').selectedIndex];if(!item){for(const k of ['start','end'])Object.assign(id(k),{min:'',max:'',value:''});return}let [,a,b]=item;for(let k of ['start','end'])Object.assign(id(k),{min:a,max:b,value:k==='start'?a:b})}
function aggregate(rows,tf){
 let out=[],prev=null,b;
 for(let a of rows){
 let [t,o,h,l,p,v,buy,sell,oi0,oi]=a,min=+t.slice(11,13)*60 + +t.slice(14),key=t.slice(0,10)+'/'+Math.floor((min-1)/tf);
 if(key!==prev){prev=key;out.push(b={key,t,o,h,l,p,v:0,buy:0,sell:0,oi0,oi})}
 b.t=t;b.h=Math.max(h,b.h);b.l=Math.min(l,b.l);b.p=p;b.v+=v;b.oi=oi;b.doi=oi==null||b.oi0==null?null:oi-b.oi0;
 b.buy=buy==null||b.buy==null?null:b.buy+buy;b.sell=sell==null||b.sell==null?null:b.sell+sell;b.delta=b.buy==null||b.sell==null?null:b.buy-b.sell;
 b.f=a.slice(10)
 }
 for(let [i,b] of out.entries()){
 const last=out[i-1];b.change=b.f.map((x,j)=>x==null||last?.f[j]==null|| (tf<1440 && Date.parse(b.t.replace(' ','T')+'Z')-Date.parse(last.t.replace(' ','T')+'Z')>tf*60000)?null:x-last.f[j])
 }
 return out
}
function restoreFilters(){if(!bars.length)return;id('ticker').value=contract;range();id('tf').value=tf;id('start').value=bars[0].t.slice(0,10);id('end').value=bars.at(-1).t.slice(0,10)}
async function load(reset=false){if(online)return refreshMarket(reset);
 if(!catalog.length){id('count').textContent='Нет встроенной истории';return;}
 let k=id('ticker').value,a=id('start').value,z=id('end').value,seq=++serial;
 if(!a||!z||a>z){restoreFilters();return notify('Проверь даты начала и окончания')}
 try{
 let rows=raw;
 if(contract!==k){id('count').textContent='Загрузка…';
 const r=await fetch('data/'+k+'.bin');if(!r.ok)throw Error();
 rows=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()}
 if(seq!==serial)return;
 const part=rows.filter(v=>v[0].slice(0,10)>=a&&v[0].slice(0,10)<=z);
 if(!part.length){restoreFilters();id('count').textContent=fmt(bars.length)+' баров';return notify('Нет баров за этот период. Сохранён прежний график')}
 pause();id('replay').hidden=true;closeMenu();pointer=null;active='';drag=null;
 let t=+id('tf').value;if(contract!==k||t!==tf||reset)marks=[];
 if(contract!==k)resetInstrument();contract=k;raw=rows;tf=t;bars=aggregate(part,t);indexTicks();indexOTC();limit=bars.length;
 id('count').textContent=fmt(limit)+' баров';home();buttons();restoreMarks();renderPage()
 }catch(err){restoreFilters();id('count').textContent='Ошибка';notify('Не удалось прочитать архив. Повтори загрузку в современном браузере.')}
}
function home(){resetPriceScaleV17(false);span=Math.min(limit,innerWidth<650?76:190);first=limit-span;draw()}
function zoom(f,r=0.5){if(!bars.length)return;let n=clamp(Math.round(span*f),Math.min(8,limit),limit);first=clamp(Math.round(first+(span-n)*r),0,limit-n);span=n;pointer=null;draw()}
function buttons(){
 const groupFlagsV21=globalThis.siParticipantMarkersV21?.enabled||flags;
 for(let k in tools)id(k).classList.toggle('active',k===active||k===popup||(k==='clusters'&&groupFlagsV21.some(Boolean))||(k==='history'&&!id('replay').hidden)||((mode===4||mode===7)&&k==='fy')||(mode===5&&k==='accounts'));
 id('clusters').querySelector('em')?.remove();if(groupFlagsV21.some(Boolean))id('clusters').insertAdjacentHTML('beforeend','<em>'+groupFlagsV21.filter(Boolean).length+'</em>');
 const lastValue=id('val')?.textContent||'';id('tabs').classList.add('fy-tabs-v23');id('tabs').innerHTML=[7,...labels.slice(0,7).map((_,i)=>i)].map(i=>'<button data-tab="'+i+'" class="'+(mode===i?'active':'')+'"'+(i===7?' aria-label="Две гистограммы ФИЗ и ЮР"':'')+'>'+labels[i]+'</button>'+((i===7&&mode===7)?'<button type="button" id="fy-data-v23">Данные Ф/Ю</button>':'')).join('')+'<span id="val">'+lastValue+'</span>';
}
function line(x,y,a,b,s,w=1,d=[]){ctx.beginPath();ctx.setLineDash(d);ctx.strokeStyle=s;ctx.lineWidth=w;ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();ctx.setLineDash([])}
function box(x,y,w,h,s){ctx.fillStyle=s;ctx.fillRect(x,y,w,h)}
function text(v,x,y,s=mute,align='left',size=12,bold=false){ctx.fillStyle=s;ctx.font=(bold?'bold ':'')+size+'px Arial';ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(v,x,y)}
function axis(y,v,s){box(X,y-10,W-X,20,s);text(v,(W+X)/2,y,'#fff','center',13)}
function resize(){let r=devicePixelRatio||1;W=c.clientWidth;H=c.clientHeight;c.width=W*r;c.height=H*r;ctx.setTransform(r,0,0,r,0,0);draw()}
function metric(b){if((mode===4||mode===5)&&!id('replay').hidden)return null;if(mode===6)return otc.get(b.key)??null;return [b.v,b.delta,b.doi,b.oi,(cumu?b.f:b.change)[group],(cumu?b.f:b.change)[4+group]][mode]}
// Touch tooltip selection is ephemeral and scoped to the current viewport.
let tapV21=null,pinV21=null;
function clearPinV21(redraw=false){
 if(pinV21){pinV21=null;pointer=null;if(redraw)draw();}
}
function draw(){
 if(pinV21&&(pinV21.rows!==bars||pinV21.tf!==tf||pinV21.first!==first||pinV21.span!==span||pinV21.limit!==limit||pinV21.w!==W||pinV21.h!==H||pinV21.ticker!==contract||pinV21.replay!==!id('replay').hidden))clearPinV21();
 if(!bars.length||!W||H<75||!c.clientWidth)return;
 const small=W<650,view=bars.slice(first,first+span),last=view.at(-1),sel=pointer?view[clamp(Math.floor(pointer.x/((W-(small?55:74))/span)),0,span-1)]:last;
 X=W-(small?55:74);B=H-24;const dual=mode===7?globalThis.siFyDualV23:null,dualGeometry=dual?.geometry(B);Y=dualGeometry?.priceBottom??B-clamp(H*.215,80,200);T=Math.min(Y*.24,64);dx=X/span;
 const fyFrame=dual?.frame(contract,bars,first,Math.min(first+span,limit),tf,!id('replay').hidden,raw);
 const marksV21=globalThis.siParticipantMarkersV21, mf=marksV21?.frame(contract,bars,first,Math.min(first+span,limit),tf,!id('replay').hidden,raw);
 const railTop=W<650?50:53, railHeight=mf&&Y>=150?Math.min(72,Math.max(40,Math.floor((Y-80-railTop)/4)*4)):0;
 if(railHeight)T=Math.max(T,railTop+railHeight+7);
 const approx=globalThis.siClusterParityV24?.approxFrame(contract,bars,first,Math.min(first+span,limit),tf,!id('replay').hidden,raw),approxRail=approx&&Y-T>=52?{top:T,height:16}:null;if(approxRail)T+=16;
 id('zoom').style.bottom=(H-Y+8)+'px';id('tabs').style.top=Y+5+'px';
 const mx=Math.max(...view.map(b=>b.h)),mn=Math.min(...view.map(b=>b.l)),pad=Math.max(priceStep()*2,(mx-mn)*.09);hi=mx+pad;lo=mn-pad*1.7;
 const riskV15=globalThis.siRiskOverlayV15,nativeV15=riskV15?.chartContext();
 syncPriceContextV17();
 const fitV15=nativeV15&&riskV15.priceBounds(lo,hi,nativeV15);if(fitV15){lo=fitV15.lo;hi=fitV15.hi;}else if(manualYV17){lo=manualYV17.lo;hi=manualYV17.hi;}
 const rpBounds=globalThis.siRiskPlanUI?.bounds(lo,hi);if(rpBounds){lo=rpBounds.lo;hi=rpBounds.hi;}
 px=i=>(i-first+.5)*dx;py=p=>T+(hi-p)/(hi-lo)*(Y-T);ix=x=>clamp(first+Math.floor(x/dx),first,first+span-1);price=y=>roundP(hi-(y-T)/(Y-T)*(hi-lo));
 ctx.clearRect(0,0,W,H);box(0,Y,W,H-Y,'#171c2a');
 let inc=(hi-lo)/Math.max(2,Math.floor((Y-T)/55)),pow=10**Math.floor(Math.log10(inc));inc=Math.max(priceStep(),pow*[1,2,2.5,5,10].find(v=>v*pow>=inc));
 for(let p=Math.ceil(lo/inc)*inc;p<=hi;p+=inc){line(0,py(p),X,py(p),grid);text(fmt(p),W-9,py(p),mute,'right',small?11:13)}
 let labelAt=-100;
 for(let i=first;i<first+span;i++){
 let b=bars[i],x=px(i),day=b.t.slice(0,10)!==bars[i-1]?.t.slice(0,10),tick=Math.max(1,Math.ceil((small?67:96)/dx));
 if(day||i%tick===0){
 if(x-labelAt<(small?54:75)||x>X-20)continue;
 let t=day||tf>=1440||tick*tf>=900?dt(b.t).slice(0,5):b.t.slice(11);
 if(x<22)continue;line(x,0,x,B,day?'#343a4b':grid);text(t,x,H-11,day?'#d4d9e7':mute,'center');labelAt=x}
 }
 line(X,0,X,B,'#34394b');line(0,Y,W,Y,'#363d50');line(0,B,W,B,grid);
 const vals=view.map(metric),non=vals.filter(v=>v!=null),isAbs=mode===3||(mode===4||mode===5)&&cumu;
 let vmin=isAbs?Math.min(...non):Math.min(0,...non),vmax=isAbs?Math.max(...non):Math.max(0,...non),vy=v=>B-3-(B-Y-44)*(v-vmin)/Math.max(1,vmax-vmin);
 if(!dual&&non.length){text(short(vmax),W-7,Y+42,mute,'right');if(B-Y>86)text(short(vmin),W-7,B-9,mute,'right');line(0,vy(isAbs?vmin:0),X,vy(isAbs?vmin:0),'#333b4e')}
 else if(!dual)text((mode===4||mode===5)&&!id('replay').hidden?'Ретроспективный ряд скрыт в повторе':'Нет данных за видимый период',X/2,(B+Y+31)/2,mute,'center');
 ctx.save();ctx.beginPath();ctx.rect(0,0,X,B);ctx.clip();
 const riskFrameV15=nativeV15&&riskV15.frame({...nativeV15,ctx,first,span,px,py,dx,low:lo,high:hi,right:X,top:T,bottom:Y,dpr:devicePixelRatio||1});riskFrameV15?.under();
 const w=clamp(dx*.69,1,32);
 for(let [j,b] of view.entries()){
 let x=px(first+j),s=color(b.p-b.o),v=vals[j];
   if(!dual&&v!=null){if(isAbs){if(vals[j-1]!=null)line(x-dx,vy(vals[j-1]),x,vy(v),blue,1.6);box(x-1,vy(v)-1,2,2,blue)}
 else box(x-w/2,vy(0),w,vy(v)-vy(0),(mode===0?s:color(v))+'bd')}
 }
 // Off-screen candles must never paint over volume. Its scale is independent.
 ctx.save();ctx.beginPath();const priceTopV17=manualYV17?T:0;ctx.rect(0,priceTopV17,X,Y-priceTopV17);ctx.clip();
 for(let [j,b] of view.entries()){
 let x=px(first+j),s=color(b.p-b.o);
 line(x,py(b.h),x,py(b.l),s,Math.min(1.3,dx));box(x-w/2,py(Math.max(b.p,b.o)),w,Math.max(1,Math.abs(py(b.p)-py(b.o))),s);
 }
 riskFrameV15?.over();overlays(view);for(let m of marks)paint(m);if(drag?.mark)paint(drag.mark);ctx.restore();ctx.restore();
 if(fyFrame)dual.paint(ctx,fyFrame,{width:X,step:dx,g:dualGeometry,selected:pointer?ix(pointer.x)-first:-1});
 if(railHeight)marksV21.paint(ctx,mf,{width:X,top:railTop,height:railHeight,step:dx,selected:pointer?ix(pointer.x)-first:-1});
 if(approxRail)globalThis.siClusterParityV24.paintApprox(ctx,approx,{width:X,step:dx,...approxRail,selected:pointer?ix(pointer.x)-first:-1});
 let s=color(last.p-last.o);const lastYV17=py(last.p);if(lastYV17>=priceTopV17&&lastYV17<=Y){line(0,lastYV17,X,lastYV17,s,1,[3,3]);ctx.save();ctx.beginPath();ctx.rect(X,0,W-X,Y);ctx.clip();axis(lastYV17,fmt(last.p),s===up?'#168f86':'#d44657');ctx.restore();}
 globalThis.siRiskPlanUI?.paint();
 if(pointer&&!drag){let x=px(ix(pointer.x)),y=pointer.y;line(x,0,x,B,'#77819b',1,[4,4]);
 if(y<Y&&!(railHeight&&y>=railTop&&y<=railTop+railHeight)&&!(approxRail&&y>=approxRail.top&&y<approxRail.top+approxRail.height)){line(0,y,X,y,'#77819b',1,[4,4]);axis(y,fmt(price(y)),'#48546d')}
 let xx=clamp(x,50,X-50);box(xx-50,B,100,23,'#414d67');text(dt(sel.t),xx,H-12,'white','center')}
 id('ohlc').innerHTML='<b>'+contract+' · '+({5:'5М',15:'15М',30:'30М',60:'1Ч',240:'4Ч',1440:'1Д'})[tf]+'</b><span style="color:'+color(sel.p-sel.o)+'">'+['О','В','Н','З'].map((l,i)=>l+' '+[sel.o,sel.h,sel.l,sel.p][i]).join(' &nbsp; ')+'</span><span class="extra" style="color:'+color(sel.p-sel.o)+'">'+sg(roundP(sel.p-sel.o))+' ('+nfmt((sel.p/sel.o-1)*100)+'%)</span>';
 id('legend').innerHTML='Метки ▾ &nbsp; '+(marksV21?.enabled.some(Boolean)?(tf!==5?'ФИЗ/ЮР: выберите 5М':(small?'○ ЮР · □ ФИЗ':marksV21.legend)):'ФИЗ/ЮР: выключены');
 id('stamp').textContent=dt(sel.t).slice(0,5)+'.'+sel.t.slice(0,4)+' '+sel.t.slice(11);id('val').textContent=dual?(tf===5?'Данные '+fyFrame.coverage.available+'/'+fyFrame.coverage.total+' · без баланса: '+fyFrame.coverage.balanceMissing+(fyFrame.coverage.diagnostic?' · диагностика: '+fyFrame.coverage.diagnostic:''):'Выберите 5М'):((mode===4||mode===5)?(!id('replay').hidden?'Ретроспективный ряд скрыт в повторе':groups[group]+(cumu?' · итог':' · Δ')+' · ретроспектива, сессия/публикация не проверены · '+fmt(metric(sel))):fmt(metric(sel)));
 id('tip').hidden=!pointer||!!drag||!$('#replay').hidden&&!!timer;
 if(!id('tip').hidden){let tip=id('tip');tip.innerHTML='<b>'+dt(sel.t)+'</b><br>Объём &nbsp; '+fmt(sel.v)+'<br>Покупки &nbsp; '+fmt(sel.buy)+'<br>Продажи &nbsp; '+fmt(sel.sell)+'<br>Дельта &nbsp; '+sg(sel.delta)+'<br>Δ ОИ &nbsp; '+sg(sel.doi)+'<br>ОИ &nbsp; '+fmt(sel.oi)+((mode===4||mode===5)?'<br>'+(!id('replay').hidden?'Ретроспективный ряд скрыт в повторе':groups[group]+' &nbsp; '+fmt(metric(sel))+'<br>Архивный одиночный ряд: сессия/публикация не проверены.'):'');
 const hitRow=railHeight&&pointer.y>=railTop&&pointer.y<railTop+railHeight?Math.floor((pointer.y-railTop)/(railHeight/4)):null;
 if(fyFrame&&pointer.y>=dualGeometry.top){tip.innerHTML=dual.detail(fyFrame.points[ix(pointer.x)-first]);}
 else if(mf){const detail=marksV21.detail(mf.points[ix(pointer.x)-first],hitRow);tip.innerHTML=hitRow!==null?detail:tip.innerHTML+'<hr>'+detail;}
 if(approxRail&&pointer.y>=approxRail.top&&pointer.y<approxRail.top+approxRail.height){tip.innerHTML+=globalThis.siClusterParityV24.approxDetail(approx[ix(pointer.x)-first]);}
 tip.style.maxWidth=Math.max(100,Math.min(340,W-18))+'px';tip.style.whiteSpace='normal';tip.style.fontSize='12px';tip.style.lineHeight='1.34';tip.style.left=clamp(pointer.x+(pointer.x>X/2?-tip.offsetWidth-18:18),4,W-tip.offsetWidth-5)+'px';tip.style.top=clamp(pointer.y-70,3,Math.max(3,H-tip.offsetHeight-6))+'px'}
}
function paint(m){
 let [x,y,a,b]=[px(m.i),py(m.p),px(m.j),py(m.q)],s=m.type==='level'?'#ffbf63':blue;
 if(m.type==='profile'){profilePaint(m);return}
 if(m.type==='level'){line(0,y,X,y,m.color||s,m.width||1,m.solid?[]:[6,3]);box(0,y-10,68+(m.label||'').length*7,20,'#574d40');text(fmt(m.p)+' '+(m.label||''),7,y,'white');return}
 if(m.type==='rect'){box(x,y,a-x,b-y,'#5196ff22');ctx.strokeStyle=s;ctx.strokeRect(x,y,a-x,b-y);return}
 line(x,y,a,b,s,2);let label=sg(roundP(m.q-m.p))+' п. · '+nfmt((m.q/m.p-1)*100)+'% · '+Math.abs(m.j-m.i)+' бар.';
 if(m.type==='risk'){
 let r=py(m.p-(m.q-m.p)/m.ratio);box(x,y,a-x,b-y,up+'35');box(x,y,a-x,r-y,down+'33');line(x,r,a,r,down);line(x,b,a,b,up);line(x,y,a,y,'white');
 label='Цель '+fmt(m.q)+' · Стоп '+fmt(m.p-(m.q-m.p)/m.ratio)+' · 1/'+m.ratio
 }
 let left=clamp(a-103,0,X-211),top=clamp(b-28,0,Y-24);box(left,top,210,23,'#33486a');text(label,left+105,top+12,'white','center')
}
// Transient chart state: independent of time zoom, drawings, accounts and series.
let manualYV17=null,axisGestureV17=null,axisContextV17=null;
const yAutoBtnV17=document.createElement('button');yAutoBtnV17.id='price-auto-v17';yAutoBtnV17.type='button';
yAutoBtnV17.textContent='Авто Y';yAutoBtnV17.title='Вернуть автоматическую шкалу цены, не меняя видимый период';
id('zoom').append(yAutoBtnV17);yAutoBtnV17.onclick=()=>resetPriceScaleV17(true);
c.setAttribute('aria-description','Шкала цены справа: тяните левой кнопкой вверх для приближения, вниз для отдаления. Двойной щелчок или кнопка «Авто Y» возвращают автомасштаб.');
function yContextV17(){
 const local=globalThis.siLocalFeed?.qualitySnapshot?.();
 return JSON.stringify([contract,tf,local?['local',local.label]:typeof online!=='undefined'&&online?'moex':'archive']);
}
function yChangeV17(){globalThis.dispatchEvent?.(new Event('si-price-scale-change'));}
function syncPriceContextV17(){
 if(!manualYV17&&!axisGestureV17)return;
 if(axisContextV17!==yContextV17()){clearManualYV17();yChangeV17();}
}
function axisZoneV17(raw){return bars.length&&Y>T&&raw.x>=X&&raw.x<W&&raw.y>=T&&raw.y<=Y;}
function rawPointV17(e){const r=c.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
function stopAxisV17(){
 if(!axisGestureV17)return;const {id}=axisGestureV17;axisGestureV17=null;
 c.classList.remove('si-price-axis-v17');if(c.hasPointerCapture?.(id))c.releasePointerCapture(id);
}
function clearManualYV17(){stopAxisV17();manualYV17=null;axisContextV17=null;yAutoBtnV17.classList.remove('manual-y');}
function resetPriceScaleV17(redraw=true){
 clearManualYV17();globalThis.siRiskOverlayV15?.clearPriceFit?.();pointer=null;yChangeV17();if(redraw)draw();
}
function scaledPriceRangeV17(g,delta,step){
 if(![g.lo,g.hi,g.f,g.h,delta,step].every(Number.isFinite)||g.hi<=g.lo||g.h<=1||g.hi<=0||step<=0)return null;
 const width=g.hi-g.lo;if(!(width>0&&Number.isFinite(width)))return null;
 const f=clamp(g.f,0,1),p=g.hi-f*width;
 // Derive hard stops from actual series prices, not from previous manual zooms.
 const ref=Math.max(step,Number.isFinite(g.reference)&&g.reference>0?g.reference:Math.abs(p));
 const floor=Math.min(step*1e-6,ref*1e-9),min=Math.max(2*step,ref*1e-10),max=Math.max(min,ref*100);
 const w=clamp(width*Math.exp(clamp(3*delta/g.h,-30,30)),min,max);
 const a=clamp(p-(1-f)*w,floor,floor+2*max-w),b=a+w;
 return a>0&&b>a&&Number.isFinite(b)?{lo:a,hi:b}:null;
}
globalThis.siPriceScaleV17=Object.freeze({
 clearManual:clearManualYV17,reset:()=>resetPriceScaleV17(true),
 getState:()=>({manual:manualYV17?{...manualYV17}:null,dragging:!!axisGestureV17})
});
let ratio=2;
function point(e){let r=c.getBoundingClientRect();return {x:clamp(e.clientX-r.left,0,X-1),y:clamp(e.clientY-r.top,0,B-1)}}
c.onpointerdown=e=>{
 clearPinV21();tapV21=null;
 if(!bars.length||axisGestureV17)return;
 const raw=rawPointV17(e);
 if(axisZoneV17(raw)){
   if(e.button!==0||e.isPrimary===false||drag||!(hi>lo))return;
   e.preventDefault();closeMenu();pause();pointer=null;
   axisContextV17=yContextV17();axisGestureV17={id:e.pointerId,y:raw.y,lo,hi,h:Y-T,f:(raw.y-T)/(Y-T),reference:bars[first+span-1]?.p,moved:false};
   c.setPointerCapture(e.pointerId);c.classList.add('si-price-axis-v17');draw();return;
 }
 closeMenu();pause();c.setPointerCapture(e.pointerId);pointer=point(e);let {x,y}=pointer;drag={x,y,first};
 if(e.pointerType==='touch'&&e.isPrimary!==false&&!active&&mode===7&&tf===5&&raw.x>=0&&raw.x<X&&raw.y>=Y+33&&raw.y<B)tapV21={id:e.pointerId,x:raw.x,y:raw.y,first,rows:bars};
 else if(e.pointerType==='touch'&&e.isPrimary!==false&&!active&&tf===5&&Y>=150&&globalThis.siParticipantMarkersV21?.enabled.some(Boolean)){
   const top=W<650?50:53,h=Math.min(72,Math.max(40,Math.floor((Y-80-top)/4)*4));
   if(raw.x>=0&&raw.x<X&&raw.y>=top&&raw.y<top+h)tapV21={id:e.pointerId,x:raw.x,y:raw.y,first,rows:bars};
 }
 if(!active&&y<Y){const level=marks.find(m=>m.type==='level'&&Math.abs(py(m.p)-y)<6);if(level)drag.level=level}
 if(active&&y<Y){let i=ix(x),p=price(y);drag.mark={i,p,j:i,q:p,type:active,ratio}}
};
c.onpointermove=e=>{
 if(!bars.length||!panel.hidden)return;
 const g=axisGestureV17,raw=rawPointV17(e);
 if(tapV21&&(tapV21.id!==e.pointerId||Math.hypot(raw.x-tapV21.x,raw.y-tapV21.y)>5))tapV21=null;
 if(g){
   if(g.id!==e.pointerId)return;
   if(e.buttons===0){stopAxisV17();draw();return;}
   const dy=raw.y-g.y;if(!g.moved&&Math.abs(dy)<2)return;
   const next=scaledPriceRangeV17(g,dy,priceStep());if(!next)return;
   const starting=!g.moved;g.moved=true;
   if(starting)globalThis.siRiskOverlayV15?.clearPriceFit?.();
   manualYV17=next;yAutoBtnV17.classList.add('manual-y');if(starting)yChangeV17();
   e.preventDefault();draw();return;
 }
 const overAxis=!drag&&axisZoneV17(raw);c.classList.toggle('si-price-axis-v17',!!overAxis);
 if(overAxis){if(pointer){pointer=null;draw();}return;}
 pointer=point(e);
 if(drag?.mark){drag.mark.j=ix(pointer.x);drag.mark.q=price(Math.min(pointer.y,Y))}
 else if(drag?.level)drag.level.p=price(pointer.y);else if(drag)first=clamp(drag.first+Math.round((drag.x-pointer.x)/dx),0,limit-span);
 draw()
};
c.onpointerup=e=>{
 const a=tapV21;tapV21=null;
 if(a&&a.id===e.pointerId&&e.pointerType==='touch'&&e.isPrimary!==false&&a.rows===bars&&a.first===first&&drag&&!active&&!drag.mark&&!drag.level&&!axisGestureV17&&Math.hypot(rawPointV17(e).x-a.x,rawPointV17(e).y-a.y)<=5){
   pointer=point(e);pinV21={id:e.pointerId,rows:bars,ticker:contract,tf,first,span,limit,w:W,h:H,replay:!id('replay').hidden};
 }
 if(axisGestureV17){if(axisGestureV17.id!==e.pointerId)return;stopAxisV17();c.classList.toggle('si-price-axis-v17',!!axisZoneV17(rawPointV17(e)));draw();return;}if(drag?.level)saveMarks();if(drag?.mark){marks.push(drag.mark);saveMarks();active='';buttons()}if(drag&&Math.abs(drag.x-point(e).x)>5)pointer=null;drag=null;draw()};
c.onpointercancel=c.onpointerleave=event=>{
 if(event.type==='pointerleave'&&event.pointerType==='touch'&&pinV21?.id===event.pointerId&&!drag)return;
 if(event.type==='pointercancel'){tapV21=null;clearPinV21();}
 if(axisGestureV17){if(event.type==='pointercancel'&&event.pointerId===axisGestureV17.id){stopAxisV17();draw();}return;}
 c.classList.remove('si-price-axis-v17');if(!drag||event.type==='pointercancel'){pointer=null;drag=null;draw();}
};
c.addEventListener('lostpointercapture',e=>{if(axisGestureV17?.id===e.pointerId){stopAxisV17();draw();}});
c.addEventListener('dblclick',e=>{if(e.button===0&&axisZoneV17(rawPointV17(e))){e.preventDefault();resetPriceScaleV17(true);}});
// Wheel navigation only over the main time plot: never install a page-wide handler.
// Preserve sub-bar motion for precision touchpads; round only at the rendering boundary.
let wheelViewV20=null,wheelFrameV20=false;
function onChartWheelV20(e){
 if(!bars.length||!(limit>0&&X>0&&H>0)||drag||axisGestureV17||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented)return;
 const p=rawPointV17(e);
 if(!(p.x>=0&&p.x<X&&p.y>=0&&p.y<H))return;
 // Read deltaMode before deltas: some browsers choose units on first property access.
 const units=e.deltaMode||0,x=e.deltaX??0,y=e.deltaY??0;
 if(!Number.isFinite(x)||!Number.isFinite(y)||(!x&&!y))return;
 const horizontal=Math.abs(x)>Math.abs(y),pan=e.shiftKey||horizontal;
 const raw=pan?(horizontal?x:y):y;
 if(!raw)return;
 clearPinV21(true);tapV21=null;
 const unit=units===1?16:units===2?(pan?X:H):1;
 const delta=clamp(raw*unit,-(pan?X:360),pan?X:360);
 const kind=pan?'pan':'zoom';
 // A data load, replay boundary, button, or drag may have replaced the viewport.
 let s=wheelViewV20;
 if(!s||s.bars!==bars||s.limit!==limit||s.kind!==kind||s.first!==first||s.span!==span){
   s=wheelViewV20={bars,limit,kind,at:first,size:span,first,span};
 }
 e.preventDefault();
 if(!panel.hidden)closeMenu();
 if(pan)s.at=clamp(s.at+delta*s.size/X,0,limit-s.size);
 else s.size=clamp(s.size*Math.exp(delta/550),Math.min(8,limit),limit);
 const n=Math.round(s.size);
 // Preserve the actual candle hit by ix(), not just a continuous point within one bar.
 const i=pan?clamp(Math.round(s.at),0,limit-n):clamp(first+Math.floor(p.x/(X/span))-Math.floor(p.x/(X/n)),0,limit-n);
 if(span===n&&first===i)return;
 first=s.first=i;span=s.span=n;pointer=null;
 // View coordinates change immediately; many trackpad packets paint only once per frame.
 if(!wheelFrameV20){
   if(typeof requestAnimationFrame!=='function'){draw();return;}
   wheelFrameV20=true;requestAnimationFrame(()=>{wheelFrameV20=false;draw()});
 }
}
c.addEventListener('wheel',onChartWheelV20,{passive:false});
id('minus').onclick=()=>zoom(1.4);id('plus').onclick=()=>zoom(.7);id('fit').onclick=()=>{span=limit;first=0;draw()};id('home').onclick=home;
id('ticker').onchange=()=>{range();load(true)};id('tf').onchange=()=>load(true);id('load').onclick=()=>load(true);
function tabMode(i){mode=i;buttons();draw()}
id('tabs').onclick=e=>{if(e.target.id==='fy-data-v23'){globalThis.siFyDualUIV23?.open();return;}if(!bars.length)return;let i=e.target.dataset.tab;if(i!=null){tabMode(+i);if(mode===6&&!otc.size)otcMenu();if(mode===4||mode===5)menu(mode===4?'fy':'accounts')}};
function pause(){clearInterval(timer);timer=null;id('play').textContent='Пуск'}
function frame(n){limit=clamp(n,1,bars.length);id('frame').value=limit;id('clock').textContent=dt(bars[limit-1].t);span=Math.min(limit,Math.max(span,innerWidth<650?50:100));first=limit-span;if(limit===bars.length)pause();draw()}
function replay(on){
 pause();id('replay').hidden=!on;id('frame').max=bars.length;pointer=null;
 if(on)frame(first+Math.ceil(span/2));else{limit=bars.length;home()}buttons()
}
id('frame').oninput=e=>{pause();frame(+e.target.value)};
id('stop').onclick=()=>replay(false);id('step').onclick=()=>{pause();frame(limit+1)};
id('play').onclick=()=>{if(timer)return pause();if(limit===bars.length)frame(1);id('play').textContent='Пауза';timer=setInterval(()=>frame(limit+1),1000/parseInt(id('speed').value))};
id('speed').onchange=()=>{if(timer){pause();id('play').click()}};
const panel=$('aside'),body=$('article'),row=(k,v)=>'<div class="row"><span>'+k+'</span><b>'+v+'</b></div>',btn=(k,v)=>'<button id="'+k+'">'+v+'</button>';
id('legend').onclick=()=>menu('clusters');
function closeMenu(){panel.hidden=true;popup='';buttons()}
function tool(k){closeMenu();active=active===k?'':k;buttons();if(active)notify(active==='level'?'Коснись графика на нужной цене':'Протяни от начальной до конечной точки')}
function menu(k){
 if(k==='risk'&&globalThis.siRiskPlanUI)return globalThis.siRiskPlanUI.open();
 if(!bars.length&&k!=='archive')return;if(popup===k)return closeMenu();closeMenu();pause();pointer=null;draw();
 if(k==='level')return levelsMenu();if(k==='history'){replay(id('replay').hidden);return}
 if(['rect','ruler','level'].includes(k))return tool(k);
 active='';popup=k;buttons();panel.hidden=false;$('.head b').textContent=tools[k]||'Данные архива';
 let r=id(k).getBoundingClientRect();panel.style.left=clamp(r.left,6,innerWidth-panel.offsetWidth-7)+'px';panel.style.top=($('#tools').getBoundingClientRect().bottom+2)+'px';
 if(k==='archive'&&online){closeMenu();return connection()}else if(k==='archive'){
 body.innerHTML='<b>Встроенная история не распространяется.</b><p>Для собственных данных откройте «Источники». Демо содержит только синтетические сделки.</p>';
 }else if(k==='clusters'){
 const pm=globalThis.siParticipantMarkersV21;
 body.innerHTML=(pm?.menuHTML()||'')+(ticksOn?'<details><summary>Отдельно: ОИ по сделкам</summary><p>Ценовые штрихи показывают категории тикового ОИ, а не группы участников.</p>'+['Bid +','Ask +','Bid −','Ask −'].map((v,i)=>'<label>'+v+'<input type="checkbox" data-tick-v21="'+i+'" '+(flags[i]?'checked':'')+'></label>').join('')+'<label>Мин. |Δ ОИ по цене|<input type="number" id="threshold" min="0" value="'+threshold+'"></label></details>':'')+btn('ticksetup','Кластеры по сделкам');
 pm?.bind(body,()=>{buttons();draw()});
 if(id('mark-latest-v21'))id('mark-latest-v21').onclick=()=>{if(tf!==5||!pm.enabled.some(Boolean))return notify('Выберите 5М и включите группы ФИЗ / ЮР.');
 for(let z=limit;z>0;){const a=Math.max(0,z-256),f=pm.frame(contract,bars,a,z,tf,!id('replay').hidden,raw),j=f.columns.findLastIndex(c=>c.length);if(j>=0){closeMenu();const i=a+j;first=clamp(i-Math.floor(span/2),0,Math.max(0,limit-span));pointer=null;draw();notify('Последнее изменение в загруженном периоде: '+bars[i].t+' МСК');return;}z=a;}notify('В загруженном периоде нет изменений для этих фильтров.');};
 if(id('mark-profile-v21'))id('mark-profile-v21').onclick=()=>{closeMenu();globalThis.siClusterLab?.open()};
 body.querySelectorAll('[data-tick-v21]').forEach((el,i)=>el.onchange=()=>{flags[i]=el.checked;draw()});
 if(id('threshold'))id('threshold').oninput=e=>{threshold=Math.max(0,+e.target.value||0);draw()};id('ticksetup').onclick=()=>{closeMenu();tapeMenu()};
 }else if(k==='accounts'||k==='fy'){
 tabMode(k==='fy'?4:5);body.innerHTML='<p>'+ (mode===4?'Позиции в контрактах':'Количество счетов')+' · FUTOI</p>'+groups.map((v,i)=>btn('g'+i,v)).join('')+'<label>Абсолютные значения<input id="abs" type="checkbox" '+(cumu?'checked':'')+'></label><p>При выключенном переключателе показана разность загруженных значений. Это ретроспективный одиночный ряд: дата сессии, публикация и полнота не проверены. В повторе он скрыт. Для проверяемых M5 используйте «Ф/Ю ×2».</p>';
 function setGroup(i){group=i;groups.forEach((g,j)=>id('g'+j).classList.toggle('active',i===j));draw()}
 groups.forEach((v,i)=>id('g'+i).onclick=()=>setGroup(i));setGroup(group);id('abs').onchange=e=>{cumu=e.target.checked;draw()}
 }else if(k==='risk'){
 body.innerHTML='<p>Протяни от цены входа к цели. Стоп рассчитается по заданному соотношению в пунктах.</p><label>Прибыль / риск<input type="number" min=".1" max="100" step=".1" id="ratio" value="'+ratio+'"></label>'+btn('apply','Нарисовать на графике');
 id('apply').onclick=()=>{ratio=clamp(+id('ratio').value,.1,100);tool('risk')}
 }else if(k==='analysis'){
 let v=bars.slice(first,first+span),a=v[0],z=v.at(-1),sum=f=>v.reduce((n,x)=>n+x[f],0),fresh=v.filter(x=>x.f[0]!=null);
 body.innerHTML='<b>'+contract+' · Видимый участок</b><p>'+dt(a.t)+' — '+dt(z.t)+'</p>'+row('Свечей',v.length)+row('Изменение',sg(roundP(z.p-a.o))+' п. ('+nfmt(100*(z.p/a.o-1))+'%)')+row('Максимум',fmt(Math.max(...v.map(x=>x.h))))+row('Минимум',fmt(Math.min(...v.map(x=>x.l))))+row('Объём',fmt(sum('v')))+row('Дельта',v.some(x=>x.delta==null)?'—':sg(sum('delta')))+row('Изменение ОИ',z.oi==null||a.oi0==null?"—":sg(z.oi-a.oi0))+row('Бары с FUTOI',fresh.length+' / '+v.length)+(fresh.length?'<h4>Последний снимок · '+dt(fresh.at(-1).t)+'</h4>'+groups.map((g,i)=>row(g,fmt(fresh.at(-1).f[i]))).join(''):'')+btn('export','Скачать видимые бары CSV');
 id('export').onclick=()=>{let file=new Blob(['\ufefftime;open;high;low;close;vol;buy;sell;oi_open;oi_close;fiz_long;fiz_short;yur_long;yur_short;fiz_long_num;fiz_short_num;yur_long_num;yur_short_num\n'+v.map(b=>[b.t,b.o,b.h,b.l,b.p,b.v,b.buy,b.sell,b.oi0,b.oi,...b.f].join(';')).join('\n')],{type:'text/csv'}),link=document.createElement('a');link.href=URL.createObjectURL(file);link.download=contract+'_'+tf+'m.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)}
 }else{
 body.innerHTML=btn('undo','Убрать последнюю разметку')+btn('clear','Очистить разметку')+btn('info','Источник данных')+btn('alltools','Все функции')+'<p>Перетаскивай график для прокрутки. Колесо вверх приближает бар под курсором, вниз отдаляет. Shift + колесо: вверх к более ранним барам, вниз к более поздним. Горизонтальная прокрутка тачпада тоже сдвигает время. Кнопки − / + меняют масштаб. Касание открывает данные бара.</p><p>Разметка действует до перезагрузки данных или смены интервала.</p>';
 id('undo').onclick=()=>{marks.pop();saveMarks();draw();closeMenu()};id('clear').onclick=()=>{marks=[];saveMarks();draw();closeMenu()};id('alltools').onclick=allTools;id('info').onclick=()=>menu('archive')
 }
}
for(let k of [...Object.keys(tools),'archive'])id(k).onclick=()=>menu(k);
id('close').onclick=closeMenu;
document.addEventListener('keydown',e=>{if(e.key==='Escape'){stopAxisV17();active='';drag=null;closeMenu();draw()}});
document.addEventListener('pointerdown',e=>{if(e.target!==c)clearPinV21(true);if(!panel.hidden&&!e.target.closest('aside,nav,#tabs,#archive,#legend'))closeMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){tapV21=null;clearPinV21(true);}});
if(typeof window!=='undefined'&&typeof window.addEventListener==='function')for(const e of ['si-feed-changed','si-v11-futoi-changed','pagehide'])window.addEventListener(e,()=>{tapV21=null;clearPinV21(true);});

