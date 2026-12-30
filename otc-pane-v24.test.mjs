/* Synthetic-only math and a real isolated UI fixture using the terminal entry point. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {dirname,basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),run=promisify(execFile),H=createRequire(import.meta.url)('./public/otc-pane-v24.js');
const t=d=>'2000-01-03 '+d,b=(d)=>({t:t(d)}),csv=['date;time;volume','2000-01-03;10:05;0','2000-01-03;10:10;12','2000-01-03;10:15;7','2000-01-03;10:25;4'].join('\n'),rows=H.parseCSV(csv);
test('strict CSV preserves explicit zero, validates M5, rejects duplicate or malformed rows atomically',()=>{
 assert.deepEqual(rows[0],['2000-01-03','10:05',0]);
 assert.deepEqual(H.parseCSV('\uFEFFДата;Время;Объём\r\n2000-01-03;24:00;1'),[['2000-01-03','24:00',1]]);
 for(const bad of ['2000-02-31;10:05;1','2000-01-03;10:04;1','2000-01-03;24:05;1','2000-01-03;10:05;1.5','2000-01-03;10:05;-1','2000-01-03;10:05;9007199254740992','2000-01-03;10:05;0\n2000-01-03;10:05;1','2000-01-03;10:05;0\njunk'])assert.throws(()=>H.parseCSV(bad),undefined,bad);
});
test('M5 missing does not equal an explicitly imported zero; no price or volume inference',()=>{
 const m=H.frame(H.indexRows(rows,5),[b('10:05'),b('10:10'),b('10:20'),b('10:25')],5,0,4,4);
 assert.equal(m.points[0].value,0);assert.equal(m.points[0].complete,true);assert.equal(m.points[2].value,null);
 assert.equal(m.known,3);assert.equal(m.partial,0);
});
test('larger TF aggregates only actual observed M5 rows through the price bar closure; fragments are marked',()=>{
 const index=H.indexRows(rows,15),a=H.frame(index,[b('10:10'),b('10:20')],15,0,2,2);
 assert.equal(a.points[0].value,12);assert.equal(a.points[0].expected,3);assert.equal(a.points[0].count,2);assert.equal(a.points[0].fragment,true);
 assert.equal(a.points[1].value,null); // 10:25 is beyond this observed closure.
 const c=H.frame(index,[b('10:15'),b('10:30')],15,0,2,2);
 assert.equal(c.points[0].value,19);assert.equal(c.points[0].complete,true);
 assert.equal(c.points[1].value,4);assert.equal(c.points[1].fragment,true);
});
test('replay cap and viewport offset keep future bins and nonvisible data out',()=>{
 const xs=[b('10:05'),b('10:10'),b('10:15'),b('10:20'),b('10:25')],m=H.frame(H.indexRows(rows,5),xs,5,1,4,3);
 assert.deepEqual(m.points.map(p=>p.i),[1,2]);assert.equal(m.slots,4);assert.equal(m.points[1].value,7);
 const empty=H.frame(H.indexRows(rows,5),xs,5,3,2,2);assert.equal(empty.points.length,0);
});
test('duplicate direct inputs and integer overflow never become totals',()=>{
 const dup=[...rows,rows[0]],v=H.frame(H.indexRows(dup,5),[b('10:05')],5,0,1,1);assert.equal(v.points[0].value,null);
 const big=[['2000-01-03','10:05',Number.MAX_SAFE_INTEGER],['2000-01-03','10:10',1]];
 assert.equal(H.frame(H.indexRows(big,15),[b('10:15')],15,0,1,1).points[0].value,null);
});
async function checks(){
 const E=s=>document.getElementById(s),ok=(x,m)=>{if(!x)throw Error(m);};
 const tick=()=>new Promise(r=>setTimeout(r,25));
 const wait=async(f)=>{for(let i=0;i<60;i++){if(f())return;await tick();}throw Error('UI did not reach expected state');};
 try{
  await wait(()=>window.siOtcPaneV24&&bars.length>2);
  const a=window.siOtcPaneV24,p=E('si-otc-block-v24'),head=E('si-otc-toggle-v24'),split=E('si-otc-split-v24'),body=E('si-otc-body-v24'),prior=mode;
  ok(p.previousElementSibling===E('chart').closest('main'),'panel is separate sibling of original chart');
  ok(a.state().loaded===0&&E('si-otc-status-v24').textContent.includes('неизвестны'),'missing explicit OTC, not zero');
  a.close();ok(body.hidden&&head.getAttribute('aria-expanded')==='false','collapse control');
  tabMode(6);ok(mode===prior&&!body.hidden&&a.state().open,'legacy OTC selector preserves original lower metric');
  const h=Number(split.getAttribute('aria-valuenow'));split.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));
  ok(Number(split.getAttribute('aria-valuenow'))>=h&&a.state().height>=h,'accessible vertical splitter');
  const visible=bars.slice(first,Math.min(first+span,limit));ok(visible.length>1&&tf===5,'synthetic M5 fixture');
  function csvInput(content){E('si-otc-import-v24').click();const field=E('otcCsv'),dt=new DataTransfer();
   dt.items.add(new File([content],'synthetic.csv',{type:'text/csv'}));field.files=dt.files;field.dispatchEvent(new Event('change'));return field;}
  const line=(r,n)=>r.t.slice(0,10)+';'+r.t.slice(11)+';'+n;
  csvInput(line(visible[0],0)+'\n'+line(visible[1],5));
  await wait(()=>a.state().loaded===2&&a.state().known===2);
  ok(mode===prior&&a.state().owner===contract,'import has exact scope and does not change metric');
  ok(E('si-otc-status-v24').textContent.includes('собственный CSV'),'visible provenance');E('replay').hidden=false;a.refresh();ok(E('si-otc-status-v24').textContent.includes('время публикации неизвестно'),'replay publication disclosure');E('replay').hidden=true;a.refresh();
  csvInput(line(visible[0],0)+'\n'+line(visible[0],3));
  await wait(()=>E('error')?.textContent.includes('повтор'));
  ok(a.state().loaded===2,'invalid replacement leaves valid data intact');
  D.close();E('si-otc-clear-v24').click();ok(a.state().loaded===0&&a.state().known===0,'clear memory only');
  a.close();a.open();ok(a.state().open&&!body.hidden,'open again');
  E('verdict').textContent='UI-PASS';
 }catch(e){E('verdict').textContent='FAIL: '+(e.stack||e.message);}
}
test('real isolated browser UI using production terminal entry and synthetic release demo',{timeout:65000},async()=>{
 const base=await realpath(tmpdir()),temp=await mkdtemp(join(base,'si-otc-v24-ui-'));let server;
 try{
  const source=await readFile(join(here,'terminal.html'),'utf8');
  const extra=source.includes('src="otc-pane-v24.js"')?'':'<script src="otc-pane-v24.js"></script>';
  // Private/local launch intentionally has no public demo bootstrap; inject the
  // same kind of isolated synthetic fixture for this test only.
  const fixture=source.includes('src="release-demo.js"')?'':'<script>window.siLocalFeed.apply({ticker:"SiH7",label:"ДЕМО · OTC test",warning:"Синтетические записи",records:Array.from({length:24},(_,i)=>({source:"DEMO",secid:"SiH7",tradedate:"2000-01-03",tradetime:"10:"+String(i).padStart(2,"0")+":00",price:100+i%3,quantity:1,buysell:"B",openposition:100+i,oi_delta:null}))});</script>';
  const terminal=source.replace('</body>',extra+fixture+'<output id="verdict" hidden></output><script>('+String(checks)+')();</script></body>');
  server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(path==='/'){res.setHeader('content-type','text/html;charset=utf-8');res.end(terminal);return;}
    if(!/^\/[a-zA-Z0-9._-]+\.(?:js|css|svg)$/.test(path)){res.writeHead(404);res.end();return;}
    try {const data=await readFile(join(here,'public',path.slice(1)));res.setHeader('content-type',path.endsWith('.js')?'application/javascript;charset=utf-8':path.endsWith('.css')?'text/css;charset=utf-8':'image/svg+xml');res.end(data);}
    catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const edge=process.env.SI_BROWSER||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft','Edge','Application','msedge.exe');
  const {stdout}=await run(edge,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-default-browser-check','--no-first-run','--window-size=1280,800','--virtual-time-budget=7000','--user-data-dir='+join(temp,'profile'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:48000,maxBuffer:1600000});
  const result=stdout.match(/<output id="verdict"[^>]*>([^<]+)<\/output>/)?.[1];assert.equal(result,'UI-PASS',result||'UI fixture did not run assertions');
 }finally{
  if(server)await new Promise(r=>server.close(r));
  const resolved=await realpath(temp);
  if(dirname(resolved)===base&&basename(resolved).startsWith('si-otc-v24-ui-'))await rm(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
});
