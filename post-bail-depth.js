'use strict';
const Net = require('./public/net-profit-engine');
const OFFSETS = [0,5000,15000,30000];
const WINDOW = 1500;

// No bot, credentials, order functions, or strategy state enter this module.
function createRecorder({readBook,write,now=Date.now,schedule=setTimeout,onWriteError=()=>{}}) {
  let inflight=0, cooldownUntil=0;
  async function sample(fill,offset) {
    const targetAt=fill.soldAt+offset, requestedAt=now();
    const row={schema:1,...fill,offsetMs:offset,targetAt,requestedAt:null,receivedAt:null,
      sourceTime:null,levels:null,hypotheticalNetUsd:null,deltaVsBailUsd:null};
    try {
      if(requestedAt<targetAt||requestedAt-targetAt>WINDOW)row.status='missed_checkpoint';
      else if(requestedAt>=fill.closeTime)row.status='market_expired';
      else if(inflight>=2||requestedAt<cooldownUntil)row.status='observer_throttled';
      else {
        inflight++;
        try {
          row.requestedAt=requestedAt;
          const {book,cacheAgeMs}=await readBook(fill.ticker);
          row.receivedAt=now();
          row.cacheAgeMs=cacheAgeMs;
          const levels=Net.bids(book?.[fill.side==='DOWN'?'no_dollars':'yes_dollars']);
          if(levels)row.levels=levels.map(({p,q})=>[Number(p)/10000,Number(q)/100]);
          if(row.receivedAt>=fill.closeTime)row.status='market_expired';
          else if(row.receivedAt<requestedAt||row.receivedAt-targetAt>WINDOW||
            (cacheAgeMs!==null&&(!Number.isFinite(cacheAgeMs)||cacheAgeMs<0||cacheAgeMs+row.receivedAt-requestedAt>WINDOW)))row.status='stale_or_late';
          else if(!levels)row.status='invalid_book';
          else {
            const plan=Net.proceeds({qty:BigInt(fill.count)*100n,required:0n},levels);
            if(!plan)row.status='insufficient_depth';
            else {
              row.status='observed_depth';row.avgBidUsd=plan.price;row.grossUsd=plan.gross;
              row.modeledSellFeeUsd=plan.fee;
              row.hypotheticalNetUsd=+(plan.gross-plan.fee-fill.entryCostUsd).toFixed(6);
              row.deltaVsBailUsd=+(row.hypotheticalNetUsd-fill.actualNetUsd).toFixed(6);
            }
          }
        } finally { inflight--; }
      }
    } catch(e) {
      row.receivedAt=now();
      if(e.status===429)cooldownUntil=row.receivedAt+30000;
      row.status=e.status===429?'rate_limited':'unavailable';
    }
    try { await write(row); } catch(e) { onWriteError(e); }
  }
  return fill=>{
    if(fill.mode!=='paper'||fill.exitKind!=='bounce-bail'||!['UP','DOWN'].includes(fill.side)||
      !fill.ticker||!Number.isSafeInteger(fill.count)||fill.count<=0||!Number.isFinite(fill.closeTime)||
      !Number.isFinite(fill.soldAt)||!Number.isFinite(fill.actualNetUsd)||!Number.isFinite(fill.entryCostUsd))return;
    for(const offset of OFFSETS){
      const timer=schedule(()=>sample(fill,offset).catch(()=>{}),Math.max(0,fill.soldAt+offset-now()));
      timer?.unref?.();
    }
  };
}
module.exports={createRecorder};
