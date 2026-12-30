/* Test only exact native parser extension; independent live layer remains four tickers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const box=vm.createContext({});vm.runInContext(readFileSync(new URL('./public/source-futoi-layer.js',import.meta.url),'utf8'),box);
const M=box.siFutoiMath,day='2000-01-04',now=Date.parse(day+'T20:00:00+03:00');
function packet(ticker='RI',time='10:05:00',patch={}){
 return ['FIZ','YUR'].map((clgroup,i)=>({ticker,clgroup,tradedate:day,tradetime:time,systime:day+' 10:05:12',sess_id:5,seqnum:10,pos_long:i?90:10,pos_short:-(i?92:8),pos_long_num:5,pos_short_num:5,trade_session_date:day,...patch}));
}
test('exact RI native parser allowed, independent layer context stays four-code bound',()=>{
 const ok=M.snapshotMap(packet(),'RIH7',day,day,now);assert.equal(ok.packets.size,1);assert.equal(ok.packets.values().next().value.family,'RI');
 assert.equal(M.family('RIH7'),null);assert.equal(M.context({kind:'local',ticker:'RIH7',from:day,to:day},now),null);
 assert.throws(()=>M.snapshotMap(packet('Si'),'RIH7',day,day,now),/identity/);
 assert.equal(M.snapshotMap(packet('RI','10:05:03'),'RIH7',day,day,now).packets.size,0);
 const mismatch=packet();mismatch[1].sess_id=6;assert.equal(M.snapshotMap(mismatch,'RIH7',day,day,now).packets.size,0);
 const mismatch2=packet();mismatch2[1].systime=day+' 10:05:13';assert.equal(M.snapshotMap(mismatch2,'RIH7',day,day,now).packets.size,0);
 const conflict=packet();conflict.push({...conflict[0],pos_long:50});assert.equal(M.snapshotMap(conflict,'RIH7',day,day,now).packets.size,0);
});


vm.runInContext(readFileSync(new URL('./public/gtc-data-v12.js',import.meta.url),'utf8'),box);
const G=box.siGtcDataV12;
test('existing exact TradeStats weak evidence is read-only and refuses rounded/conflicting or future price slots',()=>{
 const row=[day+' 10:05',100,102,99,101,10,5,5,0,10];
 const stats={secid:'RIH7',tradedate:day,tradetime:'10:05:00',systime:day+' 10:05:12',trade_session_date:day,pr_open:100,pr_high:102,pr_low:99,pr_close:101,vol:10};
 G.capturePriceRows('RIH7',[row],[stats]);assert.ok(G.nativePriceObservation('RIH7',row,now));
 assert.equal(G.nativePriceObservation('SiH7',row,now),null);
 assert.equal(G.nativePriceObservation('RIH7',row,Date.parse(day+'T10:05:10+03:00')),null);
 G.capturePriceRows('RIH7',[row],[stats,{...stats,tradetime:'10:05:01'}]);assert.equal(G.nativePriceObservation('RIH7',row,now),null);
 G.capturePriceRows('RIH7',[row],[stats,{...stats,pr_close:102}]);assert.equal(G.nativePriceObservation('RIH7',row,now),null);
 G.capturePriceRows('RIH7',[row],[stats]);row[4]=102;assert.equal(G.nativePriceObservation('RIH7',row,now),null);
});
