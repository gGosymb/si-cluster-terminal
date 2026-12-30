// Si Cluster v25 local transport. Node built-ins only. Serve on one literal loopback origin.
import http from 'node:http';
import { homedir } from 'node:os';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { createDiskRecorder } from './lib/disk-recorder.mjs';
import { createRecorderBridge } from './lib/recorder-bridge-v10.mjs';
import { createProfitArchive } from './lib/profitchart-local.mjs';
import { createM5Archive } from './lib/m5-archive-v22.mjs';
import { createFutoiCache } from './lib/futoi-cache-v11.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PORT = 8782;
export function localLaunchOptions(args=[]){
 if(!Array.isArray(args)||args.some(a=>typeof a!=='string')||args.some(a=>!['--open','--options-migration','--port=8781','--port=8782'].includes(a))||new Set(args).size!==args.length)throw Error('Unsupported local launch');
 const ports=args.filter(a=>a.startsWith('--port='));
 if(ports.length>1)throw Error('Unsupported local launch');
 const migrationOnly=args.includes('--options-migration');
 if(migrationOnly?ports[0]!=='--port=8781':ports.length&&ports[0]!=='--port=8782')throw Error('Unsupported local launch');
 return {port:migrationOnly?8781:PORT,migrationOnly,open:args.includes('--open')};
}
const HOST = '127.0.0.1';
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss://api.finam.ru; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const security = {'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':CSP,'X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin'};
const staticFiles = new Map([['/', ['terminal.html','text/html; charset=utf-8']],['/terminal.html', ['terminal.html','text/html; charset=utf-8']]]);
function addAsset(name, type) { staticFiles.set('/'+name, [join('public',name),type]); }
for (const name of 'calibration release-demo participant-markers-v21 app catalog footprint-pro market-workspaces orderbook source-finam-live source-finam source-futoi-layer source-hub source-iss-multi source-iss source-localcsv source-moex source-profitchart terminal tick-vault tradestats-check upgrade-cluster upgrade-fy upgrade-options upgrade-summary upgrade-tools disk-recorder cluster-lab finam-diagnostics history-quality v9-tools profitchart-local workspace-v10 compare-v10 dock-v10 visual-v10 indicators-v10 cluster-search-math-v11 futoi-context-v11 search-marks-v11 cluster-search-v11 gtc-math-v12 gtc-data-v12 gtc-futoi-archive-v13 gtc-flow-v13 gtc-position-v13 gtc-flow-data-v13 gtc-ui-v13 margin-risk-v14 margin-math-v14 margin-heatmap-v14 margin-unwind-v14 risk-overlay-v15 margin-ui-v14'.split(' ')) addAsset(name+'.js','text/javascript; charset=utf-8');
for (const name of 'footprint-pro market-workspaces orderbook source-finam-live source-futoi-layer source-iss-multi style tick-vault tradestats-check upgrade-tools disk-recorder cluster-lab finam-diagnostics history-quality v9-tools profitchart-local workspace-v10 compare-v10 dock-v10 visual-v10 indicators-v10 search-marks-v11 cluster-search-v11 margin-ui-v14'.split(' ')) addAsset(name+'.css','text/css; charset=utf-8');
addAsset('history-replay-v24.js','text/javascript; charset=utf-8');
addAsset('history-replay-ui-v24.js','text/javascript; charset=utf-8');
addAsset('history-replay-v24.css','text/css; charset=utf-8');
addAsset('catalog-coverage-v24.js','text/javascript; charset=utf-8');
addAsset('catalog-coverage-ui-v24.js','text/javascript; charset=utf-8');
addAsset('catalog-coverage-v24.css','text/css; charset=utf-8');
addAsset('otc-pane-v24.js','text/javascript; charset=utf-8');
addAsset('risk-plan-math.js','text/javascript; charset=utf-8');
addAsset('risk-plan-ui.js','text/javascript; charset=utf-8');
addAsset('cluster-parity-v24.js','text/javascript; charset=utf-8');
addAsset('cluster-parity-v24.css','text/css; charset=utf-8');
addAsset('fy-dual-v23.js','text/javascript; charset=utf-8');
addAsset('fy-dual-ui-v23.js','text/javascript; charset=utf-8');
addAsset('m5-archive-ui-v22.js','text/javascript; charset=utf-8');
addAsset('m5-compare-v22.js','text/javascript; charset=utf-8');
addAsset('m5-compare-ui-v22.js','text/javascript; charset=utf-8');
addAsset('m5-compare-v22.css','text/css; charset=utf-8');
addAsset('favicon.svg','image/svg+xml');
addAsset('data/v13-futoi-research.bin','application/octet-stream');
addAsset('data/v14-margin-SiH7.bin','application/octet-stream');
for (const month of 'HMUZ') for (let year=0;year<=(month==='H'?7:6);year++) { addAsset('data/Si'+month+year+'.bin','application/octet-stream'); addAsset('data/v13-flow-Si'+month+year+'.bin','application/octet-stream'); }
// A name, handler symbol and decoded request byte limit for each and only each local API.
const apis = [
  ['/api/market','market','market',8192], ['/api/iss','iss-backfill','issBackfill',16384],
  ['/api/iss-multi','iss-multi','issMulti',16384], ['/api/orderbook','orderbook','orderbook',12000],
  ['/api/margin-risk','margin-risk-v14','marginRisk',8192],
  ['/api/tradestats-check','tradestats-check','tradeStatsCheck',12288], ['/api/finam','finam','finam',24576]
];
function error(res,status,message,close=false) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status,{...security, 'Content-Type':'application/json; charset=utf-8', ...(close?{'Connection':'close'}:{})});
  res.end(JSON.stringify({error:message}));
}
function getBody(req,maxBytes) {
  return new Promise((ok,fail)=>{
    const pieces=[]; let total=0;
    function finish(reason) {
      clearTimeout(timer); req.off('data',data).off('end',end).off('aborted',abort).off('error',abort);
      if(reason) { req.pause(); fail(reason); } else ok(Buffer.concat(pieces,total));
    }
    function data(chunk) { total+=chunk.length; if(total>maxBytes) finish(413); else pieces.push(chunk); }
    function end() { finish(0); } function abort() { finish(400); }
    const timer=setTimeout(()=>finish(408),10000); timer.unref();
    req.on('error',abort).on('aborted',abort).on('end',end).on('data',data);
  });
}
function single(req,field) { const values=req.headersDistinct[field]; return values?.length===1?values[0]:values===undefined?undefined:null; }
// Outbound URLs originate in the unchanged v8 adapters, never in the request URL.
// This extra gate also keeps a future adapter change from accidentally broadening the local API.
function permittedUpstream(raw,method) {
  const u=new URL(raw);
  if(u.username||u.password||u.hash) return false;
  if(u.origin==='https://api.finam.ru') return (method==='POST' && /^\/v1\/sessions(?:\/details)?$/.test(u.pathname)) || (method==='GET' && /^\/v1\/instruments\/(?:SiH7|CRH7|USDRUBF|CNYRUBF)%40RTSX\/(?:quotes|trades)\/latest$/.test(u.pathname));
  if(method!=='GET') return false;
  const symbol='(?:(?:Si|CR|RI)[FGHJKMNQUVXZ][0-9]|USDRUBF|CNYRUBF)';
  const marginRiskPath=/^\/iss\/engines\/futures\/markets\/forts\/boards\/RFUD\/securities\/(?:SiH7|CRH7|CNYRUBF|USDRUBF)\.json$/.test(u.pathname);
  if(marginRiskPath && ['https://iss.moex.com','https://apim.moex.com'].includes(u.origin)) return true;
  if(u.origin==='https://iss.moex.com') return new RegExp('^/iss/engines/futures/markets/forts/securities/'+symbol+'/trades\\.json$').test(u.pathname);
  if(u.origin!=='https://apim.moex.com') return false;
  return [
    '^/iss/engines/futures/markets/forts/boards/RFUD/securities/'+symbol+'/(?:trades|orderbook)\\.json$',
    '^/iss/engines/futures/markets/forts/trades\\.json$',
    '^/iss/engines/futures/markets/(?:forts|options)/securities(?:/(?:USDRUBF|CNYRUBF))?\\.json$',
    '^/iss/analyticalproducts/futoi/securities/(?:Si|RI|CR|USDRUBF|CNYRUBF)\\.json$',
    '^/iss/datashop/algopack/fo/(?:tradestats|orderstats|obstats)/'+symbol+'\\.json$'
  ].some(rule=>new RegExp(rule).test(u.pathname));
}
export async function createTerminalServer({root=HERE, upstreamFetch=globalThis.fetch, recorderDirectory, recorderFetch=globalThis.fetch,migrationOnly=false,futoiCacheRoot=join(process.env.LOCALAPPDATA || root,'SiCluster','FutoiV11'),profitRoot=join(process.env.APPDATA||root,'ProfitChartData','TickData')}={}) {
  const routes=new Map(await Promise.all(apis.map(async ([path,module,symbol,limit])=>[path,{handle:(await import(pathToFileURL(join(root,'lib',module+'.mjs')).href))[symbol],limit}])));
  const recorder = !migrationOnly&&recorderDirectory ? createDiskRecorder({
    directory: recorderDirectory,
    upstreamFetch: (raw, options = {}) => {
      const url = new URL(raw);
      if (url.origin !== 'https://apim.moex.com' || url.pathname !== '/iss/engines/futures/markets/forts/trades.json' || !permittedUpstream(url, options.method || 'GET')) throw Error('Unsupported recorder upstream path');
      return upstreamFetch(url, {...options,redirect:'error',cache:'no-store',credentials:'omit'});
    }
  }) : createRecorderBridge(recorderFetch);
  routes.set('/api/recorder',{handle: (request)=>recorder.handle(request),limit:16384,timeout:120000});
  const m5Archive=createM5Archive({root:recorderDirectory||join(process.env.LOCALAPPDATA||process.env.XDG_DATA_HOME||join(homedir(),'.local','share'),'SiClusterPublic','Recorder')});
  routes.set('/api/m5-archive',{handle:request=>m5Archive.handle(request),limit:1024,timeout:22000});
  const futoiCache=createFutoiCache({root:futoiCacheRoot});
  routes.set('/api/futoi-cache',{handle:request=>futoiCache.handle(request),limit:2048});
  const profitArchive=createProfitArchive({root:profitRoot});
  routes.set('/api/profitchart-local',{handle:(request)=>profitArchive.handle(request),limit:8192});
  // Same-origin archive transfer is deliberately static-only: even a stale
  // v24 tab with its old token cannot call a market/recorder API here.
  if(migrationOnly)routes.clear();
  const staticSecurity=migrationOnly?{...security,'Content-Security-Policy':CSP.replace("connect-src 'self' wss://api.finam.ru","connect-src 'self'")}:security;
  let busy=0;
  const server=http.createServer({maxHeaderSize:16384,headersTimeout:12000,requestTimeout:12000,keepAliveTimeout:5000}, async (req,res)=>{
    const address=server.address();
    const authority=HOST+':'+address?.port, origin='http://'+authority;
    const remote=req.socket.remoteAddress, host=single(req,'host'), suppliedOrigin=single(req,'origin'), site=single(req,'sec-fetch-site');
    if(remote!==HOST || address?.address!==HOST || host!==authority) return error(res,403,'Нужен адрес локального терминала.',true);
    // Opening the shell from a chat link is safe: only a top-level exact document GET, never a cross-site POST, asset or iframe.
    const navigation=req.method==='GET' && ['/', '/terminal.html'].includes(req.url) && suppliedOrigin===undefined && single(req,'sec-fetch-mode')==='navigate' && single(req,'sec-fetch-dest')==='document';
    if((suppliedOrigin!==undefined&&suppliedOrigin!==origin)||(site!==undefined&&!['none','same-origin'].includes(site)&&!navigation)) return error(res,403,'Откройте запрос из локального терминала.',true);
    const path=req.url; // Exact request target: no decoding, normalization, query, absolute URL or directory listing.
    const route=routes.get(path), file=staticFiles.get(path);
    if(!route && !file) return error(res,404,'Адрес не найден.',true);
    if(file) {
      if(!['GET','HEAD'].includes(req.method)) return error(res,405,'Метод не поддерживается.',true);
      try {
        let body=await readFile(join(root,file[0]));
        if(migrationOnly&&file[0]==='terminal.html')body=Buffer.from(body.toString('utf8').replace('<body>','<body><div role="status" style="background:#513b20;color:#fff4d0;padding:5px 10px;text-align:center">Перенос архива опционов · Все биржевые API отключены. Откройте Si Option, экспортируйте JSON и остановите этот сервер.</div>'));
        res.writeHead(200,{...staticSecurity,'Content-Type':file[1],'Content-Length':body.length});
        return res.end(req.method==='HEAD'?undefined:body);
      } catch { return error(res,404,'Файл терминала недоступен.'); }
    }
    if(req.method!=='POST') return error(res,405,'Требуется POST из локального терминала.',true);
    if(suppliedOrigin!==origin || (site!==undefined&&site!=='same-origin')) return error(res,403,'Нужен запрос со страницы локального терминала.',true);
    if(!/^application\/json(?:\s*;|$)/i.test(single(req,'content-type')||'') || single(req,'content-encoding')!==undefined) return error(res,415,'Принимается только несжатый JSON.',true);
    if(Number(single(req,'content-length'))>route.limit) return error(res,413,'Слишком большой запрос.',true);
    if(busy>=16) return error(res,429,'Слишком много одновременных запросов.',true);
    busy++;
    const ctl=new AbortController(); const disconnected=()=>ctl.abort(); res.once('close',disconnected);
    try {
      let body; try { body=await getBody(req,route.limit); } catch(n) { return error(res,n,n===413?'Слишком большой запрос.':n===408?'Время приёма запроса истекло.':'Неверный запрос.',true); }
      if(res.destroyed) return;
      if(route.timeout)req.socket.setTimeout(route.timeout+10000);
      const signal=AbortSignal.any([ctl.signal,AbortSignal.timeout(route.timeout||26000)]);
      // Construct a fresh request after verification. Never forward cookies, inbound
      // Authorization, identity, proxy, Origin, Host or other browser-supplied headers.
      const request=new Request(origin+path,{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json','content-length':String(body.length),'oai-authenticated-user-id':'local-loopback'},body,signal});
      const send=(url,options={})=>{
        if(!permittedUpstream(url, options.method||'GET')) throw Error('Unsupported read-only path');
        return upstreamFetch(url,{...options,signal:options.signal?AbortSignal.any([signal,options.signal]):signal,redirect:'error',cache:'no-store',credentials:'omit'});
      };
      const reply=await route.handle(request,send);
      const data=Buffer.from(await reply.arrayBuffer());
      if(!res.destroyed){res.writeHead(reply.status,{...security,'Content-Type':'application/json; charset=utf-8','Content-Length':data.length});res.end(data);}
    } catch { error(res,502,'Проверяемый ответ источника не получен.'); }
    finally { res.off('close',disconnected); if(route.timeout&&!req.socket.destroyed)req.socket.setTimeout(40000); busy--; }
  });
  server.once('close',()=>{Promise.resolve(recorder.close()).catch(()=>{});});
  server.maxConnections=64; server.maxRequestsPerSocket=256;
  server.setTimeout(40000, socket=>socket.destroy());
  return server;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if(Number(process.versions.node.split('.')[0])<22 || process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0') {
    console.error('Нужны Node.js 22 или новее и включённая проверка сертификатов TLS.'); process.exitCode=1;
  } else {
    try {
      const launch=localLaunchOptions(process.argv.slice(2)),port=launch.port;
      const dataHome=join(process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(),'.local','share'),'SiClusterPublic');
      const server=await createTerminalServer({recorderDirectory:join(dataHome,'Recorder'),futoiCacheRoot:join(dataHome,'Futoi'),migrationOnly:launch.migrationOnly});
      server.once('error',e=>{ console.error(e.code==='EADDRINUSE'?'Выбранный порт занят. Не вводите ключ в неизвестную страницу; остановите другой процесс и повторите запуск.':'Не удалось запустить локальный терминал.');process.exitCode=1; });
      server.listen(port,HOST,()=>{
        const url='http://'+HOST+':'+port+'/';
        console.log('Si Cluster v25: '+url+(launch.migrationOnly?'\nРежим переноса опционного архива. Все биржевые API отключены.':'')+'\nДля остановки нажмите Ctrl+C.');
        if(launch.open && process.platform==='win32' && process.env.SystemRoot) {
          const browser=spawn(join(process.env.SystemRoot,'explorer.exe'),[url],{detached:true,stdio:'ignore',windowsHide:true});
          browser.on('error',()=>console.error('Откройте указанный адрес в браузере вручную.')); browser.unref();
        }
      });
    } catch(e) { console.error(e?.message==='Unsupported local launch'?'Обычный запуск: порт 8782. Перенос: только --options-migration --port=8781 после ручной остановки v24.':'Файлы терминала не найдены или не читаются. Полностью распакуйте архив.');process.exitCode=1; }
  }
}
