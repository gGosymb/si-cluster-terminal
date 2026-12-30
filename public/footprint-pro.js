/* Footprint: observed executions only. Independent of candle history and FUTOI. */
(() => {
  'use strict';
  const choose=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const int=(x,lo,hi,def)=>Number.isFinite(+x)&&String(x).trim()!==''?choose(Math.round(+x),lo,hi):def;
  const stepFor=k=>/^(CR|CNY)/i.test(k)?0.001:/^USD/i.test(k)?0.01:1;
  const acc=()=>({n:0,v:0,bid:0,ask:0,u:0,sideN:0,oi:null,k:0});
  function record(a,x){
    a.n++;a.v+=x.v;
    if(x.side==='B'){a.ask+=x.v;a.sideN++;}else if(x.side==='S'){a.bid+=x.v;a.sideN++;}else a.u+=x.v;
    if(Number.isFinite(x.d)&&x.dKind!=='estimated'&&x.dKind!=='unknown'){a.k++;a.oi=(a.oi??0)+x.d;}
  }
  function add(a,b){
    for(const k of ['n','v','bid','ask','u','sideN','k'])a[k]+=b[k];
    if(b.k)a.oi=(a.oi??0)+b.oi;return a;
  }
  const delta=a=>a.sideN?a.ask-a.bid:null;
  // Tick bars restart at date boundaries; time candles are [start, end), MSK.
  // Input order is the terminal's normalized execution order, including ties.
  function barsOf(data,frame='5',size=100){
    const isTick=frame==='ticks',minutes=int(frame,1,1440,5),out=[];size=int(size,1,150000,100);
    let b;
    for(let i=0;i<data.length;i++){
      const x=data[i],key=Math.floor(x.min/minutes);
      if(!b||x.day!==b.day||(isTick?b.n>=size:key!==b.key)){
        const m=key*minutes,ts=(isTick?x.t.slice(11):String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'));
        b={...acc(),day:x.day,key,i0:i,i1:i,o:x.p,h:x.p,l:x.p,c:x.p,start:x.t,end:x.t,label:ts};out.push(b);
      }
      b.i1=i;b.c=x.p;b.h=Math.max(b.h,x.p);b.l=Math.min(b.l,x.p);b.end=x.t;record(b,x);
    }
    return out;
  }
  // Integer arithmetic in native exchange increments avoids 7.301 / .001 slipping below a bin.
  const tickOf=(p,step)=>Math.round(p/step), binOf=(p,step,group)=>Math.floor(tickOf(p,step)/group);
  function nice(n){const p=10**Math.floor(Math.log10(Math.max(1,n)));return ([1,2,5,10].find(v=>v*p>=n)||10)*p;}
  function groupOf(bars,step,requested){
    if(+requested>0)return int(requested,1,1000000000,1);
    if(!bars.length)return 1;
    const low=Math.min(...bars.map(b=>tickOf(b.l,step))),hi=Math.max(...bars.map(b=>tickOf(b.h,step)));
    return nice(Math.max(1,Math.ceil((hi-low+1)/21)));
  }
  function poc(levels){let winner=null,vol=-1;for(const [id,q] of levels)if(q.v>vol||(q.v===vol&&id<winner)){winner=id;vol=q.v;}return winner;}
  function project(data,bars,step,group){
    const profile=new Map(),total=acc();const columns=bars.map(b=>{
      add(total,b);const rows=new Map();for(let i=b.i0;i<=b.i1;i++){
        const x=data[i],id=binOf(x.p,step,group);let q=rows.get(id);if(!q)rows.set(id,q=acc());record(q,x);
      }
      for(const [id,q] of rows){let p=profile.get(id);if(!p)profile.set(id,p=acc());add(p,q);}
      const point=poc(rows);return {b,rows,poc:point,peak:rows.get(point)?.v||1};
    });return {columns,profile,total,poc:poc(profile)};
  }
  function priceWindow(columns,step,group,center,cap=64){
    if(!columns.length)return {lo:0,hi:-1,bottom:0,top:-1};
    const lo=Math.min(...columns.map(c=>binOf(c.b.l,step,group))),hi=Math.max(...columns.map(c=>binOf(c.b.h,step,group)));
    const end=Number.isFinite(center)?center:binOf(columns.at(-1).b.c,step,group);
    const bottom=choose(Math.round(end-cap/2),lo,Math.max(lo,hi-cap+1));
    return {lo,hi,bottom,top:Math.min(bottom+cap-1,hi)};
  }
  // A candle segment's coordinates are fractions down the same price cell as the tape.
  function segment(bar,row,step,group){
    const scaled=p=>1-(p/step-row*group+.5)/group;
    const wick0=scaled(bar.h),wick1=scaled(bar.l),body0=scaled(Math.max(bar.o,bar.c)),body1=scaled(Math.min(bar.o,bar.c));
    if(wick1<0||wick0>1)return null;
    return {w:[choose(wick0,0,1),choose(wick1,0,1)],b:body1<0||body0>1?null:[choose(body0,0,1),choose(body1,0,1)],up:bar.c>=bar.o};
  }
  const helpers={barsOf,stepFor,groupOf,project,delta,binOf,poc,priceWindow,segment};
  if(typeof document==='undefined'){globalThis.SiFootprintMath=helpers;return;}
  const by=id=>document.getElementById(id),escape=s=>String(s??'').replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';');
  const f=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:8}),num=x=>x==null?'—':f.format(x),signed=x=>x==null?'—':x>0?'+'+num(x):num(x),tone=x=>x>0?' fp-up':x<0?' fp-down':'';
  const opt=(value,name)=>'<option value="'+value+'">'+name+'</option>';
  const options=(xs)=>xs.map(([v,t])=>opt(v,t)).join('');
  const modes=[['combined','Комби'],['volume','Объём'],['sides','Bid × Ask'],['delta','Дельта'],['oi','ΔОИ']];
  const captions={combined:'Объём · ΔV · ΔОИ',volume:'Объём всех сторон',sides:'Bid × Ask',delta:'Ask − Bid',oi:'Известная ΔОИ'};
  const state={frame:'5',size:100,mode:'combined',group:0,count:6,offset:0,center:null};
  let cache=null,frameModel=null,priceView=null,viewStep=1,viewGroup=1,lastInput=null,lastTicker='',lastEdge='',interval=null,selection=null;
  const dlg=document.createElement('dialog');dlg.id='fp-pro';dlg.setAttribute('aria-labelledby','fp-title');
  dlg.innerHTML=`<div class="fp-head"><div><div class="fp-eyebrow"><i></i> ORDER FLOW / СДЕЛКИ</div><h2 id="fp-title">Footprint <span id="fp-contract"></span></h2></div><button id="fp-close" type="button" aria-label="Закрыть Footprint" autofocus>×</button></div>
  <div class="fp-meta" id="fp-origin"></div><div class="fp-body">
  <div class="fp-tools" id="fp-controls"><label>Свеча<select id="fp-frame">${options([1,5,15,30,60].map(n=>[n,n+' мин']).concat([['ticks','По сделкам']]))}</select></label><label id="fp-size-box" hidden>Сделок / бар<input id="fp-size" type="number" min="1" max="150000" value="100" inputmode="numeric"></label>
  <label>Ячейки<select id="fp-mode">${options(modes)}</select></label><label>Группировка<select id="fp-group">${options([['0','Авто'],...[1,2,5,10,20,50,100,200,500].map(g=>[g,g+' шаг.'])])}</select></label>
  <label>Баров в окне<input id="fp-count" type="number" min="1" max="32" inputmode="numeric" value="6"></label><button type="button" id="fp-source">Источники</button></div>
  <div class="fp-empty" id="fp-empty"><div class="fp-eyebrow">НЕТ ЛЕНТЫ СДЕЛОК</div><h3>Для Footprint нужны тики</h3><p>Свеча не показывает, сколько контрактов исполнили на каждой цене. Выберите источник сделок или импортируйте свой CSV. По архивным свечам уровни не достраиваются.</p><div><button id="fp-empty-source" class="fp-primary" type="button">Выбрать источник</button><button id="fp-import" type="button">Лента / импорт CSV</button></div></div>
  <div class="fp-live" id="fp-live" hidden><div id="fp-stats" class="fp-stats"></div>
  <div class="fp-navigate"><div class="fp-pager"><button id="fp-prev" type="button" aria-label="Более ранние бары" title="Более ранние бары">←</button><button id="fp-next" type="button" aria-label="Более поздние бары" title="Более поздние бары">→</button><button id="fp-last" type="button">К последним</button></div><span id="fp-range"></span><div class="fp-pager"><button id="fp-minus" type="button" aria-label="Уменьшить масштаб: больше баров" title="Больше баров">−</button><button id="fp-plus" type="button" aria-label="Увеличить масштаб: меньше баров" title="Меньше баров">+</button></div></div>
  <div id="fp-price-nav" class="fp-price-nav" hidden><span>Часть ценовых уровней:</span><button type="button" id="fp-lower">↓ Ниже</button><button type="button" id="fp-higher">↑ Выше</button><button type="button" id="fp-fit">Уместить цены</button></div>
  <div id="fp-scroller" class="fp-scroller" tabindex="0" role="region" aria-label="Footprint по ценовым уровням. Стрелки вправо и влево меняют диапазон баров. Нажмите Enter для выбора первой непустой ячейки."><table id="fp-matrix" aria-label="Свечи и сделки по единой ценовой шкале"></table></div>
  <div id="fp-readout" class="fp-readout" role="status" aria-live="polite"></div>
  <details class="fp-guide"><summary>Как читать Footprint</summary><p>Каждый столбец — свеча из загруженных сделок. Полоса слева показывает её максимум, минимум, открытие и закрытие на общей шкале цен. Рамка отмечает POC свечи: уровень с наибольшим объёмом; при равенстве выбран нижний. Группировка объединяет соседние шаги цены, подпись строки — нижняя цена группы.</p><p>Bid — агрессивные продажи; Ask — агрессивные покупки. Σ включает также объём с неизвестной стороной. ΔV = Ask − Bid по известным сторонам; * означает неполное покрытие. ΔОИ — подтверждённые изменения в единицах источника; оценки по предположению о непрерывности не включены. Прочерк — нет измерений; 0 — измеренный ноль. Пустая ячейка означает отсутствие сделок в загруженном фрагменте, а не на всём рынке.</p><p>В режиме «Комби» числа слева направо: объём, ΔV, ΔОИ. Нажмите на ячейку, чтобы увидеть расшифровку. Стрелками на клавиатуре в матрице можно листать бары. Интервалы без сделок не заполняются; тиковые бары считаются по доступным сделкам с начала каждого дня.</p></details></div></div>`;
  document.body.append(dlg);
  function feed(){const ticker=typeof contract==='string'?contract:'';const tape=typeof ticks!=='undefined'&&typeof tapeTicker!=='undefined'&&ticker===tapeTicker&&Array.isArray(ticks)?ticks:null;
    const r=by('replay');const edge=r&&!r.hidden&&typeof bars!=='undefined'&&typeof limit!=='undefined'&&bars[limit-1]?String(bars[limit-1].t).slice(0,16):'';
    return {ticker,tape,edge};}
  // A candle source label (e.g. the archive) is not evidence of the tape's origin.
  // Bind provenance to the exact normalized array produced by a successful ingestion.
  const origins=new WeakMap();
  if(typeof ingestTicks==='function'){
    const ingest=ingestTicks;ingestTicks=function(rows,replace=false,options={}){
      const result=ingest.call(this,rows,replace,options);
      if(typeof ticks!=='undefined'&&typeof tapeTicker!=='undefined'){
        const source=String(options.sourceLabel||(options.venue?'MOEX · лента сделок':'Импорт сделок')).slice(0,100);
        origins.set(ticks,{ticker:tapeTicker,label:source});
      }return result;
    };
  }
  const tapeOrigin=()=>{const origin=typeof ticks!=='undefined'&&origins.get(ticks);return origin&&typeof tapeTicker!=='undefined'&&tapeTicker===origin.ticker?{...origin}:null;};
  window.siTapeOrigin={read:tapeOrigin};
  const currentLabel=()=>tapeOrigin()?.label||'Лента исполнений терминала';
  const binPrice=(bin,step,group)=>Number((bin*step*group).toFixed(8));
  function rangeLabel(bin){const lo=binPrice(bin,viewStep,viewGroup),hi=Number((lo+(viewGroup-1)*viewStep).toFixed(8));return viewGroup===1?num(lo):num(lo)+'–'+num(hi);}
  const signCov=(v,ok,n)=>signed(v)+(ok>0&&ok<n?'*':'');
  function valueHTML(q,mode){
    const d=delta(q),dText=signCov(d,q.sideN,q.n),oiText=signCov(q.oi,q.k,q.n),tag=(v,c='')=>'<span class="fp-num'+c+'">'+v+'</span>';
    if(mode==='sides')return tag(q.sideN||!q.u?num(q.bid):'—',' fp-down')+'<i>×</i>'+tag(q.sideN||!q.u?num(q.ask):'—',' fp-up')+(q.u?'<sup>*</sup>':'');
    if(mode==='volume')return tag(num(q.v));if(mode==='delta')return tag(dText,tone(d));if(mode==='oi')return tag(oiText,tone(q.oi));
    return tag(num(q.v))+tag(dText,tone(d))+tag(oiText,tone(q.oi));
  }
  function candle(b,row){const s=segment(b,row,viewStep,viewGroup);if(!s)return '';
    const mark=(r,c)=>'<i class="'+c+'" style="top:'+(r[0]*100).toFixed(3)+'%;height:max(1px,'+((r[1]-r[0])*100).toFixed(3)+'%)"></i>';
    return '<span class="fp-candle '+(s.up?'up':'down')+'" aria-hidden="true">'+mark(s.w,'wick')+(s.b?mark(s.b,'body'):'')+'</span>';
  }
  function detail(col,row){const c=frameModel?.columns[col],q=c?.rows.get(row);if(!q)return;
    if(selection){const old=by('fp-matrix').querySelector?.('.fp-selected');old?.classList.remove('fp-selected');}
    selection={col,row};by('fp-matrix').querySelector?.(`[data-col="${col}"][data-row="${row}"]`)?.classList.add('fp-selected');
    by('fp-readout').textContent=c.b.start+' МСК · '+rangeLabel(row)+' · Σ '+num(q.v)+' · известные Bid '+num(q.sideN?q.bid:null)+' / Ask '+num(q.sideN?q.ask:null)+' / без стороны '+num(q.u)+' · ΔV '+signCov(delta(q),q.sideN,q.n)+' · ΔОИ '+signCov(q.oi,q.k,q.n)+' (известно '+q.k+' из '+q.n+')'+(row===c.poc?' · POC свечи':'')+' · OHLC '+[c.b.o,c.b.h,c.b.l,c.b.c].map(num).join(' / ');
  }
  function render(){
    const snap=feed();if(!cache||lastInput!==snap.tape||lastTicker!==snap.ticker||lastEdge!==snap.edge||cache.frame!==state.frame||cache.size!==state.size){
      lastInput=snap.tape;lastEdge=snap.edge;lastTicker=snap.ticker;const data=(snap.tape||[]);const rows=snap.edge?data.filter(x=>x.t.slice(0,16)<snap.edge):data;
      cache={rows,bars:barsOf(rows,state.frame,state.size),frame:state.frame,size:state.size};}
    const all=cache.bars,n=all.length,exists=!!n;
    by('fp-contract').textContent=snap.ticker||'—';by('fp-origin').textContent=exists?`${currentLabel()} · наблюдаемый фрагмент, ${num(cache.rows.length)} сделок · ${cache.rows[0].t} — ${cache.rows.at(-1).t} МСК${snap.edge?' · до среза истории':''}`:'Ценовые уровни рассчитываются только по исполненным сделкам.';
    by('fp-controls').hidden=!exists;by('fp-empty').hidden=exists;by('fp-live').hidden=!exists;
    if(!exists){frameModel=null;return;}
    by('fp-size-box').hidden=state.frame!=='ticks';by('fp-frame').value=state.frame;by('fp-mode').value=state.mode;by('fp-group').value=String(state.group);by('fp-size').value=String(state.size);by('fp-count').value=String(state.count);
    state.offset=choose(state.offset,0,Math.max(0,n-state.count));const end=n-state.offset,start=Math.max(0,end-state.count),part=all.slice(start,end);
    viewStep=stepFor(snap.ticker);viewGroup=groupOf(part,viewStep,state.group);frameModel=project(cache.rows,part,viewStep,viewGroup);priceView=priceWindow(frameModel.columns,viewStep,viewGroup,state.center);
    const {columns,total,poc:vp}=frameModel,{bottom,top,lo,hi}=priceView;
    const stat=(l,v,h,c='')=>'<div><small>'+l+'</small><b class="'+c+'">'+v+'</b><small>'+h+'</small></div>';
    by('fp-stats').innerHTML=stat('Объём окна',num(total.v),num(total.n)+' сделок')+stat('ΔV · Ask − Bid',signCov(delta(total),total.sideN,total.n),'Без стороны: '+num(total.u),tone(delta(total)))+stat('ΔОИ · известно',signCov(total.oi,total.k,total.n),num(total.k)+' / '+num(total.n)+' сделок',tone(total.oi))+stat('POC окна',num(binPrice(vp,viewStep,viewGroup)),'Объём: '+num(frameModel.profile.get(vp).v));
    by('fp-range').textContent=`Бары ${num(start+1)}–${num(end)} из ${num(n)} · строка ${num(viewStep*viewGroup)} · ${captions[state.mode]}`;
    by('fp-prev').disabled=start===0;by('fp-next').disabled=end===n;by('fp-last').disabled=end===n;by('fp-minus').disabled=state.count>=32;by('fp-plus').disabled=state.count<=1;
    by('fp-price-nav').hidden=bottom===lo&&top===hi;by('fp-lower').disabled=bottom===lo;by('fp-higher').disabled=top===hi;
    const t=by('fp-matrix');t.className='fp-'+state.mode;
    let html='<thead><tr><th scope="col">Цена <small>МСК</small></th>'+columns.map(({b})=>'<th scope="col" title="'+escape(b.start+' — '+b.end+' МСК; '+b.n+' сделок')+'">'+escape(b.label)+'<small>'+escape(b.day.slice(5).split('-').reverse().join('.'))+' · '+num(b.n)+' сд.</small></th>').join('')+'</tr></thead><tbody>';
    for(let row=top;row>=bottom;row--){html+='<tr><th scope="row" title="'+escape(rangeLabel(row))+'">'+num(binPrice(row,viewStep,viewGroup))+'</th>';
      columns.forEach(({b,rows,peak,poc},col)=>{const q=rows.get(row);html+='<td>'+candle(b,row);
        if(q){const a=Math.round(7+30*(q.v/peak)),d=delta(q),shade=d==null||d===0?'104 129 166':d>0?'33 164 141':'186 89 113';html+='<button type="button" class="fp-cell'+(poc===row?' fp-poc':'')+'" tabindex="-1" data-col="'+col+'" data-row="'+row+'" style="background:rgb('+shade+' / '+a+'%)" aria-label="'+escape(rangeLabel(row)+'; '+b.label+'; объём '+num(q.v)+'; ΔV '+signCov(d,q.sideN,q.n)+'; ΔОИ '+signCov(q.oi,q.k,q.n))+'">'+valueHTML(q,state.mode)+'</button>';}
        html+='</td>';});html+='</tr>';}
    t.innerHTML=html+'</tbody>';selection=null;by('fp-readout').textContent='Рамка = POC свечи. Выберите ячейку для точных Bid, Ask, объёма без стороны и покрытия ΔОИ. Звёздочка = неполные данные.';
  }
  function close(){if(dlg.open)dlg.close();clearInterval(interval);interval=null;}
  function open(){if(typeof closeMenu==='function')closeMenu();if(typeof pause==='function')pause();state.offset=0;state.center=null;
    if(!dlg.open)dlg.showModal();render();if(!interval)interval=setInterval(()=>{if(!dlg.open)return;const s=feed();if(lastInput!==s.tape||lastTicker!==s.ticker||lastEdge!==s.edge)render();},1000);}
  const reset=()=>{state.offset=0;state.center=null;render();};
  function scale(n){state.count=int(n,1,32,6);state.center=null;render();}
  function pan(d){state.offset+=d;state.center=null;render();}
  by('fp-close').onclick=close;dlg.addEventListener('close',()=>{if(dlg.open)return;clearInterval(interval);interval=null;cache=null;frameModel=null;lastInput=null;});
  for(const name of ['fp-source','fp-empty-source'])by(name).onclick=()=>{close();by('sources-hub')?.click();};by('fp-import').onclick=()=>{close();window.siUpgradeActions?.tape?.();};
  by('fp-prev').onclick=()=>pan(Math.max(1,state.count-1));by('fp-next').onclick=()=>pan(-Math.max(1,state.count-1));by('fp-last').onclick=reset;
  by('fp-plus').onclick=()=>scale(state.count-1);by('fp-minus').onclick=()=>scale(state.count+1);
  by('fp-frame').onchange=e=>{state.frame=e.target.value;reset();};by('fp-size').onchange=e=>{state.size=int(e.target.value,1,150000,100);reset();};by('fp-mode').onchange=e=>{state.mode=e.target.value;render();};by('fp-group').onchange=e=>{state.group=+e.target.value;state.center=null;render();};by('fp-count').onchange=e=>scale(e.target.value);
  by('fp-lower').onclick=()=>{state.center=priceView.bottom;render();};by('fp-higher').onclick=()=>{state.center=priceView.top+1;render();};by('fp-fit').onclick=()=>{state.group=0;state.center=null;render();};
  function selectEvent(e){const b=e.target.closest?.('[data-col]');if(!b)return;const col=+b.dataset.col,row=+b.dataset.row;if(selection?.col!==col||selection?.row!==row)detail(col,row);}
  by('fp-matrix').addEventListener('click',selectEvent);by('fp-matrix').addEventListener('pointerover',e=>{if(e.pointerType!=='touch')selectEvent(e);});
  by('fp-scroller').addEventListener('keydown',e=>{if(e.altKey||e.ctrlKey||e.metaKey||!frameModel)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();pan(e.key==='ArrowLeft'?1:-1);return;}
    if(e.key==='Enter'||e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const hits=Array.from(by('fp-matrix').querySelectorAll('[data-col]'));if(!hits.length)return;const i=hits.findIndex(h=>+h.dataset.col===selection?.col&&+h.dataset.row===selection?.row);const h=hits[choose(i+(e.key==='ArrowUp'?-1:1),0,hits.length-1)];detail(+h.dataset.col,+h.dataset.row);h.scrollIntoView({block:'nearest',inline:'nearest'});}
  });
  (window.siUpgradeActions ||= {}).footprint=open;
})();
