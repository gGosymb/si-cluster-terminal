/* Signed changes of family FUTOI side positions. Never a price or a trade attribution. */
(() => {
 'use strict';
 const UP='#46d6a5',DOWN='#ff7786',NEUTRAL='#a9c5e0',MISSING='#687686',DIAG='#e7b54a';
 const names=['ФИЗ · лонг','ФИЗ · шорт','ЮР · лонг','ЮР · шорт'],indices=[[2,3],[0,1]];
 const nat=x=>Number.isSafeInteger(x)&&x>=0;
 const rawLevels=a=>Array.isArray(a)&&a.length>=4&&a.slice(0,4).every(nat)&&nat(a[0]+a[2])&&nat(a[1]+a[3]);
 const levels=a=>rawLevels(a)&&a[0]+a[2]===a[1]+a[3];
 const empty=(t,p={},reason)=>({t,available:false,values:[null,null,null,null],quality:'missing',family:p.input?.family||p.family||null,reason:reason||p.reason||'Нет соседней пары опубликованных срезов FUTOI.',source:p.source||null,publishedAt:p.publishedAt||null,previousPublishedAt:p.previousPublishedAt||null,balanceIssue:p.balanceIssue||null});
 const minute=s=>{if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5][05]$/.test(s))return NaN;const n=Date.parse(s.replace(' ','T')+':00+03:00');return Number.isFinite(n)&&new Date(n+10800000).toISOString().slice(0,16).replace('T',' ')===s?n:NaN;};
 function point(p,t,{replay=false,diagnostics=false}={}){
   if(!p||p.t!==t)return empty(t);
   const v=p.input,c=v?.current,a=v?.previous,diagnostic=diagnostics===true&&!replay&&v?.diagnosticPair===true&&!!p.balanceIssue&&rawLevels(c)&&rawLevels(a);
   if(!Number.isFinite(minute(t))||(!diagnostic&&((!v?.exactPair&&!v?.observedPair)||!levels(c)||!levels(a))))return empty(t,p);
   // The projector proves adjacent timestamps, equal family, same source and,
   // except for legacy archival observations, session/SEQNUM and publication.
   if(replay&&(p.demo||p.sourceId==='archive'||!v.exactPair||p.asOfClose!==true))return empty(t,p,'На закрытии M5 пара ещё не была проверенно доступна.');
   const quality=diagnostic?'diagnostic':p.demo?'demo':p.sourceId==='archive'?'archive':v.exactPair?'verified':'retrospective';
   return {t,available:true,values:[0,1,2,3].map(i=>c[i]-a[i]),quality,family:v.family,source:p.source||null,
     sourceId:p.sourceId||null,previousPublishedAt:p.previousPublishedAt||null,publishedAt:p.publishedAt||null,session:p.session??null,seq:p.seq??null,tradingDay:p.tradeSessionDate??null,
     asOfClose:p.asOfClose===true,timing:p.timing||'',reason:p.reason||'',balanceIssue:p.balanceIssue||null};
 }
 function scale(points){let m=1;for(const p of points)for(const d of p.values||[])if(Number.isFinite(d))m=Math.max(m,Math.abs(d));return m;}
 function geometry(bottom){
   const b=Math.max(0,bottom),lower=Math.min(300,Math.max(0,b-86),Math.max(114,Math.round(b*.42))),priceBottom=b-lower,top=priceBottom+33,space=Math.max(0,b-top);
   const mid=top+Math.floor(space/2);return {priceBottom,top,bottom:b,lanes:[{top,bottom:mid},{top:mid,bottom:b}],ready:space>=42};
 }
 let cache=null,diagnostics=false;function invalidate(){cache=null;}function setDiagnostics(value){diagnostics=value===true;invalidate();}
 function frame(ticker,bars,first,until,tf,replay,raw){
   const api=globalThis.siGtcDataV12,demo=globalThis.siReleaseMarkerDemo?.active?.()===true,second=Math.floor(Date.now()/1000),edge=replay?bars[until-1]?.t:null;
   if(cache&&cache.api===api&&cache.bars===bars&&cache.raw===raw&&cache.first===first&&cache.until===until&&cache.tf===tf&&cache.ticker===ticker&&cache.demo===demo&&cache.edge===edge&&cache.replay===replay&&(cache.historical||cache.second===second))return cache.model;
   let model;
   if(tf!==5||!api){model={points:bars.slice(first,until).map(b=>empty(b.t,{},tf!==5?'Для ФИЗ/ЮР выберите 5М.':'FUTOI пока не загружен.')),frame:tf,scale:1};}
   else {
     const records=demo&&!replay?globalThis.siReleaseMarkerDemo.project(bars,first,until):demo?[]:api.project(ticker,bars,first,until,{frame:tf,raw,positionsOnly:true,positionsDiagnostic:diagnostics&&!replay,replay:replay?{cutoff:edge}:false});
     const points=bars.slice(first,until).map((b,j)=>point(records[j],b.t,{replay,diagnostics}));model={points,frame:tf,scale:scale(points)};
   }
   const end=bars[until-1]?.t,historical=typeof end==='string'&&end.slice(0,10)<new Date(Date.now()+10800000).toISOString().slice(0,10);
   model.coverage={total:model.points.length,available:model.points.filter(p=>p.available&&p.quality!=='diagnostic').length,diagnostic:model.points.filter(p=>p.quality==='diagnostic').length,balanceMissing:model.points.filter(p=>!p.available&&p.balanceIssue).length};
   cache={api,ticker,bars,raw,first,until,tf,replay,edge,demo,second,historical,model};return model;
 }
 const fmt=x=>x==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(x),signed=x=>x==null?'—':(x>0?'+':x<0?'−':'')+fmt(Math.abs(x));
 const compact=x=>x>=1e6?Number((x/1e6).toFixed(2))+'м':x>=1000?Number((x/1000).toFixed(1))+'к':String(x);
 function paint(ctx,model,{width,step,g,selected=-1}){
   if(!g||width<5||step<=0)return;
   ctx.save();ctx.beginPath();ctx.rect(0,g.top,width+80,Math.max(0,g.bottom-g.top));ctx.clip();
   if(!g.ready){ctx.fillStyle='#8495a8';ctx.textBaseline='middle';ctx.font='11px Arial';ctx.fillText('Увеличьте высоту для двух гистограмм',6,(g.top+g.bottom)/2);ctx.restore();return;}
   const points=model.points,m=model.scale||1,count=points.filter(p=>p.available).length,compactMode=g.lanes[0].bottom-g.lanes[0].top<52;
   const font=compactMode?10:12,headH=compactMode?12:19;
   function text(s,x,y,color='#a5b8ca',bold=false,align='left'){ctx.fillStyle=color;ctx.font=(bold?'bold ':'')+font+'px Arial';ctx.textBaseline='middle';ctx.textAlign=align;ctx.fillText(s,x,y);}
   function line(x,y,x1,y1,color,weight=1){ctx.beginPath();ctx.setLineDash([]);ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.moveTo(x,y);ctx.lineTo(x1,y1);ctx.stroke();}
   const slot=Math.min(34,step*.84),half=slot*.43,off=slot*.27;
   for(let j=0;j<2;j++){
     const lane=g.lanes[j],top=lane.top,bottom=lane.bottom,bt=top+headH+1,bb=Math.max(bt+1,bottom-3),zero=(bt+bb)/2,amplitude=Math.max(0,(bb-bt)/2-1),group=indices[j];
     ctx.fillStyle=j?'#151e2b85':'#202b3785';ctx.fillRect(0,top,width,bottom-top);
     line(0,top,width,top,'#3f5266');line(0,zero,width,zero,'#64798b');
     text(j===0?'ЮР':'ФИЗ',6,top+headH/2,'#dbe7f3',true);text('Лонг ■',j===0?37:42,top+headH/2,'#dbe7f3',true);text('Шорт □',j===0?91:96,top+headH/2,'#dbe7f3',true);
     const family=points.find(p=>p.family)?.family||'FUTOI',demo=points.some(p=>p.quality==='demo'),arch=points.some(p=>['archive','retrospective'].includes(p.quality)),diag=points.filter(p=>p.quality==='diagnostic').length,imbal=points.filter(p=>!p.available&&p.balanceIssue).length;
     if(width>=290)text((demo?'ДЕМО · ':'')+family+' '+(count-diag)+'/'+points.length+(diag?' · ?'+diag:'')+(imbal?' · б:'+imbal:'')+(arch&&width>=480?' · ретро':''),156,top+headH/2,demo?'#f5cb79':'#a5b8ca');
     if(amplitude>=5){text('+'+compact(m),width+4,bt+1);text('0',width+4,zero);text('−'+compact(m),width+4,bb-1);}
     ctx.save();ctx.beginPath();ctx.rect(0,bt,width,Math.max(1,bb-bt));ctx.clip();
     for(let i=0;i<points.length;i++){
       const p=points[i],x=(i+.5)*step;if(x>=width+step)break;
       if(i===selected){ctx.fillStyle='#8ba3bc18';ctx.fillRect(i*step,bt,step,bb-bt);}
       if(!p.available){if(step>=2){ctx.fillStyle=p.balanceIssue?DIAG:MISSING;ctx.fillRect(x-Math.min(step*.2,1.5),bb-1,Math.min(step*.4,3),1);}continue;}
       const diagnostic=p.quality==='diagnostic',retro=p.quality!=='verified'&&p.quality!=='demo'&&!diagnostic;
       for(let s=0;s<2;s++){
         const value=p.values[group[s]],cx=x+(s?off:-off),color=diagnostic?DIAG:value>0?UP:value<0?DOWN:NEUTRAL;
         if(value===null)continue;const magnitude=Math.abs(value)*amplitude/m,h=Math.max(.85,magnitude),y=value>0?zero-h:zero;
         ctx.fillStyle=color;ctx.strokeStyle=color;ctx.lineWidth=Math.min(1,Math.max(.4,half*.45));ctx.setLineDash([]);
         ctx.globalAlpha=retro?.48:1;
         if(value===0){ctx.fillRect(cx-half/2,zero-.7,half,1.4);ctx.globalAlpha=1;continue;}
         if(s===1&&half>=2&&h>=2){ctx.strokeRect(cx-half/2+.5,y+.5,Math.max(.3,half-1),Math.max(.4,h-1));}
         else {ctx.fillRect(cx-half/2,y,half,h);}
         ctx.globalAlpha=1;
       }
     }
     if(!count)text(model.frame!==5?'Выберите 5М · без пересчёта':'Нет соседних снимков FUTOI',Math.max(6,width/2),Math.min(bb-4,zero+4),'#a6b8c8',false,'center');
     ctx.restore();
   }
   ctx.restore();
 }
 const esc=x=>String(x??'').replace(/[<>&"']/g,k=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[k]));
 function detail(p,lane=null){
   if(!p)return 'Нет данных FUTOI.';
   const title='<b>'+esc(p.t)+' МСК · '+esc(p.family||'FUTOI')+' · M5</b>';
   if(!p.available)return title+'<br>'+esc(p.reason)+'<br>Прочерк — нет измерения, а не 0.';
   const pairs=[2,3,0,1].map(i=>'<span style="color:'+(p.quality==='diagnostic'?DIAG:p.values[i]>0?UP:p.values[i]<0?DOWN:NEUTRAL)+'">'+esc(names[i])+' '+esc(signed(p.values[i]))+'</span> контр.').join('<br>');
   const provenance=p.quality==='demo'?'ДЕМО · учебные данные, не биржевая лента.':(p.source||'FUTOI')+' · '+(p.quality==='archive'?'Ретроспектива: время публикации и сессия не подтверждены.':p.timing||'');
   const session=p.session!=null||p.tradingDay?'<br>Дата сессии биржи: '+esc(p.tradingDay||'не подтверждена')+(p.session!==null?' · ID '+esc(p.session):'')+(p.seq!==null?' · SEQ '+esc(p.seq):''):'';
   return title+(p.quality==='diagnostic'?'<br><b style="color:'+DIAG+'">НЕ ПРОШЛИ БАЛАНС · сырые Δ, только диагностика.</b><br>Σлонг − Σшорт: '+esc(signed(p.balanceIssue.before))+' → '+esc(signed(p.balanceIssue.current)):'')+'<br>'+pairs+'<br>'+esc(provenance)+session+
      (p.publishedAt&&p.quality!=='demo'?'<br>Публикации источника: '+esc(p.previousPublishedAt||'—')+' → '+esc(p.publishedAt):'')+
      '<br>+ рост, − сокращение размера соответствующей стороны. Все серии семейства; не позиции на конкретной цене.';
 }
 const api=Object.freeze({point,scale,geometry,frame,paint,detail,invalidate,colors:{UP,DOWN,NEUTRAL,MISSING,DIAG},names,setDiagnostics,diagnosticsEnabled:()=>diagnostics});globalThis.siFyDualV23=api;if(typeof module!=='undefined')module.exports=api;
 if(typeof window!=='undefined')for(const e of ['si-feed-changed','si-v11-futoi-changed','pagehide'])window.addEventListener(e,invalidate);
})();
