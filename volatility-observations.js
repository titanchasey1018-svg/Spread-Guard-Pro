'use strict';
const Following=require('./public/following-trail-engine');
const KEYS=['chop','atr','timeLeft'];
const MODES=new Set(['paper','live']);
const available=mode=>MODES.has(mode);
function defaults(mode){return {chop:mode==='paper',atr:false,timeLeft:mode==='paper'};}
function options(mode,input){
  const out=defaults(mode);
  if(!available(mode)||!input)return out;
  for(const k of KEYS)if(typeof input[k]==='boolean')out[k]=input[k];
  return out;
}
function writeOptions(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==KEYS.length||
    !KEYS.every(k=>Object.hasOwn(input,k)&&typeof input[k]==='boolean'))
    throw Error('Provide all three observation options as on/off values.');
  return Object.fromEntries(KEYS.map(k=>[k,input[k]]));
}
function timeLeft(market,at){
  return Number.isFinite(at)&&Number.isFinite(market?.closeTime)&&market.closeTime>at&&
    (!Number.isFinite(market.openTime)||market.openTime<=at)?
    Math.floor((market.closeTime-at)/1000):null;
}
const BASELINE=12, QUIET=.85, RISE=1.15, MINUTE=60000;
const RULE='COINBASE_ATR14_QUIET_RISE_V1', SOURCE='Coinbase closed 1m candles';
const unavailable=()=>({label:'UNAVAILABLE',rule:RULE,source:SOURCE,observationOnly:true,
  atrUsd:null,priorAtrUsd:null,baselineUsd:null,candleEndAt:null,
  reason:'Need fresh consecutive closed one-minute candles.'});
function regime(candles,at){
  const latest=candles.filter(c=>Number.isFinite(c.endAt)&&c.endAt<=at)
    .reduce((best,c)=>Math.max(best,c.endAt),-Infinity);
  const current=Following.closedAtr(candles,at);
  if(current===null||!Number.isFinite(latest))return unavailable();
  const prior=Following.closedAtr(candles,latest-MINUTE);
  const history=Array.from({length:BASELINE},(_,i)=>Following.closedAtr(candles,latest-(i+2)*MINUTE));
  // closedAtr tolerates a stale latest candle; require the intended close at
  // every baseline minute rather than silently reusing a preceding candle.
  const ends=new Set(candles.map(c=>c.endAt));
  if(prior===null||history.some((v,i)=>v===null||!ends.has(latest-(i+2)*MINUTE))||!ends.has(latest-MINUTE))
    return unavailable();
  history.sort((a,b)=>a-b);
  const median=(history[BASELINE/2-1]+history[BASELINE/2])/2;
  const label=prior<=median*QUIET&&current>=prior*RISE?'QUIET_TO_ACTIVE':
    current<=median*QUIET?'QUIET':'NORMAL';
  return {label,rule:RULE,source:SOURCE,observationOnly:true,atrUsd:current,priorAtrUsd:prior,
    baselineUsd:median,candleEndAt:latest};
}

// v339 record only. The same closed Coinbase 1m ATR14 and 12-minute median as regime(), with extra labels and the raw ratios so any label can be recomputed
// with other thresholds later. It never blocks anything. The thresholds below are starting guesses, not findings: HIGH_VOL 1.50 x median, VOLATILITY_SPIKE 1.35 x prior.
const RULE_V2='COINBASE_ATR14_REGIME_V2',HIGH_VOL=1.5,SPIKE_JUMP=1.35,MAX_STALE_MS=90000;
const unavailableV2=reason=>({label:'UNAVAILABLE',rule:RULE_V2,source:SOURCE,observationOnly:true,atrUsd:null,priorAtrUsd:null,baselineUsd:null,
  ratioToBaseline:null,ratioToPrior:null,candleEndAt:null,reason:reason||'Need fresh consecutive closed one-minute candles.'});
function regimeV2(candles,at){
  try{
    if(!Array.isArray(candles)||!candles.length||!Number.isFinite(at))return unavailableV2();
    const closed=candles.filter(c=>Number.isFinite(c?.endAt)&&c.endAt<=at);
    if(!closed.length)return unavailableV2();
    let latest=-Infinity;const ends=new Set();
    for(const c of closed){if(c.endAt>latest)latest=c.endAt;ends.add(c.endAt);}
    if(at-latest>MAX_STALE_MS)return unavailableV2(`Stale candle feed (${Math.round((at-latest)/1000)}s old).`);
    const current=Following.closedAtr(closed,at),prior=Following.closedAtr(closed,latest-MINUTE);
    if(current===null||prior===null||!ends.has(latest-MINUTE))return unavailableV2();
    const history=[];
    for(let i=0;i<BASELINE;i++){
      const end=latest-(i+2)*MINUTE;if(!ends.has(end))return unavailableV2();
      const v=Following.closedAtr(closed,end);if(v===null)return unavailableV2();history.push(v);
    }
    history.sort((a,b)=>a-b);
    const median=(history[BASELINE/2-1]+history[BASELINE/2])/2;
    const r3=x=>Number.isFinite(x)?Number(x.toFixed(3)):null;
    const ratioToBaseline=median>0?r3(current/median):null,ratioToPrior=prior>0?r3(current/prior):null;
    let label='NORMAL';
    if(prior>0&&current>=prior*SPIKE_JUMP)label='VOLATILITY_SPIKE';
    else if(median>0&&current>=median*HIGH_VOL)label='HIGH_VOL';
    else if(prior<=median*QUIET&&current>=prior*RISE)label='QUIET_TO_ACTIVE';
    else if(current<=median*QUIET)label='QUIET';
    return {label,rule:RULE_V2,source:SOURCE,observationOnly:true,atrUsd:current,priorAtrUsd:prior,baselineUsd:median,ratioToBaseline,ratioToPrior,candleEndAt:latest};
  }catch{return unavailableV2('Regime could not be computed.');}
}
module.exports={KEYS,available,options,writeOptions,timeLeft,regime,unavailable,regimeV2,RULE_V2};
