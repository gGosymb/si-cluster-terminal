import test from 'node:test';
import assert from 'node:assert/strict';
import {native} from './chart-input-fixture.mjs';
test('legacy single-side FUTOI and accounts are retrospective and not exposed as-of replay',()=>{
 const h=native();h.run("for(const b of bars){b.f=[60,40,40,60,8,7,5,8];b.change=[5,2,-2,1,1,0,0,0]};group=0;cumu=false");
 for(const [m,want] of [[4,5],[5,1]]){
  h.run('mode='+m+";id('replay').hidden=true;draw()");assert.equal(h.run('metric(bars[30])'),want);assert.match(h.q('#val').textContent,/ретроспектива/);
  h.run("id('replay').hidden=false;draw()");assert.equal(h.run('metric(bars[30])'),null);assert.match(h.q('#val').textContent,/скрыт в повторе/);
 }
 h.run("mode=0;draw()");assert.equal(h.run('metric(bars[30])'),31);
});
