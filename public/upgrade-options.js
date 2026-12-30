/* Independent options overlay for the Si Cluster terminal; all computations use a selected snapshot. */
'use strict';
(() => {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const dateOK = s => day.test(s) && Number.isFinite(Date.parse(s+'T00:00:00Z')) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  function stampMS(s) {
    const m=/^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(String(s));
    return m && dateOK(m[1]) ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]||'00'}+03:00`) : NaN;
  }
  const closeMS=s=>stampMS(s+' 18:45:00'); // Explicit modelling convention, not a calendar feed.
  const n=v=>v==null||v===''||!Number.isFinite(+v)?null:+v;
  const labels={weekly:'Недельная',monthly:'Месячная',quarterly:'Квартальная',unknown:'Тип не указан'};
  function cadence(row) {
    let t=String(row.seriesType||'').trim().toLowerCase();
    const explicit={w:'weekly',weekly:'weekly','недельная':'weekly',m:'monthly',monthly:'monthly','месячная':'monthly',q:'quarterly',quarterly:'quarterly','квартальная':'quarterly'};
    if(Object.hasOwn(explicit,t))return explicit[t];
    if(/W[0-9]{4}$/i.test(String(row.seriesCode||'')))return 'weekly';
    // MOEX short code: base, strike, settlement, expiry month+side, year, optional week A–E.
    let m=/^[A-Z\d]{2}\d+(?:[.,]\d+)?[AB]([A-X])\d([A-E])?$/.exec(String(row.id||'').toUpperCase());
    if(!m)return 'unknown';
    if(m[2])return 'weekly';
    const month=(m[1].charCodeAt(0)-65)%12+1;
    return month%3===0?'quarterly':'monthly';
  }
  const months='FGHJKMNQUVXZ';
  function underlying(s) {
    for (const v of [s.underlyingasset,s.shortname]) {
      let m=/^(Si|CR|RI)([FGHJKMNQUVXZ]\d)(?:$|\s)/i.exec(String(v||''));
      if(m)return (m[1]+m[2]).toUpperCase();
      m=/^(Si|CR|RI)-(\d{1,2})\.(\d{2}|\d{4})(?!\d)/i.exec(String(v||''));
      if(m&&+m[2]>=1&&+m[2]<=12)return m[1].toUpperCase()+months[+m[2]-1]+m[3].slice(-1);
    }
    return null;
  }
  function series(rows,filter='all') {
    let out=new Map();
    for(let r of rows||[]){if(!dateOK(r.date))continue;let type=cadence(r),key=serKey(r);
      if(filter!=='all'&&type!==filter)continue;
      if(!out.has(key))out.set(key,{key,date:r.date,type,code:seriesName(r.seriesCode),marketClass:optionClass(r.id),rows:[]});out.get(key).rows.push(r);
    }
    return [...out.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.type.localeCompare(b.type));
  }
  function choose(list,key,time){return key==='auto'?list.find(s=>closeMS(s.date)>time):list.find(s=>s.key===key);}
  function scenario(rows,F,asof,expiry,shockPct){
    const t=(closeMS(expiry)-stampMS(asof))/31536000000,levels=new Map();
    for(const r of rows){let k=n(r.k),oi=n(r.oi),iv=n(r.iv);if(!(k>0))continue;
      let a=levels.get(k)||{k,oi:0,gex:0,hedge:null,missingOI:false,missingG:false};levels.set(k,a);
      if(oi==null||oi<0){a.missingOI=a.missingG=true;continue;}
      a.oi+=oi;
      if(!(t>0&&F>0&&Number.isFinite(F))){a.missingG=true;continue;}
      if(oi===0)continue; // a zero position contributes zero, even without a quoted IV.
      if(!(iv>0)||typeof r.call!=='boolean'){a.missingG=true;continue;}
      let v=iv/100*Math.sqrt(t),d1=Math.log(F/k)/v+v/2;
      let gex=Math.exp(-d1*d1/2)/(Math.sqrt(2*Math.PI)*v)*oi*.01*(r.call?1:-1);
      if(!Number.isFinite(gex)){a.missingG=true;continue;}a.gex+=gex;
    }
    return [...levels.values()].map(a=>{if(a.missingOI)a.oi=null;if(a.missingG)a.gex=null;
      a.hedge=a.gex!=null&&Number.isFinite(shockPct)?-a.gex*shockPct:null;return a;});
  }
  function visibleHedge(row,state){return row.hedge!==null&&Math.abs(row.hedge)>=state.min&&((row.hedge>0&&state.buy)||(row.hedge<0&&state.sell));}
  function fromCSV(input,contract){
    let [h,...lines]=input.replace(/^\ufeff/,'').trim().split(/\r?\n/),sep=h.includes(';')?';':',',names=h.toLowerCase().split(sep).map(s=>s.trim());
    if(!['strike','optiontype','lasttradedate'].every(k=>names.includes(k)))throw Error('Нужны поля STRIKE, OPTIONTYPE и LASTTRADEDATE.');
    let rows=[],at='',spot=null;
    for(const [i,l] of lines.entries()){
      if(!l.trim())continue;let cells=l.split(sep);if(cells.length!==names.length)throw Error('Проверь число полей в строке '+(i+2)+'.');
      let r=Object.fromEntries(names.map((s,j)=>[s,cells[j].trim()]));for(let k of ['strike','openposition','openpositionchange','volatility','theorprice','last','bid','offer','voltoday'])if(r[k])r[k]=r[k].replace(',','.');
      if(r.snapshot_at){if(!Number.isFinite(stampMS(r.snapshot_at)))throw Error('SNAPSHOT_AT: укажи дату и время МСК, ГГГГ-ММ-ДД ЧЧ:ММ:СС.');const t=r.snapshot_at.replace('T',' ').padEnd(19,':00');if(at&&at!==t)throw Error('В одном файле допускается одно время снимка.');at=t;}
      if(r.futures_price){const p=n(r.futures_price.replace(',','.'));if(!(p>0)||spot!=null&&p!==spot)throw Error('В одном файле укажи одну положительную FUTURES_PRICE.');spot=p;}
      if(r.assetcode&&r.assetcode.toUpperCase()!==contract.slice(0,2).toUpperCase()||underlying(r)&&underlying(r)!==contract.toUpperCase()||r.underlyingasset&&r.underlyingasset.toUpperCase()!==contract.toUpperCase()&&underlying({underlyingasset:r.underlyingasset})!==contract.toUpperCase())throw Error('Данные другой или неподтверждённой базовой серии в строке '+(i+2)+'.');
      if(r.series_code&&!seriesName(r.series_code))throw Error('Неподтверждённый код SERIES_CODE в строке '+(i+2)+'.');
      r.secid||=contract+'-CSV-'+r.lasttradedate+'-'+r.strike+'-'+r.optiontype;r.assetcode=contract.slice(0,2);rows.push(r);
    }return {rows,at,spot};
  }

  // Read-only board projections. One known contract, one explicitly selected
  // date/cadence series. Missing legs and changing membership are not zero.
  const safeQty=x=>Number.isSafeInteger(x)&&x>=0;
  const snapSpot=s=>{
    const f=n(s?.spot),at=stampMS(s?.at),p=stampMS(s?.spotAt);
    // A user-stamped price is eligible; a chart close is an explicitly marked
    // approximation only if it was already known and within five minutes.
    return f>0&&Number.isFinite(at)&&Number.isFinite(p)&&p<=at&&at-p<=300000?{f,at:s.spotAt,exact:p===at&&s.spotKind==='explicit'}:{f:null,at:null,exact:false};
  };
  // Preserve observable MOEX series names/classes where supplied; don't
  // merge otherwise identical expiry dates with different option-class codes.
  const seriesName=s=>/^((?:Si|CR|RI)-\d{1,2}\.\d{2,4}(?:W\d{4})?)(?=\s|$)/i.exec(String(s||'').trim())?.[1].toUpperCase()||'';
  function optionClass(id){
    const a=/^([A-Z\d]{2})\d+(?:[.,]\d+)?([AB])([A-X])(\d)([A-E])?$/.exec(String(id||'').toUpperCase());
    return a?a[1]+' '+a[2]+' '+((a[3].charCodeAt(0)-65)%12+1)+'/'+a[4]+(a[5]||''):'';
  }
  const serKey=r=>{
    if(!dateOK(r?.date))return '';const name=seriesName(r.seriesCode),cls=optionClass(r.id);
    return r.date+'|'+cadence(r)+(name||cls?'|'+name+'|'+cls:'');
  };
  const cleanRow=r=>r&&typeof r.id==='string'&&r.id.length&&r.id.length<=160&&serKey(r)&&typeof r.call==='boolean'&&Number.isFinite(r.k)&&r.k>0;
  function boardRows(s,key) {
    const m=new Map(),bad=new Set();
    for(const r of Array.isArray(s?.rows)?s.rows:[]){
      if(!cleanRow(r)||serKey(r)!==key)continue;
      if(m.has(r.id)){const a=m.get(r.id);if(['date','k','call','oi','volume','bid','ask','iv','delta'].some(x=>a[x]!==r[x]))bad.add(r.id);continue;}
      m.set(r.id,r);
    }
    // Fail closed on conflicting quotes for one instrument. A conflict at one
    // strike must not masquerade as a smaller complete series.
    return bad.size?null:[...m.values()];
  }
  function boardCatalog(snapshots,k,now=Date.now()){
    const byTime=new Map(),conflicts=new Set();
    for(const s of Array.isArray(snapshots)?snapshots:[]){
      const ms=stampMS(s?.at);if(s?.under!==k||!Number.isFinite(ms)||ms>now||!Array.isArray(s.rows))continue;
      if(byTime.has(ms)&&JSON.stringify(byTime.get(ms))!==JSON.stringify(s)){conflicts.add(ms);continue;}
      if(!byTime.has(ms))byTime.set(ms,s);
    }
    const all=[...byTime].filter(([ms])=>!conflicts.has(ms)).sort((a,b)=>a[0]-b[0]).map(x=>x[1]),out=new Map();
    for(const snap of all){
      const keys=new Set(snap.rows.filter(cleanRow).map(serKey));
      for(const key of keys){
        const rows=boardRows(snap,key);if(!rows?.length)continue;
        if(!out.has(key)){const [date,type]=key.split('|');out.set(key,{key,date,type,code:key.split('|')[2]||'',marketClass:key.split('|')[3]||'',active:date>=new Date(now+10800000).toISOString().slice(0,10),snapshots:[]});}
        out.get(key).snapshots.push(snap);
      }
    }
    return [...out.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.type.localeCompare(b.type));
  }
  function indexStrikes(rows){
    const map=new Map();for(const r of rows||[]){if(!map.has(r.k))map.set(r.k,[[],[]]);map.get(r.k)[r.call?0:1].push(r);}return map;
  }
  const indexedSide=(map,k,call)=>map.get(k)?.[call?0:1]||[];
  function sideTotal(rows,key){
    if(!rows?.length)return null;let sum=0;
    for(const r of rows){const x=r[key];if(!safeQty(x)||!Number.isSafeInteger(sum+x))return null;sum+=x;}
    return sum;
  }
  function sideChange(a,b){
    if(!a?.length||!b?.length||a.length!==b.length)return null;
    const prev=new Map(b.map(r=>[r.id,r]));
    if(prev.size!==b.length||a.some(r=>!prev.has(r.id)))return null;
    const x=sideTotal(a,'oi'),y=sideTotal(b,'oi');return x===null||y===null?null:x-y;
  }
  function strikeBoard(seriesInfo,selected){
    const i=seriesInfo.snapshots.indexOf(selected);if(i<0)return [];
    const key=seriesInfo.key,history=seriesInfo.snapshots.slice(0,i+1).map(s=>({at:s.at,map:indexStrikes(boardRows(s,key))})),curr=history.at(-1).map,prev=i?history[i-1].map:new Map();
    const strikes=[...curr.keys()].sort((a,b)=>b-a);
    return strikes.map(k=>{
      const side=call=>({oi:sideTotal(indexedSide(curr,k,call),'oi'),delta:sideChange(indexedSide(curr,k,call),indexedSide(prev,k,call)),
        history:history.map(s=>({at:s.at,v:sideTotal(indexedSide(s.map,k,call),'oi')}))});
      return {k,call:side(true),put:side(false)};
    });
  }
  const fraction=(a,b)=>a!==null&&b!==null&&b>0?a/b:null;
  function boardSummary(rows,F,at,ex){
    const c=sideTotal(rows.filter(r=>r.call),'oi'),p=sideTotal(rows.filter(r=>!r.call),'oi'),
      cv=sideTotal(rows.filter(r=>r.call),'volume'),pv=sideTotal(rows.filter(r=>!r.call),'volume');
    const stats=summaryOpt(rows,F,at,ex),get=k=>stats.find(x=>x[0]===k)?.[1]??null;
    return {call:c,put:p,pcrOI:fraction(p,c),pcrVolume:fraction(pv,cv),atm:get('ATM'),pain:c===null||p===null?null:get('Max Pain'),days:get('До эксп., дн.')};
  }
  function daySnapshots(info,day,through){
    return info.snapshots.filter(s=>s.at.slice(0,10)===day&&(!through||stampMS(s.at)<=stampMS(through.at)));
  }
  function pcrHistory(info,selected){
    return daySnapshots(info,selected.at.slice(0,10),selected).map(s=>{
      const rows=boardRows(s,info.key)||[];
      return {at:s.at,v:fraction(sideTotal(rows.filter(r=>!r.call),'oi'),sideTotal(rows.filter(r=>r.call),'oi'))};
    });
  }
  function dayChange(info,day,through){
    const snaps=daySnapshots(info,day,through),a=snaps[0],b=snaps.at(-1),first=boardRows(a,info.key)||[],last=boardRows(b,info.key)||[];
    const fm=indexStrikes(first),lm=indexStrikes(last),ks=[...new Set([...fm.keys(),...lm.keys()])].sort((a,b)=>a-b);
    const known=snaps.length>1;
    return {first:a?.at||null,last:b?.at||null,spot:snapSpot(b),rows:ks.map(k=>({k,call:known?sideChange(indexedSide(lm,k,true),indexedSide(fm,k,true)):null,put:known?sideChange(indexedSide(lm,k,false),indexedSide(fm,k,false)):null})),count:snaps.length};
  }
  const cdf=x=>{const z=Math.abs(x),q=1/(1+.2316419*z),pdf=Math.exp(-.5*z*z)/Math.sqrt(2*Math.PI),p=1-pdf*q*(.31938153+q*(-.356563782+q*(1.781477937+q*(-1.821255978+q*1.330274429))));return x<0?1-p:p;};
  function blackPrice(F,K,t,sigma,call){
    if(!(F>0&&K>0&&t>0&&sigma>0))return null;const v=sigma*Math.sqrt(t),d1=Math.log(F/K)/v+v/2,d2=d1-v;
    return call?F*cdf(d1)-K*cdf(d2):K*cdf(-d2)-F*cdf(-d1);
  }
  function midpointIV(row,F,t){
    const bid=n(row.bid),ask=n(row.ask),K=row.k;if(!(F>0&&K>0&&t>0&&bid>0&&ask>=bid))return null;
    const price=bid+(ask-bid)/2,lower=Math.max(0,row.call?F-K:K-F),upper=row.call?F:K;
    if(!(price>lower+1e-8&&price<upper))return null;
    let lo=1e-8,hi=10;
    if(blackPrice(F,K,t,hi,row.call)<price)return null;
    for(let i=0;i<60;i++){let mid=(lo+hi)/2;if(blackPrice(F,K,t,mid,row.call)<price)lo=mid;else hi=mid;}
    const v=(lo+hi)/2*100;return Number.isFinite(v)?v:null;
  }
  function equalDistanceSkew(rows,F){
    if(!(F>0))return {skew:null,distance:null};
    const side=call=>rows.filter(r=>r.call===call&&r.iv>0&&(call?r.k>F:r.k<F)).map(r=>[Math.abs(r.k-F),r.iv]).sort((a,b)=>a[0]-b[0]);
    const c=side(true),p=side(false);if(!c.length||!p.length)return {skew:null,distance:null};
    function interp(a,d){for(let i=0;i<a.length;i++){if(a[i][0]===d)return a[i][1];if(i&&a[i-1][0]<d&&d<a[i][0])return a[i-1][1]+(a[i][1]-a[i-1][1])*(d-a[i-1][0])/(a[i][0]-a[i-1][0]);}return null;}
    const distance=Math.max(c[0][0],p[0][0]),ci=interp(c,distance),pi=interp(p,distance);
    return {skew:ci===null||pi===null?null:pi-ci,distance:ci===null||pi===null?null:distance};
  }
  function atmIVOnly(rows,F,at,ex){
    if(!(F>0)||!rows.length)return null;
    const t=(closeMS(ex)-stampMS(at))/31536000000,idx=indexStrikes(rows),ks=[...idx.keys()].sort((a,b)=>a-b),k=ks.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b),c=idx.get(k)[0],p=idx.get(k)[1];
    if(c.length!==1||p.length!==1)return null;const ci=midpointIV(c[0],F,t),pi=midpointIV(p[0],F,t);return ci===null||pi===null?null:(ci+pi)/2;
  }
  function ivGex(rows,F,at,ex){
    const t=(closeMS(ex)-stampMS(at))/31536000000,values=rows.map(r=>({...r,iv:midpointIV(r,F,t)})),ks=[...new Set(rows.map(r=>r.k))].sort((a,b)=>a-b);
    const gamma=(r,f)=>{
      if(!safeQty(r.oi)||!(f>0&&t>0))return null;if(r.oi===0)return 0;if(!(r.iv>0))return null;
      const v=r.iv/100*Math.sqrt(t),d=Math.log(f/r.k)/v+v/2;
      const g=Math.exp(-d*d/2)/(Math.sqrt(2*Math.PI)*f*v)*r.oi*(r.call?1:-1);
      return Number.isFinite(g)?g:null;
    };
    const total=(a,f)=>{if(!a.length)return null;let x=0;for(const r of a){let g=gamma(r,f);if(g===null)return null;x+=g;}return Number.isFinite(x)?x:null;};
    const vm=indexStrikes(values),groups=ks.map(k=>{const legs=vm.get(k).flat(),unique=call=>{const a=indexedSide(vm,k,call);return a.length===1?a[0].iv:null;};return {k,call:unique(true),put:unique(false),gex:legs.some(r=>r.call)&&legs.some(r=>!r.call)?total(legs,F):null};});
    const atm=F>0&&ks.length?ks.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b):null,point=groups.find(g=>g.k===atm),atmIV=point?.call!=null&&point?.put!=null?(point.call+point.put)/2:null;
    const shape=equalDistanceSkew(groups.flatMap(g=>[{k:g.k,call:true,iv:g.call},{k:g.k,call:false,iv:g.put}]),F),net=values.some(r=>r.call)&&values.some(r=>!r.call)&&groups.every(g=>g.gex!==null)?total(values,F):null;
    let flip=null,scan=false;
    if(net!==null&&values.some(r=>r.oi>0)){
      scan=true;let last=null;const roots=[];
      for(let i=0;i<=80;i++){const f=F*(.85+.30*i/80),v=total(values,f);if(v===null||v===0)continue;
        if(last&&Math.sign(last.v)!==Math.sign(v)){let l=last.f,r=f,s=Math.sign(last.v);for(let n=0;n<40;n++){const m=(l+r)/2,w=total(values,m);if(w===0){l=r=m;break;}if(Math.sign(w)===s)l=m;else r=m;}roots.push((l+r)/2);}
        last={f,v};
      }
      if(roots.length)flip=roots.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b);
    }
    return {groups,atm,atmIV,net,flip,scan,...shape};
  }


  // Private browser-origin storage for user-supplied/received options snapshots.
  // SHA-256 catches damaged records; it is not exchange authentication.
  const OPTION_ARCHIVE_SCHEMA='si-options-history-v25.1';
  const OPTION_ARCHIVE_DB='SiClusterOptionsArchiveV25',OPTION_ARCHIVE_STORE='snapshots';
  const archiveLimits=Object.freeze({count:240,bytes:48*1024*1024,snapshotBytes:2_500_000,rows:5000,bundleBytes:55*1024*1024});
  const plain=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
  const underOK=s=>typeof s==='string'&&(/^(?:Si|CR|RI)[FGHJKMNQUVXZ][0-9]$/.test(s)||['CNYRUBF','USDRUBF'].includes(s));
  const okOptional=(v,test)=>v==null||test(v);
  const numberOpt=v=>typeof v==='number'&&Number.isFinite(v);
  const strOpt=v=>typeof v==='string'&&v.length<=120&&!/[\x00-\x1f]/.test(v);
  const snapFields=new Set(['under','at','spot','spotAt','spotKind','source','rows']);
  const rowFields=new Set(['id','date','call','k','oi','volume','iv','theory','last','bid','ask','delta','seriesType','seriesCode']);
  function validArchiveSnapshot(s,limits=archiveLimits,now=Date.now()){
    if(!plain(s)||Object.keys(s).some(k=>!snapFields.has(k))||!underOK(s.under)||typeof s.at!=='string'||!Number.isFinite(stampMS(s.at))||stampMS(s.at)>now||
       !okOptional(s.spot,numberOpt)||!okOptional(s.spotAt,v=>typeof v==='string'&&Number.isFinite(stampMS(v)))||!okOptional(s.spotKind,strOpt)||!okOptional(s.source,strOpt)||
       !Array.isArray(s.rows)||!s.rows.length||s.rows.length>limits.rows)return false;
    const ids=new Map();
    for(const r of s.rows){if(!plain(r)||Object.keys(r).some(k=>!rowFields.has(k))||!cleanRow(r)||/[\x00-\x1f]/.test(r.id)||
        !['oi','volume','iv','theory','last','bid','ask','delta'].every(k=>okOptional(r[k],numberOpt))||!okOptional(r.seriesType,strOpt)||!okOptional(r.seriesCode,strOpt))return false;
      const signature=JSON.stringify(r);if(ids.has(r.id)&&ids.get(r.id)!==signature)return false;ids.set(r.id,signature);}
    return true;
  }
  const bytesOf=s=>new TextEncoder().encode(s).length;
  async function digest(text,cryptoImpl){
    if(!cryptoImpl?.subtle?.digest)throw Error('Проверка SHA-256 недоступна в этом браузере.');
    const bytes=await cryptoImpl.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  const recordFields=['key','under','ms','bytes','sha256','payload'];
  function recordMeta(r,limits=archiveLimits){
    return plain(r)&&Object.keys(r).length===recordFields.length&&Object.keys(r).every(k=>recordFields.includes(k))&&underOK(r.under)&&
      Number.isSafeInteger(r.ms)&&r.key===r.under+'|'+r.ms&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=limits.snapshotBytes&&
      typeof r.payload==='string'&&r.payload.length<=limits.snapshotBytes&&bytesOf(r.payload)===r.bytes&&typeof r.sha256==='string'&&/^[0-9a-f]{64}$/.test(r.sha256);
  }
  async function packOptionSnapshot(s,{limits=archiveLimits,cryptoImpl=globalThis.crypto,now=Date.now()}={}){
    if(!validArchiveSnapshot(s,limits,now))throw Error('Снимок не прошёл проверку формата, контракта, времени или строк.');
    const payload=JSON.stringify(s),bytes=bytesOf(payload),ms=stampMS(s.at);
    if(bytes>limits.snapshotBytes)throw Error('Один снимок превышает предел 2,5 МБ.');
    return {key:s.under+'|'+ms,under:s.under,ms,bytes,sha256:await digest(payload,cryptoImpl),payload};
  }
  async function unpackOptionSnapshot(r,{limits=archiveLimits,cryptoImpl=globalThis.crypto,now=Date.now()}={}){
    if(!recordMeta(r,limits)||await digest(r.payload,cryptoImpl)!==r.sha256)throw Error('Повреждённая запись архива (формат/контрольная сумма).');
    const s=JSON.parse(r.payload);
    if(!validArchiveSnapshot(s,limits,now)||s.under!==r.under||stampMS(s.at)!==r.ms)throw Error('Запись архива не подтвердила контракт и время.');
    return s;
  }
  const sameRecord=(a,b)=>a.key===b.key&&a.sha256===b.sha256&&a.bytes===b.bytes&&a.payload===b.payload;
  const storageError=(e)=>e?.name==='QuotaExceededError'?'Браузер исчерпал квоту IndexedDB. Ничего не удалено, операция отменена.':
    e?.name==='AbortError'?'Транзакция локального архива прервана; ничего не сохранено.':'Локальный архив не доступен или повреждён; ничего не удалено.';
  function createOptionsArchive({factory=globalThis.indexedDB,cryptoImpl=globalThis.crypto,limits=archiveLimits,dbName=OPTION_ARCHIVE_DB,clock=()=>Date.now()}={}){
    let opening=null,db=null;
    const opts=()=>({limits,cryptoImpl,now:clock()});
    const open=()=>{
      if(db)return Promise.resolve(db);if(opening)return opening;
      opening=new Promise((resolve,reject)=>{
        if(!factory?.open){reject(Error('IndexedDB недоступна. Старые снимки не удалены.'));return;}
        let req,settled=false;
        try{req=factory.open(dbName,1);}catch(e){reject(Error(storageError(e)));return;}
        const fail=msg=>{if(!settled){settled=true;reject(Error(msg));}};
        req.onupgradeneeded=e=>{try{if(e.oldVersion!==0)throw Error('unexpected schema');req.result.createObjectStore(OPTION_ARCHIVE_STORE,{keyPath:'key'});}catch{req.transaction?.abort();}};
        req.onblocked=()=>fail('Архив занят другой вкладкой. Закройте её и попробуйте снова.');
        req.onerror=()=>fail(storageError(req.error));
        req.onsuccess=()=>{const d=req.result;if(settled){d.close();return;}
          if(!d.objectStoreNames.contains(OPTION_ARCHIVE_STORE)){d.close();fail('Неизвестная схема локального архива.');return;}
          settled=true;db=d;db.onversionchange=()=>{d.close();if(db===d)db=null;};resolve(d);
        };
      }).finally(()=>{opening=null;});return opening;
    };
    async function read(){
      const d=await open(),res=await new Promise((resolve,reject)=>{
        let tx,store,req;try{tx=d.transaction(OPTION_ARCHIVE_STORE,'readonly');store=tx.objectStore(OPTION_ARCHIVE_STORE);req=store.openCursor();}catch(e){reject(Error(storageError(e)));return;}
        const good=[];let count=0,bytes=0,corrupt=0,why=null;
        const stop=s=>{why=s;try{tx.abort();}catch{}};
        tx.onabort=()=>reject(Error(why||storageError(tx.error)));tx.onerror=()=>{why=why||storageError(tx.error);};
        tx.oncomplete=()=>resolve({good,count,bytes,corrupt});
        req.onsuccess=()=>{const c=req.result;if(!c)return;
          if(++count>limits.count){stop('Архив превышает предел числа снимков; частичный результат не показан.');return;}
          const r=c.value;
          if(!recordMeta(r,limits)||c.key!==r.key){corrupt++;c.continue();return;}
          bytes+=r.bytes;if(bytes>limits.bytes){stop('Архив превышает предел объёма; частичный результат не показан.');return;}
          good.push(r);c.continue();
        };
      });
      const records=[],snapshots=[];let corrupt=res.corrupt;
      for(const r of res.good){try{const s=await unpackOptionSnapshot(r,opts());records.push(r);snapshots.push(s);}catch{corrupt++;}}
      snapshots.sort((a,b)=>stampMS(b.at)-stampMS(a.at));
      return {records,snapshots,count:res.count,bytes:res.bytes,corrupt};
    }
    async function merge(records,{skipConflicts=false}={}){
      if(!Array.isArray(records)||records.length>limits.count)throw Error('Слишком много снимков в одном переносе.');
      const incoming=new Map(),bad=new Set();let duplicates=0,conflicts=0;
      for(const r of records){await unpackOptionSnapshot(r,opts());if(bad.has(r.key))continue;
        const p=incoming.get(r.key);if(p){if(sameRecord(p,r))duplicates++;else{if(!skipConflicts)throw Error('Противоречащие снимки одного момента; перенос отменён.');conflicts++;incoming.delete(r.key);bad.add(r.key);}}else incoming.set(r.key,r);}
      const verified=await read();if(verified.corrupt)throw Error('Локальный архив содержит повреждённые записи. Запись заблокирована; можно выгрузить проверенные снимки, исходные данные сохранены.');
      const verifiedRecords=new Map(verified.records.map(r=>[r.key,r])),d=await open();
      return new Promise((resolve,reject)=>{
        let tx,store,req;try{tx=d.transaction(OPTION_ARCHIVE_STORE,'readwrite');store=tx.objectStore(OPTION_ARCHIVE_STORE);req=store.openCursor();}catch(e){reject(Error(storageError(e)));return;}
        let count=0,bytes=0,added=0,why=null;const stop=s=>{why=s;try{tx.abort();}catch{}};
        tx.onabort=()=>reject(Error(why||storageError(tx.error)));tx.onerror=e=>{why=why||storageError(e.target?.error||tx.error);};
        tx.oncomplete=()=>resolve({count,bytes,added,duplicates,conflicts});
        req.onsuccess=()=>{const c=req.result;
          if(c){const r=c.value;if(!recordMeta(r,limits)||c.key!==r.key){stop('Повреждённая запись архива. Запись запрещена; исходные данные сохранены.');return;}
            const baseline=verifiedRecords.get(r.key);if(!baseline||!sameRecord(baseline,r)){stop('Архив изменился в другой вкладке. Обновите архив и повторите; ничего не сохранено.');return;}
            if(++count>limits.count||(bytes+=r.bytes)>limits.bytes){stop('Архив превышает безопасные пределы. Запись запрещена.');return;}
            const p=incoming.get(r.key);if(p){if(sameRecord(p,r)){duplicates++;incoming.delete(r.key);}else{if(!skipConflicts){stop('В архиве уже есть другой снимок этого контракта и времени. Ничего не заменено.');return;}conflicts++;incoming.delete(r.key);}}c.continue();return;
          }
          if(count!==verified.count){stop('Архив изменился в другой вкладке; ничего не сохранено.');return;}
          const need=[...incoming.values()],extra=need.reduce((n,r)=>n+r.bytes,0);
          if(count+need.length>limits.count||bytes+extra>limits.bytes){stop('Достигнут предел локальной истории (240 снимков или 48 МиБ). Ничего не удалено, перенос отменён.');return;}
          try{for(const r of need)store.add(r);added=need.length;count+=added;bytes+=extra;}catch(e){stop(storageError(e));}
        };
      });
    }
    return Object.freeze({read,merge,pack:s=>packOptionSnapshot(s,opts()),unpack:r=>unpackOptionSnapshot(r,opts()),close:()=>{db?.close();db=null;}});
  }
  async function parseOptionBundle(text,archive,{limits=archiveLimits}={}){
    if(typeof text!=='string'||text.length>limits.bundleBytes||bytesOf(text)>limits.bundleBytes)throw Error('JSON архива превышает предел файла.');
    let data;try{data=JSON.parse(text);}catch{throw Error('Неверный JSON архива.');}
    if(Array.isArray(data)){
      if(data.length>limits.count)throw Error('Слишком много снимков в прежнем JSON.');
      return Promise.all(data.map(s=>archive.pack(s)));
    }
    if(!plain(data)||Object.keys(data).some(k=>!['schema','records'].includes(k))||data.schema!==OPTION_ARCHIVE_SCHEMA||!Array.isArray(data.records)||data.records.length>limits.count)throw Error('Неизвестная схема JSON архива.');
    const records=[];for(const r of data.records){if(!plain(r)||Object.keys(r).some(k=>!['key','under','ms','bytes','sha256','snapshot'].includes(k))||Object.keys(r).length!==6)throw Error('Неверная запись JSON архива.');const {snapshot,...meta}=r,packed={...meta,payload:JSON.stringify(snapshot)};await archive.unpack(packed);records.push(packed);}return records;
  }
  function exportOptionBundle(records){return JSON.stringify({schema:OPTION_ARCHIVE_SCHEMA,records:records.map(({payload,...meta})=>({...meta,snapshot:JSON.parse(payload)}))});}

  const model={stampMS,closeMS,cadence,underlying,series,choose,scenario,visibleHedge,fromCSV,totals,summaryOpt,riskShape,snapSpot,boardRows,boardCatalog,strikeBoard,boardSummary,dayChange,pcrHistory,sideChange,blackPrice,midpointIV,ivGex,equalDistanceSkew,archiveLimits,validArchiveSnapshot,packOptionSnapshot,unpackOptionSnapshot,createOptionsArchive,parseOptionBundle,exportOptionBundle};
  if(typeof document==='undefined'){globalThis.siOptionModel=model;return;}
  const oldRows=optionRows,oldBoard=optionView,oldOverlays=overlays,oldAll=allTools;
  optionRows=function(sec,market,base){
    let safe=sec.filter(s=>{const u=underlying(s);return !u||!contract||u===contract.toUpperCase();}),meta=new Map(safe.map(s=>[String(s.secid),s]));
    const quotes=new Map();for(const r of market){const id=String(r.secid),old=quotes.get(id);if(old&&['openposition','voltoday','buy','bid','offer','last','theorprice','volatility','iv','openpositionchange'].some(k=>old[k]!==r[k]))throw Error('Противоречащие котировки SECID '+id);if(!old)quotes.set(id,r);}
    return oldRows(safe,[...quotes.values()],base).filter(r=>dateOK(r.date)&&r.k>0).map(r=>({...r,seriesType:meta.get(r.id)?.series_type||'',seriesCode:seriesName(meta.get(r.id)?.series_code||meta.get(r.id)?.shortname)}));
  };
  const defaults={oi:false,gex:false,buy:false,sell:false,min:200,shock:1,F:null,source:'auto',oiType:'all',gexType:'all',oiKey:'auto',gexKey:'auto'};
  let configs=cache('opt.layers.v3',{});if(!configs||typeof configs!=='object'||Array.isArray(configs))configs={};
  const conf=()=>configs[contract]||(configs[contract]={...defaults});
  const save=()=>{storeLocal('opt.layers.v3',configs);memo=null;draw();};
  const es=x=>escapeHtml(x);
  const fmtShort=x=>x==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(x);
  const signed=x=>x==null?'—':(x>0?'+':'')+fmtShort(x);
  function choices(arr,v){return arr.map(([k,label])=>`<option value="${es(k)}"${v===k?' selected':''}>${es(label)}</option>`).join('');}
  function select(k,title,arr,v){return `<label>${title}<select id="opx-${k}">${choices(arr,v)}</select></label>`;}
  const dname=s=>(s.code?s.code+' · ':'')+s.date+' · '+labels[s.type]+(s.marketClass?' · '+s.marketClass:'');
  function available(){return snapshots.filter(s=>s.under===contract&&Array.isArray(s.rows)&&Number.isFinite(stampMS(s.at))).sort((a,b)=>b.at.localeCompare(a.at));}
  function selectSource(a,c,cut){return c.source==='auto'?a.find(s=>stampMS(s.at)<=cut):a.find(s=>s.at===c.source);}
  const chartEnd=()=>stampMS(bars[Math.min(first+span,limit)-1]?.t);
  let memo=null;
  function evaluated(s,c){
    const fp=c.F??n(s.spot),key=[c.oiKey,c.gexKey,c.oiType,c.gexType,fp,c.shock].join(';');if(memo?.s===s&&memo.key===key)return memo;
    const time=stampMS(s.at),oiSet=choose(series(s.rows,c.oiType),c.oiKey,time),gSet=choose(series(s.rows,c.gexType),c.gexKey,time);
    const R=set=>set?scenario(set.rows,fp,s.at,set.date,c.shock):[];
    const os=R(oiSet),gs=oiSet?.key===gSet?.key?os:R(gSet);return memo={s,key,oiSet,gSet,os,gs};
  }
  function visibleLines(a,c){
    let byPrice=new Map();function push(r,txt,col,style,kind,end){let v=byPrice.get(r.k)||[];v.push({txt,col,style,kind,end});byPrice.set(r.k,v);}
    if(c.oi&&a.oiSet)for(let r of a.os.filter(r=>r.oi>0).sort((a,b)=>b.oi-a.oi).slice(0,8))push(r,'ОИ '+short(r.oi),'#f0c77c',[5,4],'oi',a.oiSet.date);
    if(c.gex&&a.gSet)for(let r of a.gs.filter(r=>r.gex!=null&&r.gex!==0).sort((a,b)=>Math.abs(b.gex)-Math.abs(a.gex)).slice(0,8))push(r,'GEX '+signed(r.gex),'#be9eff',[2,4],'gex',a.gSet.date);
    if(a.gSet)for(let r of a.gs.filter(r=>visibleHedge(r,c)).sort((a,b)=>Math.abs(b.hedge)-Math.abs(a.hedge)))push(r,'H'+signed(r.hedge),r.hedge>0?'#62d4ba':'#fa899c',[9,3],'hedge',a.gSet.date);
    return byPrice;
  }
  let lineMemo=null;
  overlays=function(view){oldOverlays(view);const c=conf();if(!view.length||!(c.oi||c.gex||c.buy||c.sell))return;
    const s=selectSource(available(),c,stampMS(view.at(-1).t));if(!s)return;
    const start=view.findIndex(b=>stampMS(b.t)>=stampMS(s.at));if(start<0)return;
    const a=evaluated(s,c),key=[c.oi,c.gex,c.buy,c.sell,c.min].join('|');
    if(lineMemo?.a!==a||lineMemo.key!==key)lineMemo={a,key,ls:visibleLines(a,c)};
    const x0=Math.max(0,px(first+start)),ends=new Map(),placed=[];
    function endX(date){if(!ends.has(date)){let end=view.findLastIndex(b=>stampMS(b.t)<=closeMS(date));ends.set(date,end<start?-1:Math.min(X,px(first+end)+dx/2));}return ends.get(date);}
    for(const [k,items] of lineMemo.ls){const y=py(k);if(y<T+5||y>Y-5)continue;
      let valid=items.filter(a=>endX(a.end)>x0);if(!valid.length)continue;
      for(const [i,item] of valid.entries()){let offset=(i-(valid.length-1)/2)*2;line(x0,y+offset,endX(item.end),y+offset,item.col,.95,item.style);}
      let right=Math.max(...valid.map(a=>endX(a.end)));if(right-x0<48||placed.some(p=>Math.abs(p-y)<15))continue;
      const label=fmt(k)+' · '+valid.map(r=>r.txt).join(' / '),width=Math.min(right-x0-1,Math.ceil(ctx.measureText(label).width+8));
      ctx.save();ctx.beginPath();ctx.rect(x0,y-8,width,16);ctx.clip();box(x0,y-8,width,16,'#192235eb');text(label,x0+3,y,valid.at(-1).col,'left',10);ctx.restore();placed.push(y);
    }
  };
  function goBoard(){D.close();page.selectedIndex=3;renderPage();}
  function panel(){
    const c=conf(),a=available(),cut=chartEnd(),shown=selectSource(a,c,cut),sourceOptions=[['auto','Авто · к правой границе графика'],...a.map(s=>[s.at,s.at+' МСК'])];
    if(c.source!=='auto'&&!a.some(x=>x.at===c.source)){c.source='auto';return panel();}
    let html=select('source','Снимок',sourceOptions,c.source);
    if(!a.length)html+='<p>Нет снимков по этому контракту. Открой доску и загрузи опционные данные MOEX или собственный CSV. Без данных линии не строятся.</p>';
    else if(!shown)html+='<p>К правой границе графика ещё не было сохранённых снимков. Для просмотра параметров выбери конкретный снимок. На более ранних барах он не отображается.</p>';
    const chooser=(prefix,title)=>{let sets=series(shown?.rows,c[prefix+'Type']);if(c[prefix+'Key']!=='auto'&&!sets.some(s=>s.key===c[prefix+'Key']))c[prefix+'Key']='auto';return select(prefix+'Type',title+' · тип',[['all','Все'],...Object.entries(labels)],c[prefix+'Type'])+select(prefix+'Key','Экспирация',[['auto','Авто · ближайшая на дату снимка'],...sets.map(s=>[s.key,dname(s)])],c[prefix+'Key']);};
    html+='<h3>Опционные уровни</h3>'+check('opx-oi','Показать 8 страйков с максимальным ОИ',c.oi)+chooser('oi','Серия уровней')+'<h3>Гамма и хедж</h3>'+chooser('gex','Серия GEX / хеджа')+check('opx-gex','GEX на 1% · 8 крупнейших |GEX|',c.gex)+check('opx-buy','Hedge+ · покупка фьючерса',c.buy)+check('opx-sell','Hedge− · продажа фьючерса',c.sell)+`<label>Мин. |хедж|, фьючерсов<input id="opx-min" type="number" min="0" step="any" value="${es(c.min)}"></label><label>Сдвиг фьючерса, %<input id="opx-shock" type="number" step="any" value="${es(c.shock)}"></label><label>Цена сценария<input id="opx-F" type="number" min="0" step="any" value="${es(c.F??'')}" placeholder="${es(shown?.spot??'Нет цены')}"></label>`+
    '<p class="small">Black-76, ставка 0, конец серии в расчёте 18:45 МСК, 1 опцион = 1 фьючерс. Условные позиции +Call/−Put. GEX = γ × ОИ × знак × 1% цены, в эквиваленте фьючерсов; хедж = −GEX × сдвиг в процентах. Это линейный сценарий, а не наблюдаемые сделки или позиции дилеров. Пропуски не заменяются нулём. Пустая цена берётся из снимка.</p><p id="opx-status" role="status"></p>'+'<p class="small">Тип серии берётся из CSV или из <a href="https://www.moex.com/s205" target="_blank" rel="noreferrer">короткого кода MOEX</a>: недельный суффикс, иначе месячная или квартальная по месяцу исполнения. Неизвестный код остаётся без типа.</p>'+btn('opx-board','Опционная доска и импорт')+actionBtn('opx-chart','На график');
    dialog('Опционные уровни · '+contract,html);
    const describe=()=>{const el=id('opx-status');if(!shown){el.textContent='';return;}
      let e=evaluated(shown,c),count=e.gs.filter(r=>visibleHedge(r,c)).length;
      el.textContent=`Снимок ${shown.at} МСК · ОИ: ${e.oiSet?.date||'нет серии'} · GEX: ${e.gSet?.date||'нет серии'} · ${count} стр. хеджа после фильтра. Линии видны от времени снимка до конца серии и только в диапазоне цен графика.`;};
    for(let k of ['source','oiType','gexType','oiKey','gexKey'])id('opx-'+k).onchange=e=>{c[k]=e.target.value;if(k.endsWith('Type'))c[k.slice(0,-4)+'Key']='auto';save();panel();};
    for(let k of ['oi','gex','buy','sell'])id('opx-'+k).onchange=e=>{c[k]=e.target.checked;save();describe();};
    for(let k of ['min','shock','F'])id('opx-'+k).onchange=e=>{let v=n(e.target.value);if((k==='F'&&v!==null&&v<=0)||(k==='min'&&(v===null||v<0))||(k==='shock'&&v===null)){e.target.value=c[k]??'';return;}c[k]=v;save();describe();};
    id('opx-board').onclick=goBoard;id('opx-chart').onclick=()=>{D.close();page.selectedIndex=0;renderPage();};describe();
  }
  function totals(rows,key,side){let a=rows.filter(r=>side===null||r.call===side),v=a.map(r=>n(r[key]));return a.length&&v.every(x=>x!==null&&x>=0)?v.reduce((p,x)=>p+x,0):null;}
  function summaryOpt(rows,F,at,ex){
    const strikes=[...new Set(rows.map(r=>r.k))].sort((a,b)=>a-b),oi=totals(rows,'oi',null),call=totals(rows,'oi',true),put=totals(rows,'oi',false),vc=totals(rows,'volume',true),vp=totals(rows,'volume',false);
    const atm=F>0&&strikes.length?strikes.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b):null;
    let pain=null;if(oi>0&&strikes.length){let k=strikes[0],y=0,slope=0,best=Infinity,w=new Map();for(let r of rows){w.set(r.k,(w.get(r.k)||0)+r.oi);if(!r.call){y+=r.oi*(r.k-k);slope-=r.oi;}}
      for(let x of strikes){y+=slope*(x-k);if(y<best){best=y;pain=x;}slope+=w.get(x);k=x;}}
    return [['ОИ, всего',oi],['PCR · ОИ',call>0&&put!==null?put/call:null],['PCR · объём',vc>0&&vp!==null?vp/vc:null],['ATM',atm],['Max Pain',pain],['До эксп., дн.',Number.isFinite(closeMS(ex)-stampMS(at))?Math.max(0,(closeMS(ex)-stampMS(at))/86400000):null]];
  }
  let boardFilter='all',historyOpen=false,hStrike=null;
  function visualHistory(a,selected){
    const traces=a.map(s=>({s,rows:s.rows.filter(r=>r.date===expiry)})).filter(x=>x.rows.length).sort((a,b)=>a.s.at.localeCompare(b.s.at));
    const strikes=[...new Set(traces.flatMap(x=>x.rows.map(r=>r.k)))].sort((a,b)=>a-b);
    if(!strikes.includes(hStrike))hStrike=strikes.reduce((v,k)=>v==null||Math.abs(k-selected.spot)<Math.abs(v-selected.spot)?k:v,null);
    const slot=id('optData');if(!slot)return;
    slot.innerHTML='<div class="band">'+select('hstrike','Страйк',strikes.map(x=>[String(x),fmt(x)]),String(hStrike))+'</div><p>ОИ Call и Put по выбранному страйку и экспирации, только сохранённые снимки. Прочерк означает отсутствие данных.</p><div id="opx-hist"></div>';
    function historyDraw(){const rows=traces.map(({s,rows})=>{let a=rows.filter(r=>r.k===hStrike);return [s.at,totals(a,'oi',true),totals(a,'oi',false)];});const times=rows.map(r=>stampMS(r[0])),max=Math.max(1,...rows.flatMap(r=>r.slice(1).filter(x=>x!=null))),x=i=>36+(times[i]-times[0])*430/(times.at(-1)-times[0]||1),y=v=>110-v/max*90;
      const curves=[1,2].map(j=>{let prev=null;return rows.map((r,i)=>{const v=r[j],color=j===1?'#3ad3be':'#ff8295';if(v==null){prev=null;return '';}let cur=[x(i),y(v)],line=prev?`<line x1="${prev[0]}" y1="${prev[1]}" x2="${cur[0]}" y2="${cur[1]}" stroke="${color}"/>`:'';prev=cur;return line+`<circle cx="${cur[0]}" cy="${cur[1]}" r="3" fill="${color}"><title>${es(r[0])}: ${fmt(v)}</title></circle>`;}).join('');}).join('');
      id('opx-hist').innerHTML=`<svg aria-label="Динамика открытого интереса: Call бирюзовый, Put розовый" role="img" viewBox="0 0 510 121" style="width:min(100%,680px);height:auto;display:block;margin:auto"><path d="M34 14v98h438" stroke="#75849b"/>${curves}</svg>`+table(['Снимок МСК','Call ОИ','Put ОИ'],rows.map(([t,c,p])=>[t,fmt(c),fmt(p)]));}
    id('opx-hstrike').onchange=e=>{hStrike=+e.target.value;historyDraw();};historyDraw();
  }
  // 25-delta IV is interpolated only between observed OTM quotes; sticky-strike gamma flip is a scenario.
  function riskShape(rows,F,at,date){
    const t=(closeMS(date)-stampMS(at))/31536000000,empty={skew:null,flip:null,scan:false};if(!(F>0&&t>0))return empty;
    function cdf(x){const z=Math.abs(x),q=1/(1+.2316419*z),pdf=Math.exp(-.5*z*z)/Math.sqrt(2*Math.PI),p=1-pdf*q*(.31938153+q*(-.356563782+q*(1.781477937+q*(-1.821255978+q*1.330274429))));return x<0?1-p:p;}
    function iv25(side){let points=rows.filter(r=>r.call===side&&r.k>0&&r.iv>0&&(side?r.k>=F:r.k<=F)).map(r=>{let v=r.iv*.01*Math.sqrt(t),d=cdf(Math.log(F/r.k)/v+v/2);return [side?d:1-d,r.iv];}).sort((a,b)=>a[0]-b[0]);
      for(let i=0;i<points.length;i++){let [d,y]=points[i];if(d===.25)return y;if(i&&d>.25&&points[i-1][0]<.25){const [x,v]=points[i-1];return v+(y-v)*(.25-x)/(d-x);}}return null;}
    const c=iv25(true),p=iv25(false),result={skew:c==null||p==null?null:p-c,flip:null,scan:false};
    if(!rows.length||rows.some(r=>n(r.oi)==null||r.oi<0||!(r.k>0)||typeof r.call!=='boolean'||(r.oi>0&&!(r.iv>0))))return result;
    const terms=rows.filter(r=>r.oi>0).map(r=>{const v=r.iv*.01*Math.sqrt(t);return [Math.log(r.k),v,(r.call?1:-1)*r.oi/v];});if(!terms.length)return result;
    const sum=f=>{const l=Math.log(f);return terms.reduce((a,[k,v,weight])=>a+Math.exp(-.5*((l-k)/v+v/2)**2)*weight,0);};
    // Search for sign changes (not minima touching zero); skip underflowed tails and flat-zero books.
    result.scan=true;let last=null;const roots=[];
    for(let i=0;i<=80;i++){const f=F*(.85+.30*i/80),g=sum(f);if(!Number.isFinite(g)||g===0)continue;
      if(last&&Math.sign(last.g)!==Math.sign(g)){let a=last.f,b=f,sign=Math.sign(last.g);for(let j=0;j<30;j++){let mid=(a+b)/2,v=sum(mid);if(v===0){a=b=mid;break;}if(Math.sign(v)===sign)a=mid;else b=mid;}roots.push((a+b)/2);}last={f,g};}
    if(roots.length)result.flip=roots.reduce((a,b)=>Math.abs(a-F)<=Math.abs(b-F)?a:b);return result;
  }
  function smile(rows){
    const clean=rows.filter(r=>r.k>0&&r.iv>0),allK=[...new Set(clean.map(r=>r.k))];if(allK.length<2)return '<p>Для кривой IV недостаточно котировок минимум двух страйков.</p>';
    const kMin=Math.min(...allK),kMax=Math.max(...allK),iv=clean.map(r=>r.iv),min=Math.min(...iv),max=Math.max(...iv);
    const x=k=>46+(k-kMin)*422/(kMax-kMin),y=v=>112-(v-min)*87/(max-min||1);
    const plots=[true,false].map(side=>{const points=clean.filter(r=>r.call===side).sort((a,b)=>a.k-b.k),col=side?'#3ad3be':'#ff8295';return `<polyline points="${points.map(r=>`${x(r.k)},${y(r.iv)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2"/>`+points.map(r=>`<circle cx="${x(r.k)}" cy="${y(r.iv)}" r="2.6" fill="${col}"><title>${side?'Call':'Put'} · ${fmt(r.k)} · IV ${fmt(r.iv)}%</title></circle>`).join('');}).join('');
    return `<svg role="img" aria-label="Улыбка волатильности: Call бирюзовый, Put розовый" viewBox="0 0 510 139" style="width:min(100%,680px);height:auto;display:block;margin:0 auto"><path d="M42 16v100h430" stroke="#707f97"/>${plots}<g fill="#aebbd3" font-family="Arial" font-size="10" stroke="none"><text x="3" y="26">${fmtShort(max)}%</text><text x="3" y="113">${fmtShort(min)}%</text><text x="45" y="133">${fmt(kMin)}</text><text x="467" y="133" text-anchor="end">${fmt(kMax)}</text></g></svg><p class="small">Страйк → · IV в % · Call бирюзовый, Put розовый. Точки из выбранного снимка, без подстановки IV.</p>`;
  }

  // A board of saved snapshots; neither chart history nor a daily volume is an
  // option order tape. Modal visualizations do not alter the chart's feed.
  let boardContext={ticker:null,filter:'active',key:null,at:null,page:0};
  const sourceLabel=s=>s?.source==='MOEX'?'Снимок ответа MOEX':s?.source==='CSV'?'Пользовательский CSV':'Сохранённый снимок (источник не указан)';
  const nowStamp=()=>new Date(Date.now()+10800000).toISOString().slice(0,19).replace('T',' ');

  // Legacy localStorage is read only. Copies require an explicit button press,
  // and a different localhost port never has access to the previous origin.
  let legacyProblem='',legacyRaw=[];
  try{const raw=localStorage.getItem('si2.options');
    if(raw===null)legacyRaw=Array.isArray(snapshots)?snapshots.slice():[];
    else if(raw.length>archiveLimits.bundleBytes)legacyProblem='Прежний ключ слишком велик для безопасного чтения; не изменён.';
    else{const parsed=JSON.parse(raw);if(!Array.isArray(parsed))legacyProblem='Прежний ключ не является массивом снимков; не изменён.';else legacyRaw=parsed;}
  }catch{legacyProblem='Неверный формат или недоступен прежний ключ; он не изменён.';}

  const legacyWithinLimit=legacyRaw.length<=archiveLimits.count;
  let legacyVisible=legacyWithinLimit?legacyRaw.filter(s=>validArchiveSnapshot(s)):[];
  let legacyPacked=[],legacyInvalid=legacyRaw.length-legacyVisible.length,legacyConflict=0,visibleConflicts=0,legacyHashFailed=0,legacyPrepared=false;
  const archive=createOptionsArchive();
  let archiveData={records:[],snapshots:[],count:0,bytes:0,corrupt:0},archiveReady=false,archiveBusy=false,archiveMessage='',archiveTask=null,pendingUnsaved=null;
  function mixArchive(){
    const all=[...archiveData.snapshots,...legacyVisible],seen=new Map(),mixed=[];
    for(const s of all){const key=s.under+'|'+stampMS(s.at),value=JSON.stringify(s);
      // Do not conceal a conflicting legacy observation by replacing it;
      // boardCatalog excludes conflicting timestamps until corrected data are
      // separately supplied, while the old localStorage key is unchanged.
      if(!seen.has(key))seen.set(key,new Set());const v=seen.get(key);if(!v.has(value)){v.add(value);mixed.push(s);}}
    visibleConflicts=[...seen.values()].filter(s=>s.size>1).length;snapshots=mixed.sort((a,b)=>stampMS(b.at)-stampMS(a.at));
  }
  function statusArchive(){
    const node=id('optArchiveStatus');if(!node)return;
    const mb=(archiveData.bytes/1048576).toFixed(2),saved=archiveReady?'IndexedDB: '+archiveData.count+' / '+archiveLimits.count+' снимков, '+mb+' / 48 МиБ.':'IndexedDB пока не подтверждена.';
    node.textContent=saved+' Старое хранилище этого адреса: '+legacyRaw.length+' (не изменено).'+(legacyProblem?' '+legacyProblem:'')+
      (legacyInvalid?' Не прошли проверку старых снимков: '+legacyInvalid+'.':'')+(legacyHashFailed?' Не удалось упаковать прежние снимки: '+legacyHashFailed+'; они оставлены в прежнем хранилище.':'')+(archiveData.corrupt?' Повреждённых записей скрыто: '+archiveData.corrupt+'. Запись заблокирована; возможен экспорт проверенных снимков.':'')+
      (visibleConflicts?' Конфликтующих моментов скрыто в доске: '+visibleConflicts+'.':'')+(legacyConflict?' Конфликтов при переносе: '+legacyConflict+'.':'')+(archiveMessage?' '+archiveMessage:'')+
      ' Разные порты localhost — разные хранилища.';
    const buttons={'optArchiveCopy':!archiveBusy&&archiveReady&&archiveData.corrupt===0&&legacyPrepared&&legacyPacked.length>0,
      'optArchiveExport':!archiveBusy&&archiveReady&&archiveData.records.length>0,
      'optLegacyExport':!archiveBusy&&legacyPrepared&&legacyPacked.length>0,
      'optArchiveImport':!archiveBusy&&archiveReady&&archiveData.corrupt===0,
      'optArchiveRefresh':!archiveBusy,
      'optUnsavedExport':!archiveBusy&&!!pendingUnsaved};
    for(const [k,v] of Object.entries(buttons)){const b=id(k);if(b)b.disabled=!v;}
  }
  async function prepareLegacy(){
    if(legacyPrepared)return;legacyPacked=[];
    if(!legacyWithinLimit){legacyInvalid=legacyRaw.length;legacyVisible=[];archiveMessage='Старое хранилище превышает предел. Исходный ключ сохранён, частичный перенос не выполняется.';legacyPrepared=true;return;}
    let total=0;
    for(const s of legacyVisible){try{const r=await archive.pack(s);total+=r.bytes;legacyPacked.push(r);}catch{legacyHashFailed++;}}
    if(total>archiveLimits.bytes){legacyPacked=[];archiveMessage='Старое хранилище превышает предел объёма; частичный перенос не выполняется.';}
    legacyPrepared=true;
  }
  async function refreshArchive(render=false){
    try{archiveData=await archive.read();archiveReady=true;mixArchive();}
    catch(e){archiveReady=false;archiveMessage=e.message;mixArchive();}
    if(render&&typeof page!=='undefined'&&page.selectedIndex===3)optionView();
    statusArchive();
  }
  function bootArchive(){
    if(archiveTask)return archiveTask;archiveBusy=true;statusArchive();
    archiveTask=(async()=>{try{await prepareLegacy();await refreshArchive(true);}
      catch(e){archiveReady=false;archiveMessage=e.message;mixArchive();}finally{archiveBusy=false;archiveTask=null;statusArchive();}})();return archiveTask;
  }
  const downloadBundle=(records,name)=>{
    const payload=exportOptionBundle(records),blob=new Blob([payload],{type:'application/json'});
    if(blob.size>archiveLimits.bundleBytes)throw Error('Архив слишком велик для одного JSON.');
    const a=document.createElement('a');a.download=name+'.json';a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
  async function archiveAction(fn){
    if(archiveBusy)return;archiveBusy=true;archiveMessage='Выполняю локальную операцию…';statusArchive();
    try{await fn();}catch(e){archiveMessage=e.message||'Операция не выполнена.';}finally{archiveBusy=false;statusArchive();}
  }
  function bindArchiveControls(){
    const copy=id('optArchiveCopy'),exp=id('optArchiveExport'),old=id('optLegacyExport'),imp=id('optArchiveImport'),file=id('optArchiveFile'),ref=id('optArchiveRefresh'),unsaved=id('optUnsavedExport');
    copy.onclick=()=>archiveAction(async()=>{
      if(!archiveReady||!legacyPacked.length)return;const r=await archive.merge(legacyPacked,{skipConflicts:true});legacyConflict=r.conflicts;
      archiveMessage='Перенесено '+r.added+' снимков, совпадающих '+r.duplicates+'. Старый localStorage оставлен без изменений.';
      await refreshArchive(true);
    });
    exp.onclick=()=>archiveAction(async()=>{downloadBundle(archiveData.records,'SiCluster_options_archive_v25');archiveMessage='Подготовлен JSON '+archiveData.records.length+' сохранённых проверенных снимков. Файл остаётся на вашем устройстве.';});
    old.onclick=()=>archiveAction(async()=>{downloadBundle(legacyPacked,'SiCluster_options_legacy_backup');archiveMessage='Подготовлен JSON '+legacyPacked.length+' снимков старого хранилища. Само хранилище не изменено.';});
    unsaved.onclick=()=>archiveAction(async()=>{if(!pendingUnsaved)return;downloadBundle([await archive.pack(pendingUnsaved)],'SiCluster_options_unsaved');archiveMessage='Подготовлен JSON несохранённого снимка; индекс архива не изменён.';});
    imp.onclick=()=>file.click();
    file.onchange=e=>{const f=e.target.files?.[0];file.value='';if(!f)return;void archiveAction(async()=>{
      if(!archiveReady)throw Error('Сначала подтвердите доступ к IndexedDB.');
      if(f.size>archiveLimits.bundleBytes)throw Error('JSON архива превышает предел 55 МиБ.');
      const records=await parseOptionBundle(await f.text(),archive),r=await archive.merge(records);
      archiveMessage='Импортировано '+r.added+' снимков, совпадающих '+r.duplicates+'. Ни один старый снимок не заменён.';
      await refreshArchive(true);
    });};
    ref.onclick=()=>{if(archiveBusy)return;archiveMessage='';void bootArchive();};
    statusArchive();
  }
  mixArchive();void bootArchive();

  async function persistSnapshot(data,k,at,spot,source){
    if(!Number.isFinite(stampMS(at))||stampMS(at)>Date.now())throw Error('Время снимка не может быть в будущем.');
    if(!data.length||data.length>5000)throw Error('Допустимо от 1 до 5000 строк опционов в снимке.');
    const seen=new Map();for(const r of data){if(!cleanRow(r))throw Error('Некорректная серия или инструмент в снимке.');const old=seen.get(r.id);if(old&&JSON.stringify(old)!==JSON.stringify(r))throw Error('Противоречащие строки одного SECID в снимке.');if(!old)seen.set(r.id,r);}data=[...seen.values()];
    const bar=bars.findLast(b=>stampMS(b.t)<=stampMS(at)),age=bar?stampMS(at)-stampMS(bar.t):Infinity;
    const snap={under:k,at,spot:spot!=null?spot:age<=300000?bar.p:null,spotAt:spot!=null?at:age<=300000?bar.t:null,spotKind:spot!=null?'explicit':age<=300000?'chart-close':null,source,rows:data};
    if(archiveTask)await archiveTask;let own=false;
    try{
      if(!archiveReady)throw Error('IndexedDB не подтверждена. Снимок не сохранён; можно выгрузить его отдельным JSON.');
      if(archiveData.corrupt)throw Error('В архиве повреждённые записи. Снимок не сохранён. Экспорт проверенных доступен.');
      if(archiveBusy)throw Error('Локальный архив занят другой операцией. Снимок пока не сохранён.');
      archiveBusy=true;own=true;archiveMessage='Сохраняю проверенный снимок…';statusArchive();
      const r=await archive.pack(snap),saved=await archive.merge([r]);archiveMessage=saved.added?'Снимок сохранён в IndexedDB.':'Такой снимок уже есть в IndexedDB.';
      pendingUnsaved=null;await refreshArchive(false);
      if(contract===k&&page.selectedIndex===3){boardContext={ticker:k,filter:'all',key:null,at:snap.at,page:0};selection=snapshots.filter(s=>s.under===k).findIndex(s=>stampMS(s.at)===stampMS(snap.at));expiry='';optionView();}
    }catch(e){pendingUnsaved=snap;archiveMessage=e.message;throw e;}finally{if(own)archiveBusy=false;statusArchive();}
  }
  // Existing global entry point cannot shrink the old localStorage history.
  saveSnapshot=(rows,k)=>persistSnapshot(rows,k,nowStamp(),null,'MOEX').catch(e=>{const n=id('optStatus');if(n)n.textContent=e.message;});
  loadOptions=async function(){
    if(!online)return connection();const target=id('optStatus'),k=contract;
    try{
      target.textContent='Получаю серии MOEX…';const {securities,marketdata}=await request('options',k);
      if(k!==contract||id('optStatus')!==target||page.selectedIndex!==3)return;
      if(!Array.isArray(securities)||!Array.isArray(marketdata))throw Error('MOEX не вернула опционную доску.');
      // The market endpoint may return a whole underlying family. Never
      // relabel another/unknown expiry's options as the chosen future.
      const exact=securities.filter(r=>underlying(r)===k.toUpperCase()),rows=optionRows(exact,marketdata,k.slice(0,2));
      if(!rows.length)throw Error('Нет строк с подтверждённым базовым контрактом '+k+'. Проверьте подписку или импортируйте собственный снимок.');
      await persistSnapshot(rows,k,nowStamp(),null,'MOEX');
    }catch(e){if(id('optStatus')===target)target.textContent=e.message;}
  };
  function importBoard(file){
    file.onchange=async e=>{const f=e.target.files?.[0],k=contract,target=id('optStatus');if(!f)return;
      try{if(f.size>2_500_000)throw Error('CSV должен быть до 2,5 МБ.');
        const parsed=fromCSV(await f.text(),k);if(k!==contract||id('optStatus')!==target||page.selectedIndex!==3)return;
        await persistSnapshot(optionRows(parsed.rows,parsed.rows,k.slice(0,2)),k,parsed.at||nowStamp(),parsed.spot,'CSV');
      }catch(e){if(id('optStatus')===target)target.textContent=e.message;}};
  }
  const formatDate=s=>s?s.slice(0,10):'—';
  const seriesLabel=s=>dname(s)+' · '+s.snapshots.length+' сн.';
  const allBoard=()=>boardCatalog(snapshots,contract);
  const byKey=(catalog,key)=>catalog.find(s=>s.key===key);
  const byAt=(info,t)=>info?.snapshots.find(s=>s.at===t);
  const btnDisabled=(name,title,disabled)=>'<button type="button" id="'+name+'" '+(disabled?'disabled':'')+'>'+es(title)+'</button>';
  const safeSpan=(s,title)=>'<span title="'+es(title)+'">'+es(s)+'</span>';
  function spark(points,color='#54c9ff',title='Динамика',width=110,height=27){
    const val=points.filter(p=>p.v!==null&&Number.isFinite(p.v)),domain=val.map(p=>p.v);
    if(!domain.length)return '<span class="small">—</span>';
    let lo=Math.min(...domain),hi=Math.max(...domain),nodes=[],prev=null;
    const t0=stampMS(points[0]?.at),t1=stampMS(points.at(-1)?.at);
    for(const [i,p] of points.entries()){
      if(p.v===null||!Number.isFinite(p.v)){prev=null;continue;}
      const x=3+(Number.isFinite(t0)&&t1>t0?(stampMS(p.at)-t0)/(t1-t0):i/Math.max(1,points.length-1))*(width-6),y=height-3-(hi===lo?.5:(p.v-lo)/(hi-lo))*(height-6);
      if(prev)nodes.push('<line x1="'+prev[0]+'" y1="'+prev[1]+'" x2="'+x+'" y2="'+y+'" stroke="'+color+'" stroke-width="1.5"/>');
      nodes.push('<circle cx="'+x+'" cy="'+y+'" r="1.8" fill="'+color+'"><title>'+es(p.at+': '+fmtShort(p.v))+'</title></circle>');prev=[x,y];
    }
    return '<svg role="img" aria-label="'+es(title)+'" viewBox="0 0 '+width+' '+height+'" style="width:'+width+'px;max-width:100%;height:auto;vertical-align:middle">'+nodes.join('')+'</svg>';
  }
  function historyStats(points){
    const valid=points.map(p=>p.v).filter(v=>v!==null&&Number.isFinite(v));
    return {start:points[0]?.v??null,end:points.at(-1)?.v??null,min:valid.length?Math.min(...valid):null,max:valid.length?Math.max(...valid):null};
  }
  function boardTable(info,s){
    const all=strikeBoard(info,s),pages=Math.max(1,Math.ceil(all.length/100));boardContext.page=Math.max(0,Math.min(pages-1,boardContext.page||0));
    const rows=all.slice(boardContext.page*100,(boardContext.page+1)*100),p=snapSpot(s),near=p.f?all.reduce((a,b)=>!a||Math.abs(b.k-p.f)<Math.abs(a.k-p.f)?b:a,null)?.k:null;
    return '<div class="band">'+btnDisabled('opt-page-prev','← Страйки',boardContext.page===0)+'<span>Страйков '+all.length+' · страница '+(boardContext.page+1)+'/'+pages+'</span>'+btnDisabled('opt-page-next','Страйки →',boardContext.page+1>=pages)+'</div><div class="scroll"><table><thead><tr>'+['Call ОИ','Δ Call','История Call','Страйк','История Put','Δ Put','Put ОИ'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr'+(r.k===near?' style="background:#334254"':'')+'><td>'+fmtShort(r.call.oi)+'</td><td style="color:'+(r.call.delta>0?'#62d4ba':r.call.delta<0?'#fa899c':'inherit')+'">'+signed(r.call.delta)+'</td><td>'+spark(r.call.history,'#49cdb9','История Call ОИ')+'</td><td><b>'+fmtShort(r.k)+'</b></td><td>'+spark(r.put.history,'#e995a6','История Put ОИ')+'</td><td style="color:'+(r.put.delta>0?'#62d4ba':r.put.delta<0?'#fa899c':'inherit')+'">'+signed(r.put.delta)+'</td><td>'+fmtShort(r.put.oi)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function spotText(p){
    return p.f===null?'Цена фьючерса не подтверждена к снимку.':('Цена '+contract+' '+fmtShort(p.f)+' · '+(p.exact?'задана в снимке':'ближайшее предшествующее закрытие/отметка, приближение')+' · '+p.at+' МСК');
  }
  function profile(info,s,mode='oi',change=null){
    const d=change||{rows:[...indexStrikes(boardRows(s,info.key)).entries()].map(([k,a])=>({k,call:sideTotal(a[0],'oi'),put:sideTotal(a[1],'oi')})).sort((a,b)=>a.k-b.k),spot:snapSpot(s)};
    const values=d.rows.flatMap(r=>[r.call,r.put]).filter(v=>v!==null),max=Math.max(1,...values.map(Math.abs)),p=d.spot;
    if(!d.rows.length)return '<p>Нет записанных страйков.</p>';
    const nearest=p.f?d.rows.reduce((a,b)=>!a||Math.abs(b.k-p.f)<Math.abs(a.k-p.f)?b:a,null)?.k:null;
    const plot=(v,color)=>v===null?'<span>—</span>':mode==='delta'?'<div style="display:inline-block;width:68%;height:12px;position:relative;background:#27384b;vertical-align:middle"><i style="position:absolute;left:50%;height:100%;width:1px;background:#a5b8ca"></i><b style="position:absolute;height:80%;top:10%;background:'+ (v<0?'#fa899c':'#62d4ba')+';left:'+(v<0?50-Math.abs(v)/max*50:50)+'%;width:'+Math.abs(v)/max*50+'%"></b></div> '+signed(v):'<div style="display:inline-block;width:'+Math.abs(v)/max*65+'%;height:10px;background:'+color+';vertical-align:middle"></div> '+fmtShort(v);
    return '<p>'+es(spotText(p))+'</p><div class="scroll"><table><thead><tr><th>Call '+(mode==='delta'?'ΔОИ':'ОИ')+'</th><th>Страйк</th><th>Put '+(mode==='delta'?'ΔОИ':'ОИ')+'</th></tr></thead><tbody>'+d.rows.slice().sort((a,b)=>b.k-a.k).map(r=>'<tr'+(r.k===nearest?' style="background:#334254" title="Ближайший страйк к цене фьючерса"':'')+'><td style="min-width:120px">'+plot(r.call,'#49cdb9')+'</td><td>'+fmtShort(r.k)+'</td><td style="min-width:120px">'+plot(r.put,'#e995a6')+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function modalNav(info,s,prefix='opv'){
    const a=info.snapshots,i=a.indexOf(s),days=[...new Set(a.map(x=>formatDate(x.at)))];
    return '<div class="band">'+btnDisabled(prefix+'-prev','← Раньше',i<=0)+'<label>Снимок <input id="'+prefix+'-range" type="range" min="0" max="'+Math.max(0,a.length-1)+'" step="1" value="'+i+'" '+(a.length<2?'disabled':'')+'></label>'+btnDisabled(prefix+'-next','Позже →',i>=a.length-1)+select(prefix+'-date','На дату',days.map(d=>[d,d]),formatDate(s.at))+btnDisabled(prefix+'-latest','Последние',i===a.length-1)+'</div><p>Снимок '+es(s.at)+' МСК · '+(i+1)+' / '+a.length+' · '+es(sourceLabel(s))+'</p>';
  }
  function bindModalNav(info,s,refresh,prefix='opv'){
    const a=info.snapshots,i=a.indexOf(s);
    id(prefix+'-prev').onclick=()=>refresh(a[i-1]);id(prefix+'-next').onclick=()=>refresh(a[i+1]);
    id(prefix+'-range').onchange=e=>refresh(a[+e.target.value]);id(prefix+'-latest').onclick=()=>refresh(a.at(-1));
    id('opx-'+prefix+'-date').onchange=e=>refresh(a.findLast(v=>formatDate(v.at)===e.target.value));
  }
  function profileDialog(initial,s,history=false){
    const catalog=allBoard(),available=history?catalog:[initial];
    if(!available.length){dialog('История ОИ опционов','<p>Нет сохранённых снимков опционных серий. Импортируйте архивный CSV. Данные не запрашиваются и не реконструируются автоматически.</p>');return;}
    let current=available.find(v=>v.key===initial?.key)||available.at(-1);
    function render(selected){
      const a=current.snapshots;selected=a.includes(selected)?selected:a.at(-1);
      const chooseSeries=history?'<div class="band">'+select('vis-series','Архивная серия',available.map(x=>[x.key,seriesLabel(x)+' · '+(x.active?'активная по дате':'истекшая по дате')+' · снимки доступны']),current.key)+'</div>':'';
      dialog(history?'История ОИ опционов · по снимкам':'Профиль открытого интереса · по страйкам',chooseSeries+modalNav(current,selected)+profile(current,selected)+'<p class="small">Отсутствующие поля показаны прочерком. Никаких реконструкций из свечей.</p>',true);
      bindModalNav(current,selected,render);
      if(history)id('opx-vis-series').onchange=e=>{current=byKey(available,e.target.value);render(current.snapshots.at(-1));};
    }
    render(s);
  }
  function deltaDialog(info,s){
    const dates=[...new Set(info.snapshots.map(x=>formatDate(x.at)))],initial=formatDate(s.at);
    function render(day){const i=dates.indexOf(day),d=dayChange(info,day);
      dialog('ΔОИ день · '+seriesLabel(info),'<div class="band">'+btnDisabled('day-prev','← День',i<=0)+select('delta-date','Дата',dates.map(d=>[d,d]),day)+btnDisabled('day-next','День →',i>=dates.length-1)+'</div><p>'+es(d.first||'—')+' → '+es(d.last||'—')+' МСК · '+d.count+' сохранённых снимков.</p><p>Δ от первого до последнего сохранённого снимка выбранной календарной даты МСК. Не обязательно полная торговая сессия; если снимок один, Δ неизвестна. Красный — сокращение ОИ, зелёный — рост.</p>'+profile(info,s,'delta',d),true);
      id('day-prev').onclick=()=>render(dates[i-1]);id('day-next').onclick=()=>render(dates[i+1]);id('opx-delta-date').onchange=e=>render(e.target.value);
    }render(initial);
  }
  function ivSmile(groups,F){
    const entries=groups.flatMap(g=>[['call',g.k,g.call],['put',g.k,g.put]]).filter(x=>x[2]!==null);
    if(!entries.length)return '<p>Нет подтверждённых двусторонних котировок для IV.</p>';
    const ks=groups.map(r=>r.k),lo=Math.min(...ks),hi=Math.max(...ks),vol=entries.map(x=>x[2]),v0=Math.min(...vol),v1=Math.max(...vol);
    const x=k=>42+(k-lo)/(hi-lo||1)*440,y=v=>115-(v-v0)/(v1-v0||1)*91;
    let marker=F>=lo&&F<=hi?'<line x1="'+x(F)+'" y1="13" x2="'+x(F)+'" y2="116" stroke="#f0c77c" stroke-dasharray="4 3"><title>Фьючерс '+fmtShort(F)+'</title></line>':'';
    const plots=['call','put'].map(side=>{const col=side==='call'?'#49cdb9':'#e995a6';let prev=null;return groups.map(g=>{const v=g[side];if(v===null){prev=null;return '';}const q=[x(g.k),y(v)],line=prev?'<line x1="'+prev[0]+'" y1="'+prev[1]+'" x2="'+q[0]+'" y2="'+q[1]+'" stroke="'+col+'"/>':'';prev=q;return line+'<circle cx="'+q[0]+'" cy="'+q[1]+'" r="2.8" fill="'+col+'"><title>'+side+' '+fmtShort(g.k)+' · '+fmtShort(v)+'%</title></circle>';}).join('');}).join('');
    return '<svg role="img" aria-label="Улыбка IV Call и Put" viewBox="0 0 510 140" style="width:min(100%,760px);height:auto"><path d="M40 14v104h445" stroke="#75849b" fill="none"/>'+marker+plots+'<g fill="#aebbd3" font-family="Arial" font-size="10"><text x="0" y="25">'+fmtShort(v1)+'%</text><text x="0" y="116">'+fmtShort(v0)+'%</text><text x="42" y="134">'+fmtShort(lo)+'</text><text x="480" y="134" text-anchor="end">'+fmtShort(hi)+'</text></g></svg><p><span style="color:#49cdb9">Call IV</span> · <span style="color:#e995a6">Put IV</span> · жёлтая линия = цена фьючерса (если в диапазоне).</p>';
  }
  function gexPlot(groups,F){
    const max=Math.max(1e-12,...groups.map(g=>Math.abs(g.gex??0))),near=F>0?groups.reduce((a,b)=>!a||Math.abs(b.k-F)<Math.abs(a.k-F)?b:a,null)?.k:null;
    return '<div class="scroll"><table><thead><tr><th>Страйк</th><th>Сценарий GEX · фьючерсов на 1 пункт</th></tr></thead><tbody>'+groups.slice().reverse().map(g=>'<tr'+(g.k===near?' style="background:#334254"':'')+'><td>'+fmtShort(g.k)+'</td><td>'+ (g.gex===null?'—':'<div style="width:60%;min-width:120px;height:12px;position:relative;display:inline-block;background:#27384b;vertical-align:middle"><i style="position:absolute;left:50%;height:100%;width:1px;background:#a5b8ca"></i><b style="position:absolute;top:10%;height:80%;background:'+(g.gex<0?'#fa899c':'#62d4ba')+';left:'+(g.gex<0?50-Math.abs(g.gex)/max*50:50)+'%;width:'+Math.abs(g.gex)/max*50+'%"></b></div> '+new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6}).format(g.gex))+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function ivDialog(info,s){
    function render(selected){
      const rows=boardRows(selected,info.key)||[],p=snapSpot(selected),m=ivGex(rows,p.f,selected.at,info.date),
        curve=daySnapshots(info,formatDate(selected.at),selected).map(o=>({at:o.at,v:atmIVOnly(boardRows(o,info.key)||[],snapSpot(o).f,o.at,info.date)}));
      const fine=x=>x===null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6}).format(x);
      dialog('IV / GEX · '+seriesLabel(info),modalNav(info,selected)+'<p>'+es(spotText(p))+'</p><div class="band"><span>ATM IV <b>'+fmtShort(m.atmIV)+(m.atmIV===null?'':'%')+'</b> '+spark(curve,'#54c9ff','ATM IV по снимкам дня',135,34)+'</span><span>Skew Put − Call <b>'+fmtShort(m.skew)+(m.skew===null?'':' п.п.')+'</b> (расстояние '+fmtShort(m.distance)+')</span><span>Net GEX <b>'+fine(m.net)+'</b> / пункт</span><span>Gamma flip <b>'+fmtShort(m.flip)+'</b>'+ (m.scan&&m.flip===null?' (смены знака в сетке нет)':'')+'</span></div><p>IV: Black-76, ставка 0, средняя действительных положительных Bid и Offer, время до 18:45 МСК в дату экспирации — соглашение модели. Без двусторонних котировок, времени или цены результата нет. Skew — IV Put − IV Call на ближайшем общем расстоянии от фьючерса; интерполируем только внутри покрытия. GEX — условная гамма × ОИ × знак (+Call, −Put), 1 опцион = 1 фьючерс; контракты на 1 пункт, не наблюдаемые позиции ММ. Gamma flip — поиск в ±15% при фиксированных IV и ОИ.</p>'+ivSmile(m.groups,p.f)+gexPlot(m.groups,p.f),true);
      bindModalNav(info,selected,render);
    }render(s);
  }
  optionView=function(){
    if(boardContext.ticker!==contract)boardContext={ticker:contract,filter:'active',key:null,at:null};
    const catalog=allBoard(),filter=boardContext.filter;
    const a=catalog.filter(x=>filter==='all'||filter==='active'?filter==='all'||x.active:!x.active);
    const info=byKey(a,boardContext.key)||a[0],s=byAt(info,boardContext.at)||info?.snapshots.at(-1),latest=info?.snapshots.at(-1);
    if(info){boardContext.key=info.key;boardContext.at=s.at;expiry=info.date;selection=snapshots.filter(x=>x.under===contract).indexOf(s);}
    const days=info?[...new Set(info.snapshots.map(x=>formatDate(x.at)))]:[],i=info?.snapshots.indexOf(s)??-1;
    const exists=!!s;
    workspace.innerHTML='<div class="band"><b>'+es(contract)+' · Опционная доска</b>'+select('catalog','Каталог',[['active','Активные'],['expired','История'],['all','Все сохранённые']],filter)+select('series','Серия',info?a.map(x=>[x.key,seriesLabel(x)]):[['','— нет серий —']],info?.key||'')+actionBtn('getOpts',online?'Загрузить MOEX':'Подключить AlgoPack')+btn('uploadOpts','Импорт CSV')+'<input type="file" id="optFile" hidden accept=".csv">'+btn('strategy','Конструкция')+btn('opx-panel','Слои графика')+'</div><p id="optStatus" role="status"></p><div class="band"><button type="button" id="optArchiveCopy">Копировать старые снимки</button><button type="button" id="optArchiveExport">Экспорт архива JSON</button><button type="button" id="optLegacyExport">Экспорт старых снимков JSON</button><button type="button" id="optArchiveImport">Импорт архива JSON</button><input id="optArchiveFile" type="file" hidden accept=".json,application/json"><button type="button" id="optArchiveRefresh">Обновить архив</button><button type="button" id="optUnsavedExport">JSON несохранённого снимка</button></div><p id="optArchiveStatus" role="status"></p><div class="band">'+btnDisabled('opt-visual','Визуал',!exists)+btn('opt-visual-hist','Визуал ист.')+btnDisabled('opt-delta','ΔОИ день',!exists)+btnDisabled('opt-iv','IV / GEX',!exists)+btn('opt-walls','Крупные заявки ↗')+btn('opt-flow','Заявки на свече ↗')+btnDisabled('optCSV','CSV выбранного снимка',!exists)+'</div><div id="board"></div>';
    id('getOpts').onclick=loadOptions;id('uploadOpts').onclick=()=>id('optFile').click();importBoard(id('optFile'));id('strategy').onclick=strategy;id('opx-panel').onclick=panel;
    bindArchiveControls();
    id('opx-series').disabled=!exists;
    id('opx-catalog').onchange=e=>{boardContext.filter=e.target.value;boardContext.key=boardContext.at=null;boardContext.page=0;optionView();};
    id('opx-series').onchange=e=>{boardContext.key=e.target.value;boardContext.at=null;boardContext.page=0;optionView();};
    const unavailable=title=>dialog(title,'<p>Раздел недоступен: нет подтверждённой ленты заявок по опционам и привязки к свече. Снимки ОИ, Bid/Offer и дневной объём не являются лентой заявок; подставлять их нельзя.</p>');
    id('opt-walls').onclick=()=>unavailable('Крупные заявки');id('opt-flow').onclick=()=>unavailable('Заявки на свече');
    id('opt-visual-hist').onclick=()=>profileDialog(info,s,true);
    if(!exists){id('board').innerHTML='<div class="empty"><h3>Нет сохранённых серий выбранного каталога</h3><p>Загрузите доступный снимок MOEX или импортируйте свой CSV. История — только ранее сохранённые или импортированные снимки; активные/истекшие определены по календарной дате экспирации, не статусу биржи. Поля STRIKE, OPTIONTYPE, LASTTRADEDATE; для истории SNAPSHOT_AT МСК, FUTURES_PRICE, SERIES_TYPE, UNDERLYINGASSET, SECID. Локальный предел: '+archiveLimits.count+' снимков и 48 МиБ IndexedDB, без автоматического удаления. Старые снимки этого адреса видны, но переносятся только по кнопке.</p></div>';return;}
    const r=boardRows(s,info.key)||[],p=snapSpot(s),sum=boardSummary(r,p.f,s.at,info.date),hist=pcrHistory(info,s),stats=historyStats(hist),sumLatest=boardSummary(boardRows(latest,info.key)||[],snapSpot(latest).f,latest.at,info.date);
    id('board').innerHTML='<p><b>'+es(seriesLabel(info))+'</b> · диапазон '+es(info.snapshots[0].at)+' → '+es(latest.at)+' МСК</p>'+modalNav(info,s,'main-opt')+'<div class="band"><span>Выбранный ОИ <b>'+es(s.at)+' МСК</b></span><span>Последний сохранённый <b>'+es(latest.at)+' МСК</b> · Call '+fmtShort(sumLatest.call)+' / Put '+fmtShort(sumLatest.put)+'</span><span>'+es(spotText(p))+'</span></div><div class="band"><span>PCR ОИ <b>'+fmtShort(sum.pcrOI)+'</b> '+spark(hist,'#54c9ff','PCR ОИ в течение даты',135,30)+' Начало → конец '+fmtShort(stats.start)+' → '+fmtShort(stats.end)+'; min/max '+fmtShort(stats.min)+' / '+fmtShort(stats.max)+'</span><span>PCR объём <b>'+fmtShort(sum.pcrVolume)+'</b></span><span>Max Pain <b>'+fmtShort(sum.pain)+'</b></span><span>ATM <b>'+fmtShort(sum.atm)+'</b></span><span>Σ ОИ Call <b>'+fmtShort(sum.call)+'</b> / Put <b>'+fmtShort(sum.put)+'</b></span><span>До эксп. <b>'+fmtShort(sum.days)+'</b> дн.</span></div>'+boardTable(info,s)+'<p class="small">Δ к предыдущему сохранённому снимку именно этой серии; если отсутствует ОИ или изменились SECID стороны, Δ неизвестна. История и дневной PCR показаны до выбранного снимка, без заполнения пропусков. Подтверждённая цена для ATM — не позднее 5 мин. от снимка; время экспирации 18:45 МСК — расчётное соглашение. Никаких реальных рыночных данных в комплекте публичной версии.</p>';
    id('opt-page-prev').onclick=()=>{boardContext.page--;optionView();};id('opt-page-next').onclick=()=>{boardContext.page++;optionView();};
    bindModalNav(info,s,next=>{if(next){boardContext.at=next.at;optionView();}},'main-opt');
    id('opt-visual').onclick=()=>profileDialog(info,s);id('opt-delta').onclick=()=>deltaDialog(info,s);id('opt-iv').onclick=()=>ivDialog(info,s);
    id('optCSV').onclick=()=>downloadCSV([['SECID','LASTTRADEDATE','STRIKE','OPTIONTYPE','OPENPOSITION','OPENPOSITIONCHANGE','VOLATILITY','THEORPRICE','LAST','BID','OFFER','VOLTODAY','SERIES_TYPE','SERIES_CODE','SNAPSHOT_AT','FUTURES_PRICE','UNDERLYINGASSET'],...r.map(v=>[String(v.id).replace(/[;\n\r]/g,' ').replace(/^[=+@-]/,"'$&"),v.date,v.k,v.call?'C':'P',v.oi,v.delta,v.iv,v.theory,v.last,v.bid,v.ask,v.volume,cadence(v),v.seriesCode||'',s.at,p.exact?p.f:'',contract])],contract+'-options');
  };
  const setsCount=r=>series(r).length;
  allTools=function(){oldAll();const b=id('act10');if(b)b.onclick=panel;};
  const launcher=id('optionsBtn');if(launcher){launcher.textContent='Опц. уровни';launcher.title='Опционные уровни, GEX и хедж';launcher.onclick=panel;}
  (window.siUpgradeActions ||= {}).options=panel;
  document.addEventListener('click',e=>{if(e.target?.id==='clean'){const c=conf();c.oi=c.gex=c.buy=c.sell=false;save();}},true);
})();
