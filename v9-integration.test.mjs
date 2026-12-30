import test from 'node:test';
import assert from 'node:assert/strict';
await import('./public/market-workspaces.js');
await import('./public/source-hub.js');
const {describe,preferredDisk,isDiskLabel}=globalThis.siWorkspaceMath;
const diskLabel='Диск · MOEX ISS Promo · 2026-12-29';
const session={sessionId:'2026-12-29',byTicker:{SiH7:3000,CRH7:1000,CNYRUBF:400,USDRUBF:100}};
test('four pinned instruments report separate disk archive and prefer existing chart session without mixing',()=>{
 const ctx={current:{ticker:'SiH7',label:diskLabel,count:200},chart:{ticker:'SiH7',count:20},
 recorder:{sessions:[{sessionId:'2026-12-30',byTicker:{CRH7:9999}},session]}};
 assert.equal(isDiskLabel(diskLabel),true);assert.equal(preferredDisk('CRH7',ctx),session);
 assert.equal(describe('CRH7',ctx).kind,'disk');
 assert.match(describe('CRH7',ctx).badge,/Диск/);
 assert.equal(describe('SiH7',ctx).badge,'Диск · ISS');
 assert.equal(preferredDisk('not-a-contract',ctx),null);
 const original={current:{ticker:'SiH7',label:'Архив Si',kind:'archive',count:120},
   chart:{ticker:'SiH7',count:120},archive:[['SiH7','2026-12-17','2026-12-28',120]],recorder:{sessions:[session]}};
 assert.equal(describe('SiH7',original).kind,'archive');
 assert.equal(describe('CNYRUBF',original).kind,'disk');
});
test('explicit gap flag must not be overwritten by strict adjacent-RECNO derivation',()=>{
 const common={source:'MOEX ISS',secid:'SiH7',board:'RFUD',trade_session_date:'2026-12-29',tradedate:'2026-12-29',tradetime:'07:00:00',offmarketdeal:0};
 const source=[{...common,recno:'100',openposition:100},{...common,recno:'101',openposition:102,gap_before:true},{...common,recno:'102',openposition:105}];
 const out=globalThis.siFeedMath.deriveISSDelta(source,'SiH7');assert.deepEqual(out.map(r=>r.oi_delta),[null,null,3]);
});
