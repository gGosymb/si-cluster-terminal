import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFutoiCache,validateFutoiCache} from './lib/futoi-cache-v11.mjs';
const date='2026-12-29',ticker='SiH7';
const packet={ticker,date,source:'MOEX AlgoPack Promo · локальный исторический снимок',retrievedAt:'2026-12-30T00:00:00.000Z',rows:['FIZ','YUR'].map(clgroup=>({sess_id:12,seqnum:4,tradedate:date,trade_session_date:date,tradetime:'07:20:00',ticker:'Si',clgroup,pos:0,pos_long:100,pos_short:-100,pos_long_num:5,pos_short_num:5,systime:date+' 07:20:10'}))};
const request=(data)=>new Request('http://127.0.0.1:8768/api/futoi-cache',{method:'POST',body:JSON.stringify(data)});
test('cache validates official same-family same-session pair including real signed shorts and exact publication',()=>{
 assert.deepEqual(validateFutoiCache(packet,ticker,date).rows,packet.rows);
 for(const change of [{ticker:'CR'},{trade_session_date:'2026-12-30'},{systime:date+' 07:19:59'},{seqnum:5},{secret:'fixture'}]){
  const broken=structuredClone(packet);Object.assign(broken.rows[0],change);assert.throws(()=>validateFutoiCache(broken,ticker,date));
 }
});
test('cache is fixed ticker/date read only; missing and invalid paths fail closed without credentials',async()=>{
 const root=await mkdtemp(join(tmpdir(),'si-futoi-cache-v11-'));
 try{
  const path=join(root,ticker+'_'+date+'.json');await writeFile(path,JSON.stringify(packet),{flag:'wx'});
  const api=createFutoiCache({root});
  const result=await api.handle(request({ticker,date}));assert.equal(result.status,200);assert.deepEqual((await result.json()).rows,packet.rows);
  for(const body of [{ticker:'../SiH7',date},{ticker,date:'2026-02-31'},{ticker,date,key:'fixture'},{ticker,date,action:'write'}])assert.equal((await api.handle(request(body))).status,400);
  assert.equal((await api.handle(request({ticker,date:'2026-12-28'}))).status,404);
 }finally{await rm(root,{recursive:true,force:true});}
});