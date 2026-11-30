'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {createRecorder}=require('../post-bail-depth');
const fill={tradeId:'A',ticker:'KXBTC15M-FAKE',mode:'paper',exitKind:'bounce-bail',side:'DOWN',count:20,
  soldAt:10000,closeTime:100000,entryCostUsd:10.15,actualNetUsd:-1.10};
const sampleBook={yes_dollars:[['0.71','20']],no_dollars:[['0.53','10'],['0.55','12']]};
function rig(){
  const h={time:10000,jobs:[],rows:[],tickers:[],book:sampleBook};
  h.record=createRecorder({now:()=>h.time,schedule:(fn,delay)=>{h.jobs.push({fn,delay});},
    readBook:async ticker=>{h.tickers.push(ticker);if(h.read)return h.read();return {book:h.book,cacheAgeMs:null};},
    write:async r=>{h.rows.push(r);if(h.throwWrite)throw Error('write failed');}});
  return h;
}
test('four asynchronous checkpoints anchored to the fill and original ticker; walk only held-side depth',async()=>{
  for(const side of ['UP','DOWN']){
    const h=rig();h.record({...fill,side});
    assert.deepEqual(h.jobs.map(x=>x.delay),[0,5000,15000,30000]);assert.equal(h.tickers.length,0);
    for(const job of h.jobs){h.time=fill.soldAt+job.delay;await job.fn();}
    assert.equal(h.rows.length,4);assert.deepEqual(h.tickers,Array(4).fill(fill.ticker));
    for(const row of h.rows){
      assert.equal(row.status,'observed_depth');assert.equal(row.requestedAt,row.targetAt);
      assert.equal(row.sourceTime,null);
      if(side==='DOWN'){
        assert.deepEqual(row.levels,[[.55,12],[.53,10]]);assert.equal(row.grossUsd,10.84);
        assert.equal(row.modeledSellFeeUsd,.35);assert.equal(row.hypotheticalNetUsd,.34);assert.equal(row.deltaVsBailUsd,1.44);
      }else assert.equal(row.grossUsd,14.2);
    }
  }
});
test('invalid, empty, thin, late, expired and unavailable books produce no P&L',async()=>{
  for(const [status,prep] of [
    ['invalid_book',h=>{h.book={no_dollars:[['bad','20']]};}],
    ['insufficient_depth',h=>{h.book={no_dollars:[]};}],
    ['insufficient_depth',h=>{h.book={no_dollars:[['0.90','1']]};}],
    ['missed_checkpoint',h=>{h.time+=2000;}],
    ['market_expired',h=>{h.read=()=>{h.time=fill.closeTime;return {book:sampleBook,cacheAgeMs:null};};}],
    ['stale_or_late',h=>{h.read=()=>({book:sampleBook,cacheAgeMs:5000});}],
    ['stale_or_late',h=>{h.read=()=>{h.time+=2000;return {book:sampleBook,cacheAgeMs:null};};}],
    ['unavailable',h=>{h.read=()=>{throw Error('timeout');};}]
  ]){
    const h=rig();h.record(fill);prep(h);await h.jobs[0].fn();
    assert.equal(h.rows[0].status,status);assert.equal(h.rows[0].hypotheticalNetUsd,null);
  }
});
test('rate-limit cooldown, failed disk write, and no network for Live or other exits',async()=>{
  const h=rig();h.record({...fill,mode:'live'});h.record({...fill,exitKind:'contract-loss'});
  assert.deepEqual(h.jobs,[]);h.record(fill);h.throwWrite=true;
  h.read=()=>{throw Object.assign(Error('throttled'),{status:429});};
  await h.jobs[0].fn();h.time+=5000;await h.jobs[1].fn();
  assert.equal(h.tickers.length,1);assert.deepEqual(h.rows.map(r=>r.status),['rate_limited','observer_throttled']);
});
