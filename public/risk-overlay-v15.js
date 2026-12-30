/* V15 • read-only scenario painter for the native candle canvas (public/app.js).
   A candle-index time axis, not a second wall-clock graph. No DOM pointer events,
   requests, storage, fake trades, or account/order access. See RISK_OVERLAY_V15.md. */
(() => {
  'use strict';
  const G=globalThis, finite=Number.isFinite, M5=300000, keep=['SiH7','CRH7','CNYRUBF','USDRUBF'];
  const defaults=Object.freeze({map:true,lines:false,m01:true,m02:true,rolling:false,capitalLoss:false});
  const allTiers=Object.freeze(['3%','5%','10%','25%','⅓','50%','75%','100%']),violet='#d9b8ff';
  const inkByL={1:['#a8d7a0',[1,4]],2:['#dfa0b4',[3,5]],3:['#7ebced',[8,3]],4:['#ceb2ff',[10,4]],5:['#69d3c8',[5,3]],6:['#f2cd88',[2,3]]};
  const ink=z=>inkByL[z.leverage]||[violet,[9,3,2,3]];
  const capIds=[1,2,3,4,5,6];
  let tiers=[...allTiers],capitalLs=[...capIds],capitalRef=null;
  const capRows=()=>layers.capitalLoss&&capitalRef?.ok?(capitalRef.levels||[]).filter(z=>positive(z.price)&&validSide(z.side)&&tiers.includes(z.lossLabel)&&capitalLs.includes(z.leverage)):[];
  let item=null, pack=null, layers={...defaults}, visible=true, priceFit=false, cache=null;
  const counts=status=>({status,weightedCells:0,geometryLines:0,levelLines:0,m01:0,m02:0,rolling:0,anchor:false,offscale:0,capitalLines:0,capitalOffscale:0,capitalVisibleRows:0,capitalLabels:[],weighted:false,levelLabels:[],plot:null});
  let last=counts('empty');
  // Select sparse representative label rows. Coverage (both sides, each tier
  // and leverage) is preferred to printing dozens of competing labels.
  function sparseTags(candidates,ys,top,bottom){
    const used=new Set(),out=[],gap=22,limit=Math.max(2,Math.min(11,Math.floor((bottom-top-20)/gap)));
    let pool=candidates.slice();
    while(out.length<limit&&pool.length){
      let best=null,score=-Infinity;
      for(const row of pool){
        if(row.yy<top+32||row.yy>bottom-6||ys.some(y=>Math.abs(row.yy-y)<gap))continue;
        const keys=new Set(row.zs.flatMap(z=>['L'+z.leverage,'T'+z.lossLabel,'S'+z.side]));
        const fresh=[...keys].filter(k=>!used.has(k)).length;
        const space=Math.min(80,Math.min(...ys.map(y=>Math.abs(row.yy-y)),row.yy-top,bottom-row.yy));
        const scoreNow=fresh*2000+space-row.zs.length*4;
        if(scoreNow>score){best={row,keys};score=scoreNow;}
      }
      if(!best)break;
      ys.push(best.row.yy);for(const key of best.keys)used.add(key);out.push(best.row);pool=pool.filter(x=>x!==best.row);
    }
    return out.sort((a,b)=>a.yy-b.yy);
  }
  const stamp=t=>{
    if(Number.isSafeInteger(t))return t;
    if(typeof t!=='string')return NaN;
    const s=t.replace(' ','T').replace(',','.');
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)?$/.test(s))return NaN;
    return Date.parse(s.replace(/(\.\d{3})\d+/,'$1')+(/(?:Z|[+-]\d\d:\d\d)$/.test(s)?'':'+03:00'));
  };
  const lower=(xs,v,key=x=>x)=>{let l=0,h=xs.length;while(l<h){const m=(l+h)>>>1;if(key(xs[m])<v)l=m+1;else h=m;}return l;};
  const positive=v=>finite(v)&&v>0;
  const validSide=s=>s==='long'||s==='short';
  const candidate=s=>s==='long_pressure'||s==='short_pressure';
  const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:4});
  const shade=s=>s==='long'?'#ff9b55':'#66b8ff';
  function prepare(it){
    const ts=it.rows.map(b=>stamp(b?.t));
    if(!ts.length||ts.some((t,i)=>!finite(t)||(i&&t<=ts[i-1])))return null;
    const m=it.m, levels=m?.ok?(m.levels||[]).filter(z=>positive(z.price)&&validSide(z.side)&&!(m.levelMode==='leverage'&&z.alreadyReached)):[];
    const off=['official','archive'].includes(it.params?.sourceKind)?stamp(it.params.validTo):NaN;
    const stop=finite(off)&&!it.freeze?Math.min(it.end,off):it.end;
    const cols=Array.isArray(it.h?.columns)?it.h.columns:[];
    const runs=[], obs=[],weightedPrices=new Set();
    let maxWeight=0;
    for(let i=0;i<cols.length;i++){
      const c=cols[i],t=stamp(c?.ms??c?.t),pub=stamp(c?.availableAt);
      if(!m?.ok||!finite(t)||t<it.anchor.ms||c.geometryActive===false||!positive(c.oi))continue;
      const start=Math.max(t,finite(pub)?pub:t);
      const n=cols[i+1],nt=n?stamp(n.ms??n.t):Infinity;
      const end=Math.min(stop,start+(it.tapeLabel?1000:M5),nt);
      if(!(end>start))continue;
      const cells=(c.cells||[]).filter(z=>positive(z.price)&&validSide(z.side)&&positive(z.mass)&&positive(z.intensity));
      if(!cells.length)continue;
      for(const z of cells){maxWeight=Math.max(maxWeight,z.intensity);weightedPrices.add(z.price);}
      runs.push({start,end,cells});
    }
    runs.sort((a,b)=>a.start-b.start);
    for(const r of it.unwinds||[]){
      if(r?.ticker!==it.anchor.ticker||!positive(r.price)||!positive(r.reduction)||!(r.deltaOi<0))continue;
      const t=stamp(r.t),a=stamp(r.intervalStart);
      if(!finite(t)||t<it.anchor.ms||t>it.end||!['interval_estimate','source_explicit_tick'].includes(r.oiKind))continue;
      if(r.oiKind==='interval_estimate'&&(!finite(a)||a<it.anchor.ms))continue;
      obs.push({t,r});
    }
    obs.sort((a,b)=>a.t-b.t);
    const levelsByPrice=new Map();
    for(const z of levels){const k=z.side+':'+z.price;if(!levelsByPrice.has(k))levelsByPrice.set(k,[]);levelsByPrice.get(k).push(z);}
    return {ts,levels,levelsByPrice,weightedPrices,stop,maxWeight,runs,obs,maxSpan:it.tapeLabel?1000:M5};
  }
  function contextOK(n){
    // Chart series identity distinguishes source replacement AND date changes.
    // Avoid the O(n) inventory in siLocalFeed.getState() on every mouse move:
    // qualitySnapshot() returns the active local source by reference.
    if(!item||n.rows!==item.rows||n.ticker!==item.anchor.ticker||n.selected!==n.ticker||
      n.tf!==5||Number(n.selectedTF)!==5||n.replay||n.page!==0)return false;
    const local=G.siLocalFeed?.qualitySnapshot?.();
    if(item.feedKind==='local')
      return local?.ticker===n.ticker&&(!item.tapeLabel||local.label===item.tapeLabel);
    return !local&&item.feedKind===(n.online?'moex':'archive');
  }
  function chartContext(){
    if(!item||typeof bars==='undefined'||typeof contract==='undefined'||typeof id!=='function')return null;
    return {rows:bars,ticker:contract,selected:id('ticker')?.value,tf,selectedTF:id('tf')?.value,
      replay:id('replay')?.hidden===false,page:id('page')?.selectedIndex,online:typeof online!=='undefined'&&online};
  }
  function redraw(){cache=null;if(typeof draw==='function')draw();}
  function setScenario(next,options){
    if(!next?.anchor||!keep.includes(next.anchor.ticker)||!positive(next.anchor.price)||!finite(next.anchor.ms)||
      !finite(next.end)||next.end<=next.anchor.ms||!Array.isArray(next.rows)||!['local','moex','archive'].includes(next.feedKind)){
      clear();return false;
    }
    const l=Object.fromEntries(Object.keys(defaults).map(k=>[k,typeof options?.[k]==='boolean'?options[k]:defaults[k]]));
    const same=next===item,chosen=Array.isArray(options?.capitalLossTiers)?allTiers.filter(t=>options.capitalLossTiers.includes(t)):[...allTiers],ref=next.m?.capitalLossGrid??next.m?.capitalLoss;
    const ls=Array.isArray(options?.capitalLossLeverages)?capIds.filter(n=>options.capitalLossLeverages.includes(n)):next.m?.capitalLossGrid?[...new Set((ref?.levels||[]).map(z=>z.leverage))]:positive(ref?.leverage)?[ref.leverage]:[...capIds];
    if(same&&ref===capitalRef&&ls.join()===capitalLs.join()&&chosen.join()===tiers.join()&&Object.keys(l).every(k=>l[k]===layers[k]))return true;
    if(!same){const p=prepare(next);if(!p){clear();return false;}pack=p;item=next;priceFit=false;}
    layers=l;tiers=chosen;capitalLs=ls;capitalRef=ref;if(!fitTargets().length)priceFit=false;redraw();return true;
  }
  function clear(){item=null;pack=null;capitalRef=null;priceFit=false;last=counts('empty');redraw();}
  function setVisible(b){if(typeof b!=='boolean')return false;if(b!==visible){visible=b;if(!b)last=counts('hidden');redraw();}return visible;}
  function fitTargets(){
    if(!pack)return [];
    if(pack.stop<=item.anchor.ms)return capRows().map(z=>z.price);
    const legacy=layers.lines||layers.map&&!pack.maxWeight?pack.levels.map(z=>z.price):[];
    return [...legacy,...(layers.map&&pack.maxWeight?pack.weightedPrices:[]),...capRows().map(z=>z.price)];
  }
  function clearPriceFit(){priceFit=false;}
  function fitRisk(b){
    const n=chartContext(),on=typeof b==='boolean'?b:!priceFit;
    if(!on){priceFit=false;redraw();return false;}
    if(!n||!contextOK(n)||!visible||!fitTargets().length)return false;
    priceFit=true;G.siPriceScaleV17?.clearManual?.();redraw();return true;
  }
  function focusWindow(){
    const n=chartContext();if(!n||!contextOK(n)||!visible)return false;
    const ts=pack.ts;
    let a=lower(ts,item.anchor.ms),z=lower(ts,item.end);
    if(a>=ts.length||ts[a]-M5>item.end)return false;
    if(z>=ts.length||ts[z]-M5>item.end)z--;
    const len=Math.max(1,z-a+1),pad=Math.max(3,Math.ceil(len*.05));
    span=Math.min(limit,Math.max(8,len+2*pad));first=Math.max(0,Math.min(limit-span,a-pad));pointer=null;redraw();return true;
  }
  // Called by native draw only *after* its default price bounds are computed.
  function priceBounds(low,high,n){
    if(!item||!visible||!priceFit||!contextOK(n)||!Object.values(layers).some(Boolean))return null;
    let a=item.anchor.price,b=a;
    const targets=fitTargets();if(!targets.length)return null;
    for(const p of targets){a=Math.min(a,p);b=Math.max(b,p);}
    if(!(a<low||b>high))return null;
    a=Math.min(a,low);b=Math.max(b,high);const pad=(b-a)*.045;
    return {lo:a-pad,hi:b+pad};
  }
  const getState=()=>({active:!!item,visible,layers:{...layers},ticker:item?.anchor.ticker??null,
    levelMode:item?.levelMode||item?.m?.levelMode||null,selectedLeverages:item?.levelMode==='leverage'?[...(item.leverages||[])]:[],maxLeverage:item?.m?.maxLeverage?{...item.m.maxLeverage}:null,
    priceFit,canFit:!!item&&visible&&!!fitTargets().length,capitalLossTiers:[...tiers],capitalLossLeverages:[...capitalLs],last:{...last,capitalLabels:[...last.capitalLabels],levelLabels:[...last.levelLabels],plot:last.plot?{...last.plot}:null}});
  // The compressed chart has no slot for a missing M5. Split at every gap.
  // For a contiguous run, x(close[i]) is exactly the candle centre px(i).
  // Before the first close of a separated run, use only its own left half-cell.
  function segments(v){
    const rows=pack.ts,a=Math.max(0,v.first-1),z=Math.min(rows.length-1,v.first+v.span);
    const out=[];let s=a;
    for(let j=a+1;j<=z+1;j++){
      if(j<=z&&rows[j]-rows[j-1]===M5)continue;
      const first=s,last=j-1,early=rows[first]-M5,base=rows[first],end=rows[last],x=v.px(first);
      const leftPart=first>0&&rows[first]-rows[first-1]===M5?1:.5;
      out.push({start:early,base,end,left:x-leftPart*v.dx,right:v.px(last),
        x:t=>t<base?x+(t-base)/M5*v.dx*leftPart:x+(t-base)/M5*v.dx});
      s=j;
    }
    return out;
  }
  const dashed=(c,x1,y1,x2,y2,color,dash=[],w=1)=>{
    c.strokeStyle=color;c.lineWidth=w;c.setLineDash(dash);c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();c.setLineDash([]);
  };
  function makeBitmap(w,h,dpr){
    const c=typeof OffscreenCanvas==='function'?new OffscreenCanvas(Math.ceil(w*dpr),Math.ceil(h*dpr)):
      document.createElement('canvas');
    c.width=Math.ceil(w*dpr);c.height=Math.ceil(h*dpr);const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
    return {c,ctx,w:c.width/dpr,h:c.height/dpr};
  }
  function chip(c,v,txt){
    if(v.right<60||v.bottom-v.top<18)return 0;
    const x=5,y=v.top+3;
    c.font='600 11px system-ui, sans-serif';c.textBaseline='middle';
    const width=Math.min(v.right-10,Math.ceil(c.measureText(txt).width)+14);
    c.fillStyle='rgba(20,27,42,.92)';c.fillRect(x,y,width,18);
    c.fillStyle='#ffae73';c.fillRect(x,y,2,18);
    c.fillStyle='#dce6f2';c.fillText(txt,x+7,y+9,width-11);return x+width;
  }
  function build(v){
    const stats=counts('outside');stats.plot={x:0,top:v.top,right:v.right,bottom:v.bottom};
    stats.weighted=pack.maxWeight>0;
    const back=makeBitmap(v.right,v.bottom,v.dpr),front=makeBitmap(v.right,v.bottom,v.dpr);
    const b=back.ctx,f=front.ctx,py=v.py,start=item.anchor.ms,end=item.end;
    for(const c of [b,f]){c.beginPath();c.rect(0,v.top,v.right,v.bottom-v.top);c.clip();}
    const inPrice=p=>{const y=py(p);return finite(y)&&y>=v.top&&y<=v.bottom;};
    const seen=new Set(),geom=new Set(),level=new Set(),bins=new Set(),tags=new Map(),capital=capRows(),capTags=new Map();
    // Different scenarios can hit the very same tradeable price. Group the stroke
    // but keep all scenario labels; mixed lines alternate the leverage colours.
    const capByPrice=new Map(),capSpans=[];
    for(const z of capital){
      const k=z.side+':'+z.price;if(!capByPrice.has(k))capByPrice.set(k,[]);capByPrice.get(k).push(z);
    }
    const capLabel=z=>(z.side==='long'?'Лонг':'Шорт')+' −'+z.lossLabel+' · '+fmt.format(z.leverage)+'×';
    const isLeverage=item.levelMode==='leverage'||item.m?.levelMode==='leverage';
    const queueTag=(k,y,x,w)=>{if((isLeverage||w>72)&&(!tags.has(k)||tags.get(k).width<w))tags.set(k,{zs:pack.levelsByPrice.get(k)||[],yy:y,x, width:w});};
    let overlap=false,levelsActive=false;
    for(const s of segments(v)){
      if(s.right<0||s.left>v.right)continue;
      const left=Math.max(start,s.start),right=Math.min(end,s.end);
      if(right<left)continue;
      const ax=Math.max(0,s.x(left)),bx=Math.min(v.right,s.x(right));
      if(bx<ax)continue;overlap=true;if(capital.length)capSpans.push([ax,bx]);
      const ex=Math.min(v.right,s.x(Math.min(right,pack.stop)));
      if(left<pack.stop&&ex>=ax){
        levelsActive=true;
        for(const z of pack.levels){
          if(!inPrice(z.price))continue;
          const yy=py(z.price),k=z.side+':'+z.price;
          if(layers.map&&!stats.weighted){
            dashed(b,ax,yy,ex,yy,'rgba(173,184,199,.8)',[2,5]);geom.add(k);
          }
          if(isLeverage&&layers.map&&!stats.weighted)queueTag(k,yy,ex-4,ex-ax);
          if(layers.lines){
            b.globalAlpha=.78;dashed(b,ax,yy,ex,yy,shade(z.side),[6,4]);b.globalAlpha=1;level.add(k);
            queueTag(k,yy,ex-4,ex-ax);
          }
        }
        if(layers.map&&stats.weighted){
          // Search to first potentially visible paint, not the earliest tick of the day.
          const rr=pack.runs;
          for(let j=lower(rr,left-pack.maxSpan,z=>z.start);j<rr.length&&rr[j].start<=right;j++){
            const r=rr[j],st=Math.max(left,r.start),en=Math.min(right,r.end);
            if(en<=st)continue;
            const x1=Math.max(ax,s.x(st)),x2=Math.min(bx,s.x(en));
            if(x2<=x1)continue;
            for(const z of r.cells){
              if(!inPrice(z.price))continue;
              const y=py(z.price),fract=Math.sqrt(z.intensity/pack.maxWeight);
              b.fillStyle=shade(z.side);b.globalAlpha=.21+.57*fract;
              // Even dense tick projections do not stretch into missing/unknown intervals.
              b.fillRect(x1,y-2.5,x2-x1,5);stats.weightedCells++;if(isLeverage)queueTag(z.side+':'+z.price,y,x2-4,x2-x1);
            }
          }
          b.globalAlpha=1;
        }
      }
      // Loss of model capital is not GO, traded volume, or an intensity cell.
      for(const [k,zs] of capByPrice){
        const z=zs[0];if(!inPrice(z.price))continue;
        const yy=py(z.price),contest=[...new Map(zs.map(r=>[r.leverage,r])).values()];
        if(contest.length===1){const [color,dash]=ink(z);dashed(f,ax,yy,bx,yy,color,dash,1.35);}
        else{const len=6;for(let i=0;i<contest.length;i++){
          f.lineDashOffset=-i*len;dashed(f,ax,yy,bx,yy,ink(contest[i])[0],[len-1,len*(contest.length-1)+1],1.45);
        }f.lineDashOffset=0;}
        const prior=capTags.get(k);if(!prior||prior.w<bx-ax)capTags.set(k,{yy,x:ax+4,w:bx-ax,zs});
      }
      if(inPrice(item.anchor.price)){
        const yy=py(item.anchor.price);
        dashed(b,ax,yy,bx,yy,'rgba(213,226,240,.72)',[3,5]);
        const x=s.x(start);
        if(start>=left&&start<=right&&x>=0&&x<=v.right){
          dashed(b,x,v.top,x,v.bottom,'rgba(198,216,240,.48)',[2,5]);
          f.fillStyle='#dae5f4';f.beginPath();f.arc(x,yy,3,0,2*Math.PI);f.fill();stats.anchor=true;
        }
      }
      if(layers.m01||layers.m02||layers.rolling)for(let j=lower(pack.obs,left,p=>p.t);j<pack.obs.length&&pack.obs[j].t<=right;j++){
        const {t,r}=pack.obs[j],x=s.x(t),y=py(r.price);
        if(x<0||x>v.right||!inPrice(r.price)||seen.has(j))continue;seen.add(j);
        const symbol=(k,cb)=>{const bin=k+':'+Math.round(x/2)+':'+Math.round(y/2);
          if(!bins.has(bin)){bins.add(bin);stats[k]++;cb();}};
        f.lineWidth=1.6;
        if(layers.m01)symbol('m01',()=>{f.beginPath();f.arc(x,y,2.4,0,Math.PI*2);f.fillStyle='#ccf6e2';f.fill();f.strokeStyle='#275448';f.lineWidth=1;f.stroke();});
        if(layers.m02&&candidate(r.candidate))symbol('m02',()=>{const d=r.candidate==='long_pressure'?1:-1;f.beginPath();f.moveTo(x,y-8*d);f.lineTo(x-4,y-2*d);f.lineTo(x+4,y-2*d);f.closePath();f.strokeStyle='#ffd377';f.lineWidth=1.6;f.stroke();});
        if(layers.rolling&&candidate(r.rolling?.candidate))symbol('rolling',()=>{f.beginPath();f.moveTo(x,y+3);f.lineTo(x+3,y+6);f.lineTo(x,y+9);f.lineTo(x-3,y+6);f.closePath();f.strokeStyle='#c9a5ff';f.lineWidth=1.4;f.stroke();});
      }
    }
    if(overlap){
      stats.status='drawn';
      stats.geometryLines=geom.size;stats.levelLines=level.size;
      stats.offscale=levelsActive&&(layers.map||layers.lines)?pack.levels.filter(z=>!inPrice(z.price)).length:0;
      stats.capitalLines=capTags.size;stats.capitalVisibleRows=[...capTags.values()].reduce((n,g)=>n+g.zs.length,0);stats.capitalOffscale=capital.filter(z=>!inPrice(z.price)).length;
      const label=['Риск · P₀ '+fmt.format(item.anchor.price)];
      if(layers.map)label.push(!pack.levels.length?'без уровней':stats.weighted?'≈ вес по сценарию':'без модельного веса');
      if(stats.offscale)label.push('за шкалой: '+stats.offscale);
      if(stats.capitalOffscale)label.push('депозит за шкалой: '+stats.capitalOffscale);
      // Tag each well-separated stress line once. All text outside the displayable
      // price range stays clipped; no clamp-to-edge pseudo-levels.
      const tagCtx=isLeverage?f:b;
      tagCtx.font='10px system-ui, sans-serif';tagCtx.textAlign='right';tagCtx.textBaseline='bottom';
      let lastTag=-Infinity;const labelBoxes=[],dense=capTags.size>16;
      for(const {zs,yy,x} of [...tags.values()].sort((a,b)=>a.yy-b.yy)){
        if(dense&&(!layers.lines||labelBoxes.length>=2||yy<v.top+36||labelBoxes.some(r=>Math.abs(yy-r.y)<22)))continue;
        if(!zs.length||(!isLeverage&&(yy<v.top+23||yy-lastTag<13)))continue;
        const z=zs[0],parts=isLeverage?zs.filter(q=>positive(q.leverage)).map(q=>fmt.format(q.leverage)+'×'):zs.filter(q=>positive(q.fraction)).map(q=>fmt.format(100*q.fraction)+'%');
        if(!parts.length)continue;
        const msg=(z.side==='long'?'Лонг ':'Шорт ')+parts.join('/')+(z.outsideLimits?' · за лимитом':'');
        const w=Math.ceil(tagCtx.measureText(msg).width);
        if(w+7>=v.right)continue;
        let tx=Math.max(w+4,Math.min(v.right-3,x)),ty=yy-2;
        if(isLeverage){
          // Keep the relative price intact. If two bands are near in pixels,
          // try another horizontal slot instead of silently losing one side.
          // Reserve the header strip; clipping prevents pseudo-levels at edges.
          const below=yy<v.top+34;ty=below?Math.max(v.top+34,yy+12):ty;
          const slots=[tx,tx-w-9,tx+w+9,w+4,v.right-4];
          const open=slots.find(t=>t>=w+3&&t<v.right-2&&!labelBoxes.some(r=>Math.abs(r.y-ty)<13&&t>=r.l-4&&t-w<=r.r+4));
          if(open===undefined)continue;tx=open;labelBoxes.push({l:tx-w,r:tx,y:ty});
          tagCtx.fillStyle='rgba(20,27,42,.85)';tagCtx.fillRect(tx-w-2,ty-11,w+4,12);
          if(below){tagCtx.strokeStyle=shade(z.side);tagCtx.lineWidth=1;tagCtx.beginPath();tagCtx.moveTo(tx-2,ty-12);tagCtx.lineTo(tx-2,yy);tagCtx.stroke();}
        }
        tagCtx.fillStyle=shade(z.side);tagCtx.fillText(msg,tx,ty);stats.levelLabels.push(msg);
        lastTag=yy;
      }
      f.textAlign='left';f.textBaseline='bottom';f.font='600 10px system-ui, sans-serif';
      const capOrder=dense?sparseTags([...capTags.values()],labelBoxes.map(r=>r.y+2),v.top,v.bottom):[...capTags.values()].sort((a,b)=>a.yy-b.yy);
      // In a dense grid the two smallest percentages may sit closer than a label height.
      // Try a spare horizontal slot for any still-unlabelled tier without moving its price.
      const primary=new Set(capOrder),paintedTiers=new Set();
      const capLabels=dense?[...capOrder,...[...capTags.values()].filter(z=>!primary.has(z)&&z.yy>=v.top+32&&z.yy<=v.bottom-6)]:capOrder;
      for(const row of capLabels){
        const {yy,x,zs}=row;
        if(!primary.has(row)&&zs.every(z=>paintedTiers.has(z.lossLabel)))continue;
        const suffix=(zs[0].outsideLimits?' · за лимитом':'')+(zs.some(z=>z.entryFeasible===false)?' · вход вне ГО':zs.some(z=>z.entryFeasible===null)?' · ГО ?':'');
        const msg=(dense&&zs.length>1?(zs[0].side==='long'?'Лонг ':'Шорт ')+zs.map(z=>'−'+z.lossLabel+' · '+fmt.format(z.leverage)+'×').join(' / '):zs.map(capLabel).join(' / '))+suffix,w=Math.ceil(f.measureText(msg).width),ty=yy<v.top+36?Math.max(v.top+34,yy+12):yy-2;
        if(w+7>=v.right)continue;
        const left=Math.max(3,Math.min(x,v.right-w-4)),slots=[left,left+w+9,left-w-9,3,Math.floor((v.right-w)/2),v.right-w-4];
        const tx=slots.find(t=>t>=3&&t+w<v.right-2&&!labelBoxes.some(r=>Math.abs(r.y-ty)<13&&t+w>=r.l-4&&t<=r.r+4));
        if(tx===undefined)continue;labelBoxes.push({l:tx,r:tx+w,y:ty});
        f.fillStyle='rgba(34,26,49,.92)';f.fillRect(tx-2,ty-11,w+4,12);f.fillStyle=zs.length===1?ink(zs[0])[0]:'#e9e9ef';f.fillText(msg,tx,ty);stats.capitalLabels.push(msg);for(const z of zs)paintedTiers.add(z.lossLabel);
      }
      const used=chip(f,v,label.join('  ·  '));
      const key=[];
      if((layers.lines||layers.map&&stats.weighted)&&pack.levels.length)key.push(['Лонг',shade('long')],['Шорт',shade('short')]);
      for(const z of new Map(capital.map(z=>[z.leverage,z])).values())key.push(['┄ '+fmt.format(z.leverage)+'×',ink(z)[0]]);
      if(layers.m01&&stats.m01)key.push(['● Снижение ОИ','#ccf6e2']);
      if(layers.m02&&stats.m02)key.push(['△ Кандидат','#ffd377']);
      if(layers.rolling&&stats.rolling)key.push(['◇ 48 М5','#c9a5ff']);
      f.font='600 10px system-ui, sans-serif';f.textBaseline='middle';
      const total=key.reduce((n,[v])=>n+f.measureText(v).width+11,0),kx=v.right-total-8;
      if(key.length&&kx>=used+8){
        f.fillStyle='rgba(20,27,42,.86)';f.fillRect(kx-4,v.top+3,total+7,18);let x=kx;
        for(const [text,ink] of key){f.fillStyle=ink;f.fillText(text,x,v.top+12);x+=f.measureText(text).width+11;}
      }
    }else chip(f,v,'Сценарий вне окна свечей · «К окну»');
    return {stats,back,front,capSpans,capHits:[...capTags.values()].map(({yy,zs})=>({yy,text:'Цена '+(zs[0].priceText??fmt.format(zs[0].price))+' · '+zs.map(z=>capLabel(z)+(z.entryFeasible===false?' (вход невозможен по ГО)':z.entryFeasible===null?' (ГО неизвестно)':'')).join(' / ')+(zs[0].outsideLimits?' · за лимитом':'')}))};
  }
  // Inspect labels hidden for lack of drawing space, never invent a level on
  // a session gap, an out-of-scale price, or inactive candle series.
  function inspectCapital(x,y){
    if(!cache||last.status!=='drawn'||!visible||!layers.capitalLoss||!finite(x)||!finite(y)||!last.plot||y<last.plot.top||y>last.plot.bottom||!cache.capSpans.some(([a,b])=>x>=a&&x<=b))return '';
    let pick=null,dist=4.01;for(const h of cache.capHits){const d=Math.abs(y-h.yy);if(d<dist){dist=d;pick=h;}}return pick?.text||'';
  }
  // Public app.js calls this prior to the first candle. The second pass is blitted
  // after native candles and glyphs but before the user's drawings/crosshair.
  function frame(v){
    if(!item||!visible||!Object.values(layers).some(Boolean)){last=counts(item?'hidden':'empty');return null;}
    if(!contextOK(v)){last=counts('stale');cache=null;return null;}
    if(!(v.right>0&&v.bottom>v.top&&positive(v.dpr)))return null;
    const key=[v.first,v.span,v.right,v.top,v.bottom,v.dpr,v.low,v.high].join('/');
    if(!cache||cache.key!==key){cache={key,...build(v)};}
    last=cache.stats;
    const paint=a=>v.ctx.drawImage(a.c,0,0,a.w,a.h);
    return {under:()=>paint(cache.back),over:()=>paint(cache.front)};
  }
  G.siRiskOverlayV15=Object.freeze({setScenario,clear,setVisible,fitRisk,clearPriceFit,focusWindow,getState,priceBounds,frame,chartContext,inspectCapital});
})();