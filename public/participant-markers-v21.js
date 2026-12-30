/* Family position changes on the time axis only. No orders, tick classification,
   price attribution, storage, network access or population inference. */
(() => {
  'use strict';
  const names=['ФИЗ · лонг','ФИЗ · шорт','ЮР · лонг','ЮР · шорт'];
  const keys=['fizLong','fizShort','yurLong','yurShort'];
  const green='#46d6a5',red='#ff818e';
  const natural=x=>Number.isSafeInteger(x)&&x>=0;
  const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
  const number=x=>x==null?'—':fmt.format(x);
  const signed=x=>x==null?'—':(x>0?'+':x<0?'−':'')+number(Math.abs(x));
  const balance=a=>Array.isArray(a)&&a.length>=4&&a.slice(0,4).every(natural)&&
    natural(a[0]+a[2])&&a[0]+a[2]===a[1]+a[3];
  const count=(a,i)=>natural(a[i+4])&&a[i+4]<=a[i]&&((a[i+4]===0)===(a[i]===0))?a[i+4]:null;
  const note='Чистое изменение позиций группы по семейству за 5 минут. Не число вошедших людей или сделок; цена исполнения неизвестна.';
  function markers(p){
    const v=p?.input,a=v?.previous,b=v?.current,exact=v?.exactPair===true;
    if((!exact&&v?.observedPair!==true)||!balance(a)||!balance(b))return [];
    const marks=[];
    for(let i=0;i<4;i++){
      const dq=b[i]-a[i];if(dq===0)continue;
      const n0=count(a,i),n1=count(b,i),dn=n0==null||n1==null?null:n1-n0;
      const avg0=n0>0?a[i]/n0:null,avg1=n1>0?b[i]/n1:null;
      const concentrated=dq>0&&dn!==null&&dn<=0&&n0>0&&n1>0&&BigInt(b[i])*BigInt(n0)>BigInt(a[i])*BigInt(n1);
      const positive=i%2===0?dq>0:dq<0;
      marks.push({i,key:keys[i],name:names[i],shape:i<2?'square':'circle',color:positive?green:red,
        delta:dq,label:signed(dq),before:a[i],after:b[i],holdersBefore:n0,holdersAfter:n1,holderDelta:dn,
        avgBefore:avg0,avgAfter:avg1,concentrated,quality:p.demo?'demo':exact?'exact':'observed'});
    }return marks;
  }
  /* Pick a whole M5 column, never individual winners from different times.
     Unprinted dense columns remain available by pointing at the candle.
     Returned intervals have a one-pixel gap, even at the plot boundaries. */
  function layout(columns,width,step,selected=-1){
    const eligible=columns.flatMap((c,j)=>{
      if(!c.length)return [];
      const w=Math.min(width,Math.max(...c.map(m=>m.label.length))*7+23);
      const x=(j+.5)*step, x0=Math.max(0,Math.min(x-8,width-w));
      return [{j,x,x0,w,score:Math.max(...c.map(m=>Math.abs(m.delta)))}];
    });
    const kept=[];
    eligible.sort((a,b)=>(b.j===selected)-(a.j===selected)||b.score-a.score||a.j-b.j);
    for(const c of eligible){
      if(c.w<24||kept.some(k=>k.x0<c.x0+c.w+3&&c.x0<k.x0+k.w+3))continue;
      kept.push(c);
    }return kept.sort((a,b)=>a.j-b.j);
  }
  const enabled=[true,true,true,true]; let minimum=0,stale=true,cache=null;
  function collect(ticker,rows,first,until,frame,replay,rawRows){
    const demo=globalThis.siReleaseMarkerDemo?.active?.()===true;
    const edge=replay?rows[Math.max(0,until-1)]?.t:null;
    const bucket=Math.floor(Date.now()/1000);
    if(!stale&&cache&&cache.rows===rows&&cache.raw===rawRows&&cache.ticker===ticker&&cache.first===first&&cache.until===until&&cache.frame===frame&&cache.replay===replay&&cache.demo===demo&&(cache.historical||bucket===cache.bucket))return cache.points;
    const api=globalThis.siGtcDataV12;
    const ps=frame!==5||!api?[]:demo&&!replay?globalThis.siReleaseMarkerDemo.project(rows,first,until):api.project(ticker,rows,first,until,{frame,raw:rawRows,replay:replay?{cutoff:edge}:false});
    const points=ps.map((p,j)=>p.t===rows[first+j]?.t?{p,m:markers(p)}:{p:null,m:[]});
    const end=rows[until-1]?.t, historical=typeof end==='string'&&end.slice(0,10)<new Date(Date.now()+10800000).toISOString().slice(0,10);
    cache={rows,raw:rawRows,ticker,first,until,frame,replay,demo,bucket,historical,points};stale=false;return points;
  }
  function frame(ticker,rows,first,until,tf,replay,rawRows){
    if(!enabled.some(Boolean)||tf!==5)return null;
    const points=collect(ticker,rows,first,until,tf,replay,rawRows);
    return {points,columns:points.map(o=>o.m.filter(m=>enabled[m.i]&&Math.abs(m.delta)>=minimum))};
  }
  const invalidate=()=>{stale=true};
  if(typeof window!=='undefined')for(const ev of ['si-feed-changed','si-v11-futoi-changed','pagehide'])window.addEventListener(ev,invalidate);
  function paint(ctx,f,{width,top,height,step,selected}){
    if(!f||height<30||width<36)return;
    const cols=f.columns,shown=layout(cols,width,step,selected),row=height/4;
    ctx.save();ctx.beginPath();ctx.rect(0,top,width,height);ctx.clip();
    ctx.fillStyle='#141d2a';ctx.fillRect(0,top,width,height);
    ctx.strokeStyle='#304052';ctx.lineWidth=1;for(let i=0;i<=4;i++){ctx.beginPath();ctx.moveTo(0,top+i*row);ctx.lineTo(width,top+i*row);ctx.stroke();}
    ctx.font='600 '+Math.min(11,Math.floor(row*.77))+'px Arial';ctx.textBaseline='middle';ctx.textAlign='left';
    for(const g of shown){
      const cx=g.x0+7;const shouldLead=Math.abs(cx-g.x)>4;
      for(const m of cols[g.j]){
        const cy=top+(m.i+.5)*row,r=Math.min(4.5,row*.30);
        if(shouldLead){ctx.strokeStyle='#6b8090';ctx.beginPath();ctx.moveTo(g.x,cy);ctx.lineTo(cx,cy);ctx.stroke();}
        ctx.beginPath();if(m.shape==='circle')ctx.arc(cx,cy,r,0,Math.PI*2);else ctx.rect(cx-r,cy-r,2*r,2*r);
        ctx.strokeStyle=m.color;ctx.fillStyle=m.color;ctx.setLineDash(m.quality==='observed'?[2,1]:[]);
        if(m.quality==='exact')ctx.fill();ctx.stroke();ctx.setLineDash([]);
        ctx.fillText(m.label,cx+r+3,cy);
      }
    }
    if(!shown.length){ctx.fillStyle='#b8c5d5';ctx.fillText(f.points.some(o=>o.p?.input?.exactPair||o.p?.input?.observedPair)?'Нет изменений, прошедших фильтр':'Нет соседних срезов FUTOI в видимом диапазоне',6,top+height/2);}
    ctx.restore();
  }
  const esc=x=>String(x??'').replace(/[<>&"']/g,k=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[k]));
  const svgMark=m=>'<span style="color:'+m.color+'">'+(m.shape==='circle'?'●':'■')+' '+esc(m.label)+'</span>';
  function detail(o,row=null){
    if(!o?.p)return 'Нет пары опубликованных снимков FUTOI.';
    const {p,m}=o,matched=m.filter(x=>enabled[x.i]&&Math.abs(x.delta)>=minimum);
    const heading='<b>'+esc(p.t)+' МСК · '+esc(p.input.family||'—')+' · M5</b>';
    if(!matched.length)return heading+'<br>'+esc(m.length?'Изменения скрыты фильтром.':p.input.exactPair||p.input.observedPair?(balance(p.input.current)&&balance(p.input.previous)?'Чистые изменения равны нулю.':'Неверный баланс снимков; меток нет.'):(p.reason||'Нет соседней пары.'));
    const selected=matched.find(x=>x.i===row);
    const lines=matched.map(x=>esc(x.name)+' '+svgMark(x)+' контр.').join('<br>');
    const extra=x=>'<br><b>'+esc(x.name)+'</b>: '+number(x.before)+' → '+number(x.after)+' контр.; Δ держателей '+signed(x.holderDelta)+
      '; средний размер '+number(x.avgBefore)+' → '+number(x.avgAfter)+' контр./держ.'+
      (x.concentrated?'<br>Объём вырос без роста числа держателей. Это не доказательство входа крупного участника.':'');
    return heading+'<br>'+lines+(selected?extra(selected):'')+'<br>'+esc(p.demo?'ДЕМО · учебные остатки, не биржевые данные.':p.timing||'')+
      (p.publishedAt&&!p.demo?'<br>Публикация: '+esc(p.publishedAt)+'':'')+'<br>'+note;
  }
  const legend='○ ЮР · □ ФИЗ &nbsp; <span style="color:'+green+'">+ лонг / − шорт</span> <span style="color:'+red+'">+ шорт / − лонг</span>';
  function menuHTML(){
    return '<p><b>Метки ФИЗ / ЮР · M5</b><br>'+note+'</p><p>'+legend+'<br>Сплошная фигура: проверенная пара. Пунктир: только ретроспектива. В плотном окне показаны крупнейшие изменения; наведите на любой бар для всех его строк.</p>'+
      names.map((x,i)=>'<label>'+x+'<input type="checkbox" data-v21-group="'+i+'" '+(enabled[i]?'checked':'')+'></label>').join('')+
      '<button type="button" id="mark-latest-v21">К последнему изменению FUTOI</button><p>Профиль ΔОИ по ценам строится отдельно по тикам с известным изменением ОИ. Группу ФИЗ/ЮР по этим сделкам FUTOI не раскрывает.</p><button type="button" id="mark-profile-v21">Профиль ΔОИ по ценам</button><label>Мин. |Δ контрактов| <input id="mark-min-v21" type="number" step="1" min="0" value="'+minimum+'"></label><button type="button" id="mark-all-v21">'+(enabled.some(Boolean)?'Скрыть метки ФИЗ / ЮР':'Показать метки ФИЗ / ЮР')+'</button>';
  }
  function bind(body,redraw){const all=body.querySelector('#mark-all-v21'), boxes=body.querySelectorAll('[data-v21-group]');
    const sync=()=>{boxes.forEach((b,i)=>b.checked=enabled[i]);all.textContent=enabled.some(Boolean)?'Скрыть метки ФИЗ / ЮР':'Показать метки ФИЗ / ЮР';redraw();};
    boxes.forEach((b,i)=>b.onchange=()=>{enabled[i]=b.checked;sync()});all.onclick=()=>{enabled.fill(!enabled.some(Boolean));sync()};
    body.querySelector('#mark-min-v21').oninput=e=>{const x=e.target.valueAsNumber;minimum=Number.isSafeInteger(x)&&x>=0?x:0;redraw()};
  }
  globalThis.siParticipantMarkersV21=Object.freeze({markers,layout,frame,paint,detail,menuHTML,bind,legend,note,enabled});
})();
