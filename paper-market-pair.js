'use strict';
const blank=()=>({entries:0,completed:0,netCents:0,feeCents:0});
const fresh=()=>({version:1,markets:[]});
function observe(state,m,now){
  if(!m||typeof m.ticker!=='string'||!m.ticker||!Number.isFinite(m.openTime)||
    !Number.isFinite(m.closeTime)||now<m.openTime||now>=m.closeTime)return null;
  let s=state.markets.find(r=>r.ticker===m.ticker);
  if(!s){
    s={ticker:m.ticker,openTime:m.openTime,closeTime:m.closeTime,firstObservedAt:now,
      baseline:blank(),twoTrade:blank(),stop:null,skipped:0,pending:{}};
    state.markets.unshift(s);
    state.markets=state.markets.filter((r,i)=>i<192||Object.keys(r.pending).length);
  }
  return s;
}
function opened(state,m,o){
  if(o.mode!=='paper'||!o.tradeId)return;
  const s=observe(state,m,o.startedAt);
  if(!s||Object.hasOwn(s.pending,o.tradeId))return;
  s.baseline.entries++;
  const accepted=!s.stop&&s.twoTrade.entries<2;
  s.pending[o.tradeId]=accepted;
  if(accepted)s.twoTrade.entries++;else s.skipped++;
}
function result(state,r){
  if(r.mode!=='paper'||!r.tradeId||!Number.isFinite(r.pnl)||!Number.isFinite(r.fees))return;
  const s=state.markets.find(x=>x.ticker===r.ticker);
  if(!s||!Object.hasOwn(s.pending,r.tradeId))return;
  const accepted=s.pending[r.tradeId];
  const book=x=>{x.netCents+=Math.round(r.pnl*100);x.feeCents+=Math.round(r.fees*100);if(r.completed===true)x.completed++;};
  book(s.baseline);
  if(accepted){
    book(s.twoTrade);
    if(!s.stop){
      if(s.twoTrade.netCents>=100)s.stop='profit_target';
      else if(s.twoTrade.netCents<=-100)s.stop='loss_threshold';
      else if(s.twoTrade.completed>=2)s.stop='two_completed';
    }
  }
  if(r.completed===true)delete s.pending[r.tradeId];
}
function report(state,now){
  const display=x=>({entries:x.entries,completed:x.completed,netUsd:x.netCents/100,feesUsd:x.feeCents/100});
  return {mode:'paper-shadow',session:'one market ticker; UP and DOWN combined',maxPositions:2,
    stopNetUsd:[-1,1],markets:state.markets.map(s=>({ticker:s.ticker,openTime:s.openTime,closeTime:s.closeTime,
      firstObservedAt:s.firstObservedAt,status:now<s.closeTime?'in_market':
        Object.keys(s.pending).length?'awaiting_result':'ended',baseline:display(s.baseline),
      twoTrade:display(s.twoTrade),skipped:s.skipped,stop:s.stop}))};
}
module.exports={fresh,observe,opened,result,report};
