/* Public RFUD reference lookup and a private, preverified SiH7 archival sidecar.
   No storage, no fallback across providers, no automated requests to MOEX. */
(()=>{'use strict';
 const targets=['SiH7','CRH7','USDRUBF','CNYRUBF'];
 const pos=x=>Number.isFinite(x)&&x>0&&x<=Number.MAX_SAFE_INTEGER;
 const sourceName={public:'MOEX ISS · публичный снимок',promo:'MOEX ISS · AlgoPack'};
 const msg={parameters:'Контракт или режим не поддерживается.',origin:'Откройте локальный терминал.',size:'Слишком большой запрос.',missing:'Биржа не вернула параметры выбранного контракта RFUD.',identity:'В ответе другой контракт или режим RFUD.',conflict:'Противоречащие друг другу строки. Снимок не используется.',protocol:'Поля, единицы или срок снимка не подтверждены.',stale:'Дата расчёта ГО не сегодняшняя по МСК. Уровни не построены.',future:'Время расчёта ГО в будущем. Проверьте часы.',expired:'Последний торговый день контракта прошёл.',unauthorized:'У источника нет подтверждённого доступа к параметрам.',limit:'Мосбиржа ограничила частоту запросов.',upstream:'Шлюз Мосбиржи не вернул параметры.',tls:'Защищённое соединение с Мосбиржей не подтверждено.',timeout:'Истекло время ожидания Мосбиржи.',network:'Нет подтверждённого ответа Мосбиржи.',key:'Для Promo сначала подключите AlgoPack через кнопку терминала. Ключ в чат не нужен.'};
 const reject=(code,more='')=>{throw Object.assign(new Error((msg[code]||msg.network)+more),{code});};
 function hasPromo(){return typeof online==='boolean'&&online&&typeof token==='string'&&token.length>0;}
 const instant=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+03:00)$/.test(x)&&Number.isSafeInteger(Date.parse(x));
 function verify(d,ticker,access){
   if(!d||d.ticker!==ticker||d.board!=='RFUD'||d.sourceKind!=='official'||d.access!==access||d.source!==sourceName[access]||d.currency!=='RUB'||d.linearRuble!==true||d.zeroOffset!==true||![d.tickSize,d.tickValue,d.baseMargin,d.lotVolume].every(pos)||!Number.isSafeInteger(d.lotVolume)||![d.imTime,d.observedAt,d.asOf,d.validFrom,d.validTo].every(instant)||d.observedAt!==d.asOf||d.asOf!==d.validFrom||Date.parse(d.imTime)>Date.parse(d.asOf)||!(Date.parse(d.validTo)>Date.parse(d.asOf))||Date.parse(d.validTo)-Date.parse(d.asOf)>60000)reject('protocol');
   if(Date.now()>=Date.parse(d.validTo))reject('stale');
   if([d.longMargin,d.shortMargin].some(n=>n!==null&&!pos(n))||(d.longMargin===null)!==(d.shortMargin===null)||d.longMargin!==null&&(d.sideStatus!=='verified'||typeof d.riskCategory!=='string'))reject('protocol');
   return Object.freeze(d);
 }
 async function get(ticker,opts={}){
   if(!targets.includes(ticker)||!opts||!['public','promo'].includes(opts.access??'public'))reject('parameters');
   const access=opts.access??'public',body=access==='public'?{ticker}:{ticker,access};
   if(access==='promo'){if(!hasPromo())reject('key');body.key=token;}
   let r;try{r=await fetch('/api/margin-risk',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},referrerPolicy:'same-origin',signal:opts.signal,body:JSON.stringify(body)});}catch{reject('network');}
   let d;try{d=await r.json();}catch{reject('protocol');}
   if(!r.ok){const c=Object.hasOwn(msg,d?.code)?d.code:'network',s=d?.upstreamStatus;let text=Number.isInteger(s)&&s>=400&&s<=599?' HTTP '+s+'.':'';if(c==='stale'&&instant(d.imTime))text+=' Данные на '+d.imTime+'.';reject(c,text);}
   return verify(d,ticker,access);
 }
 const schemaURL='https://github.com/moexalgo/moexalgo.github.io/blob/main/docs/description/supercandles.md#tradestats-1',specURL='https://www.moex.com/a3873',minute=60000,dayMs=86400000,offset=10800000;
 const dateKey=ms=>new Date(ms+offset).toISOString().slice(0,10);
 function epoch(x){
   if(Number.isSafeInteger(x)&&Math.abs(x)<8.64e15-dayMs)return x;
   if(typeof x!=='string')return null;
   const m=/^(\d{4}-\d\d-\d\d)[ T]((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.exec(x);if(!m)return null;
   const z=m[5]||'+03:00';if(z!=='Z'&&(+z.slice(1,3)>14||+z.slice(4)>59||+z.slice(1,3)===14&&+z.slice(4)!==0))return null;
   const day=Date.parse(m[1]+'T00:00:00Z');if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==m[1])return null;
   const ms=Date.parse(m[1]+'T'+m[2]+':'+(m[3]||'00')+(m[4]||'')+z);return Number.isSafeInteger(ms)?ms:null;
 }
 let pending=null,pack=null;
 async function prepareArchive(ticker,manifest=null){
   if(ticker!=='SiH7')return false;if(pack)return true;if(pending)return pending;
   if(!manifest||!/^[a-f0-9]{64}$/.test(manifest.sha256)||!Number.isSafeInteger(manifest.bytes)||manifest.bytes<1||manifest.bytes>1_000_000||!Number.isSafeInteger(manifest.rows)||manifest.rows<1||manifest.rows>20_000)return false;
   pending=(async()=>{
     try{
       const r=await fetch('/data/v14-margin-SiH7.bin',{mode:'same-origin',credentials:'omit',cache:'default',redirect:'error'});
       if(!r.ok||!r.body)return false;
       // Fixed shipped file only; limit length before inflating and verify its byte-for-byte archived build.
       const b=await r.arrayBuffer();if(b.byteLength!==manifest.bytes)return false;
       if(!globalThis.crypto?.subtle)return false;
       const h=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',b));if(Array.from(h,v=>v.toString(16).padStart(2,'0')).join('')!==manifest.sha256)return false;
       const d=await new Response(new Response(b).body.pipeThrough(new DecompressionStream('gzip'))).json();
       if(d?.schema!=='v14-SiH7-tradestats-im.1'||d.ticker!==ticker||d.source!=='MOEX FO TradeStats.im'||d.currency!=='RUB'||!Array.isArray(d.rows)||d.rows.length!==manifest.rows)return false;
       let prevPub=-Infinity,prevClose=-Infinity;const p=[];
       for(const a of d.rows){
         if(!Array.isArray(a)||a.length!==3||!/^\d{4}-\d\d-\d\d \d\d:[0-5][05]$/.test(a[0])||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(a[1]))return false;
         const close=epoch(a[0]),pub=epoch(a[1]);
         if(close===null||pub===null||!(a[2]===null||pos(a[2]))||close<=prevClose||pub<close||pub<=prevPub||dateKey(close)!==dateKey(pub))return false;
         prevPub=pub;prevClose=close;p.push({close,pub,im:a[2]});
       }
       pack=p;return true;
     }catch{return false;}finally{pending=null;}
   })();return pending;
 }
 function archiveAt(ticker,anchorTime){
   const at=epoch(anchorTime);if(ticker!=='SiH7'||at===null||!pack)return null;
   let lo=0,hi=pack.length;while(lo<hi){const mid=(lo+hi)>>1;if(pack[mid].pub<=at)lo=mid+1;else hi=mid;}
   const x=pack[lo-1];if(!x||x.im===null||dateKey(x.close)!==dateKey(at))return null;
   const nextDay=(Math.floor((x.close+offset)/dayMs)+1)*dayMs-offset;
   // Retrospective truncation at the NEXT published observation, not at a not-yet-released M5 close.
   // Ten minutes from bar close is a conservative max; never imply an official effective-to date.
   const end=Math.min(x.close+10*minute,nextDay,pack[lo]?.pub??Infinity);if(at>=end)return null;
   const iso=ms=>new Date(ms).toISOString(),stamp=iso(x.pub);
   return Object.freeze({ticker,board:'RFUD',sourceKind:'archive',source:'Архив MOEX FO TradeStats.im · SiH7',sourceURL:schemaURL,schemaURL,contractSpecURL:specURL,
     currency:'RUB',linearRuble:true,zeroOffset:true,quoteBasis:'per-lot',tickSize:1,tickValue:1,lotVolume:1000,baseMargin:x.im,longMargin:null,shortMargin:null,riskCategory:null,sideStatus:'not-supplied',lowerLimit:null,upperLimit:null,
     marginField:'TradeStats.im',sideFields:null,imTime:null,barClose:iso(x.close),publishedAt:stamp,asOf:stamp,observedAt:null,validFrom:stamp,validTo:iso(end),validity:'archived-observation-window',
     limitation:'Архивное базовое ГО одного контракта. SYSTIME биржи, не время получения брокером. Без разбивки направлений; окно сопоставления до 10 минут, не срок действия ГО.'});
 }
 globalThis.siMarginRiskV14=Object.freeze({get,hasPromo,prepareArchive,archiveAt});
})();
