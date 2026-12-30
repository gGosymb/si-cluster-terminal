/* F&Y workspace. FUTOI measures positions of the underlying, not executed orders or prices. */
(() => {
  'use strict';
  const known = Number.isFinite;
  const minus = (a,b) => known(a) && known(b) ? a-b : null;
  const plus = (a,b) => known(a) && known(b) ? a+b : null;
  const average = (a,b) => known(a) && known(b) && b>0 && a>=b ? a/b : null;
  const timeMs = t => Date.parse(t.replace(' ','T')+':00+03:00');
  // FUTOI short magnitudes may be signed in an older archive. Counts must not be negative.
  const quantity = n => Number.isSafeInteger(n) && n>=0;
  const metrics = r => Array.from({length:8},(_,i)=>{
    const x=r?.[10+i],n=i===1||i===3?(Number.isSafeInteger(x)?Math.abs(x):null):x;
    return quantity(n)?n:null;
  });
  const ratios = f => f.slice(0,4).map((n,i)=>average(n,f[4+i]));
  const delta = (a,b) => a.map((n,i)=>minus(n,b?.[i]));
  const hasSnapshot = r => metrics(r).some(known);
  function sideTotals(f) {
    const long=plus(f[0],f[2]),short=plus(f[1],f[3]);
    const l=Number.isSafeInteger(long)?long:null,s=Number.isSafeInteger(short)?short:null;
    return {long:l,short:s,balance:minus(l,s),agreed:l!==null&&s!==null&&l===s};
  }
  // Last observed balanced snapshot on the immediately preceding loaded civil date.
  // Never skip an observed previous date with no suitable snapshot, or invent an official close.
  function snapshotContext(all,visible,asOf) {
    let last=null,previous=null,previousDay=null;
    for(const r of visible){if(r[0]>asOf)break;if(hasSnapshot(r))last=r;}
    if(!last)return {last:null,previous:null,previousDay:null};
    const day=last[0].slice(0,10);
    for(const r of all){
      const d=r[0].slice(0,10);if(d>=day)break;
      if(d!==previousDay){previous=null;previousDay=d;}
      if(sideTotals(metrics(r)).agreed)previous=r;
    }
    return {last,previous,previousDay};
  }
  function compareSnapshots(last,previous) {
    const f=metrics(last),old=metrics(previous),a=ratios(f),oldA=ratios(old);
    const now=sideTotals(f),base=sideTotals(old);
    const longDelta=minus(now.long,base.long),shortDelta=minus(now.short,base.short);
    const netOi=now.agreed&&base.agreed&&longDelta===shortDelta?longDelta:null;
    return {f,old,a,oldA,now,base,longDelta,shortDelta,netOi,
      matrix:[f.slice(0,4),delta(f.slice(0,4),old.slice(0,4)),
        f.slice(4),delta(f.slice(4),old.slice(4)),a,delta(a,oldA)]};
  }
  function rolled(previous,current) {
    if(!current.length)return [];
    const pr=previous.filter(r=>r[0]<current[0][0]);
    if(!pr.length)return [];
    const shift=current[0][1]-pr.at(-1)[4];
    return pr.map(r=>[r[0],...r.slice(1,5).map(v=>v+shift),...r.slice(5)]);
  }
  // Aggregate price only for the chosen display TF. A sample's Δ М5 always compares two
  // adjacent five-minute raw rows, including at the end of a 15/60/1440-minute bucket.
  function build(all,visible,frame,aggregateFn,boundary='',anchorRows=visible) {
    const field=r=>metrics(r), co=aggregateFn(visible,frame);
    const anchor=anchorRows.find(hasSnapshot),base=field(anchor);
    const index=new Map(all.map((r,i)=>[r[0],i]));
    return co.map(b=>{
      const i=index.get(b.t),r=all[i],p=all[i-1];
      const f=field(r),a=ratios(f);
      const contiguous=r&&p&&b.t!==boundary&&p[0].slice(0,10)===r[0].slice(0,10)&&timeMs(r[0])-timeMs(p[0])===300000;
      const before=contiguous?field(p):Array(8).fill(null),d=delta(f,before),avd=delta(a,ratios(before));
      return {...b,f,a,d,avd,cum:anchor&&b.t>=anchor[0]?delta(f,base):Array(8).fill(null),seam:b.t===boundary};
    });
  }
  function detections(samples,flags) {
    const list=[];
    samples.forEach((b,j)=>{
      const [fl,fs,yl,ys]=b.d;if(![fl,fs,yl,ys].every(known)||!sideTotals(b.f).agreed||fl+yl!==fs+ys)return;
      const values=[[fl,ys],[fs,yl],[yl,ys]],pairs=values.map((p,i)=>flags[i]?Math.min(...p):0);
      const size=Math.max(...pairs),i=pairs.indexOf(size);
      if(size>0)list.push({j,i,size,values:values[i],match:100*size/Math.max(...values[i])});
    });
    return list.sort((a,b)=>b.size-a.size||b.j-a.j).slice(0,Math.min(100,Math.ceil(samples.length*.05)));
  }
  if(typeof module!=='undefined' && module.exports && typeof document==='undefined'){
    module.exports={metrics,ratios,snapshotContext,compareSnapshots,sideTotals,rolled,build,detections,minus,plus};return;
  }
  const oldPanes=panes, oldOpenData=openData;
  const sides=['Физлица · лонг','Физлица · шорт','Юрлица · лонг','Юрлица · шорт'];
  const names=[...sides.map(x=>x+' · контракты'),...sides.map(x=>x+' · счета'),'Юрлица · лонг · контрактов/счёт','Юрлица · шорт · контрактов/счёт','Юрлица · лонг · Δ среднего М5','Юрлица · шорт · Δ среднего М5'];
  const sigs=['Ф.Лонг','Ф.Шорт','Юрик/Юрик'],sigColors=['#45d6bd','#ff838c','#f4bd63'];
  const pref=cache('fy3',{}), show=Array.from({length:12},(_,i)=>typeof pref?.show?.[i]==='boolean'?pref.show[i]:i<8);
  const heights=Array.from({length:13},(_,i)=>clamp(Number(pref?.heights?.[i])||(!i?216:79),70,480));
  if(Array.isArray(pref?.signals)&&pref.signals.length===3)signalTypes=pref.signals.map(Boolean);
  let cumulative=!!pref?.cum, chartSize=clamp(Number(pref?.chartSize)||156,24,480), shelf='',tableMode=0,tp=0,firstBar=0,cursor=null,selected=null;
  let previous=null,joinKey=0,rolling=false,busy=false,model=null,chartsFY=[],hits=[],hitMap=new Map(),paintPending=false;
  function save(){storeLocal('fy3',{show,heights,cum:cumulative,chartSize,signals:signalTypes})}
  const E=s=>document.getElementById(s),F=x=>!known(x)?'—':x.toLocaleString('ru-RU',{maximumFractionDigits:2}),S=x=>x>0?'+'+F(x):F(x);
  const bu=(k,t)=>'<button type="button" id="'+k+'">'+t+'</button>';
  const labelsFY=['По бару','Накопительно','Счета'];
  // Small scoped table renderer: distinguish a missing observation from a genuine zero.
  function fyTable(cols,rows,opts={}) {
    return '<div class="scroll"><table><thead><tr>'+cols.map(t=>'<th>'+escapeHtml(t)+'</th>').join('')+
      '</tr></thead><tbody>'+rows.map((r,j)=>'<tr>'+r.map((v,i)=>{
        const missing=v==null,formatter=opts.format?.(j,i)??(i?F:String);
        const title=missing?' title="'+escapeHtml(opts.reason?.(j,i)||'Нет значения или подходящей базы')+'"':'';
        return '<td'+title+'>'+escapeHtml(missing?'—':formatter(v))+'</td>';
      }).join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  const css=document.createElement('style');css.textContent=`
    #fy3Wrap{display:grid;grid-template-columns:minmax(0,1fr);align-items:start}
    #fy3Wrap.fy3Open{grid-template-columns:minmax(0,1fr) minmax(280px,345px)}
    #fy3Side{background:#1b2230;border-left:1px solid #364059;min-width:0;position:sticky;top:0;max-height:calc(100dvh - 100px);overflow:auto}
    #fy3Side h3,#fy3Side h4{margin:8px 10px}#fy3Side .scroll{max-height:none;overflow:auto}
    #fy3Side table{font-size:12px}#fy3Side td,#fy3Side th{padding:5px 8px}#fy3Side .band{justify-content:space-between}
    #fy3Side .fy3Jump{color:#8cbfff;padding:3px 8px;width:100%;margin-bottom:3px;text-align:left;justify-content:space-between;height:auto;min-height:31px}
    #fy3Side .fy3List{padding:6px 9px}.fy3Lead{font-variant-numeric:tabular-nums}.fy3Lead strong{display:inline}
    #fy3Controls label{font-size:13px}.fy3Flags{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;padding:3px 12px;color:#c2ccdf}
    .fy3Flags label{display:flex;align-items:center;gap:3px}.fy3Flags input{width:15px;height:15px}
    #fy3ChartList{min-width:0}.fy3Pane{min-height:70px;position:relative;border-bottom:1px solid #333d52;background:#141a26}
    .fy3Pane canvas{height:calc(100% - 6px);touch-action:pan-y}.fy3Key{position:absolute;top:4px;left:8px;pointer-events:none;background:#151c28df;padding:1px 5px;color:#c5d2e8;font-size:12px}
    .fy3Size{position:absolute;inset:auto 0 0;height:7px;cursor:ns-resize;touch-action:none;border-bottom:1px solid #324157;outline-offset:-1px}
    .fy3Size::after{content:'';position:absolute;left:50%;width:30px;top:3px;border-top:2px solid #64748e}.fy3Size:focus,.fy3Size:hover{background:#354359}
    #fy3Clock{margin-left:auto;font-variant-numeric:tabular-nums;color:#c3d6ef}.fy3TabNav{margin:0 0 6px}.fy3TabNav button[aria-pressed=true]{color:#8be3d3;border-color:#339b8d}
    #fy3Table .scroll{max-height:50dvh}.fy3Group{margin:8px 0;padding:6px;border:1px solid #364059;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:4px}#fy3Criteria{padding:5px 8px;font-size:12px;color:#aab8cf}
    @media(max-width:800px){#fy3Wrap.fy3Open{grid-template-columns:minmax(0,1fr)}#fy3Side{grid-row:1;position:relative;border-left:0;border-bottom:1px solid #42506b;max-height:48dvh}
      #fy3Clock{margin-left:0}#fy3Controls,#fy3Controls label{font-size:12px}.fy3Flags{padding:3px 7px}}
  `;document.head.append(css);
  function fresh() {
    const a=bars[0]?.key?.split('/')[0]||id('start').value,z=bars.at(-1)?.t?.slice(0,10)||id('end').value;
    if(model && model.src===raw && model.barRef===bars && model.pr===previous && model.frame===tf)return;
    const cur=raw.filter(r=>r[0].slice(0,10)>=a&&r[0].slice(0,10)<=z),adj=previous?rolled(previous,cur):[];
    const rows=adj.length?[...adj,...cur]:cur, all=adj.length?[...adj,...raw.filter(r=>r[0]>adj.at(-1)[0])]:raw;
    const sample=build(all,rows,tf,aggregate,adj.length?cur[0][0]:'',cur);
    model={src:raw,barRef:bars,pr:previous,frame:tf,rows,all,cur,sample,anchor:cur.find(hasSnapshot)?.[0],adjusted:adj.length,split:cur[0]?.[0]};
  }
  const stepCount=()=>Math.min(model.sample.length,chartSize);
  const maxStart=()=>Math.max(0,model.sample.length-chartSize);
  const currentView=()=>page.selectedIndex===1&&!!E('fy3ChartList');
  function repaintSoon(){if(paintPending)return;paintPending=true;requestAnimationFrame(()=>{paintPending=false;if(currentView())paint()})}
  function val(b,i){return i<0?b.p:i<8?((cumulative?b.cum:b.d)[i]):i<10?b.a[i-6]:b.avd[i-8];}
  function paint(){
    if(!currentView()||!model)return;
    const shown=model.sample.slice(firstBar,firstBar+chartSize),j=clamp(cursor??shown.length-1,0,shown.length-1),active=shown[j];if(!active)return;
    E('fy3Clock').textContent=active.t+' МСК';
    for(const {canvas,k,i} of chartsFY){
      const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)continue;
      const r=Math.min(devicePixelRatio||1,3),cw=Math.round(w*r),ch=Math.round(h*r);
      if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
      const g=canvas.getContext('2d');g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h);
      const values=shown.map(b=>val(b,i)),available=values.filter(known),curve=i===8||i===9||(cumulative&&i>=0&&i<8);
      k.textContent=(i<0?contract+' · Цена':names[i])+'   '+(i<0||i===8||i===9?F:S)(values[j]);
      if(!available.length){g.fillStyle='#98a6bf';g.fillText('Нет данных FUTOI в видимом интервале',10,h/2+6);continue;}
      let low=i<0?Math.min(...shown.map(b=>b.l)):Math.min(...available),high=i<0?Math.max(...shown.map(b=>b.h)):Math.max(...available);
      if(i>=0&&!curve){low=Math.min(0,low);high=Math.max(0,high);}
      if(high===low){high+=1;low-=1;}
      const width=Math.max(1,w-68),dx=width/shown.length,y=v=>h-12-(h-38)*(v-low)/(high-low),x=v=>(v+.5)*dx;
      g.font='11px Arial';g.fillStyle='#99abc6';g.fillText(F(high),width+4,27);g.fillText(F(low),width+4,h-6);
      g.fillStyle='#273044';for(let n=0;n<width;n+=100)g.fillRect(n,0,1,h);
      if(i>=0&&!curve)g.fillRect(0,y(0),width,1);
      for(let n=0;n<shown.length;n++){
        const v=values[n],b=shown[n],cx=x(n);if(!known(v))continue;
        if(i<0){const c=b.p>=b.o?up:down;g.fillStyle=c;g.fillRect(cx,y(b.h),1,Math.max(1,y(b.l)-y(b.h)));g.fillRect(cx-dx*.32,Math.min(y(b.o),y(b.p)),Math.max(1,dx*.64),Math.max(1,Math.abs(y(b.p)-y(b.o))));
          const marker=hitMap.get(firstBar+n);if(marker){g.fillStyle=sigColors[marker.i];g.beginPath();g.arc(cx,Math.max(22,y(b.h)-4),3.1,0,7);g.fill();}
        }else if(curve){
          const c=i%2?'#ee8897':'#4cc7b1';g.fillStyle=c;g.fillRect(cx-1,y(v)-1,2,2);
          if(n&&known(values[n-1])&&!b.seam&&shown[n-1].t.slice(0,10)===b.t.slice(0,10)&&timeMs(b.t)-timeMs(shown[n-1].t)<=tf*60000){
            g.strokeStyle=c;g.beginPath();g.moveTo(x(n-1),y(values[n-1]));g.lineTo(cx,y(v));g.stroke();}
        }else{g.fillStyle=v<0?down:up;g.fillRect(cx-dx*.36,Math.min(y(v),y(0)),Math.max(1,dx*.72),Math.max(1,Math.abs(y(v)-y(0))));}
      }
      if(cursor!=null){g.fillStyle='#9dafce90';g.fillRect(x(j),0,1,h);}
    }
  }
  function resizePane(grip,el,ix){
    const set=n=>{heights[ix]=clamp(Math.round(n),70,480);el.style.height=heights[ix]+'px';grip.setAttribute('aria-valuenow',heights[ix]);repaintSoon();};
    let drag=null;grip.onpointerdown=e=>{drag=[e.clientY,el.offsetHeight];grip.setPointerCapture(e.pointerId);e.preventDefault()};
    grip.onpointermove=e=>{if(drag)set(drag[1]+e.clientY-drag[0]);};
    grip.onlostpointercapture=()=>{if(drag){drag=null;save();}};
    grip.onkeydown=e=>{const shift={ArrowUp:-12,ArrowDown:12}[e.key];if(shift){e.preventDefault();set(heights[ix]+shift);save();}};
  }
  const familyCode=k=>/^(Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.exec(k||'')?.[1]||null;
  const optsJoin=()=>!online&&familyCode(contract)&&catalog.some((c,i)=>c[0]===contract&&familyCode(catalog[i+1]?.[0])===familyCode(contract))&&raw[0]?.[0].slice(0,10)===bars[0]?.t.slice(0,10);
  async function join(){
    if(rolling){previous=null;rolling=false;busy=false;++joinKey;fresh();firstBar=maxStart();render();return;}
    const idx=catalog.findIndex(v=>v[0]===contract);if(!optsJoin()||idx<0)return;
    const key=++joinKey,k=contract,b=bars;busy=true;render();
    try{const response=await fetch('data/'+catalog[idx+1][0]+'.bin');if(!response.ok)throw Error();
      const p=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
      if(key!==joinKey||k!==contract||b!==bars||page.selectedIndex!==1)return;
      previous=p;rolling=true;fresh();firstBar=maxStart();
    }catch{if(key===joinKey&&currentView())notify('Не удалось прочитать предыдущую серию');}
    finally{if(key===joinKey){busy=false;if(currentView())render();}}
  }
  function showSide(s){shelf=shelf===s?'':s;selected=null;render();}
  function dataShelf(){
    const asOf=selected??model.rows.at(-1)?.[0];if(!asOf)return '<p>Нет наблюдений.</p>';
    // Joining contract prices must not change the base for the current contract's dates.
    const beforeRoll=model.adjusted&&asOf<model.split;
    const {last,previous:p,previousDay}=snapshotContext(beforeRoll?model.all:model.src,beforeRoll?model.rows:model.cur,asOf);
    if(!last)return '<p>К '+escapeHtml(asOf)+' снимков FUTOI нет.</p>';
    const c=compareSnapshots(last,p),{now,base}=c;
    const titles=['Кол-во позиций','Оперативно к пред. закрытию','Кол-во лиц','Изм. лиц','Средний контракт/счёт','Изм. средней позиции/лицо'];
    const rows=c.matrix.map((v,i)=>[titles[i],...v]);
    const checkRows=[['Σ Лонги',now.long,base.long,c.longDelta],['Σ Шорты',now.short,base.short,c.shortDelta],
      ['Баланс (Л − Ш)',now.balance,base.balance,minus(now.balance,base.balance)],
      ['Чистый ΔОИ (одна сторона)',null,null,c.netOi]];
    return '<p class="fy3Lead"><strong>'+escapeHtml(last[0])+'</strong> МСК · '+(selected?'снимок к выбранному бару':'последний сопоставленный снимок FUTOI')+'</p>'+
      (last[0]!==asOf?'<p>На '+escapeHtml(asOf)+' снимка нет. Ниже последний доступный, не текущие значения.</p>':'')+
      '<p>База «пред. закрытие»: '+(p?escapeHtml(p[0])+' МСК, последний согласованный (Σ Л = Σ Ш) снимок предыдущей загруженной даты.':previousDay?'нет согласованного снимка за '+escapeHtml(previousDay)+'.':'предыдущая дата не загружена.')+'</p>'+
      fyTable(['Показатель','Ф.Лонг','Ф.Шорт','Ю.Лонг','Ю.Шорт'],rows,{format:(j,i)=>i?([1,3,5].includes(j)?S:F):String})+
      '<h4>Контроль баланса</h4><p>Оперативный наблюдаемый снимок: '+escapeHtml(last[0])+' · '+(now.agreed?'Σ Л = Σ Ш':now.balance==null?'нет полных данных':'расхождение сторон')+'</p>'+
      fyTable(['Позиции','Снимок','База','Δ к базе'],checkRows,{format:(j,i)=>i===0?String:i===3||j===2?S:F})+
      '<p>Чистый ΔОИ показан только если обе стороны сбалансированы и их изменения равны. Четыре колонки позиционных данных — ФИЗ/ЮР FUTOI; число лиц по ним нельзя складывать в общее число уникальных лиц. Позиции относятся к семейству, не к цене сделки. Снимки сопоставлены с барами по времени; календарная дата МСК не доказывает торговую сессию или официальный клиринг, а время публикации может отличаться.</p>'+
      (selected?bu('fy3Latest','К последнему снимку'):'');
  }
  function renderSide(){
    const aside=E('fy3Side');aside.hidden=!shelf;E('fy3Wrap').classList.toggle('fy3Open',!!shelf);
    if(!shelf){aside.innerHTML='';return;}
    aside.innerHTML='<div class="band"><b>'+(shelf==='signals'?'Сигналы · '+hits.length:'Данные FUTOI')+'</b>'+bu('fy3Close','Закрыть ×')+'</div>'+
      (shelf==='signals'?'<h4>Ликвидные бары · оценка</h4><p>Для каждого бара сравниваем положительные изменения М5 встречных позиций. Среди включённых фильтров выбирается пара с наибольшим меньшим приростом (при равенстве первая); совпадение = меньший / больший × 100%. До 5% баров, максимум 100. Это наша прозрачная оценка FUTOI, а не сделки, не установленные контрагенты и не методика другого сервиса.</p><div class="fy3List">'+
        (hits.length?hits.map((v,n)=>'<button type="button" class="fy3Jump" data-j="'+v.j+'"><span>'+escapeHtml(model.sample[v.j].t)+'</span><span style="color:'+sigColors[v.i]+'">'+sigs[v.i]+'<br>'+(v.i===2?'Ю.Лонг: ':'Физик: ')+S(v.values[0])+' · '+(v.i===2?'Ю.Шорт: ':'Юрик: ')+S(v.values[1])+' · '+F(v.match)+'%</span></button>').join(''):'Нет сигналов с этими фильтрами.')+'</div>':dataShelf());
    E('fy3Close').onclick=()=>showSide(shelf);
    aside.querySelectorAll('.fy3Jump').forEach(button=>button.onclick=()=>{
      const j=+button.dataset.j;firstBar=clamp(j-Math.floor(stepCount()/2),0,maxStart());cursor=j-firstBar;selected=model.sample[j].t;
      E('panRange').value=firstBar;shelf='data';renderSide();repaintSoon();});
    if(E('fy3Latest'))E('fy3Latest').onclick=()=>{selected=null;renderSide();};
  }
  function tableData() {
    const compact=['Ф.Лонг','Ф.Шорт','Ю.Лонг','Ю.Шорт'];
    if(tableMode===0)return {hdr:['Время МСК','O','H','L','C','Объём','Δ объёма','ОИ серии',...compact.map(x=>'Δ М5 '+x)],vals:b=>[b.t,b.o,b.h,b.l,b.p,b.v,b.delta,b.oi,...b.d.slice(0,4)]};
    if(tableMode===1)return {hdr:['Время МСК',...compact.map(x=>x+' контр.'),...compact.map(x=>'Δ от базы '+x),'Нетто Ф','Нетто Ю'],vals:b=>[b.t,...b.f.slice(0,4),...b.cum.slice(0,4),minus(b.f[0],b.f[1]),minus(b.f[2],b.f[3])]};
    return {hdr:['Время МСК',...compact.map(x=>x+' счетов'),...compact.map(x=>'Δ М5 '+x),...compact.map(x=>x+' контр./счёт')],vals:b=>[b.t,...b.f.slice(4),...b.d.slice(4),...b.a]};
  }
  function dataTable(){
    const zone=E('fy3Table');if(!zone)return;const {hdr,vals}=tableData(),n=model.sample.length,size=60,count=Math.max(1,Math.ceil(n/size));tp=clamp(tp,0,count-1);
    const arr=model.sample.slice(Math.max(0,n-(tp+1)*size),n-tp*size).reverse().map(vals);
    zone.innerHTML='<div class="band fy3TabNav">'+labelsFY.map((s,i)=>'<button id="fy3Tab'+i+'" aria-pressed="'+(i===tableMode)+'">'+s+'</button>').join('')+bu('fy3Back','← Новее')+'<span>'+(tp+1)+' / '+count+'</span>'+bu('fy3Next','Старее →')+bu('fy3Csv','CSV: все строки')+'</div>'+
      '<p>'+(tableMode===0?'Цена и объём за выбранный ТФ; изменение позиций за последние 5 минут бара.':tableMode===1?'Остатки и их разность с первым доступным снимком в периоде: '+(model.anchor||'—')+'.':'Число счетов, его изменение за 5 минут и контракты на счёт. Счета по сторонам не суммируются как уникальные участники.')+'</p>'+fyTable(hdr,arr,{format:(j,i)=>i===0?String:/^Δ/.test(hdr[i])?S:F,
        reason:(j,i)=>i>0&&((tableMode===0&&i>=8)||(tableMode!==0))&&!model.sample[n-tp*size-1-j]?.f.some(known)?'Нет снимка на это время':'Нет значения или подходящей базы'});
    labelsFY.forEach((s,i)=>E('fy3Tab'+i).onclick=()=>{tableMode=i;tp=0;dataTable();});
    E('fy3Back').disabled=!tp;E('fy3Next').disabled=tp===count-1;
    E('fy3Back').onclick=()=>{tp--;dataTable()};E('fy3Next').onclick=()=>{tp++;dataTable()};
    E('fy3Csv').onclick=()=>downloadCSV([hdr,...model.sample.map(vals)],contract+'-FY-'+['bars','cumulative','accounts'][tableMode]);
  }
  function settings(){
    const groups=[['Открытый интерес',0,4],['Счета',4,8],['Средний контракт/счёт',8,10],['Изм. средней позиции/лицо',10,12]];
    dialog('Панели F&Y',groups.map(([label,from,to])=>'<fieldset class="fy3Group"><legend>'+label+'</legend>'+
      names.slice(from,to).map((_,j)=>{const i=from+j;return check('fy3Pick'+i,sides[i<8?i%4:2+i%2],show[i])}).join('')+'</fieldset>').join('')+
      '<p>Потяните нижнюю границу индивидуального окна или выберите её и нажимайте ↑ / ↓.</p>');
    show.forEach((_,i)=>E('fy3Pick'+i).onchange=e=>{show[i]=e.target.checked;save();render();});
  }
  let tableOpen=false;
  function render(){
    fresh();if(!model?.sample.length)return;
    firstBar=clamp(firstBar,0,maxStart());hits=detections(model.sample,signalTypes);hitMap=new Map(hits.map(v=>[v.j,v]));
    workspace.innerHTML='<div class="band" id="fy3Controls"><b>'+escapeHtml(contract)+' · F&Y</b>'+bu('sigs','Сигналы')+bu('dataView','Данные')+bu('fy3ShowTab','Таблица')+bu('panels','Панели ▾')+check('cum','Накопительно',cumulative)+(optsJoin()?check('roll',busy?'Загрузка…':'Склейка роллов',rolling):'')+'<span id="fy3Clock"></span></div>'+
      '<div class="fy3Flags"><span>Метки:</span>'+sigs.map((s,i)=>check('fy3Flag'+i,s,signalTypes[i])).join('')+'</div>'+
      '<div class="band"><label>Окно '+bu('fy3Wider','−')+bu('fy3Narrow','+')+'</label><input id="panRange" aria-label="Начало видимого участка" type="range" min="0" max="'+maxStart()+'" value="'+firstBar+'">'+bu('fy3End','К последним')+'<span id="fy3Window"></span></div>'+
      '<p class="small">'+(cumulative?'Накопительно: изменение от первого доступного снимка ('+(model.anchor||'—')+').':'Столбцы: изменение между соседними снимками М5. На крупном ТФ показаны последние 5 минут бара.')+
      ' Нажмите на свечу для снимка.'+(model.adjusted?' Начало текущей серии: '+model.split+'. Цены предыдущей серии сдвинуты, объёмы и FUTOI не корректировались.':'')+'</p>'+
      '<section id="fy3Table" '+(tableOpen?'':'hidden')+'></section><div id="fy3Wrap"><div id="fy3ChartList"></div><section id="fy3Side"></section></div>';
    E('fy3Window').textContent=stepCount()+' баров';E('sigs').onclick=()=>showSide('signals');E('dataView').onclick=()=>showSide('data');E('panels').onclick=settings;
    E('cum').parentElement.title='Переключить все окна ОИ и счетов между 5-минутными барами со знаком и накопительным итогом от первой доступной точки текущего диапазона.';
    E('cum').onchange=e=>{cumulative=e.target.checked;save();render()};
    E('fy3ShowTab').setAttribute('aria-expanded',tableOpen);E('fy3ShowTab').onclick=()=>{tableOpen=!tableOpen;E('fy3Table').hidden=!tableOpen;E('fy3ShowTab').setAttribute('aria-expanded',tableOpen);if(tableOpen)dataTable();};
    if(E('roll')){E('roll').onchange=join;E('roll').disabled=busy;}
    sigs.forEach((s,i)=>E('fy3Flag'+i).onchange=e=>{signalTypes[i]=e.target.checked;save();render();});
    E('panRange').oninput=e=>{firstBar=+e.target.value;cursor=null;repaintSoon();};E('fy3End').onclick=()=>{firstBar=maxStart();cursor=null;E('panRange').value=firstBar;repaintSoon();};
    const zoom=factor=>{const end=firstBar+stepCount();chartSize=clamp(Math.round(chartSize*factor),24,480);firstBar=clamp(end-chartSize,0,maxStart());cursor=null;save();render();};
    E('fy3Wider').onclick=()=>zoom(1.4);E('fy3Narrow').onclick=()=>zoom(1/1.4);
    chartsFY=[];
    for(const i of [-1,...show.map((on,j)=>on?j:-1).filter(j=>j>=0)]){
      const el=document.createElement('div');el.className='fy3Pane';el.style.height=heights[i+1]+'px';
      const label=i<0?'Цена':names[i];
      el.innerHTML='<canvas aria-label="'+label+'"></canvas><div class="fy3Key"></div><div class="fy3Size" role="separator" aria-orientation="horizontal" aria-label="Изменить высоту окна '+label+'" aria-valuemin="70" aria-valuemax="480" aria-valuenow="'+heights[i+1]+'" tabindex="0"></div>';
      E('fy3ChartList').append(el);const [canvas,k,grip]=el.children;
      const index=e=>clamp(Math.floor(e.offsetX/Math.max(1,canvas.clientWidth-68)*stepCount()),0,stepCount()-1);
      canvas.onpointermove=e=>{cursor=index(e);repaintSoon()};canvas.onpointerleave=()=>{cursor=null;repaintSoon()};
      canvas.onclick=e=>{cursor=index(e);selected=model.sample[firstBar+cursor].t;shelf='data';renderSide();repaintSoon();};
      resizePane(grip,el,i+1);chartsFY.push({canvas,k,i});
    }
    if(tableOpen)dataTable();renderSide();paint();
  }
  panes=function(reset=false){
    if(page.selectedIndex!==1)return oldPanes(reset);
    if(reset){++joinKey;previous=null;busy=false;rolling=false;cursor=null;selected=null;tp=0;fresh();firstBar=maxStart();}
    render();
  };
  openData=function(signals=false){if(page.selectedIndex!==1)return oldOpenData(signals);shelf=signals?'signals':'data';selected=null;render();};
  window.addEventListener('resize',repaintSoon);
})();
