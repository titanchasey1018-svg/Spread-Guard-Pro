const _httpsKa = require('https');
const _httpKa = require('http');
if (_httpsKa.globalAgent) { _httpsKa.globalAgent.keepAlive = true; _httpsKa.globalAgent.maxSockets = 32; _httpsKa.globalAgent.keepAliveMsecs = 15000; }
if (_httpKa.globalAgent) { _httpKa.globalAgent.keepAlive = true; _httpKa.globalAgent.maxSockets = 32; _httpKa.globalAgent.keepAliveMsecs = 15000; }
function wakeLoop(b) { if (b && typeof b._wakeResolve === 'function') { const fn = b._wakeResolve; b._wakeResolve = null; fn(); } }
// Kalshi 15-Minute Crypto Bot v2 — mobile edition
// Zero-dependency Node server: signs Kalshi API requests and runs the bot loop per visitor.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Guard = require('./public/guard-engine');
const feed = require('./market-data');
const Entry = require('./entry-policy');
const EntryWindow = require('./public/entry-window');
const Cm150 = require('./cm150');
const PriceSnap = require('./price-snapshot');
const PostExit = require('./post-exit');
const Cm150Exit = require('./cm150-exit');
const LiveTrial = require('./live-trial');
const TradeLog = require('./trade-log');
const TradeLedger = require('./trade-ledger');
const appendLedger = TradeLedger.createLedger();
const appendPath = TradeLedger.createLedger({ target: TradeLedger.PATH_FILE, testName: 'trade-paths.test.jsonl' });
const ledger = (fn) => { try { appendLedger(fn()); } catch {} };
// Same event at most once per 60 s, so a signal that stays blocked does not flood the ledger.
const _ledgerSeen = new Map();
const ledgerOnce = (key, fn) => { const now = Date.now(); if (now - (_ledgerSeen.get(key) || 0) < 60000) return; _ledgerSeen.set(key, now); if (_ledgerSeen.size > 500) _ledgerSeen.clear(); ledger(fn); };
const TradeReplay = require('./trade-replay');
const EntryTally = require('./entry-tally');
const LowHighSpread = require('./public/low-high-spread');
const Buy = require('./public/buy-signal');
const NowEntry = require('./public/now-entry-engine');
const BuyConditions = require('./public/buy-conditions');
const NowDirection = require('./public/now-entry-direction');
const NowExit = require('./public/now-exit-engine');
const NetProfit = require('./public/net-profit-engine');
const Trailing = require('./public/trailing-engine');
const Cashout = require('./public/cashout-engine');
const Volume = require('./public/volume-engine');
const {ContractVolumeFeed}=require('./contract-volume');
const contractVolume=new ContractVolumeFeed((env,apiPath)=>kalshi(env,'GET',apiPath));
const sellContractVolume=new ContractVolumeFeed((env,apiPath)=>kalshi(env,'GET',apiPath));
const {ContractCounter}=require('./contract-counter');
const EntryFlow=require('./entry-flow');
const PathRec=require('./path-recorder');
const BookRec=require('./book-recorder');
const contractCounter=new ContractCounter((env,apiPath)=>kalshi(env,'GET',apiPath));
const Profiles = require('./settings-profiles');
const {SharedProfileLibrary}=require('./shared-profiles');
const {SessionConnections,fingerprint:connectionFingerprint,label:sessionLabel,occupied:sessionOccupied}=require('./session-connections');
const Safety = require('./public/safety-engine');
const Following = require('./public/following-trail-engine');
const Candle = require('./public/candle-reversal-engine');
const Line = require('./public/line-trail-engine');
const {VolatilityCandles}=require('./volatility-candles');
const volatilityCandles=new VolatilityCandles({enabled:process.env.NODE_ENV!=='test'});
const observationCandles=new VolatilityCandles({enabled:process.env.NODE_ENV!=='test'});
const ExitAudit = require('./exit-audit');
const PaperPair = require('./paper-market-pair');
const {NowChop}=require('./now-chop');
const Observations=require('./volatility-observations');
const ChopBuy=require('./chop-buy-filter');
const volatilityScratch=new WeakMap();
const chopBuyLogs=new WeakMap();
const {KalshiIndex}=require('./kalshi-index');
const indexFeed=new KalshiIndex({signHeaders,enabled:process.env.NODE_ENV!=='test'});
// An independent public fallback keeps observation refreshes out of trade inputs.
const observationIndex=new KalshiIndex({enabled:process.env.NODE_ENV!=='test'});

const PORT = process.env.PORT || 5100;
const STATE_DIR = process.env.SPREAD_GUARD_STATE_DIR || __dirname;
const DATA_FILE = path.join(STATE_DIR, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
// Production is fail-closed. Legacy engine fixtures can opt into the new
// application-level guards explicitly without changing their simulated worlds.
const STRICT_SESSION_IDENTITY=process.env.NODE_ENV!=='test'||process.env.STRICT_SESSION_IDENTITY==='1';
const SINGLE_AUTOMATION_LOCK=process.env.NODE_ENV!=='test'||process.env.SINGLE_AUTOMATION_LOCK==='1';
const connections=new SessionConnections({
  file:process.env.NODE_ENV==='test'?null:path.join(STATE_DIR,'session-connections.json'),
});

const BASES = {
  live: 'https://api.elections.kalshi.com',
  demo: 'https://demo-api.kalshi.co',
};
// v310: public, read-only order book read (no credentials). Used only to log what the real book looked like next to a Paper fill.
async function readPublicBook(ticker){
  const t0=Date.now();
  const r=await fetch(BASES.live+'/trade-api/v2/markets/'+encodeURIComponent(ticker)+'/orderbook?depth=10',{method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(1500)});
  if(!r.ok){await r.body?.cancel();throw Object.assign(Error('Book unavailable'),{status:r.status});}
  return {book:(await r.json()).orderbook_fp,ms:Date.now()-t0};
}
const recordPostBail=process.env.NODE_ENV==='test'?null:require('./post-bail-depth').createRecorder({
  readBook:async ticker=>{
    const url=BASES.live+'/trade-api/v2/markets/'+encodeURIComponent(ticker)+'/orderbook?depth=100';
    const r=await fetch(url,{method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(1500)});
    if(!r.ok){await r.body?.cancel();throw Object.assign(Error('Depth unavailable'),{status:r.status});}
    const age=r.headers.get('age');
    return {book:(await r.json()).orderbook_fp,cacheAgeMs:age===null?null:Number(age)*1000};
  },
  write:row=>fs.promises.appendFile(path.join(STATE_DIR,'post-bail-depth.jsonl'),JSON.stringify(row)+'\n',{mode:0o600}),
  onWriteError:e=>console.warn('Post-bail depth log unavailable:',e.code||'write error')
});
const {assets,matchesMarket}=require('./assets-config');
const extraData=Object.fromEntries(['ETH','SOL'].map(asset=>[asset,{
  feed:feed.createMarketFeed(asset),
  atr:new VolatilityCandles({asset,enabled:process.env.NODE_ENV!=='test'}),
  observations:new VolatilityCandles({asset,enabled:process.env.NODE_ENV!=='test'}),
}]));
const marketFeed=b=>extraData[b.settings.asset]?.feed||feed;
const atrFeed=b=>extraData[b.settings.asset]?.atr||volatilityCandles;
const observationFeed=b=>extraData[b.settings.asset]?.observations||observationCandles;
const DEFAULT_SETTINGS = {
  ...Entry.DEFAULTS,
  ...Buy.DEFAULTS,
  nowEntry: {...NowEntry.DEFAULTS},
  buyConditions: BuyConditions.validate(),
  nowExit: {...NowExit.DEFAULTS},
  netProfit: NetProfit.settings(),
  asset: 'BTC',
  mode: 'paper',        // paper | demo | live
  triggerPoint: 90,     // BUY when a side's price is ABOVE this (cents)
  entryMethod: 'price', // price | spread
  rules: { ...Guard.DEFAULT_RULES },
  safety: { ...Safety.DEFAULTS },
  following: { ...Following.DEFAULTS },
  candleReversal: { ...Candle.DEFAULTS },
  lineTrail: { ...Line.DEFAULTS },
  dollars: 10,          // dollars to spend per entry
  slippage: 2,          // cents of price tolerance on IOC orders
};
const coinDefaults=new Map();
function defaultsFor(b){
  const asset=b.settings.asset;
  if(asset==='BTC')return DEFAULT_SETTINGS;
  if(coinDefaults.has(asset))return coinDefaults.get(asset);
  const s=structuredClone(DEFAULT_SETTINGS);
  s.asset=asset;s.upBuyNow=0;s.downBuyNow=0;
  // Non-BTC starts with no active legacy price-distance checks or exits.
  // Optional distances are illustrative placeholders, not BTC presets.
  for(const key of Object.keys(s.rules)){
    if(/^(up|down)(Buy)?Use(Spread|Target|Now)$/.test(key))s.rules[key]=false;
    if(/^(up|down)(Spread|Target|Now|Hold|Sell|NowOnlyThreshold|TrailActivation)$/.test(key))s.rules[key]=0;
  }
  for(const [settings,pattern] of [
    [s,/RebuyMove$/],[s.rules,/(TrailPullback|StairStep|TrailFromEntryMove)$/],
    [s.nowEntry,/(TrailMove|TrailPullback|StairStep|DirectionMove)$/],
    [s.following,/(MinimumDistance|MaximumDistance)$/],[s.lineTrail,/Distance$/],
    [s.candleReversal,/Activation$/],[s.safety,/^(maxVenueGap|maxSpread)$/],
  ])for(const key of Object.keys(settings))if(pattern.test(key))settings[key]=1;
  for(const key of Object.keys(s.nowEntry))
    if(/(Low|High)(Level|TargetLevel|KalshiLevel)$/.test(key))s.nowEntry[key]=key.endsWith('KalshiLevel')?0.01:0;
  coinDefaults.set(asset,s);
  return s;
}

// ---------- persistence ----------
let store = {};
if (process.env.NODE_ENV !== 'test') {
  try { store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { store = {}; }
}
let saveTimer = null;
const sharedProfiles=new SharedProfileLibrary({
  enabled:process.env.SHARED_PROFILES==='1'||!process.env.NODE_ENV||process.env.NODE_ENV==='production',
  file:process.env.NODE_ENV==='test'?null:path.join(STATE_DIR,'profiles-library.json'),
  records:store,
});
function persist() {
  if (process.env.NODE_ENV === 'test') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = { ...store }; // Preserve saved visitors not loaded since the last restart.
    for (const [id, v] of Object.entries(bots)) {
      const coinWorkspaces={...store[id]?.coinWorkspaces};
      for(const [asset,child] of coinBots.get(v)||[])coinWorkspaces[asset]=savedBot(child);
      out[id]={...savedBot(v),...(Object.keys(coinWorkspaces).length?{coinWorkspaces}:{})};
    }
    fs.writeFile(DATA_FILE + '.tmp', JSON.stringify(out), { mode: 0o600 }, err => {
      if (!err) fs.rename(DATA_FILE + '.tmp', DATA_FILE, () => {});
    });
  }, 300);
}
function savedBot(v){
  return {settings:v.settings,creds:v.creds,paper:v.paper,wasRunning:v.running,history:v.history,
    open:v.open,pendingSettle:v.pendingSettle,enteredTicker:v.enteredTicker,entryLedger:v.entryLedger,
    profiles:v.profiles,profilesShared:!!v.profilesShared,activeProfileId:v.activeProfileId,
    profileUndo:v.profileUndo,profilePaperOnly:v.profilePaperOnly,riskLedger:v.riskLedger,sellMarkers:v.sellMarkers,paperMarketPair:v.paperMarketPair,
    ...(v.settings.asset!=='BTC'?{coinReviewed:v.coinReviewed}:{}),
    ...(v.showContractCounter?{showContractCounter:true}:{}),
    ...(Object.keys(v.observationOptions).length?{observationOptions:v.observationOptions}:{}),
    ...(Object.keys(v.chopBuyOptions).length?{chopBuyOptions:v.chopBuyOptions}:{})};
}

// ---------- helpers ----------
const sleep = (ms) => process.env.NODE_ENV === 'test' ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));
const cents = (d) => (d == null || d === '' ? null : Math.round(parseFloat(d) * 100));
const fineCents=d=>d!=null&&d!==''&&Number.isFinite(Number(d))?Math.round(Number(d)*10000)/100:null;
const clampC = (c) => Math.max(1, Math.min(99, Math.round(c)));
const priceStr = (c) => (clampC(c) / 100).toFixed(2);

function signHeaders(creds, method, fullPath) {
  const ts = Date.now().toString();
  const msg = ts + method.toUpperCase() + fullPath.split('?')[0];
  const key = crypto.createPrivateKey(creds.privateKey);
  let sig;
  if (key.asymmetricKeyType === 'ed25519') {
    sig = crypto.sign(null, Buffer.from(msg), key);
  } else {
    sig = crypto.sign('sha256', Buffer.from(msg), {
      key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
    });
  }
  return {
    'KALSHI-ACCESS-KEY': creds.keyId,
    'KALSHI-ACCESS-TIMESTAMP': ts,
    'KALSHI-ACCESS-SIGNATURE': sig.toString('base64'),
  };
}

async function kalshi(env, method, apiPath, { creds, body } = {}) {
  const fullPath = '/trade-api/v2' + apiPath;
  const headers = { Accept: 'application/json' };
  if (creds) Object.assign(headers, signHeaders(creds, method, fullPath));
  if (body) headers['Content-Type'] = 'application/json';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(BASES[env] + fullPath, {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    if (!res.ok) {
      const m = json?.error?.message || json?.message || json?.error?.code || text.slice(0, 160) || res.statusText;
      const err = new Error(`HTTP ${res.status}: ${m}`); err.status = res.status; throw err;
    }
    return json;
  } finally { clearTimeout(t); }
}

// ---------- exchange shard funding ----------
// Kalshi keeps a separate cash balance per exchange shard (crypto markets live on shard 2).
// The Kalshi app moves cash automatically; API orders do not, so we top up the market's shard first.
async function kRetry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (e.status !== 429 || i >= 4) throw e; await sleep(600 * (i + 1)); }
  }
}
async function fundShard(b, creds, needDollars, recheckBuy) {
  const env = envOf(b);
  const idx = Number.isInteger(b.market?.exchangeIndex) ? b.market.exchangeIndex : 2;
  const shardBal = (bal) => {
    const row = (bal.balance_breakdown || []).find((x) => x.exchange_index === idx);
    return row ? parseFloat(row.balance) : idx === 0 ? parseFloat(bal.balance_dollars ?? bal.balance / 100) : 0;
  };
  const bal = await kRetry(() => kalshi(env, 'GET', '/portfolio/balance', { creds }));
  const have = shardBal(bal);
  if (have >= needDollars) return;
  let short = needDollars - have;
  const sources = (bal.balance_breakdown || [])
    .filter((x) => x.exchange_index !== idx && parseFloat(x.balance) > 0)
    .sort((a, z) => (a.exchange_index === 0 ? -1 : z.exchange_index === 0 ? 1 : 0));
  for (const src of sources) {
    if (short <= 0) break;
    const centicents = Math.floor(Math.min(short, parseFloat(src.balance)) * 10000);
    if (centicents < 1) continue;
    const transferId = crypto.randomUUID(); // same ID on retries so a transfer can't happen twice
    await kRetry(() => {
      recheckBuy?.();
      return kalshi(env, 'POST', '/portfolio/intra_exchange_instance_transfer', { creds, body: {
        client_transfer_id: transferId, source: 'event_contract', destination: 'event_contract', amount: centicents,
        source_exchange_shard: src.exchange_index, destination_exchange_shard: idx } });
    });
    addLog(b, `Moved $${(centicents / 10000).toFixed(2)} into your Kalshi crypto balance to fund the order`, 'info');
    short -= centicents / 10000;
  }
  if (short > 0.005) throw new Error(`Not enough cash: order needs about $${needDollars.toFixed(2)}, account has $${(needDollars - short).toFixed(2)}`);
  for (let i = 0; i < 6; i++) { // transfers settle asynchronously; go easy on rate limits
    await sleep(700);
    try { if (shardBal(await kalshi(env, 'GET', '/portfolio/balance', { creds })) >= needDollars - 0.001) return; } catch {}
  }
}
const feeFor = (count, p) => Math.ceil(0.07 * count * p * (1 - p) * 100) / 100;

// ---------- results ledger (wins / losses per closed trade) ----------
const c2 = (x) => Math.round(x * 100) / 100;
// Kalshi V2 fills are quoted in YES terms; pick the reading that matches the side we traded.
function sidePx(avgYes, side, expect) {
  // v297: the response price is in YES terms, so NO is 1 minus it. No reading is guessed from the quote.
  const px = LiveTrial.ownPrice(avgYes, side);
  return px == null ? expect : px;
}
function recordResult(b, row) {
  b.history = b.history || [];
  row={ at: Date.now(), mode: b.settings.mode, ...row, fees: c2(row.fees || 0), pnl: c2(row.pnl) };
  if(Number.isFinite(row.tradePnl))row.tradePnl=c2(row.tradePnl);
  Safety.recordResult(b.riskLedger,b.history,row);
  PaperPair.result(b.paperMarketPair,row);
  try{appendLedger(TradeLedger.closedRow(b,row));}catch{}
  try{if(Array.isArray(row.path)&&row.path.length)appendPath(TradeLedger.pathRow(b,row,row.path));}catch{}
  try{if(row.completed!==false&&LiveTrial.active(b)&&b.creds)setTimeout(async()=>{ // balance lags the fill by about 3 s on Demo
    try{const bal=await kalshi(envOf(b),'GET','/portfolio/balance',{creds:b.creds});
      const idx=b.market?.exchangeIndex;
      ledger(()=>TradeLedger.cashRow(b,{when:'after-close',tradeId:row.tradeId,shardCash:Number.isInteger(idx)?LiveTrial.shardCash(bal,idx):null,totalCash:Number(bal?.balance_dollars)}));}catch{}
  },8000);}catch{}
  b.history.push(row);
  if (b.history.length > 500) b.history.splice(0, b.history.length - 500);
  const r = row.pnl;
  const tag = r > 0.005 ? 'WIN' : r < -0.005 ? 'LOSS' : 'EVEN';
  const sideLbl = row.side === 'yes' ? 'UP' : row.side === 'no' ? 'DOWN' : row.side.toUpperCase();
  const cost = Number.isFinite(row.entry) && Number.isFinite(row.count) ? row.entry * row.count : 0;
  const pct = cost > 0 ? ((r / cost) * 100).toFixed(1) : null;
  const pxSpan = Number.isFinite(row.entry) && Number.isFinite(row.exit) ? ' · ' + Math.round(row.entry * 100) + '¢ → ' + Math.round(row.exit * 100) + '¢' : '';
  const holdSec = Number.isFinite(row.holdSeconds) ? ' · held ' + row.holdSeconds + 's' : '';
  const peakStr = Number.isFinite(row.peakNetProfit) && row.peakNetProfit > 0.05 ? ' · peak +$' + row.peakNetProfit.toFixed(2) : '';
  const whyStr = row.exitReason ? ' · Why: ' + row.exitReason : ' · Trigger: ' + row.how;
  const feeStr = row.fees > 0 ? ' (fees $' + row.fees.toFixed(2) + ')' : '';
  const signedUsd = (r >= 0 ? '+$' : '-$') + Math.abs(r).toFixed(2);
  const pctStr = pct !== null ? ' (' + (r >= 0 ? '+' : '') + pct + '%)' : '';
  addLog(b, '[' + tag + '] ' + sideLbl + ' ' + row.count + 'x · ' + signedUsd + pctStr + feeStr + pxSpan + holdSec + peakStr + whyStr, r > 0.005 ? 'good' : r < -0.005 ? 'bad' : 'warn');
  persist();
}
function resultsSummary(b) {
  const rows = (b.history || []).filter((r) => r.mode === b.settings.mode);
  const wins = rows.filter((r) => r.pnl > 0).length, losses = rows.filter((r) => r.pnl < 0).length;
  const sum = (f) => c2(rows.reduce((a, r) => a + f(r), 0));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return {
    mode: b.settings.mode, trades: rows.length, wins, losses, even: rows.length - wins - losses,
    net: sum((r) => r.pnl), fees: sum((r) => r.fees || 0),
    today: c2(rows.filter((r) => r.at >= today.getTime()).reduce((a, r) => a + r.pnl, 0)),
    winRate: wins + losses ? Math.round((wins / (wins + losses)) * 100) : null,
    best: rows.length ? Math.max(...rows.map((r) => r.pnl)) : null,
    worst: rows.length ? Math.min(...rows.map((r) => r.pnl)) : null,
    // Keep full settings snapshots in the private ledger, not every 1s poll.
    rows: rows.slice(-60).reverse().map(({entryProfile,exitSettings,exitAudit,...row}) => ({
      ...row,
      ...(exitAudit?{exitAudit:ExitAudit.summary(exitAudit)}:{}),
      entryProfile: entryProfile ? {id:entryProfile.id,name:entryProfile.name,
        modified:entryProfile.modified,paperOnly:entryProfile.paperOnly} : null,
      settingsChangedDuringTrade: !!entryProfile?.config && !!exitSettings &&
        !Profiles.sameConfig(entryProfile.config,exitSettings),
    })),
  };
}

const observationOptions=b=>Observations.options(b.settings.mode,b.observationOptions[b.settings.mode]);
const chopBuyOptions=b=>ChopBuy.options(b.settings.mode,b.chopBuyOptions[b.settings.mode]);
function chopReading(b,at){
  const research=volatilityScratch.get(b);
  if(research?.mode!==b.settings.mode||!b.market||
    (Number.isFinite(b.market.closeTime)&&at>=b.market.closeTime))return new NowChop().snapshot(b.market,at);
  return research.chop.snapshot(b.market,at);
}
function chopBuyDecision(b,side,at=Date.now(),check=false){
  const config=chopBuyOptions(b),enabled=config[side.toLowerCase()]===true;
  if(enabled&&check)observeVolatility(b,at);
  const decision=ChopBuy.evaluate(enabled,enabled?chopReading(b,at):null,side,config.requireTwoCrossings);
  if(enabled&&!decision.allowed&&b.market?.strike){
    const snap=marketFeed(b).snapshot(b.market.strike,b.quote?.ts||at,at);
    const nd=Number(snap?.nowDiff),vel3=Number(b.fairValue?.binanceVel3s||0);
    const crossings=Number(decision?.reading?.crossings||0);
    const aligned=(side==='UP'&&nd>=34&&vel3>=0)||(side==='DOWN'&&nd<=-34&&vel3<=0);
    if(aligned&&crossings<4){
      return {...decision,allowed:true,reason:`Choppy Buy bypassed on clean ${Math.abs(nd).toFixed(0)} breakout (<4 crossings, aligned velocity).`};
    }
  }
  if(check&&enabled&&(!decision.allowed||decision.label==='UNAVAILABLE')){
    const key=JSON.stringify([b.settings.mode,b.market?.ticker,b.market?.strike]);
    let log=chopBuyLogs.get(b);
    if(log?.key!==key){log={key,seen:new Set()};chopBuyLogs.set(b,log);}
    const tag=side+':'+decision.label;
    if(!log.seen.has(tag)){log.seen.add(tag);addLog(b,decision.reason,decision.allowed?'info':'warn');}
  }
  return decision;
}
function observeVolatility(b,at){
  const switches=observationOptions(b),mode=b.settings.mode;
  const filter=chopBuyOptions(b),needsChop=switches.chop||filter.up||filter.down;
  if(!needsChop&&!switches.atr){volatilityScratch.delete(b);return;}
  let research=volatilityScratch.get(b);
  if(research?.mode!==mode){
    research={mode,chop:new NowChop(b.settings.asset),atr:null,lastAlertEnd:null};
    volatilityScratch.set(b,research);
  }
  try{
    if(needsChop){
      let point=indexFeed.peek(b,at);
      if(!point||point.sourceKind==='public_chart'){
        // Runs even with no app open. Only ingest received, timestamped values.
        observationIndex.publicSnapshot(b);
        const fallback=observationIndex.peek(b,at);
        if(fallback&&(!point||fallback.sourceTime>point.sourceTime))point=fallback;
      }
      research.chop.observe(b.market,point,at);
    }
  }catch{research.chop.reset();}
  try{
    if(switches.atr){
      const bars=observationFeed(b).snapshot(),minute=Math.floor(at/60000);
      if(research.atr&&research.candles===bars.candles&&research.minute===minute&&
        (!research.atr.candleEndAt||at-research.atr.candleEndAt<=90000))return;
      const prior=research.atr;
      research.atr=Observations.regime(bars.candles,at);
      research.candles=bars.candles;research.minute=minute;
      const {label,candleEndAt,atrUsd}=research.atr;
      if(label==='QUIET_TO_ACTIVE'&&prior?.label!=='QUIET_TO_ACTIVE'&&candleEndAt!==research.lastAlertEnd){
        research.lastAlertEnd=candleEndAt;
        const left=switches.timeLeft?Observations.timeLeft(b.market,at):null;
        addLog(b,`Volatility observation: quiet to active · Coinbase ATR $${atrUsd.toFixed(2)}`+
          (left===null?'':` · ${left}s left in market`)+'. No trade signal.');
      }
    }
  }catch{research.atr=null;}
}
function volatilitySnapshot(b,at){
  const switches=observationOptions(b),research=volatilityScratch.get(b);
  const current=research?.mode===b.settings.mode?research:null;
  const chop=switches.chop?chopReading(b,at):null;
  const end=current?.atr?.candleEndAt;
  const atr=switches.atr?(Number.isFinite(end)&&end<=at&&at-end<=90000?
    current.atr:Observations.unavailable()):null;
  const timeLeftSeconds=switches.timeLeft?Observations.timeLeft(b.market,at):null;
  if(chop&&!switches.timeLeft)delete chop.timeLeftSeconds;
  return {switches,chop,atr,timeLeftSeconds};
}
function annotateVolatilityEntry(b){
  const at=b.open.startedAt;
  try {
    const m = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts);
    const k = indexFeed.snapshot(b);
    const fv = computeFairValue(b, m);
    const sideLbl = b.open.side === 'yes' ? 'UP' : 'DOWN';
    const edge = fv ? (sideLbl === 'UP' ? fv.upEdge : fv.downEdge) : null;
    const fair = fv ? (sideLbl === 'UP' ? fv.upFair : fv.downFair) : null;
    const parts = [
      Number.isFinite(m?.nowDiff) ? 'Now ' + (m.nowDiff >= 0 ? '+$' : '-$') + Math.abs(m.nowDiff).toFixed(2) : null,
      Number.isFinite(m?.targetDiff) ? 'All ' + (m.targetDiff >= 0 ? '+$' : '-$') + Math.abs(m.targetDiff).toFixed(2) : null,
      k?.fresh && Number.isFinite(k.nowDiff) ? 'Kalshi ' + (k.nowDiff >= 0 ? '+$' : '-$') + Math.abs(k.nowDiff).toFixed(2) : null,
      Number.isFinite(fair) && Number.isFinite(edge) ? 'Fair ' + fair.toFixed(1) + '¢ (' + (edge >= 0 ? '+' : '') + edge.toFixed(1) + '¢ edge)' : null,
      Number.isFinite(m?.spread) ? 'Exch spread $' + m.spread.toFixed(1) : null
    ].filter(Boolean);
    if (parts.length) addLog(b, 'Entry ' + sideLbl + ' context: ' + parts.join(' · ') + '.', 'good');
  } catch {}
  try { // v334 record only: how much BTC moved just before the buy, and the Kalshi spread at the buy
    const ev = marketFeed(b).entryVol ? marketFeed(b).entryVol(Date.now()) : null;
    const ub = Number(b.quote?.upBid), db = Number(b.quote?.downBid);
    const ik = Number.isFinite(ub) && Number.isFinite(db) && ub > 0 && db > 0 ? Math.round((100 - ub - db) * 10) / 10 : null;
    if (ev || ik !== null) b.open.entryVol = { ...(ev || {}), impliedSpreadC: ik };
  } catch {}
  try { // v339 record only: regime label V2 and flow at the buy. Nothing here changes whether or when the bot buys or sells.
    const snapObs=observationFeed(b).snapshot(),candles=snapObs?.candles||null;
    const m2=marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),cf=marketFeed(b).candleFeed.snapshot(at);
    const cc=b.showContractCounter?contractCounter.snapshot(envOf(b),b.market):null,rc=cc?.flow?.recent||null;
    b.open.entryRegime={at,observationOnly:true,regime:Observations.regimeV2(candles,at),
      flow:{buyPct15s:m2?.buyPct15s??null,sellPct15s:m2?.sellPct15s??null,totalVol15s:m2?.totalVol15s??null,cvd15s:m2?.cvd15s??null,venueDispersionUsd:m2?.venueDispersionUsd??null},
      burst:{intraMinuteRangeUsd:cf?.intraMinuteRangeUsd??null,burst3sUsd:cf?.burst3sUsd??null},
      strictChop:ChopBuy.strictView(b.open.entryNowChop||volatilitySnapshot(b,at).chop||null),
      contractFlow:rc?{upPercent:rc.upPercent??null,usdUpPercent:rc.usdUpPercent??null,n:rc.n??null}:null};
  } catch {}
  observeVolatility(b,at);
  const {switches,chop,atr,timeLeftSeconds}=volatilitySnapshot(b,at);
  if(chop){
    b.open.entryNowChop=chop;
    const label=b.open.mode==='paper'?'Paper':'Live';
    addLog(b,`${label} entry Now chop: ${chop.label}${chop.score==null?'':` (${chop.score}/100)`}`+
      `${chop.reason?`. ${chop.reason}`:''}`);
  }
  if(switches.atr||switches.timeLeft){
    b.open.entryVolatility={at,observationOnly:true,...(atr?{atr}:{}),
      ...(switches.timeLeft?{timeLeftSeconds}:{})};
    // The existing Paper chop entry log remains unchanged for old batches.
    if(atr||!chop){
      const labels=[atr&&`ATR ${atr.label.replaceAll('_',' ').toLowerCase()}`,
        switches.timeLeft&&(timeLeftSeconds===null?'Time left unavailable':`${timeLeftSeconds}s left in market`)].filter(Boolean);
      addLog(b,`Entry volatility observation: ${labels.join(' · ')}.`);
    }
  }
}

function ledgerBuy(b, f) {
  if (!f || !(f.filled > 0)) return;
  setImmediate(()=>{try{appendLedger(TradeLedger.buyRow(b,f));}catch{}});
  const side = f.side, t = b.market.ticker;
  if (b.open && (b.open.ticker !== t || b.open.side !== side)) { b.pendingSettle.push({ ...b.open, at: Date.now() }); b.open = null; }
  if (!b.open) {
    Entry.record(b).entries += 1;
    b.open = { ticker: t, side, count: 0, avg: 0, fee: 0, closeTime: b.market.closeTime, mode: b.settings.mode, startedAt: Date.now() };
    b.open.tradeId=crypto.randomUUID();b.open.realizedPnl=0;b.open.entryCostTotal=0;
    if(f.confirmedPaperBuy===true)PaperPair.opened(b.paperMarketPair,b.market,b.open);
    b.open.entryProfile = Profiles.entryTag(b, defaultsFor(b));
    if(b.settings.nowEntry?.enabled)
      b.open.nowEntryConfig=NowEntry.validate(b.settings.nowEntry);
    const m=marketFeed(b).snapshot(b.market.strike,b.quote?.ts);
    b.open.entryNow=m.ready&&Number.isFinite(m.nowDiff)?m.nowDiff:null;
    try{annotateVolatilityEntry(b);}catch{} // Never interrupt bookkeeping for a fill.
    try{ // Read-only record of the four dashboard price figures at entry.
      const ps=PriceSnap.build(m,typeof indexFeed!=='undefined'?indexFeed.snapshot(b):null,Date.now());
      if(ps){b.open.entryPrices=ps;addLog(b,`Entry prices (${side==='yes'?'UP':'DOWN'}): ${PriceSnap.label(ps)}`,'info');}
    }catch{}
    try{ // Read-only record of dollar and last-60s contract flow at entry. Never used in a decision.
      const fl=EntryFlow.build(side,b.showContractCounter?contractCounter.snapshot(envOf(b),b.market):null,Date.now());
      if(fl){b.open.entryFlow=fl;addLog(b,`Entry flow (${side==='yes'?'UP':'DOWN'}): ${EntryFlow.label(fl)}`,'info');}
    }catch{}
    try{ // Read-only record of the contract tally and price favorite at entry.
      const tl=EntryTally.build(side,b.showContractCounter?contractCounter.snapshot(envOf(b),b.market):null,b.quote,Date.now());
      if(tl){b.open.entryTally=tl;
        addLog(b,`Entry tally: ${EntryTally.label(tl)}`+(tl.tallyUpPct==null?(b.showContractCounter?' (tally not ready or older than 20s)':' (tally not available; turn on Show live contract flow)'):` (UP ${tl.tallyUpPct}% / DOWN ${tl.tallyDownPct}%, ask UP ${tl.upAsk??'-'} / DOWN ${tl.downAsk??'-'})`)+'.');}
    }catch{}
    if(b.settings.lineTrail?.[(side==='yes'?'up':'down')+'Enabled']===true)
      b.open.lineTarget=b.market.strike;
    const following=Following.validate(b.settings.following);
    if(following[(side==='yes'?'up':'down')+'Mode']==='volatility'){
      const bars=atrFeed(b).snapshot();
      b.open.followingEntry={atr:bars.atr,observedAt:bars.observedAt,
        at:b.open.startedAt,source:'Coinbase closed 1m simple-mean TR14'};
    }
    persist();
    try { updateExitDecision(b,m,side==='yes'?'UP':'DOWN',Date.now()); } catch (e) { addLog(b, 'Post-fill exit check warning: ' + e.message, 'warn'); }
  }
  const o = b.open, n = o.count + f.filled;
  // Only the Paper execution branch can supply this provenance. Historical
  // positions without it are not backfilled from quotes or an inferred basis.
  if(b.settings.mode==='paper'&&f.confirmedPaperBuy===true&&o.count===0&&Number.isFinite(f.fee)&&f.fee>=0)
    o.netProfitPaperEntryPrice=f.px;
  else if(Object.hasOwn(o,'netProfitPaperEntryPrice'))delete o.netProfitPaperEntryPrice;
  o.entryCostTotal=(o.entryCostTotal??o.avg*o.count+o.fee)+f.px*f.filled+f.fee;
  o.avg = (o.avg * o.count + f.px * f.filled) / n; o.count = n; o.fee += f.fee;
  persist();
}
function ledgerSell(b, f, how, observePostBail=recordPostBail) {
  const o = b.open;
  if (!o || !f || !(f.filled > 0) || o.ticker !== b.market?.ticker) return;
  const q = Math.min(o.count, f.filled);
  const entryFee = o.fee * (q / o.count);
  const pnl = (f.px - o.avg) * q - f.fee * (q / f.filled) - entryFee;
  o.realizedPnl=(o.realizedPnl||0)+pnl;
  try{appendLedger(TradeLedger.sellRow(b,f,how,pnl));}catch{}
  const entryRecord = Entry.record(b);
  const soldAt=Date.now(),m=marketFeed(b).snapshot(b.market.strike,b.quote?.ts);
  const completed=q>=o.count-1e-9;
  const sale=Entry.recordSale(b,{side:o.side,filled:q,px:f.px},
    m.ready&&Number.isFinite(m.nowDiff)?m.nowDiff:null,completed,soldAt);
  if(how==='timed percentage cash-out'&&b.settings.rules[(o.side==='yes'?'up':'down')+'CashoutStopReentry']!==false)
    o.cashoutLock=true;
  const exitAudit=ExitAudit.fill(o,{now:soldAt,count:q,price:f.px,pnl,completed,mode:b.settings.mode});
  const holdSeconds = Number.isFinite(o.startedAt) ? Math.max(1, Math.round((soldAt - o.startedAt) / 1000)) : null;
  let exitPricesNow=null;
  try{exitPricesNow=PriceSnap.build(m,typeof indexFeed!=='undefined'?indexFeed.snapshot(b):null,soldAt);
    if(exitPricesNow)addLog(b,`Exit prices (${o.side==='yes'?'UP':'DOWN'}): ${PriceSnap.label(exitPricesNow)}`,'info');}catch{}
  let sellInfo=null;
  try{ // v339 record only: how stale the quote was and how long each sell step took. The $45 line is a guess shown for review, not a rule.
    const T=b._sellTiming||null,vel=Number.isFinite(m?.binanceVel3s)?m.binanceVel3s:null;
    sellInfo={quoteAgeMs:Number.isFinite(b.quote?.ts)?Math.max(0,soldAt-b.quote.ts):null,ready:m?.ready===true,binanceVel3s:vel,
      fastExit45WouldFire:vel===null?null:(o.side==='yes'?vel<=-45:vel>=45),
      timing:T?{attempt:T.attempt,quoteMs:T.q&&T.a?T.q-T.a:null,positionMs:T.p&&T.q?T.p-T.q:null,decisionToOrderMs:T.o&&T.a?T.o-T.a:null,orderMs:T.d&&T.o?T.d-T.o:null}:null};
    b._sellTiming=null;
  }catch{}
  const exitReason = b.guardDecision?.reason || how;
  recordResult(b, { ticker: o.ticker, side: o.side, count: q, entry: c2(o.avg), exit: f.px, how, holdSeconds,
    entryMin: TradeLog.entryMinutes(o.startedAt, o.ticker === b.market?.ticker ? b.market?.openTime : NaN, o.closeTime), profile: activeProfileName(b), cm150Peak: Number.isFinite(o.peakRealNet)?Math.round(o.peakRealNet*100)/100:null, cm150Trough: Number.isFinite(o.troughRealNet)?Math.round(o.troughRealNet*100)/100:null, cm150Armed: o.cm150Armed===true, cm150BeArmed: o.cm150BeArmed===true, peakNetProfit: o.peakNetProfit ?? null, exitReason, fees: entryFee + f.fee * (q / f.filled), pnl,
    tradeId:o.tradeId||`${o.mode||b.settings.mode}:${o.ticker}:${o.startedAt||0}`,
    completed,tradePnl:o.realizedPnl,soldNow:sale.now,soldNowAt:soldAt,
    ...(o.entryTally?{entryTally:o.entryTally}:{}),
    ...(o.entryPrices?{entryPrices:o.entryPrices}:{}),
    ...(o.entryFlow?{entryFlow:o.entryFlow}:{}),
    ...(o.entryVol?{entryVol:o.entryVol}:{}),
    ...(PathRec.compact(o)?{path:PathRec.compact(o)}:{}),
    ...(exitPricesNow?{exitPrices:exitPricesNow}:{}),
    ...(o.entryNowChop?{entryNowChop:o.entryNowChop}:{}),
    ...(o.entryVolatility?{entryVolatility:o.entryVolatility}:{}),
    ...(o.entryRegime?{entryRegime:o.entryRegime}:{}),
    ...(sellInfo?{sellInfo}:{}),
    entryProfile: o.entryProfile || null, exitSettings: Profiles.snapshot(b.settings),exitAudit });
  o.count -= q; o.fee -= entryFee;
  if (o.count <= 1e-9) {
    try{ // Read-only: follow this contract's bid after the sell. Does not affect any decision.
      (b.postExitTrackers=b.postExitTrackers||[]);
      PostExit.track(b.postExitTrackers,{tradeId:o.tradeId||`${o.mode||b.settings.mode}:${o.ticker}:${o.startedAt||0}`,ticker:o.ticker,side:o.side,soldAt,soldPx:f.px});
    }catch{}
    if(o.cashoutLock)entryRecord.cashoutLocked=true;
    b.open = null;
    entryRecord.lastSellAt = soldAt;
    b.entrySignals = {};
  }
  persist();
  // Only finalized automatic Paper exits. Never await telemetry or reuse the live bot
  // object: another market or position may be active by the next checkpoint.
  if(observePostBail&&completed&&o.mode==='paper'&&b.phase==='SELLING'&&b.guardDecision?.exitKind==='bounce-bail'){
    const fill={mode:'paper',exitKind:'bounce-bail',tradeId:o.tradeId,ticker:o.ticker,
      side:o.side==='no'?'DOWN':'UP',count:q,soldAt,closeTime:o.closeTime,
      entryCostUsd:o.avg*q+entryFee,exitPriceUsd:f.px,actualSellFeeUsd:f.fee*(q/f.filled),actualNetUsd:pnl};
    setImmediate(()=>observePostBail(fill)).unref();
  }
}
async function settleLedger(b) {
  if (!b.pendingSettle.length || Date.now() - b.lastSettleCheck < 10000) return;
  b.lastSettleCheck = Date.now();
  for (const it of [...b.pendingSettle]) {
    if (Date.now() < (it.closeTime || 0) + 15000) continue;
    if(b.root&&!matchesMarket(b.settings.asset,it.ticker))continue;
    try {
      const r = await kalshi(envOf(b), 'GET', `/markets/${it.ticker}`, { creds: readCreds(b) });
      if(b.root&&r.market?.ticker!==it.ticker)continue;
      const res = r.market?.result;
      if (res !== 'yes' && res !== 'no') continue;
      const won = res === it.side, payout = won ? it.count : 0;
      b.pendingSettle = b.pendingSettle.filter((x) => x !== it);
      const prevMode = b.settings.mode; b.settings.mode = it.mode || prevMode;
      recordResult(b, { ticker: it.ticker, side: it.side, count: it.count, entry: c2(it.avg), exit: payout ? 1 : 0,
        entryMin: TradeLog.entryMinutes(it.startedAt, NaN, it.closeTime), profile: activeProfileName(b),
        cm150Peak: Number.isFinite(it.peakRealNet)?Math.round(it.peakRealNet*100)/100:null, cm150Trough: Number.isFinite(it.troughRealNet)?Math.round(it.troughRealNet*100)/100:null, cm150Armed: it.cm150Armed===true, cm150BeArmed: it.cm150BeArmed===true,
        how: won ? 'won' : 'lost', fees: it.fee, pnl: payout - it.avg * it.count - it.fee,
        completed:true,tradeId:it.tradeId,
        tradePnl:payout-it.avg*it.count-it.fee+(it.realizedPnl||0),
        ...(it.entryTally?{entryTally:it.entryTally}:{}),
        ...(it.entryPrices?{entryPrices:it.entryPrices}:{}),
        ...(it.entryFlow?{entryFlow:it.entryFlow}:{}),
        ...(it.entryVol?{entryVol:it.entryVol}:{}),
        ...(PathRec.compact(it)?{path:PathRec.compact(it)}:{}),
        ...(it.entryNowChop?{entryNowChop:it.entryNowChop}:{}),
        ...(it.entryVolatility?{entryVolatility:it.entryVolatility}:{}),
        ...(it.entryRegime?{entryRegime:it.entryRegime}:{}),
        ...(it.sellInfo?{sellInfo:it.sellInfo}:{}),
        entryProfile: it.entryProfile || null,
        ...(it.exitAudit?{exitAudit:structuredClone(it.exitAudit)}:{}) });
      b.settings.mode = prevMode;
    } catch {}
  }
}

// ---------- bot ----------
const bots = {};
const coinBots=new Map();
const allBots=()=>Object.values(bots).flatMap(root=>[root,...(coinBots.get(root)?.values()||[])]);

function newBot(id,asset='BTC',root=null) {
  const saved = (asset==='BTC'? store[id] : store[id]?.coinWorkspaces?.[asset]) || {};
  const defaults=defaultsFor({settings:{asset}});
  const rules={...(asset==='BTC'?{}:defaults.rules),...saved.settings?.rules};
  const b = {
    id,root,coinReviewed:saved.coinReviewed===true,showContractCounter:saved.showContractCounter===true,
    observationOptions:Object.fromEntries(['paper','live'].filter(m=>saved.observationOptions?.[m])
      .map(m=>[m,Observations.options(m,saved.observationOptions[m])])),
    chopBuyOptions:Object.fromEntries(['paper','live'].filter(m=>saved.chopBuyOptions?.[m])
      .map(m=>[m,ChopBuy.options(m,saved.chopBuyOptions[m])])),
    settings: { ...defaults, ...(saved.settings || {}), asset,
      rules: Guard.migrateRules(rules),
      nowEntry: NowEntry.validate(saved.settings?.nowEntry??defaults.nowEntry),
      buyConditions: BuyConditions.validate(saved.settings?.buyConditions),
      nowExit: NowExit.validate(saved.settings?.nowExit),
      netProfit: NetProfit.settings(saved.settings?.netProfit),
      safety: Safety.validate(saved.settings?.safety??defaults.safety),
      following: Following.validate(saved.settings?.following??defaults.following),
      candleReversal: Candle.validate(saved.settings?.candleReversal??defaults.candleReversal),
      lineTrail: Line.validate(saved.settings?.lineTrail??defaults.lineTrail) },
    candleReversalState:null,
    creds: saved.creds || null,
    profiles: Array.isArray(saved.profiles) ? saved.profiles : [],
    activeProfileId: saved.activeProfileId || null,
    profileUndo: saved.profileUndo || null,
    profilePaperOnly: saved.profilePaperOnly === true,
    paper: saved.paper || { cash: 1000, pos: 0, side: null, avg: 0, pnl: 0, trades: 0, wins: 0, pending: [] },
    history: saved.history || [],
    open: saved.open || null,            // this bot's own open trade {ticker, side:'yes'|'no', count, avg, fee}
    pendingSettle: saved.pendingSettle || [],
    lastSettleCheck: 0,
    running: false,
    phase: 'IDLE',
    market: null,          // {ticker, closeTime, openTime, strike, title}
    quote: null,           // {upAsk, upBid, downAsk, downBid, ts}
    position: 0,           // >0 UP (yes) contracts, <0 DOWN (no) contracts
    balance: null,
    log: [],
    lastPoll: Date.now(),
    loopActive: false,
    busy: false,
    lastPosFetch: 0,
    lastBalFetch: 0,
    lastMarketFetch: 0,
    error: null,
    sessionTicker: null,
    enteredTicker: saved.enteredTicker || null,
    entryLedger: saved.entryLedger || {},
    sellMarkers: Array.isArray(saved.sellMarkers)?saved.sellMarkers:[],
    guard: Guard.blank(),
    guardDecision: null,
    entrySignals: {},
    safetyEntries: {},
    riskLedger: saved.riskLedger || {days:{},markets:{}},
    paperMarketPair:saved.paperMarketPair?.version===1&&Array.isArray(saved.paperMarketPair.markets)?saved.paperMarketPair:PaperPair.fresh(),
    safetyStatus: null,
    book: null,
    lastBookFetch: 0,
    bookRetryAt: 0,
    nowHistory: [],
    chartTicker: null,
    armedLive: false,
  };
  // Pin this session's existing Paper-only permission before exposing shared
  // snapshots. Editing a library profile must not change another session's mode.
  if(asset==='BTC'&&sharedProfiles.enabled&&!saved.profilesShared&&saved.profiles?.find(p=>p.id===b.activeProfileId)?.paperOnly)
    b.profilePaperOnly=true;
  if(asset==='BTC'){
    sharedProfiles.attach(b);
    bots[id] = b;
    coinBots.set(b,new Map());
    for(const coin of ['ETH','SOL'])if(saved.coinWorkspaces?.[coin])getCoinBot(b,coin);
  }else{
    coinBots.get(root).set(asset,b);
    if(process.env.NODE_ENV!=='test')marketFeed(b).start();
  }
  Safety.hydrate(b.riskLedger,b.history,Date.now());
  if(b.open?.trail){ b.open.trail.since=null;b.open.trail.last=null; }
  if(b.open?.stair){ b.open.stair.since=null;b.open.stair.last=null; }
  // Never resume real-money automation after a process restart.
  if (saved.wasRunning) addLog(b, 'Restarted safely stopped. Review your position before starting.', 'warn');
  if (process.env.NODE_ENV !== 'test') ensureLoop(b);
  if (process.env.NODE_ENV!=='test'&&!global._sgWsWakeHooked) { global._sgWsWakeHooked = true; setInterval(() => { if (typeof bots !== 'undefined') for (const x of Object.values(bots || {})) { if (x && x.running && !x.busy && (x.phase === 'MONITOR_ENTRY' || x.phase === 'MONITOR_EXIT')) wakeLoop(x); } }, 60); }
  if (process.env.NODE_ENV!=='test'&&!global._sgBookRecHooked) { global._sgBookRecHooked = true; // v311
    const appendBookPath = TradeLedger.createLedger({ target: BookRec.FILE, testName: 'book-paths.test.jsonl' });
    const wsBook = new (require('./ws-book').WsBook)({ signHeaders }); // v321: read-only, recorded next to the REST book
    BookRec.start({ wsWant: (x, tk) => { try { if (envOf(x) === 'live') wsBook.want(readCreds(x), tk); } catch {} }, wsRead: (x, tk) => { try { return wsBook.read(tk); } catch { return null; } }, spotOf: x => { try { const m = marketFeed(x).snapshot(x.market?.strike, x.quote?.ts); return m && m.ready === true ? m.nowDiff : null; } catch { return null; } }, allOf: x => { try { const m = marketFeed(x).snapshot(x.market?.strike, x.quote?.ts); return m && m.ready === true ? m.targetDiff : null; } catch { return null; } }, bots: () => (typeof bots !== 'undefined' ? bots : {}), active: x => LiveTrial.active(x), version: TradeLedger.readVersion(),
      readBook: async (x, tk) => (await kalshi(envOf(x), 'GET', `/markets/${encodeURIComponent(tk)}/orderbook?depth=10`, { creds: readCreds(x) }))?.orderbook_fp,
      write: row => appendBookPath(row) }); }
  if (process.env.NODE_ENV !== 'test' && !global._sgMktRecHooked) { global._sgMktRecHooked = true; // v335: read-only whole-market record, kept only when a buy happens in the market
    const MktRec = require('./market-recorder');
    const appendMkt = TradeLedger.createLedger({ target: MktRec.FILE, testName: 'market-records.test.jsonl' }), appendMktSum = TradeLedger.createLedger({ target: MktRec.SUM_FILE, testName: 'market-summaries.test.jsonl' });
    const appendNoBuy = TradeLedger.createLedger({ target: MktRec.NOBUY_FILE, testName: 'nobuy-records.test.jsonl' }); // v338
    MktRec.start({ bots: () => bots, version: TradeLedger.readVersion(), write: r => appendMkt(r), writeSummary: r => appendMktSum(r), writeNoBuy: r => appendNoBuy(r), noBuyRoom: () => { try { return require('fs').statSync(MktRec.NOBUY_FILE).size < MktRec.NOBUY_MAX_BYTES; } catch { return true; } }, sampleOf: x => {
      try { observationFeed(x).snapshot(); } catch {} // v339: keeps the Coinbase 1m candles fresh for the regime record (public read, once per 15 s)
      const m = marketFeed(x).snapshot(x.market?.strike, x.quote?.ts), k = typeof indexFeed !== 'undefined' ? indexFeed.snapshot(x) : null, q = x.quote?.marketQuote || x.quote || {};
      return { spot: m?.coinbase, nowGap: m && m.ready === true ? m.nowDiff : null, kalshiGap: k && k.fresh ? k.nowDiff : null, upBid: q.upBid, upAsk: q.upAsk, downBid: q.downBid, downAsk: q.downAsk, binance: m?.binanceVel3s, ready: m && m.ready === true ? 1 : 0 }; } }); }
  return b;
}
function getBot(id) { return Object.hasOwn(bots,id) ? bots[id] : newBot(id); }
function getCoinBot(root,asset){
  if(asset==='BTC')return root;
  if(!Object.hasOwn(assets,asset))throw Error('Unsupported coin.');
  return coinBots.get(root).get(asset)||newBot(root.id,asset,root);
}
function workspaceStatus(b){
  const root=b.root||b,children=coinBots.get(root);
  return Object.keys(assets).map(asset=>{
    const bot=asset==='BTC'?root:children?.get(asset);
    return {asset,mode:bot?.settings.mode||'paper',running:!!bot?.running,armed:!!bot?.armedLive,
      position:!!(bot?.open||bot?.position||bot?.paper?.pos),
      settling:!!(bot?.pendingSettle?.length||bot?.paper?.pending?.length)};
  });
}
function hasSession(id){return Object.hasOwn(bots,id)||Object.hasOwn(store,id);}
function duplicateConnection(b){
  if(b.settings.mode==='paper')return null;
  const fp=connectionFingerprint(b.creds);if(!fp)return null;
  return allBots().find(other=>other!==b&&other.running&&
    other.settings.mode===b.settings.mode&&connectionFingerprint(other.creds)===fp)||null;
}
function otherActiveBot(b){
  if(!SINGLE_AUTOMATION_LOCK)return null;
  return allBots().find(other=>other!==b&&
    (other.running||other.armedLive||['BUYING','SELLING','MANUAL'].includes(other.phase)))||null;
}
function singleBotBlocked(res,b){
  const other=otherActiveBot(b);
  if(!other)return false;
  send(res,409,{code:'ANOTHER_BOT_ACTIVE',
    error:`Another ${other.settings.asset} bot is running, armed, or finishing an order. Stop it before starting or arming another bot.`});
  return true;
}

const appendTradeJournal=require('./trade-journal').createJournal();
function addLog(b, msg, kind = 'info') {
  try {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      market: b?.market?.ticker || null,
      kind,
      msg,
      fv: b?.fairValue || null,
      quote: b?.quote ? { up: [b.quote.upBid, b.quote.upAsk], dn: [b.quote.downBid, b.quote.downAsk] } : null
    }) + "\n";
    appendTradeJournal(line);
  } catch {}
  b.log.push({ t: Date.now(), msg, kind });
  if (b.log.length > 200) b.log.splice(0, b.log.length - 200);
}

// Sign public reads with the user's key when it matches the environment (higher per-account rate limit)
function readCreds(b) { return b.creds && (b.creds.env || 'live') === envOf(b) ? b.creds : undefined; }
function tradeCreds(b) { return b.settings.mode !== 'paper' ? readCreds(b) : undefined; }
function envOf(b) { return b.settings.mode === 'demo' ? 'demo' : 'live'; }
function remainingSec(b) { return b.market ? Math.floor((b.market.closeTime - Date.now()) / 1000) : null; }

async function findMarket(b) {
  const asset=b.settings.asset,series=assets[asset]?.series;
  if(!series)throw Error('Unsupported coin; no market selected.');
  const r = await kalshi(envOf(b), 'GET', `/markets?series_ticker=${series}&status=open&limit=20&_=${Date.now()}`, { creds: readCreds(b) });
  const now = Date.now();
  const list = (r.markets || [])
    .map((m) => ({
      ticker: m.ticker, eventTicker: m.event_ticker, closeTime: Date.parse(m.close_time), openTime: Date.parse(m.open_time), exchangeIndex: m.exchange_index,
      strike: m.floor_strike, title: m.title, sub: m.yes_sub_title,
    }))
    .filter((m) => m.closeTime > now && m.openTime <= now &&
      (asset==='BTC'||(matchesMarket(asset,m.ticker)&&matchesMarket(asset,m.eventTicker))))
    .sort((a, c) => a.closeTime - c.closeTime);
  return list[0] || null;
}

// v312: while a trial position is open and the switch is on, replace the shown bid and ask with the real order book.
// Read at most every 400 ms; a failed read leaves the shown quote in place and is logged (rate-limited).
async function overlayRealBook(b) {
  const now = Date.now(), c = b._rbCache;
  try {
    let rb;
    if (c && c.ticker === b.market.ticker && now - c.ts < LiveTrial.DIP.bookEveryMs) rb = c;
    else {
      const ob = await kalshi(envOf(b), 'GET', `/markets/${encodeURIComponent(b.market.ticker)}/orderbook?depth=10`, { creds: readCreds(b) });
      const q = LiveTrial.realBookQuote(ob?.orderbook_fp);
      if (!q) throw new Error('Order book incomplete');
      rb = b._rbCache = { ts: Date.now(), ticker: b.market.ticker, q };
    }
    b.quote.marketQuote = { upBid: b.quote.upBid, upAsk: b.quote.upAsk, downBid: b.quote.downBid, downAsk: b.quote.downAsk };
    Object.assign(b.quote, rb.q, { source: 'book', bookTs: rb.ts, netProfitBid: { up: (rb.q.upBid / 100).toFixed(4), down: (rb.q.downBid / 100).toFixed(4) } });
  } catch (e) {
    b.quote.source = 'market';
    if (!b._rbFailAt || now - b._rbFailAt > 30000) { b._rbFailAt = now; ledger(() => TradeLedger.eventRow(b, 'real-book-read-failed', e.message)); }
  }
}
async function refreshQuote(b) {
  if (!b.market) return;
  const requestedAt=Date.now();
  let r;
  try{
    r = await kalshi(envOf(b), 'GET', `/markets/${b.market.ticker}`, { creds: readCreds(b) });
  }catch(e){
    if(ownedTrade(b)){
      ExitAudit.event(b.open,Date.now(),b.settings.mode,{type:'quote-error',requestedAt,
        error:String(e.message).slice(0,240)});
      persist();
    }
    throw e;
  }
  const receivedAt=Date.now();
  const m = r.market || {};
  if(b.settings.asset!=='BTC'&&m.ticker!==b.market.ticker){
    b.quote=null;
    throw Error('Kalshi returned a quote for a different market.');
  }
  const toCents=b.settings.asset==='BTC'?cents:fineCents;
  if(b.settings.asset!=='BTC')b.market.priceLevelStructure=m.price_level_structure;
  b.quote = {
    ticker:b.market.ticker,
    upAsk: toCents(m.yes_ask_dollars), upBid: toCents(m.yes_bid_dollars),
    downAsk: toCents(m.no_ask_dollars), downBid: toCents(m.no_bid_dollars),
    status: m.status, ts: receivedAt, requestedAt, receivedAt,
    requestLatencyMs:Math.max(0,receivedAt-requestedAt),
    // Keep contract prices unrounded for this exit, without changing the
    // legacy BTC quote/entry fields. Require an explicit market identity.
    netProfitBid:m.ticker===b.market.ticker?{
      up:m.yes_bid_dollars??null,down:m.no_bid_dollars??null,
    }:null,
  };
  if (LiveTrial.realBookOn(b) && b.open && b.open.ticker === b.market.ticker) await overlayRealBook(b); // v312: exits see the real book, not the 10-second market snapshot
  const strike = Number(m.floor_strike);
  if (m.floor_strike != null && Number.isFinite(strike)) b.market.strike = strike;
  if (m.yes_sub_title) b.market.sub = m.yes_sub_title;
  try{ // Read-only post-exit recovery record. Saves to the matching trade row; never changes a decision.
    for(const t of PostExit.observe(b.postExitTrackers,b.market.ticker,b.quote,Date.now())){
      const row=[...(b.history||[])].reverse().find(r=>r&&r.tradeId===t.tradeId);
      if(row){const had=row.postExit;row.postExit=PostExit.summary(t);
        if(t.done&&!(had&&had.complete)){addLog(b,`Post-exit (${t.side==='yes'?'UP':'DOWN'}): ${PostExit.label(t)}`,'info');persist();}
        else if(t.bid30!==null&&!(had&&had.bid30!==null)||t.bid60!==null&&!(had&&had.bid60!==null))persist();}
    }
  }catch{}
  // The contract tally used to refresh only while a phone polled the app, so overnight it went stale.
  // Keep it counting while the bot runs. This is a read-only public request and does not affect trading.
  if (b.running && b.showContractCounter && process.env.NODE_ENV !== 'test') void contractCounter.kick(envOf(b), b.market);
}

async function refreshPosition(b, force = false) {
  if (b.settings.mode === 'paper') {
    const p = b.paper;
    if (!p.pos || p.ticker !== b.market?.ticker) b.position = 0;
    else b.position = p.side === 'yes' ? p.pos : p.side === 'no' ? -p.pos : 0;
    b.balance = p.cash;
    return b.position;
  }
  if (!tradeCreds(b) || !b.market) { b.position = 0; return 0; }
  const now = Date.now();
  if (force || now - b.lastPosFetch > 2000) {
    const r = await kalshi(envOf(b), 'GET', `/portfolio/positions?ticker=${b.market.ticker}&count_filter=position`, { creds: b.creds });
    if(!Array.isArray(r?.market_positions))throw new Error('Invalid position snapshot; no position inferred.');
    const mp = r.market_positions.find((x) => x.ticker === b.market.ticker);
    const raw=mp?(mp.position_fp??mp.position):0;
    const n=typeof raw==='number'||typeof raw==='string'&&raw.trim()!==''?Number(raw):NaN;
    if(!Number.isFinite(n))throw new Error('Invalid position quantity; no position inferred.');
    b.position=n;
    b.lastPosFetch=now;
    if (n !== 0 && !b.open && b.running && b.settings.mode === 'live' && !LiveTrial.active(b)) {
      const side = n > 0 ? 'yes' : 'no';
      const cnt = Math.abs(n);
      const expCents = Number(mp?.market_exposure ?? mp?.total_traded ?? 0);
      const avgPx = cnt > 0 && expCents > 0 ? Math.max(0.05, Math.min(0.95, (expCents / 100) / cnt)) : 0.60;
      const mNow = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts);
      b.open = {
        ticker: b.market.ticker,
        side,
        count: cnt,
        avg: avgPx,
        fee: 0,
        closeTime: b.market.closeTime,
        mode: 'live',
        startedAt: now,
        tradeId: crypto.randomUUID(),
        realizedPnl: 0,
        entryCostTotal: avgPx * cnt,
        entryNow: mNow?.ready && Number.isFinite(mNow.nowDiff) ? mNow.nowDiff : null
      };
      addLog(b, `Synced live ${side === 'yes' ? 'UP' : 'DOWN'} ${cnt}x position (~${Math.round(avgPx * 100)}¢ avg) into active strategy management.`, 'good');
      persist();
    }
  }
  if (force || now - b.lastBalFetch > 3500) {
    b.lastBalFetch = now;
    try {
      const bal = await kalshi(envOf(b), 'GET', '/portfolio/balance', { creds: b.creds });
      b.balance = bal.balance_dollars != null ? parseFloat(bal.balance_dollars) : (bal.balance != null ? bal.balance / 100 : null);
    } catch (e) { /* non-fatal */ }
  }
  return b.position;
}

function entrySignalChanged(message) {
  return Object.assign(new Error(message), { code: 'ENTRY_SIGNAL_CHANGED' });
}
function checkBuySafety(b,side,count,automatic) {
  try { assertSafeBuy(b,side,count,automatic); }
  catch(e) { if(automatic)throw entrySignalChanged(e.message);throw e; }
}

// ---------- v295 capped Live trial helpers ----------
function trialHalt(b, reason) {
  if (!b.liveTrial || b.liveTrial.halt) return;
  b.liveTrial.halt = reason;
  ledger(() => TradeLedger.eventRow(b, 'halt', reason));
  addLog(b, `LIVE TRIAL HALTED: ${reason} New buys stopped. Exits stay monitored until flat, then the bot stops and disarms.`, 'bad');
  persist();
}
async function trialCashCheck(b, need) {
  const idx = b.market?.exchangeIndex;
  if (!Number.isInteger(idx)) throw new Error('Market balance location is unknown. No buy sent.');
  const bal = await kRetry(() => kalshi(envOf(b), 'GET', '/portfolio/balance', { creds: b.creds }));
  const have = LiveTrial.shardCash(bal, idx);
  if (have == null) throw new Error('Cash for this market could not be verified. No buy sent.');
  ledger(() => TradeLedger.cashRow(b, { when: 'buy-check', shardCash: have, totalCash: Number(bal?.balance_dollars) }));
  if (have >= need) return;
  // v300: top up only this market's balance, only by the shortfall, from your own other balances.
  const short = need - have, T = LiveTrial.LIMITS;
  if (short > T.maxTransferDollars) throw new Error(`Shortfall $${short.toFixed(2)} is above the $${T.maxTransferDollars} per-transfer limit. No buy sent.`);
  b.liveTrial.moved = b.liveTrial.moved || 0;
  if (b.liveTrial.moved + short > T.maxTransferTotal) throw new Error(`Trial transfers would pass $${T.maxTransferTotal} in total. No buy sent.`);
  const rows = (Array.isArray(bal.balance_breakdown) ? bal.balance_breakdown : []).filter(x => x.exchange_index !== idx && Number(x.balance) > 0);
  let left = short;
  for (const src of rows) {
    if (left <= 0.00005) break;
    const take = Math.min(left, Number(src.balance));
    const centicents = Math.ceil(take * 10000);
    if (centicents < 1) continue;
    await kalshi(envOf(b), 'POST', '/portfolio/intra_exchange_instance_transfer', { creds: b.creds, body: {
      client_transfer_id: crypto.randomUUID(), source: 'event_contract', destination: 'event_contract', amount: centicents,
      source_exchange_shard: src.exchange_index, destination_exchange_shard: idx } });
    b.liveTrial.moved += centicents / 10000;
    ledger(() => TradeLedger.transferRow(b, { fromShard: src.exchange_index, toShard: idx, amount: centicents / 10000, before: have, need }));
    addLog(b, `Live trial moved $${(centicents / 10000).toFixed(2)} from balance ${src.exchange_index} into this market's balance.`, 'info');
    left -= centicents / 10000;
  }
  if (left > 0.005) throw new Error(`Other balances cannot cover the shortfall ($${short.toFixed(2)}). No buy sent.`);
  for (let i = 0; i < 10; i++) { // transfers settle asynchronously
    await sleep(700);
    const again = LiveTrial.shardCash(await kalshi(envOf(b), 'GET', '/portfolio/balance', { creds: b.creds }), idx);
    if (again != null && again >= need) return;
  }
  trialHalt(b, 'Transfer was sent but the market balance did not show the cash.');
  throw new Error('Transfer was sent but the balance did not update. Trial halted. No buy sent.');
}
async function verifyOrderFills(b, r, tside, filled, px) {
  if (!r?.order_id) return { ok: false, reason: 'The order response has no order id.' };
  const end = Date.now() + LiveTrial.LIMITS.fillsWaitMs;
  let last = { ok: false, reason: 'No fill record found for the order.' };
  while (Date.now() < end) {
    try {
      const page = await kalshi(envOf(b), 'GET', `/portfolio/fills?order_id=${encodeURIComponent(r.order_id)}`, { creds: b.creds });
      last = LiveTrial.verifyFills({ side: tside, respFilled: filled, respPx: px, fills: page?.fills });
      if (last.ok) { ledger(() => TradeLedger.fillsRow(b, r.order_id, page?.fills)); return last; }
    } catch (e) { last = { ok: false, reason: `Fill lookup failed: ${e.message}` }; }
    await sleep(500);
  }
  return last;
}
// Runs every tick while the trial is on. Blocks new buys on any mismatch; stops and disarms once flat.
function trialWatch(b) {
  const t = b.liveTrial; if (!t || !b.running) return;
  const o = ownedTrade(b);
  const why = LiveTrial.mismatch({ owned: !!o, exchange: b.position, recordedCount: o?.count, recordedSide: o ? ownedSide(b) : null, heldSide: heldSide(b) });
  if (why) {
    if (!t.mismatchSince) ledger(() => TradeLedger.eventRow(b, 'mismatch-start', `${why} exchange=${b.position} recorded=${o?.count ?? 0}`));
    t.mismatchSince = t.mismatchSince || Date.now();
    if (Date.now() - t.mismatchSince > LiveTrial.LIMITS.mismatchGraceMs) trialHalt(b, why);
  } else {
    if (t.mismatchSince) ledger(() => TradeLedger.eventRow(b, 'mismatch-cleared', `after ${Math.round((Date.now() - t.mismatchSince) / 1000)}s`));
    t.mismatchSince = null;
  }
  if (t.halt && !b.open && b.position === 0 && !['BUYING', 'SELLING'].includes(b.phase)) {
    b.running = false; b.armedLive = false; b.phase = 'IDLE';
    ledger(() => TradeLedger.eventRow(b, 'halt-stop', `Stopped and disarmed after halt: ${t.halt}`));
    addLog(b, 'Live trial halted and flat. Bot stopped and disarmed.', 'bad'); persist();
  }
}

// Place an immediate-or-cancel order. The optional attempt record is set BEFORE
// any buy mutation/submission, never inferred from an error string or response.
async function placeOrder(b, side, action, count, submission = null, exitKind = null) {
  const q = b.quote; const s = b.settings;
  const isNetProfit=exitKind==='net-profit';
  let netPlan=null;
  if(isNetProfit){
    // Never let this exit fall through to the normal live/legacy sell path.
    if(s.mode!=='paper')throw Error('Net profit execution is Paper-only. No order sent.');
    if(action!=='sell'||b.phase!=='SELLING'||
      b.guardDecision?.exitKind!=='net-profit'||!b.running)
      throw Error('Net profit execution requires an active selling decision.');
    netPlan=paperNetProfitPlan(b,side,Date.now());
    if(!netPlan||netPlan.count!==count)throw Error('Net profit basis, liquidity or target changed. No sale made.');
  }
  if(s.asset!=='BTC'){
    if(!matchesMarket(s.asset,b.market?.ticker)||q?.ticker!==b.market?.ticker)
      throw Error('No matching coin market and quote. No order sent.');
    if(!['active','open'].includes(q.status)||!(remainingSec(b)>=0))
      throw Error('This coin market is not open for orders.');
    if(action==='buy'&&!b.coinReviewed)throw Error('Review this coin’s trading setup before buying.');
  }
  if (Profiles.paperOnly(b, defaultsFor(b)) && s.mode !== 'paper') throw new Error('The loaded trial profile is Paper-only. No exchange order sent.');
  if (!q) throw new Error('No quote');
  if (!b.running && b.phase !== 'MANUAL') throw new Error('Bot was stopped. No new order sent.');
  const checkEntryWindow=()=>{
    if(action!=='buy')return;
    if(b.settings.lateRideEnabled!==false&&lateRideSide(b,marketFeed(b).snapshot(b.market?.strike,q.ts))===side)return;
    const w=EntryWindow.evaluate(b.settings,b.market,Date.now());
    if(!w.allowed)throw entrySignalChanged(w.reason+' No buy sent.');
  };
  const checkChopBuy=()=>{
    if(action!=='buy'||b.phase==='MANUAL')return;
    if(b.whaleAlert&&(Date.now()-b.whaleAlert.at)<=20000){
      const waitSec=Math.ceil((20000-(Date.now()-b.whaleAlert.at))/1000);
      throw entrySignalChanged(`Whale alert cooldown (${waitSec}s left): pausing new buys until orderbook stabilizes (${b.whaleAlert.message}).`);
    }
    const isContraNow=contrarianScalpSide(b,marketFeed(b).snapshot(b.market?.strike,q.ts))===side;
    const d=isContraNow?{allowed:true}:chopBuyDecision(b,side,Date.now(),true);
    if(!d.allowed)throw entrySignalChanged(d.reason+' No buy sent.');
    if(b.book&&b.book.ticker===b.market?.ticker){
      const ownBids=side==='UP'?b.book.yesBids:b.book.noBids;
      const oppBids=side==='UP'?b.book.noBids:b.book.yesBids;
      const entryCents=side==='UP'?q.upAsk:q.downAsk;
      if(Array.isArray(ownBids)&&Array.isArray(oppBids)&&Number.isFinite(entryCents)){
        const supportQty=ownBids.slice(0,3).reduce((sum,l)=>sum+(Number(l.qty)||0),0);
        // Opposing bids at p_opp correspond to asks on our side at (100 - p_opp)
        const nearWalls=oppBids.filter(l=>{
          const askCents=100-(Number(l.price)*100);
          return askCents>=entryCents-0.5&&askCents<=entryCents+3.5;
        });
        const wallQty=nearWalls.reduce((sum,l)=>sum+(Number(l.qty)||0),0);
        if(wallQty>=350||(wallQty>=150&&supportQty>0&&wallQty>=supportQty*6)){
          const msg=`Whale wall: ${Math.round(wallQty)} opposing contracts blocking ${side} within 3¢ of ask`;
          b.whaleAlert={type:'WALL',message:msg,at:Date.now()};
          throw entrySignalChanged(`Whale wall guard: ${msg} (support ${Math.round(supportQty)}). No buy sent.`);
        }
      }
    }
  };
  checkEntryWindow();
  if (action === 'buy' && (remainingSec(b) == null || remainingSec(b) <= 5)) throw new Error('No new entries in the final five seconds.');
  if (Date.now() - q.ts > 10000) throw new Error('Quote is stale. No order sent.');
  if(action==='buy'&&b.phase!=='MANUAL'){
    const askDollars=(side==='UP'?q.upAsk:q.downAsk)/100;
    const maxRiskDollars=Number(s.maxRiskDollars||10);
    if(Number.isFinite(askDollars)&&askDollars>0&&maxRiskDollars>0){
      const eqCount=Math.max(1,Math.floor(maxRiskDollars/askDollars));
      if(eqCount<count){
        count=eqCount;
      }
    }
  }
  if(action==='buy')checkBuySafety(b,side,count,b.phase!=='MANUAL'||s.nowEntry?.enabled);
  const requirePriceSignal = action === 'buy' && (s.nowEntry?.enabled||b.phase !== 'MANUAL'&&s.entryMethod !== 'spread');
  if (requirePriceSignal) {
    const signal = isCrowdMomentum150Profile(b)?{passed:true,side}:automaticBuySignal(b,marketFeed(b).snapshot(b.market?.strike,q.ts),side);
    if (!signal.passed) throw entrySignalChanged(`Automatic buy blocked: ${signal.reason}`);
  }
  if(!(b.smoothRules?.mode==='pure'||(b._smoothInstantLock&&b._smoothInstantLock.side===side&&(Date.now()-b._smoothInstantLock.ts)<=3000)))checkChopBuy();
  if (b.settings.mode !== 'paper' && !b.armedLive) throw new Error('Arm trading in this copy first.');
  const expected = netPlan?netPlan.price*100:
    side === 'UP' ? (action === 'buy' ? q.upAsk : q.upBid) : (action === 'buy' ? q.downAsk : q.downBid);
  if (!Number.isFinite(expected) || expected <= 0 || expected >= 100) throw new Error('No executable quote.');
  const slip = Number(s.slippage) || 0;
  // V2 endpoint quotes everything in YES price. bid = buy YES / sell NO; ask = sell YES / buy NO.
  let bookSide, yesPrice;
  let useMaker = action === 'buy' && s.makerEntry === true && s.mode !== 'paper';
  if (submission?.isLateRide || (submission?.attempt || 1) >= 2) useMaker = false;
  if (side === 'UP' && action === 'buy') {
    bookSide = 'bid';
    yesPrice = useMaker ? Math.max(1, Math.min(q.upAsk - 1, q.upBid + Math.min(slip, Math.max(0, q.upAsk - q.upBid - 1)))) : (q.upAsk + slip);
  }
  else if (side === 'UP' && action === 'sell') { bookSide = 'ask'; const sSlip = Math.max(slip, 6); yesPrice = isNetProfit ? (netPlan.minPrice * 100) : Math.max(1, q.upBid - sSlip); }
  else if (side === 'DOWN' && action === 'buy') {
    bookSide = 'ask';
    const makerDown = Math.max(1, Math.min(q.downAsk - 1, q.downBid + Math.min(slip, Math.max(0, q.downAsk - q.downBid - 1))));
    yesPrice = 100 - (useMaker ? makerDown : (q.downAsk + slip));
  }
  else { bookSide = 'bid'; const sSlip = Math.max(slip, 6); yesPrice = 100 - (isNetProfit ? (netPlan.minPrice * 100) : Math.max(1, q.downBid - sSlip)); }
  const orderYesPrice=()=>{
    if(s.asset==='BTC')return priceStr(yesPrice);
    const tapered=b.market.priceLevelStructure==='tapered_deci_cent';
    const min=tapered?0.1:1,max=100-min;
    // A buy limit rounds down; a sell limit rounds up. Never expand slippage.
    const bounded=Math.min(max,Math.max(min,yesPrice));
    const scale=tapered&&(bounded<=10||bounded>=90)?10:1;
    const ticks=bookSide==='bid'?Math.floor(bounded*scale+1e-8):Math.ceil(bounded*scale-1e-8);
    return (ticks/scale/100).toFixed(tapered?4:2);
  };
  const execNoPrice = (c) => (side === 'DOWN' ? 100 - c : c);
  const recheckMonitorSell=()=>{
    if(action!=='sell'||b.phase!=='SELLING'||
      (b.guardDecision?.exitKind!=='contract-volume'&&!b.settings.nowExit?.enabled&&!Candle.validate(s.candleReversal)[(side==='UP'?'up':'down')+'Enabled']&&
        !Line.validate(s.lineTrail)[(side==='UP'?'up':'down')+'Enabled']))return;
    if(!ownedTrade(b)||ownedSide(b)!==side)throw Error('No matching strategy-owned position to sell.');
    const d=updateExitDecision(b,marketFeed(b).snapshot(b.market.strike,b.quote?.ts),side,Date.now());
    if(d.action!=='SELL'||!b.running)throw Error('Automatic sell conditions changed before submission. No sell sent.');
  };

  if (s.mode === 'paper') {
    checkEntryWindow();
    if(!isNetProfit)recheckMonitorSell();
    const p = b.paper;
    // Crowd Momentum Paper fills are moved against us (default 1c per side) so results are not a best case.
    const fill = isCrowdMomentum150Profile(b) ? Cm150Exit.paperFill(expected, action, s.cm150PaperSlipCents) : expected;
    if (fill == null || fill <= 0) throw new Error('No liquidity at this moment');
    if (action === 'buy') {
      const _pFeeIn = feeFor(count, fill / 100);
      const cost = ((fill * count) / 100) + _pFeeIn;
      if (cost > p.cash) throw new Error('Not enough paper cash');
      if (p.pos) throw new Error('Paper position already exists.');
      if(submission)submission.attempted=true;
      p.cash -= cost; p.pos = count; p.side = side === 'UP' ? 'yes' : 'no'; p.avg = fill; p.ticker = b.market.ticker;
      p.entryCost = cost;
    } else {
      if (!p.pos || p.side !== (side === 'UP' ? 'yes' : 'no')) throw new Error('No matching position to close.');
      count = Math.min(count, p.pos);
      const token=ExitAudit.submitted(b.open,{now:Date.now(),count,price:fill/100,
        execution:'paper',exitKind:b.phase==='SELLING'?b.guardDecision?.exitKind:'manual'});
      const proceeds = netPlan?netPlan.gross-netPlan.fee:(((fill * count) / 100) - feeFor(count, fill / 100));
      // Consume only the sold share of the remaining fee-inclusive Paper cost.
      // Older positions without entryCost retain their historical average basis.
      const basis=Number.isFinite(p.entryCost)?p.entryCost:p.avg*p.pos/100;
      const soldBasis=basis*(count/p.pos);
      const pnl = proceeds - soldBasis;
      p.entryCost=basis-soldBasis;
      p.cash += proceeds; p.pnl += pnl; p.trades += 1; if (pnl > 0) p.wins += 1;
      addLog(b, `Paper P&L on close: ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`, pnl >= 0 ? 'good' : 'bad');
      p.pos -= count;
      if (!p.pos) { p.side = null; p.avg = 0; }
      ExitAudit.response(b.open,token,Date.now(),{filled:count});
      if(isNetProfit)netProfitBooks.delete(b);
    }
    if (process.env.NODE_ENV !== 'test') void (async () => { // v310: log only. What the real book looked like next to this simulated Paper fill.
      const tk = b.market?.ticker, tSim = Date.now();
      try {
        const x = await readPublicBook(tk);
        ledger(() => TradeLedger.bookRow(b, { when: 'paper-fill', action, ticker: tk, side, fillCents: fill, quotedAskCents: side === 'UP' ? q.upAsk : q.downAsk,
          quotedBidCents: side === 'UP' ? q.upBid : q.downBid, quoteAgeMs: Number.isFinite(q.ts) ? tSim - q.ts : null, delayMs: x.ms, book: x.book }));
      } catch (e) { ledger(() => TradeLedger.bookRow(b, { when: 'paper-fill', action, ticker: tk, side, fillCents: fill, error: e.message })); }
    })();
    persist();
    return { fill_count: count, average_fill_price: (fill / 100).toFixed(s.asset==='BTC'?2:4), _fill: {
      side: side === 'UP' ? 'yes' : 'no', filled: count, px: netPlan?.price??fill/100, fee: netPlan?.fee ?? feeFor(count, fill / 100),
      ...(action==='buy'?{confirmedPaperBuy:true}:{}) } };
  }

  if (!tradeCreds(b)) throw new Error(`Add a ${envOf(b)} Kalshi API key in Settings`);
  const trial = LiveTrial.active(b);
  if (trial) useMaker = false; // the trial sends immediate-or-cancel orders only; the removed amend and cancel endpoints are never used
  if (trial && action === 'buy') {
    if (b.liveTrial.halt) throw new Error(`Live trial halted: ${b.liveTrial.halt} No buy sent.`);
    if (!isCrowdMomentum150Profile(b)) throw new Error('Live trial runs only the Crowd Momentum +$1.50 profile. No buy sent.');
    if (!LiveTrial.dayLossOk(s.safety)) throw new Error('Live trial needs the day-loss cap on at $50 or less. No buy sent.');
    if (side === 'DOWN' && LiveTrial.downPaused(b)) { // v350: user-chosen test; same handling as an ask above the ceiling
      if (b._downPausedTicker !== b.market?.ticker) { b._downPausedTicker = b.market?.ticker || null; ledger(() => TradeLedger.eventRow(b, 'down-paused', b.market?.ticker || '')); addLog(b, 'DOWN buys are paused for this Live trial. No buy sent.', 'warn'); }
      throw entrySignalChanged('DOWN buys are paused for this Live trial. No buy sent.');
    }
    const ba = LiveTrial.buyAllowed(Number(side === 'UP' ? q.upAsk : q.downAsk));
    if (!ba.ok) throw entrySignalChanged(ba.reason);
    count = LiveTrial.capCount(count, Number(side === 'UP' ? q.upAsk : q.downAsk), feeFor);
    if (count < 1) throw entrySignalChanged('Live trial size rule leaves no contract to buy. No buy sent.');
  }
  const _rawBase = Number(orderYesPrice());
  const _baseYes = Math.max(1, Math.min(99, Math.round(_rawBase < 1.0001 ? _rawBase * 100 : _rawBase)));
  const _adjYes = (!useMaker)
    ? (action === 'buy'
        ? (side === 'UP' && _baseYes <= 72 ? Math.min(99, _baseYes + 3) : (side === 'DOWN' && (100 - _baseYes) <= 72 ? Math.max(1, _baseYes - 3) : _baseYes))
        : (side === 'UP' ? Math.max(1, _baseYes - 3) : Math.min(99, _baseYes + 3)))
    : _baseYes;
  let _sideCents = bookSide === 'no' ? Math.max(1, Math.min(99, 100 - _adjYes)) : _adjYes;
  if (action === 'buy' && b._forceBuyMaxAsk) { _sideCents = Math.min(b._forceBuyMaxAsk, _sideCents); } else if (action === 'buy' && b.smoothRules?.mode === 'pure') { _sideCents = Math.min(58, _sideCents); }
  const body = {
    ticker: b.market.ticker,
    client_order_id: crypto.randomUUID(),
    side: bookSide,
    count: String(count),
    price: (_sideCents / 100).toFixed(2),
    time_in_force: useMaker ? 'good_till_canceled' : 'immediate_or_cancel',
    ...(useMaker ? { post_only: true } : { self_trade_prevention_type: 'taker_at_cross' }),
  };
  if (action === 'sell') body.reduce_only = true;
  if (trial && action === 'buy') { // one cent of room above the quoted ask, never above the ceiling
    const lim = Math.min(Number(side === 'UP' ? q.upAsk : q.downAsk) + 1, LiveTrial.LIMITS.maxAskCents);
    body.price = ((side === 'UP' ? lim : 100 - lim) / 100).toFixed(2);
  }
  if (trial && action === 'buy' && s.asset==='BTC') {
    const p = Number(side === 'UP' ? q.upAsk : q.downAsk) / 100;
    await trialCashCheck(b, count * p + feeFor(count, p) + 0.15);
  } else if (action === 'buy' && s.asset==='BTC') {
    const p = (side === 'UP' ? _adjYes : 100 - _adjYes) / 100;
    await fundShard(b, b.creds, count * p + feeFor(count, p) + 0.15,
      b.phase!=='MANUAL'&&b.smoothRules?.mode!=='pure'&&chopBuyOptions(b)[side.toLowerCase()]?checkChopBuy:null);
  }
  if (!b.running && b.phase !== 'MANUAL') throw new Error('Bot was stopped. No new order sent.');
  if (action === 'buy' && (remainingSec(b) <= 5 || Date.now() - q.ts > 10000)) {
    throw new Error('Entry window or fresh quote expired before submission. No buy sent.');
  }
  if (requirePriceSignal) {
    const _plk = b._smoothInstantLock;
    const _plkOk = _plk && _plk.side === side && _plk.ticker === b.market?.ticker && (Date.now() - _plk.ts) <= 3000;
    const signal = _plkOk ? { passed: true, side, reason: 'SmoothScore Instant Lock' } : automaticBuySignal(b,marketFeed(b).snapshot(b.market?.strike, q.ts),side);
    if (!signal.passed) throw entrySignalChanged(`Automatic buy blocked before submission: ${signal.reason}`);
  }
  if(action==='buy')checkBuySafety(b,side,count,b.phase!=='MANUAL'||s.nowEntry?.enabled);
  checkEntryWindow();
  if(!(b.smoothRules?.mode==='pure'||(b._smoothInstantLock&&b._smoothInstantLock.side===side&&(Date.now()-b._smoothInstantLock.ts)<=3000)))checkChopBuy();
  recheckMonitorSell();
  if(submission)submission.attempted=true;
  const auditedOpen=action==='sell'?b.open:null;
  const auditToken=action==='sell'?ExitAudit.submitted(auditedOpen,{now:Date.now(),count,
    price:expected/100,execution:s.mode,
    exitKind:b.phase==='SELLING'?b.guardDecision?.exitKind:'manual',
    clientOrderId:body.client_order_id}):null;
  if(auditToken!==null)persist();
  let r;
  try{
    if (body.post_only && (action === 'sell' || b.smoothRules?.mode === 'pure')) {
      delete body.post_only;
      body.time_in_force = 'immediate_or_cancel';
      body.self_trade_prevention_type = 'taker_at_cross';
    }
    let _preBook = null; // v306: read the real book at the same moment the trial buy is sent. Never awaited before the order.
    if (trial) { // v307: sells too, so missed exits show the real bids next to the displayed bid
      const _t0 = Date.now(), _tk = b.market.ticker;
      _preBook = kalshi(envOf(b), 'GET', `/markets/${encodeURIComponent(_tk)}/orderbook?depth=10`, { creds: readCreds(b) })
        .then(ob => ({ ob: ob?.orderbook_fp, ms: Date.now() - _t0, t0: _t0 })).catch(e => ({ error: e.message, ms: Date.now() - _t0, t0: _t0 }));
    }
    const _logPreBook = (orderId) => { if (!_preBook) return; const pb = _preBook; _preBook = null;
      pb.then(x => ledger(() => TradeLedger.bookRow(b, { when: 'at-send', action, ticker: b.market?.ticker, orderId, clientOrderId: body.client_order_id, side, quotedBidCents: side === 'UP' ? q.upBid : q.downBid,
        limitCents: side === 'UP' ? Number(body.price) * 100 : 100 - Number(body.price) * 100, quotedAskCents: side === 'UP' ? q.upAsk : q.downAsk,
        quoteAgeMs: Number.isFinite(q.ts) ? x.t0 - q.ts : null, delayMs: x.ms, book: x.ob, error: x.error }))).catch(() => {}); };
    try {
      const _tSend = Date.now();
      r = await kalshi(envOf(b), 'POST', '/portfolio/events/orders', { creds: b.creds, body });
      _logPreBook(r?.order_id);
      addLog(b, `Kalshi order response in ${Date.now() - _tSend}ms (fill=${Number(r?.fill_count || 0)}/${count})`, 'info');
      ledger(() => TradeLedger.orderRow(b, { action, side, count, askCents: side === 'UP' ? q.upAsk : q.downAsk, bidCents: side === 'UP' ? q.upBid : q.downBid,
        limit: Number(body.price) * 100, clientOrderId: body.client_order_id, orderId: r?.order_id, filled: r?.fill_count, avgPriceYes: r?.average_fill_price, ms: Date.now() - _tSend, quoteAgeMs: Number.isFinite(q.ts) ? _tSend - q.ts : null, quoteSource: q.source || 'market' }));
      if (trial && action === 'buy' && !(Number(r?.fill_count || 0) > 0)) void (async () => { // v305: read-only look at the real book right after a miss
        const t0 = Date.now(), tk = b.market.ticker;
        try {
          const ob = await kalshi(envOf(b), 'GET', `/markets/${encodeURIComponent(tk)}/orderbook?depth=10`, { creds: readCreds(b) });
          ledger(() => TradeLedger.bookRow(b, { ticker: tk, orderId: r?.order_id, side, limitCents: side === 'UP' ? Number(body.price) * 100 : 100 - Number(body.price) * 100,
            quotedAskCents: side === 'UP' ? q.upAsk : q.downAsk, delayMs: Date.now() - t0 + (t0 - _tSend), book: ob?.orderbook_fp }));
        } catch (e) { ledger(() => TradeLedger.bookRow(b, { ticker: tk, orderId: r?.order_id, side, error: e.message })); }
      })();
    } catch (postErr) {
      if (useMaker && String(postErr?.message || "").includes("400")) {
        const iocBody = { ...body, time_in_force: "immediate_or_cancel", self_trade_prevention_type: "taker_at_cross" };
        delete iocBody.post_only;
        r = await kalshi(envOf(b), 'POST', '/portfolio/events/orders', { creds: b.creds, body: iocBody });
      } else {
        _logPreBook(null);
        ledger(() => TradeLedger.orderRow(b, { action, side, count, askCents: side === 'UP' ? q.upAsk : q.downAsk, bidCents: side === 'UP' ? q.upBid : q.downBid,
          limit: Number(body.price) * 100, clientOrderId: body.client_order_id, filled: 0, error: postErr.message }));
        throw postErr;
      }
    }
    if (useMaker && body.post_only && r?.order_id && Number(r?.fill_count || 0) < count) {
      const startWait = Date.now();
      const deadline = startWait + 5500;
      let amendedOnce = false;
      while (Date.now() < deadline && b.running) {
        await sleep(350);
        if (!amendedOnce && action === 'buy' && Date.now() - startWait >= 1800 && b.quote?.ticker === b.market?.ticker) {
          const curBestBid = side === 'UP' ? b.quote.upBid : b.quote.downBid;
          const origSideCents = side === 'UP' ? yesPrice : (100 - yesPrice);
          const maxCeil = Number(s.maxBuyAsk || 78);
          const maxSlip = Number(s.maxSlippage ?? 1);
          if (Number.isFinite(curBestBid) && curBestBid === origSideCents + 1 && curBestBid <= maxCeil && (curBestBid - origSideCents) <= maxSlip) {
            amendedOnce = true;
            try {
              const newYes = side === 'UP' ? curBestBid : (100 - curBestBid);
              const newPriceStr = (newYes / 100).toFixed(2);
              const am = await kalshi(envOf(b), 'POST', '/portfolio/orders/' + encodeURIComponent(r.order_id) + '/amend', {
                creds: b.creds,
                body: {
                  ticker: b.market.ticker,
                  side: bookSide,
                  action: 'buy',
                  client_order_id: body.client_order_id,
                  updated_client_order_id: crypto.randomUUID(),
                  count: Number(count),
                  price: newPriceStr
                }
              });
              const aOrd = am?.order || am;
              if (aOrd?.order_id) r.order_id = aOrd.order_id;
              addLog(b, 'Maker bid re-pegged +1c to ' + curBestBid + 'c via V2 amend (0% Maker fee).', 'info');
            } catch {}
          }
        }
        try {
          const st = await kalshi(envOf(b), 'GET', `/portfolio/orders/${encodeURIComponent(r.order_id)}`, { creds: b.creds });
          const ord = st?.order || st;
          if (ord) {
            r.fill_count = ord.fill_count ?? r.fill_count;
            if (ord.average_fill_price != null) r.average_fill_price = ord.average_fill_price;
            if (ord.average_fee_paid != null) r.average_fee_paid = ord.average_fee_paid;
            if (Number(r.fill_count || 0) >= count || ['canceled', 'executed'].includes(ord.status)) break;
          }
        } catch {}
      }
      if (Number(r.fill_count || 0) < count) {
        try {
          const cx = await kalshi(envOf(b), 'DELETE', `/portfolio/orders/${encodeURIComponent(r.order_id)}`, { creds: b.creds });
          const ord = cx?.order || cx;
          if (ord) {
            r.fill_count = ord.fill_count ?? r.fill_count;
            if (ord.average_fill_price != null) r.average_fill_price = ord.average_fill_price;
            if (ord.average_fee_paid != null) r.average_fee_paid = ord.average_fee_paid;
          }
          await sleep(150);
          const fin = await kalshi(envOf(b), 'GET', `/portfolio/orders/${encodeURIComponent(r.order_id)}`, { creds: b.creds });
          const ford = fin?.order || fin;
          if (ford) {
            r.fill_count = ford.fill_count ?? r.fill_count;
            if (ford.average_fill_price != null) r.average_fill_price = ford.average_fill_price;
            if (ford.average_fee_paid != null) r.average_fee_paid = ford.average_fee_paid;
          }
        } catch {}
      }
    }
    ExitAudit.response(auditedOpen,auditToken,Date.now(),{filled:Number(r?.fill_count)});
    if(auditToken!==null)persist();
  }catch(e){
    ExitAudit.response(auditedOpen,auditToken,Date.now(),{error:e.message});
    if(auditToken!==null)persist();
    throw e;
  }
  const rawFilled=r?.fill_count;
  const reportedFilled=['number','string'].includes(typeof rawFilled)&&String(rawFilled).trim()!==''?
    Number(rawFilled):NaN;
  if(action==='buy'&&(!Number.isFinite(reportedFilled)||reportedFilled<0||reportedFilled>count+1e-9))
    throw Error('Buy response did not confirm a valid filled quantity. An order may have been submitted; check orders and positions before retrying.');
  const filled = action==='buy'?reportedFilled:parseFloat(r.fill_count)||0;
  const tside = side === 'UP' ? 'yes' : 'no';
  const expect = (side === 'UP' ? (action === 'buy' ? q.upAsk : q.upBid) : (action === 'buy' ? q.downAsk : q.downBid)) / 100;
  const px = sidePx(parseFloat(r.average_fill_price), tside, expect);
  const avgFee = parseFloat(r.average_fee_paid);
  r._fill = { side: tside, filled, px: Math.round(px * 10000) / 10000, fee: filled > 0 ? (Number.isFinite(avgFee) ? avgFee * filled : feeFor(filled, px)) : 0 };
  if (trial && filled > 0) {
    const v = await verifyOrderFills(b, r, tside, filled, px);
    if (v.ok) { r._fill.px = v.px; r._fill.fee = v.fee; addLog(b, `Live trial ${action} verified from exchange fills: ${v.count} @ ${Math.round(v.px * 100)}c, fee $${v.fee.toFixed(4)}`, 'info'); }
    else trialHalt(b, `${action} could not be verified (${v.reason})`);
  }
  return r;
}

function heldSide(b) { return b.position > 0 ? 'UP' : b.position < 0 ? 'DOWN' : null; }
// An exchange snapshot is observation, not proof that our confirmed fill vanished.
// Ownership is retired only by confirmed sell fills or market rollover/settlement.
function ownedTrade(b) {
  const o=b.open;
  return o&&b.market&&o.ticker===b.market.ticker&&(!o.mode||o.mode===b.settings.mode)&&
    Number.isFinite(o.count)&&o.count>0&&['yes','no'].includes(o.side)?o:null;
}
function ownedSide(b) {
  const o=ownedTrade(b);
  return o?(o.side==='yes'?'UP':'DOWN'):null;
}
function positionStatus(b) {
  const o=ownedTrade(b),side=ownedSide(b),exchange=b.position;
  const mismatch=!!o&&(!Number.isFinite(exchange)||heldSide(b)!==side||
    Math.abs(Math.abs(exchange)-o.count)>1e-9);
  return {owned:!!o,side,recordedCount:o?.count??0,
    exchangeCount:Number.isFinite(exchange)?exchange:null,reconciling:mismatch,
    reason:mismatch?'Position snapshot differs from recorded fills. Recorded ownership retained; new buys blocked. Enabled exits remain monitored while running. Check Kalshi for external changes.':
      o?'Recorded strategy position matches the latest exchange snapshot.':'No recorded current-market strategy position.'};
}

function plannedCount(b, side) {
  const px = side === 'UP' ? b.quote?.upAsk : b.quote?.downAsk;
  if (!Number.isFinite(px) || px <= 0) return 0;
  const raw = Math.floor(b.settings.dollars * 100 / (px + (b.settings.mode === 'paper' ? 0 : Number(b.settings.slippage) || 0)));
  return px <= 56 ? Math.min(raw, 15) : raw;
}
function riskSnapshot(b,now=Date.now()){
  const t=Safety.totals(b.riskLedger,b.history||[],b.settings.mode,b.market?.ticker||'no-market',now);
  const mtm=Safety.mark(b.open,b.quote,b.market,b.settings.mode,Date.now(),feeFor);
  return {...Safety.limits(b.settings.safety,t,mtm),mark:mtm};
}
function updateRiskLimits(b,now){
  const r=riskSnapshot(b,now),t=Safety.totals(b.riskLedger,b.history||[],b.settings.mode,b.market?.ticker||'no-market',now);
  let changed=false;
  for(const [s,key,hit]of [[t.marketStats,'lossLocked',r.marketHit],[t.dayStats,'lossLocked',r.dayHit],
    [t.dayStats,'losersLocked',r.losingHit]]){
    if(hit&&!s[key]){s[key]=true;changed=true;}
  }
  if(changed)persist();
  b.safetyStatus=r;return r;
}
function buyFilters(b,m,side,count=plannedCount(b,side),now=Date.now()){
  const q=b.quote?{...b.quote,_buySlippage:b.settings.mode==='paper'?0:Number(b.settings.slippage)||0}:null;
  const filters=Safety.entryFilters(b.settings.safety,q,m,b.book,side,count,b.market,now);
  const isLateRide=lateRideSide(b,m)===side;
  const cashout=isLateRide?{enabled:false,allowed:true,reason:'Bypassed for Late-Window 1:50 Settlement Ride.'}:Cashout.entryGuard(b.settings.rules,q,b.market,side,now);
  filters.checks.push({name:'Timed cash-out conflict',enabled:cashout.enabled,passed:cashout.allowed,
    detail:cashout.reason});
  filters.allowed=filters.allowed&&cashout.allowed;
  if(!cashout.allowed)filters.blockers.push(cashout.reason);
  const nowOnly=Safety.nowOnlyEntry(b.settings.safety,b.settings.rules,m,side);
  filters.checks.push({name:'Now-only sell conflict',enabled:nowOnly.enabled,passed:nowOnly.allowed,detail:nowOnly.reason});
  filters.allowed=filters.allowed&&nowOnly.allowed;
  if(!nowOnly.allowed)filters.blockers.push(nowOnly.reason);
  const protection=entryProtectionGate(b,m,side);
  filters.checks.push({name:'Immediate entry protection',enabled:protection.enabled,
    passed:protection.allowed,detail:protection.reason});
  // Automatic-only: manual buys bypass this optional gate, like confirmation.
  const volume=Volume.evaluate(b.settings.rules,contractVolume.snapshot(envOf(b),b.market?.ticker),
    b.market,side,now,envOf(b));
  const rebuy=Entry.rebuy(b,m,side);
  return {...filters,cashout,nowOnly,volume,rebuy,protection,
    automaticAllowed:filters.allowed&&volume.allowed&&rebuy.allowed&&protection.allowed};
}
function entryProtectionGate(b,m,side) {
  const enabled=b.settings.safety.requireEntryProtection===true;
  const p=side==='UP'?'up':'down';
  const allowed=!enabled||b.settings.rules[p+'EntryProtectionEnabled']===true&&
    m?.ready===true&&Number.isFinite(m.nowDiff);
  return {enabled,allowed,reason:!enabled?'Immediate-protection buy requirement is off.':
    allowed?`${side} entry protection is enabled and fresh Now can anchor the stop.`:
      `Automatic ${side} buy blocked: enable ${side} entry-point protection and require fresh Now.`};
}
const directionMarket=b=>b.market?.ticker?`${b.settings.mode}:${b.market.ticker}:${b.market.strike}`:null;
const conditionKey=b=>JSON.stringify(BuyConditions.validate(b.settings.buyConditions));
const needsEntryIndex=b=>NowEntry.needsKalshi(b.settings.nowEntry)||BuyConditions.needsKalshi(b.settings.buyConditions);
const alternatives=(b,m,index,now=Date.now())=>Object.fromEntries(['up','down'].map(p=>
  [p,BuyConditions.evaluate(b.settings.buyConditions,m,index,p.toUpperCase(),now,b.market)]));
function refreshNowDirection(b,m,index,now=Date.now()){
  if(!EntryWindow.evaluate(b.settings,b.market,now).allowed){b.nowDirection=null;return;}
  b.nowDirection=NowDirection.observe(b.nowDirection,b.settings.nowEntry,m,index,
    directionMarket(b),now,!b.open&&!heldSide(b),alternatives(b,m,index,now),conditionKey(b));
}
function nowEntrySignal(b,m,side,advance=false){
  const index=needsEntryIndex(b)?indexFeed.snapshot(b):null;
  if(advance)refreshNowDirection(b,m,index);
  const direction=NowDirection.inspect(b.nowDirection,b.settings.nowEntry,directionMarket(b),Date.now(),conditionKey(b));
  return NowEntry.evaluate(b.settings.nowEntry,m,side,index,direction[side],alternatives(b,m,index));
}
function normCdf(x){
  const t=1/(1+0.2316419*Math.abs(x));
  const d=0.3989423*Math.exp(-x*x/2);
  const p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));
  return x>0?1-p:p;
}
function computeFairValue(b,m){
  const strike=Number(b.market?.strike),rem=remainingSec(b);
  if(!m?.ready||!Number.isFinite(m.nowDiff)||!Number.isFinite(strike)||strike<=0||!Number.isFinite(rem)||rem<=5)return null;
  const spot=strike+m.nowDiff;
  // Estimate 1-minute realized volatility from recent bars (default ~0.08%/min on BTC)
  const cSnap=marketFeed(b).candleFeed.snapshot(Date.now());
  const bars=(cSnap?.bars||[]).slice(-15);
  let varSum=0,n=0;
  for(let i=1;i<bars.length;i++){
    if(bars[i].close>0&&bars[i-1].close>0){
      const r=Math.log(bars[i].close/bars[i-1].close);
      varSum+=r*r;n++;
    }
  }
  const sigmaPerMin=n>=5?Math.max(0.00035,Math.min(0.003,Math.sqrt(varSum/n))):0.0008;
  const minsLeft=Math.max(0.1,rem/60);
  const denom=sigmaPerMin*Math.sqrt(minsLeft);
  // Include short-term EMA-5 slope drift & High-Gamma regime detection
  let driftPerMin=0;
  if(bars.length>=4){
    const cNow=bars.at(-1).close,cPrev=bars.at(-4).close;
    if(cNow>0&&cPrev>0)driftPerMin=Math.max(-0.0012,Math.min(0.0012,Math.log(cNow/cPrev)/3));
  }
  const z=(Math.log(spot/strike)+(driftPerMin*minsLeft))/denom;
  const upFair=Math.round(normCdf(z)*1000)/10;
  const downFair=Math.round((100-upFair)*10)/10;
  const q=b.quote?.ticker===b.market?.ticker?b.quote:null;
  const upEdge=q&&Number.isFinite(q.upAsk)?Math.round((upFair-q.upAsk)*10)/10:null;
  const downEdge=q&&Number.isFinite(q.downAsk)?Math.round((downFair-q.downAsk)*10)/10:null;
  const kTick=b.kalshiIndex?.ticker===b.market?.ticker?b.kalshiIndex:null;
  if(!b._twap60||b._twap60.ticker!==b.market?.ticker)b._twap60={ticker:b.market?.ticker,samples:[]};
  if(rem<=60&&rem>0){
    const refPx=Number.isFinite(kTick?.price)?kTick.price:spot;
    if(Number.isFinite(refPx)){
      const ts60=Date.now();
      b._twap60.samples.push({t:ts60,px:refPx});
      b._twap60.samples=b._twap60.samples.filter(x=>ts60-x.t<=65000);
    }
  }
  const twapAvg=b._twap60.samples.length?b._twap60.samples.reduce((s,x)=>s+x.px,0)/b._twap60.samples.length:null;
  const twapDiff=Number.isFinite(twapAvg)&&Number.isFinite(strike)?Math.round((twapAvg-strike)*100)/100:null;
  const twapLockedSide=(rem<=45&&b._twap60.samples.length>=12&&Number.isFinite(twapDiff))
    ?(twapDiff>=18?'UP':(twapDiff<=-18?'DOWN':null)):null;
  const panicFadeSide=(Number.isFinite(upEdge)&&upEdge>=5.0)?'UP':((Number.isFinite(downEdge)&&downEdge>=5.0)?'DOWN':null);
  const highGamma=rem<=240&&Math.abs(m.nowDiff)<=25;
  return {upFair,downFair,upEdge,downEdge,remSec:rem,highGamma,obi:m.obi??null,cvd15s:m.cvd15s??0,binanceVel3s:m.binanceVel3s??null,twapDiff,twapLockedSide,panicFadeSide};
}
function contractMomentumCheck(b,side){
  const q=b.quote,now=Date.now();
  if(!q||q.ticker!==b.market?.ticker)return {passed:true};
  if(b.contractTapeTicker!==q.ticker){b.contractTapeTicker=q.ticker;b.contractTape=[];}
  if(Number.isFinite(q.upBid)&&Number.isFinite(q.downBid)){
    const last=b.contractTape.at(-1);
    if(!last||now-last.at>=500){
      b.contractTape.push({at:now,upBid:q.upBid,downBid:q.downBid});
      while(b.contractTape.length&&now-b.contractTape[0].at>12000)b.contractTape.shift();
    }
  }
  const curBid=side==='UP'?q.upBid:q.downBid;
  const old=b.contractTape.find(x=>now-x.at>=4000)||b.contractTape[0];
  if(old&&Number.isFinite(curBid)){
    const prevBid=side==='UP'?old.upBid:old.downBid;
    if(Number.isFinite(prevBid)&&curBid<=prevBid-2){
      return {passed:false,reason:`${side} contract bid falling (${prevBid}¢ → ${curBid}¢); waiting for contract price to turn up.`};
    }
  }
  if(b.book&&b.book.ticker===q.ticker){
    const ownBids=side==='UP'?b.book.yesBids:b.book.noBids;
    const oppBids=side==='UP'?b.book.noBids:b.book.yesBids;
    if(Array.isArray(ownBids)&&Array.isArray(oppBids)&&ownBids.length&&oppBids.length){
      const ownQty=ownBids.slice(0,3).reduce((s,l)=>s+(Number(l.qty)||0),0);
      const oppQty=oppBids.slice(0,3).reduce((s,l)=>s+(Number(l.qty)||0),0);
      if(oppQty>=100&&ownQty<oppQty*0.45){
        return {passed:false,reason:`${side} contract book weak (${Math.round(ownQty)} bid vs ${Math.round(oppQty)} ask depth).`};
      }
    }
  }
  // Candle EMA-5 trend, RSI-7 exhaustion, Bollinger Squeeze & rejection-wick check
  const cSnap=marketFeed(b).candleFeed.snapshot(now);
  if(cSnap?.ready&&Array.isArray(cSnap.bars)&&cSnap.bars.length>=3){
    if(cSnap.bars.length>=8){
      const rBars=cSnap.bars.slice(-8);let gains=0,losses=0;
      for(let i=1;i<rBars.length;i++){
        const d=rBars[i].close-rBars[i-1].close;
        if(d>0)gains+=d;else losses-=d;
      }
      const rsi7=losses===0?100:100-(100/(1+gains/losses));
      if(side==='UP'&&rsi7>=80)
        return {passed:false,reason:`UP RSI-7 exhaustion (${Math.round(rsi7)} ≥ 80): waiting for overbought spike to cool.`};
      if(side==='DOWN'&&rsi7<=20)
        return {passed:false,reason:`DOWN RSI-7 exhaustion (${Math.round(rsi7)} ≤ 20): waiting for oversold flush to cool.`};
    }
    if(cSnap.bars.length>=10&&b.settings.asset==='BTC'){
      const bSlice=cSnap.bars.slice(-15);
      const mean=bSlice.reduce((s,x)=>s+x.close,0)/bSlice.length;
      const sd=Math.sqrt(bSlice.reduce((s,x)=>s+(x.close-mean)**2,0)/bSlice.length);
      const bbWidth=4*sd;
      const cur=cSnap.current;
      if(cur&&bbWidth<20&&cur.close<=mean+2*sd&&cur.close>=mean-2*sd)
        return {passed:false,reason:`BTC Bollinger squeeze ($${bbWidth.toFixed(1)} width): waiting for breakout outside bands.`};
    }
    const recentBars=cSnap.bars.slice(-6);
    let ema=null;const k=2/(5+1);
    for(const bar of recentBars)ema=ema==null?bar.close:(bar.close*k+ema*(1-k));
    const cur=cSnap.current;
    if(cur&&Number.isFinite(ema)){
      if(side==='UP'&&cur.close<ema-1.5)
        return {passed:false,reason:`UP candle filter: spot ($${cur.close.toFixed(2)}) below 5-candle EMA ($${ema.toFixed(2)}).`};
      if(side==='DOWN'&&cur.close>ema+1.5)
        return {passed:false,reason:`DOWN candle filter: spot ($${cur.close.toFixed(2)}) above 5-candle EMA ($${ema.toFixed(2)}).`};
      const range=cur.high-cur.low;
      if(range>=8){
        const upperWick=(cur.high-Math.max(cur.open,cur.close))/range;
        const lowerWick=(Math.min(cur.open,cur.close)-cur.low)/range;
        if(side==='UP'&&upperWick>=0.58)
          return {passed:false,reason:`UP candle exhaustion: ${Math.round(upperWick*100)}% upper rejection wick on active 1m candle.`};
        if(side==='DOWN'&&lowerWick>=0.58)
          return {passed:false,reason:`DOWN candle exhaustion: ${Math.round(lowerWick*100)}% lower rejection wick on active 1m candle.`};
      }
    }
  }
  if(b.settings.crowdFilterEnabled!==false){
    const cs=computeCrowdSentiment(b,marketFeed(b).snapshot(b.market?.strike,q.ts));
    const sidePct=side==='UP'?cs.upPct:cs.downPct;
    if(sidePct<58){
      return {passed:false,reason:`Crowd sentiment weak for ${side} (${sidePct}% ${side} vs ${100-sidePct}% ${side==='UP'?'DOWN':'UP'}; need >=58%).`};
    }
  }
  // Time-adjusted Now distance & Black-Scholes Fair-Value Edge check
  const mLive=marketFeed(b).snapshot(b.market?.strike,q.ts);
  const fv=computeFairValue(b,mLive);
  if(fv){
    const baseReq=Math.abs(Number(side==='UP'?b.settings.upBuyNow:b.settings.downBuyNow)||25);
    const timeMult=fv.remSec>600?1.35:fv.remSec>300?1.0:0.75;
    const exchSpread=Number.isFinite(mLive.spread)?mLive.spread:0;
    const spreadBuffer=exchSpread>12?(exchSpread-12)*0.35:0;
    const reqDist=(baseReq*timeMult)+spreadBuffer;
    const actualDist=side==='UP'?mLive.nowDiff:-mLive.nowDiff;
    if(actualDist<reqDist)
      return {passed:false,reason:`${side} dynamic distance ($${actualDist.toFixed(1)} < $${reqDist.toFixed(1)} needed; exch spread $${exchSpread.toFixed(1)}).`};
    // Require All-exchanges composite (All vs Target) to confirm & stay within $18 of Coinbase Now
    if(Number.isFinite(mLive.targetDiff)){
      const allDist=side==='UP'?mLive.targetDiff:-mLive.targetDiff;
      if(allDist<10)
        return {passed:false,reason:`${side} multi-exchange consensus weak: All vs Target ($${mLive.targetDiff>=0?'+':''}${mLive.targetDiff.toFixed(2)}) has not confirmed $${side==='UP'?'+10':'-10'}.`};
      const soloLead=actualDist-allDist;
      const maxSoloLead=Math.max(28,actualDist*0.25);
      if(soloLead>maxSoloLead)
        return {passed:false,reason:`${side} lone-exchange spike blocked: Coinbase Now (${mLive.nowDiff.toFixed(1)}) leads All-Exchanges (${mLive.targetDiff.toFixed(1)}) by ${soloLead.toFixed(1)} > ${maxSoloLead.toFixed(0)}.`};
    }
    // Check Kalshi settlement index (Kalshi vs Target) when fresh
    const kSnap=indexFeed.snapshot(b);
    if(kSnap?.fresh&&Number.isFinite(kSnap.nowDiff)){
      const kDist=side==='UP'?kSnap.nowDiff:-kSnap.nowDiff;
      if(kDist<-3)
        return {passed:false,reason:`${side} blocked by Kalshi settlement index: Kalshi vs Target ($${kSnap.nowDiff>=0?'+':''}${kSnap.nowDiff.toFixed(2)}) opposes entry.`};
    }
    const edge=side==='UP'?fv.upEdge:fv.downEdge;
    const fair=side==='UP'?fv.upFair:fv.downFair;
    const ask=side==='UP'?q.upAsk:q.downAsk;
    if(Number.isFinite(edge)&&edge<1.5)
      return {passed:false,reason:`${side} overpriced vs fair value: Ask ${ask}¢ vs Fair ${fair.toFixed(1)}¢ (edge ${edge>=0?'+':''}${edge.toFixed(1)}¢ < +1.5¢).`};
    // Predictive Order-Flow & Sub-100ms Binance Lead confirmation
    if(Number.isFinite(mLive.cvd15s)){
      if(side==='UP'&&mLive.cvd15s<-1.8)
        return {passed:false,reason:`UP blocked by 15s aggressive taker selling (CVD ${mLive.cvd15s.toFixed(2)} BTC).`};
      if(side==='DOWN'&&mLive.cvd15s>1.8)
        return {passed:false,reason:`DOWN blocked by 15s aggressive taker buying (CVD +${mLive.cvd15s.toFixed(2)} BTC).`};
    }
    if(Number.isFinite(mLive.binanceVel3s)){
      if(side==='UP'&&mLive.binanceVel3s<=-12)
        return {passed:false,reason:`UP blocked by sub-second Binance lead drop ($${mLive.binanceVel3s.toFixed(1)} in 3s).`};
      if(side==='DOWN'&&mLive.binanceVel3s>=12)
        return {passed:false,reason:`DOWN blocked by sub-second Binance lead surge (+$${mLive.binanceVel3s.toFixed(1)} in 3s).`};
    }
  }
  // 6-second Now velocity check: require active directional push, not a stalling/fading move
  if(Array.isArray(b.nowHistory)&&b.nowHistory.length>=3){
    const curPt=b.nowHistory.at(-1);
    const oldPt=[...b.nowHistory].reverse().find(p=>Number.isFinite(p.now)&&curPt&&curPt.t-p.t>=5000&&curPt.t-p.t<=10000);
    if(curPt&&Number.isFinite(curPt.now)&&oldPt){
      const vel=curPt.now-oldPt.now;
      if(side==='UP'&&vel<-0.5)
        return {passed:false,reason:`UP Now velocity stalled (${vel>=0?'+':''}${vel.toFixed(2)} in 6s): waiting for upward push.`};
      if(side==='DOWN'&&vel>0.5)
        return {passed:false,reason:`DOWN Now velocity stalled (${vel>=0?'+':''}${vel.toFixed(2)} in 6s): waiting for downward push.`};
    }
  }
  return {passed:true};
}
function lateRideSide(b,m){
  if(b.settings.lateRideEnabled===false||!b.market||!b.quote||!m?.ready)return null;
  const rem=remainingSec(b);
  const maxRideSec=75;
  if(rem>maxRideSec||rem<20)return null;
  const kSnap=indexFeed.snapshot(b);
  if(!kSnap?.fresh||!Number.isFinite(kSnap.nowDiff))return null;
  const fv=b.fairValue;
  const minLateAsk=78;
  if(m.nowDiff>=65&&m.targetDiff>=60&&kSnap.nowDiff>=60){
    const ask=Number(b.quote.upAsk),bid=Number(b.quote.upBid);
    if(Number.isFinite(ask)&&ask>=minLateAsk&&ask<=89&&(ask-bid)<=3&&(!fv||fv.upFair>=ask+0.5))return 'UP';
  }
  if(m.nowDiff<=-65&&m.targetDiff<=-60&&kSnap.nowDiff<=-60){
    const ask=Number(b.quote.downAsk),bid=Number(b.quote.downBid);
    if(Number.isFinite(ask)&&ask>=minLateAsk&&ask<=89&&(ask-bid)<=3&&(!fv||fv.downFair>=ask+0.5))return 'DOWN';
  }
  return null;
}
function computeCrowdSentiment(b,m){
  let score=0,weight=0;
  const cvd=Number(m?.cvd15s);
  if(Number.isFinite(cvd)){score+=Math.max(-1,Math.min(1,cvd/2.5))*0.35;weight+=0.35;}
  const obi=Number(m?.obi);
  if(Number.isFinite(obi)){score+=Math.max(-1,Math.min(1,obi))*0.25;weight+=0.25;}
  const vel=Number(m?.binanceVel3s);
  if(Number.isFinite(vel)){score+=Math.max(-1,Math.min(1,vel/7))*0.25;weight+=0.25;}
  const _fvObj=(typeof computeFairValue==='function'&&b?.market&&m?.ready)?computeFairValue(b,m):null;
  const fvUp=Number(_fvObj?.fairUp);
  const spotDiff=Number(m?.nowDiff);
  const remMin=Math.max(1.5,((remainingSec(b)||450)/60));
  const timeScale=18*Math.sqrt(remMin/15);
  const zProb=Number.isFinite(spotDiff)?(1/(1+Math.exp(-spotDiff/timeScale))):null;
  const spotProb=Number.isFinite(fvUp)?(0.6*(fvUp/100)+0.4*(zProb??(fvUp/100))):zProb;
  if(Number.isFinite(spotProb)){
    const spotBias=Math.max(-1,Math.min(1,(spotProb-0.5)*2));
    score+=spotBias*1.35;weight+=1.35;
  }
  const norm=weight>0?(score/weight):0;
  const upPct=Math.max(5,Math.min(95,Math.round(50+(norm*45))));
  const downPct=100-upPct;
  const q=b?.quote;
  const calcEdge = (prob, ask, bid, bookSide) => {
    if (!Number.isFinite(prob) || !Number.isFinite(ask) || ask <= 0 || ask >= 100) return null;
    const feePct = (feeFor(15, ask / 100) / 15) * 100;
    const halfSpr = Number.isFinite(bid) ? Math.max(0, ask - bid) / 2 : 0.5;
    let depthPen = 0;
    const lvls = Array.isArray(b?.book?.[bookSide]) ? b.book[bookSide] : [];
    if (lvls.length) {
      const topQty = lvls.slice(0, 2).reduce((a, x) => a + Number(x.q || 0), 0);
      if (topQty < 25) depthPen = 1.0;
    }
    return +(prob - (ask + feePct + halfSpr + depthPen)).toFixed(1);
  };
  const upEdgePct = calcEdge(upPct, Number(q?.upAsk), Number(q?.upBid), 'yes');
  const downEdgePct = calcEdge(downPct, Number(q?.downAsk), Number(q?.downBid), 'no');
  const normVel = Number.isFinite(vel) ? Math.max(-1, Math.min(1, vel / 6)) : 0;
  const rawUp = Math.max(0, Math.min(100, upPct + (Number.isFinite(upEdgePct) ? 1.5 * upEdgePct : 0) + (12.0 * normVel)));
  const rawDn = Math.max(0, Math.min(100, downPct + (Number.isFinite(downEdgePct) ? 1.5 * downEdgePct : 0) - (12.0 * normVel)));
  const tkr = b?.market?.ticker || 'none';
  if (cm150ProfileCached(b)) {
    // Crowd Momentum only: time-based smoothing (same result however often this is called).
    b._smoothScore = Cm150.smoothStep(b._smoothScore, tkr, rawUp, rawDn, Date.now());
  } else if (!b._smoothScore || b._smoothScore.ticker !== tkr) {
    b._smoothScore = { ticker: tkr, up: rawUp, down: rawDn, upSlow: rawUp, downSlow: rawDn };
  } else {
    // All other profiles keep their original v247 smoothing, unchanged.
    b._smoothScore.up = b._smoothScore.up + 0.85 * (rawUp - b._smoothScore.up);
    b._smoothScore.down = b._smoothScore.down + 0.85 * (rawDn - b._smoothScore.down);
    b._smoothScore.upSlow = (b._smoothScore.upSlow ?? rawUp) + 0.18 * (rawUp - (b._smoothScore.upSlow ?? rawUp));
    b._smoothScore.downSlow = (b._smoothScore.downSlow ?? rawDn) + 0.18 * (rawDn - (b._smoothScore.downSlow ?? rawDn));
  }
  const upSmoothPct = +b._smoothScore.up.toFixed(1);
  const downSmoothPct = +b._smoothScore.down.toFixed(1);
  const upSlope = +(b._smoothScore.up - (b._smoothScore.upSlow ?? b._smoothScore.up)).toFixed(1);
  const downSlope = +(b._smoothScore.down - (b._smoothScore.downSlow ?? b._smoothScore.down)).toFixed(1);
  return {upPct,downPct,upEdgePct,downEdgePct,upSmoothPct,downSmoothPct,upSlope,downSlope,dominant:upPct>=55?'UP':(downPct>=55?'DOWN':'SPLIT')};
}

const SMOOTH_RULES_PATH = '/var/lib/spread-guard/smooth-rules.json';
const DEFAULT_SMOOTH_RULES = { mode: 'combined', upBuyMin: 60.0, upSellMax: 53.0, downBuyMin: 60.0, downSellMax: 53.0, minEdgePct: 1.5, minAsk: 46, maxAsk: 66, maxSpread: 2, peakDropPct: 6.0, confirmSec: 1.0 };
function loadSmoothRules() {
  try { return { ...DEFAULT_SMOOTH_RULES, ...JSON.parse(fs.readFileSync(SMOOTH_RULES_PATH, 'utf8')) }; }
  catch { return { ...DEFAULT_SMOOTH_RULES }; }
}
function saveSmoothRules(next) {
  const clean = { ...DEFAULT_SMOOTH_RULES };
  if (next && typeof next === 'object') {
    if (next.mode === 'pure' || next.mode === 'combined') clean.mode = next.mode;
    for (const k of ['upBuyMin','upSellMax','downBuyMin','downSellMax','minEdgePct','minAsk','maxAsk','maxSpread','peakDropPct','confirmSec']) {
      if (Number.isFinite(Number(next[k]))) clean[k] = Number(next[k]);
    }
  }
  fs.writeFileSync(SMOOTH_RULES_PATH, JSON.stringify(clean, null, 2));
  return clean;
}
// Real net profit of the open Crowd Momentum position at the real bid, fees included (display only).
function cm150OpenNet(b) {
  const o = b.open;
  if (!o || !(o.count > 0)) return null;
  const bid = Number(o.side === 'yes' ? b.quote?.upBid : b.quote?.downBid);
  if (!Number.isFinite(bid) || bid <= 0) return null;
  return ((bid / 100) - Number(o.avg || 0)) * o.count - Number(o.fee || 0) - feeFor(o.count, bid / 100);
}
// v328 display-only helpers for the Crowd Momentum rule matrix. Nothing here is used in a decision.
function cm150FloorBid(b, floor) { // highest bid (cents) where net is at or below the floor, same fee formula as cm150OpenNet
  const o = b.open; if (!o || !(o.count > 0) || !Number.isFinite(floor)) return null;
  let hit = null;
  for (let c = 1; c <= 99; c++) { const net = ((c / 100) - Number(o.avg || 0)) * o.count - Number(o.fee || 0) - feeFor(o.count, c / 100); if (net <= floor + 1e-9) hit = c; }
  return hit;
}
function cm150SpotGapText(b, m) {
  const o = b.open; if (!o || !(o.count > 0) || !m || !Number.isFinite(Number(m.nowDiff))) return '';
  const g = Number(m.nowDiff), against = o.side === 'yes' ? -g : g;
  return `, spot ${g >= 0 ? '+' : '-'}$${Math.abs(g).toFixed(0)} vs target (${against > 10 ? `$${(against - 10).toFixed(0)} past` : `$${(10 - against).toFixed(0)} short of`} the $10 limit)`;
}
function cm150ContractStopText(b) {
  const o = b.open; if (!o || !(o.count > 0)) return '--';
  if (!LiveTrial.stopOn(b)) return 'OFF';
  const size = Number(b.liveTrial?.stopSize) || 10, entry = Number(o.avg) * 100, limit = entry - size;
  const bid = Number(o.side === 'yes' ? b.quote?.upBid : b.quote?.downBid), since = o.stopState?.since;
  return `ON · sells at ${Math.round(limit * 10) / 10}c or less (bought ${Math.round(entry * 10) / 10}c, size ${size}c)${Number.isFinite(bid) ? `, bid ${bid}c` : ''}${since ? `, below for ${((Date.now() - since) / 1000).toFixed(1)}s of 1.0s` : ''}`;
}
function evaluateCm150Matrix(b, m, sr) {
  const cs = (b.market && m?.ready) ? computeCrowdSentiment(b, m) : (b.crowdSentiment || {});
  const now = Date.now(), q = b.quote || {};
  const upPct = Number(cs.upSmoothPct), dnPct = Number(cs.downSmoothPct);
  const hist = Array.isArray(b.cm150Hist) ? b.cm150Hist : [];
  const ref = hist.find(x => (now - x.t) >= 2500) || hist[0];
  const p = { upPct, dnPct, upRise: upPct - Number(ref?.up ?? upPct), dnRise: dnPct - Number(ref?.dn ?? dnPct),
    upAsk: Number(q.upAsk), downAsk: Number(q.downAsk), nowDiff: m?.nowDiff, spotAgree: b.settings?.cm150SpotAgree,
    elapsedSec: b.market?.openTime ? (now - b.market.openTime) / 1000 : 0, remSec: b.market?.closeTime ? (b.market.closeTime - now) / 1000 : 0 };
  let exitChecks = [];
  const o = b.open;
  if (o && o.count > 0) {
    const net = cm150OpenNet(b), pk = Number(o.peakRealNet || 0), sec = ms => `${(Number(ms || 0) / 1000).toFixed(1)}s`;
    const usd = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}` : '--');
    exitChecks = [
      { label: 'Net now / peak', pass: true, val: `${usd(net)} / ${usd(pk)}` },
      { label: 'Barrier +$1.50 armed (needs +$1.50 peak)', pass: !!o.cm150Armed, val: o.cm150Armed ? `ARMED · floor ${usd(Number(o.cm150Barrier))}${cm150FloorBid(b, Number(o.cm150Barrier)) != null ? ` = sells at ${cm150FloorBid(b, Number(o.cm150Barrier))}c or less` : ''} (follows peak)` : 'not yet' },
      { label: 'Break-even lock', pass: true, val: b.settings?.cm150BreakEvenEnabled === true ? (o.cm150BeArmed ? `ARMED · near zero ${sec(o.cm150BeMs)} of 2.0s` : 'not yet') : 'OFF (hold test)' },
      { label: 'Stop -$1.25 (3.0s)', pass: true, val: b.settings?.cm150StopEnabled === true ? `at stop ${sec(o.cm150StopMs)} of 3.0s` : 'OFF (hold test)' },
      { label: 'Spot reversal ($10, 3.0s)', pass: true, val: (((b.settings?.mode === 'paper' || LiveTrial.active(b)) && b.settings?.cm150SpotReversalEnabled !== false) ? `ON (${b.settings?.mode === 'paper' ? 'Paper test' : 'Live trial'}) ${sec(o.cm150SpotMs)} of 3.0s` : 'OFF' ) + cm150SpotGapText(b, m) },
      { label: 'Fast drop (net <= $0.75, or -$0.50 in 1.2s from peak)', pass: true, val: b.settings?.cm150FastDropEnabled !== false ? 'ON' : 'OFF' },
      { label: 'Contract stop (real bid, 1.0s)', pass: true, val: cm150ContractStopText(b) }
    ];
  }
  return { profile: 'Crowd Momentum +$1.50', rules: sr, up: Cm150.sideChecks('UP', p), down: Cm150.sideChecks('DOWN', p), exitChecks };
}
function evaluateSmoothMatrix(b, m) {
  const sr = b.smoothRules || (b.smoothRules = loadSmoothRules());
  if (cm150ProfileCached(b)) return evaluateCm150Matrix(b, m, sr);
  const cs = (b.market && m?.ready) ? computeCrowdSentiment(b, m) : (b.crowdSentiment || {});
  const q = b.quote || {}, rem = remainingSec(b), winOk = rem != null && rem >= 120 && rem <= 888;
  const sideChecks = (side) => {
    const isUp = side === 'UP', sm = Number(isUp ? cs.upSmoothPct : cs.downSmoothPct), ed = Number(isUp ? cs.upEdgePct : cs.downEdgePct);
    const ask = Number(isUp ? q.upAsk : q.downAsk), bid = Number(isUp ? q.upBid : q.downBid);
    const spr = (Number.isFinite(ask) && Number.isFinite(bid)) ? (ask - bid) : null, buyMin = isUp ? sr.upBuyMin : sr.downBuyMin;
    const checks = [
      { label: `${side} SmoothScore ≥ ${buyMin.toFixed(1)}%`, pass: Number.isFinite(sm) && sm >= buyMin, val: Number.isFinite(sm) ? `${sm.toFixed(1)}%` : '--' },
      { label: `${side} Net Edge ≥ ${sr.minEdgePct >= 0 ? '+' : ''}${sr.minEdgePct.toFixed(1)}%`, pass: Number.isFinite(ed) && ed >= sr.minEdgePct, val: Number.isFinite(ed) ? `${ed >= 0 ? '+' : ''}${ed.toFixed(1)}%` : '--' },
      { label: `${side} Trend Slope (≥ -1.5%)`, pass: Number(isUp ? cs.upSlope : cs.downSlope) >= -1.5, val: `${Number(isUp ? cs.upSlope : cs.downSlope)>=0?'+':''}${Number(isUp ? cs.upSlope : cs.downSlope || 0).toFixed(1)}%` },
      { label: `${side} Ask (${sr.minAsk}¢-${sr.maxAsk}¢)`, pass: Number.isFinite(ask) && ask >= sr.minAsk && ask <= sr.maxAsk, val: Number.isFinite(ask) ? `${ask}¢` : '--' },
      { label: `${side} Spread ≤ ${sr.maxSpread}¢`, pass: spr != null && spr <= sr.maxSpread, val: spr != null ? `${spr}¢` : '--' },
      { label: 'Active Window (2m-14.8m)', pass: winOk, val: rem != null ? `${rem}s` : '--' }
    ];
    return { side, allPass: checks.every(c => c.pass), checks };
  };
  let exitChecks = [];
  if (b.open && b.open.count > 0) {
    const oSide = b.open.side === 'yes' ? 'UP' : 'DOWN', curSm = Number(oSide === 'UP' ? cs.upSmoothPct : cs.downSmoothPct);
    const sellFloor = oSide === 'UP' ? sr.upSellMax : sr.downSellMax, pk = Number.isFinite(b.open.peakSmoothPct) ? b.open.peakSmoothPct : curSm;
    const drop = (Number.isFinite(pk) && Number.isFinite(curSm)) ? (pk - curSm) : 0;
    exitChecks = [
      { label: `${oSide} SmoothScore ≥ ${sellFloor.toFixed(1)}%`, pass: !Number.isFinite(curSm) || curSm >= sellFloor, val: Number.isFinite(curSm) ? `${curSm.toFixed(1)}%` : '--' },
      { label: `Peak Drop < ${sr.peakDropPct.toFixed(1)}%`, pass: drop < sr.peakDropPct, val: `-${Math.max(0, drop).toFixed(1)}%` }
    ];
  }
  return { rules: sr, up: sideChecks('UP'), down: sideChecks('DOWN'), exitChecks };
}

function contrarianScalpSide(b,m){
  if(b.settings.contrarianScalpEnabled!==true||!b.market||!b.quote||!m?.ready)return null;
  const rem=remainingSec(b);
  if(rem==null||rem<240||rem>840)return null;
  const vel3=Number(b.fairValue?.binanceVel3s||0);
  const rsi=Number(b.fairValue?.rsi7);
  let climb6s=0;
  if(Array.isArray(b.nowHistory)&&b.nowHistory.length>=3){
    const curPt=b.nowHistory.at(-1);
    const oldPt=[...b.nowHistory].reverse().find(p=>Number.isFinite(p.now)&&curPt&&curPt.t-p.t>=5000&&curPt.t-p.t<=12000);
    if(curPt&&Number.isFinite(curPt.now)&&oldPt)climb6s=curPt.now-oldPt.now;
  }
  if(m.nowDiff<=-42){
    const ask=Number(b.quote.upAsk),bid=Number(b.quote.upBid);
    const oversold=!Number.isFinite(rsi)||rsi<=40;
    const turningUp=vel3>=4.0&&climb6s>=6.0;
    if(Number.isFinite(ask)&&ask>=28&&ask<=40&&(ask-bid)<=2&&oversold&&turningUp)return 'UP';
  }
  if(m.nowDiff>=42){
    const ask=Number(b.quote.downAsk),bid=Number(b.quote.downBid);
    const overbought=!Number.isFinite(rsi)||rsi>=60;
    const turningDown=vel3<=-4.0&&climb6s<=-6.0;
    if(Number.isFinite(ask)&&ask>=28&&ask<=40&&(ask-bid)<=2&&overbought&&turningDown)return 'DOWN';
  }
  return null;
}
function crowdLeadEntrySide(b,m){
  if(b.settings.crowdFilterEnabled===false||!b.market||!b.quote||!m?.ready)return null;
  const rem=remainingSec(b);
  if(rem==null||rem<180||rem>840)return null;
  const cs=computeCrowdSentiment(b,m);
  const vel3=Number(m.binanceVel3s||0);
  const nowTs=Date.now();
  if(!b._crowdHold||b._crowdHold.ticker!==b.market.ticker){
    b._crowdHold={ticker:b.market.ticker,upSince:null,downSince:null,reason:''};
  }
  b._crowdHold.upSince=cs.upPct>=60?(b._crowdHold.upSince||nowTs):null;
  b._crowdHold.downSince=cs.downPct>=60?(b._crowdHold.downSince||nowTs):null;
  const upHoldMs=b._crowdHold.upSince?(nowTs-b._crowdHold.upSince):0;
  const dnHoldMs=b._crowdHold.downSince?(nowTs-b._crowdHold.downSince):0;
  if(Number.isFinite(cs.upSmoothPct)&&cs.upSmoothPct>=60.0&&vel3>=0.4&&(!Number.isFinite(cs.upEdgePct)||cs.upEdgePct>=2.0)){
    const ask=Number(b.quote.upAsk),bid=Number(b.quote.upBid);
    if(Number.isFinite(ask)&&ask>=48&&ask<=62&&(ask-bid)<=2){
      b._crowdHold.reason=`Smooth Crowd+Edge Score (UP ${cs.upSmoothPct}% >= 60% @ ${ask}¢, edge ${cs.upEdgePct>=0?'+':''}${cs.upEdgePct}%)`;
      return 'UP';
    }
  }
  if(Number.isFinite(cs.downSmoothPct)&&cs.downSmoothPct>=60.0&&vel3<=-0.4&&(!Number.isFinite(cs.downEdgePct)||cs.downEdgePct>=2.0)){
    const ask=Number(b.quote.downAsk),bid=Number(b.quote.downBid);
    if(Number.isFinite(ask)&&ask>=48&&ask<=62&&(ask-bid)<=2){
      b._crowdHold.reason=`Smooth Crowd+Edge Score (DOWN ${cs.downSmoothPct}% >= 60% @ ${ask}¢, edge ${cs.downEdgePct>=0?'+':''}${cs.downEdgePct}%)`;
      return 'DOWN';
    }
  }
  if(upHoldMs>=4000&&vel3>=0.5&&(!Number.isFinite(cs.upEdgePct)||cs.upEdgePct>=2.0)){
    const ask=Number(b.quote.upAsk),bid=Number(b.quote.upBid);
    if(Number.isFinite(ask)&&ask>=48&&ask<=62&&(ask-bid)<=2){
      b._crowdHold.reason=`Sustained Crowd Follower (UP ${cs.upPct}% held ${(upHoldMs/1000).toFixed(1)}s @ ${ask}¢, edge ${cs.upEdgePct>=0?'+':''}${cs.upEdgePct}%)`;
      return 'UP';
    }
  }
  if(dnHoldMs>=4000&&vel3<=-0.5&&(!Number.isFinite(cs.downEdgePct)||cs.downEdgePct>=2.0)){
    const ask=Number(b.quote.downAsk),bid=Number(b.quote.downBid);
    if(Number.isFinite(ask)&&ask>=48&&ask<=62&&(ask-bid)<=2){
      b._crowdHold.reason=`Sustained Crowd Follower (DOWN ${cs.downPct}% held ${(dnHoldMs/1000).toFixed(1)}s @ ${ask}¢, edge ${cs.downEdgePct>=0?'+':''}${cs.downEdgePct}%)`;
      return 'DOWN';
    }
  }
  if(cs.upPct>=74&&(cs.upPct-cs.btnUpPct)>=18&&vel3>=1.2){
    const ask=Number(b.quote.upAsk),bid=Number(b.quote.upBid);
    if(Number.isFinite(ask)&&ask>=42&&ask<=56&&(ask-bid)<=2){b._crowdHold.reason='';return 'UP';}
  }
  if(cs.downPct>=74&&(cs.downPct-cs.btnDownPct)>=18&&vel3<=-1.2){
    const ask=Number(b.quote.downAsk),bid=Number(b.quote.downBid);
    if(Number.isFinite(ask)&&ask>=42&&ask<=56&&(ask-bid)<=2){b._crowdHold.reason='';return 'DOWN';}
  }
  return null;
}
function automaticBuySignal(b,m,side){
  const _srEval=evaluateSmoothMatrix(b,m), _sr=_srEval.rules, _isPure=_sr.mode==='pure'||b.settings?.smoothPureMode===true||/SmoothScore Pure/i.test(b.activeProfile?.name||''), _sideRes=side==='UP'?_srEval.up:_srEval.down;
  if(_isPure){
    if(!_sideRes.allPass){const _bad=_sideRes.checks.find(c=>!c.pass);return {passed:false,side,reason:`SmoothScore Pure: ${_bad?_bad.label+' ('+_bad.val+')':'Waiting'}.`};}
    return {passed:true,side,reason:`SmoothScore Pure Entry (${side} @ ${Number(side==='UP'?b.quote.upAsk:b.quote.downAsk)}¢, all 5 checks PASS)`};
  }
  if(_sideRes.allPass)return {passed:true,side,reason:`SmoothScore+Edge Combined Entry (${side} @ ${Number(side==='UP'?b.quote.upAsk:b.quote.downAsk)}¢, all 5 checks PASS)`};
  if(lateRideSide(b,m)===side){
    const ask=side==='UP'?b.quote.upAsk:b.quote.downAsk;
    return {passed:true,side,reason:`Late-Window 1:50 Settlement Ride (${remainingSec(b)}s left, ${m.nowDiff>=0?'+':''}${m.nowDiff.toFixed(0)} lead @ ${ask}¢ -> hold to 100¢)`};
  }
  if(crowdLeadEntrySide(b,m)===side){
    const cs=computeCrowdSentiment(b,m);
    const ask=side==='UP'?b.quote.upAsk:b.quote.downAsk;
    const cPct=side==='UP'?cs.upPct:cs.downPct;
    const bPct=side==='UP'?cs.btnUpPct:cs.btnDownPct;
    return {passed:true,side,reason:b._crowdHold?.reason||`Crowd Lead-Lag Early Entry (${cPct}% flow vs ${bPct}% button @ ${ask}¢)`};
  }
  if(contrarianScalpSide(b,m)===side){
    const ask=side==='UP'?b.quote.upAsk:b.quote.downAsk;
    return {passed:true,side,reason:`Contrarian Exhaustion Snap-Back (${side} @ ${ask}¢, Now ${m.nowDiff>=0?'+':''}${m.nowDiff.toFixed(0)}, 45%+ wick + 3s turn)`};
  }
  const maxBk=Number(b.settings.maxBreakoutNow||85);
  if(Number.isFinite(m?.nowDiff)&&Math.abs(m.nowDiff)>maxBk){
    return {passed:false,side,reason:`Breakout spot cushion (${Math.abs(m.nowDiff).toFixed(0)}) exceeds ${maxBk} max spike cap.`};
  }
  const base=b.settings.nowEntry?.enabled?nowEntrySignal(b,m,side,true):
    Buy.evaluate(b.settings,b.quote,m,side);
  if(!base.passed)return base;
  if(b.settings.crowdFilterEnabled!==false){
    const _csEdge=computeCrowdSentiment(b,m);
    const _sEdge=side==='UP'?_csEdge.upEdgePct:_csEdge.downEdgePct;
    if(Number.isFinite(_sEdge)&&_sEdge<2.5){
      return {passed:false,side,reason:`Spread/fee edge too thin for ${side} (${_sEdge>=0?'+':''}${_sEdge.toFixed(1)}% net edge; need >= +2.5%).`};
    }
  }
  const cm=contractMomentumCheck(b,side);
  if(!cm.passed)return {...base,passed:false,reason:cm.reason};
  return base;
}
function rawBuySignal(b,m,side){
  if(lateRideSide(b,m)===side||contrarianScalpSide(b,m)===side)return true;
  if(!contractMomentumCheck(b,side).passed)return false;
  if(b.settings.nowEntry?.enabled)return nowEntrySignal(b,m,side).passed;
  if(b.settings.entryMethod!=='spread')return Buy.evaluate(b.settings,b.quote,m,side).passed;
  const c=Guard.entryChecks(b.settings.rules,m,side).filter(c=>c.enabled);
  return m?.ready===true&&c.length>0&&c.every(c=>c.passed);
}
function updateSafetyEntries(b,m,now){
  const limits=b.safetyStatus||riskSnapshot(b,now),entry=Entry.status(b,now);
  const eligible=b.running&&!b.open&&!b.position&&entry.allowed&&limits.allowed&&
    m?.ready===true&&Safety.quoteFresh(b.quote,b.market,now);
  const rec=Entry.record(b);
  for(const side of ['UP','DOWN']){
    const isLate=lateRideSide(b,m)===side||contrarianScalpSide(b,m)===side;
    const f=buyFilters(b,m,side,plannedCount(b,side),now);
    const validFeed=f.checks.find(c=>c.name==='Feed age / disagreement');
  if(b.running&&!b.open&&!b.position&&(!b.lastScanLogAt||now-b.lastScanLogAt>=25000)){
    b.lastScanLogAt=now;
    const upSig=automaticBuySignal(b,m,'UP');
    const dnSig=automaticBuySignal(b,m,'DOWN');
    const upChop=chopBuyDecision(b,'UP',now,false);
    const dnChop=chopBuyDecision(b,'DOWN',now,false);
    const upWhy=!f.automaticAllowed?f.blockers:(!upChop.allowed?upChop.reason:upSig.reason);
    const dnWhy=!f.automaticAllowed?f.blockers:(!dnChop.allowed?dnChop.reason:dnSig.reason);
    if (isCrowdMomentum150Profile(b)) {
      const cs = b.crowdSentiment || {};
      const el = b.market?.openTime ? ((Date.now() - b.market.openTime) / 60000).toFixed(1) : "0.0";
      const hist = Array.isArray(b.cm150Hist) ? b.cm150Hist : [];
      const ref = hist.find(x => (Date.now() - x.t) >= 2500) || hist;
      const uR = (Number(cs?.upSmoothPct||0) - Number(ref?.up ?? cs?.upSmoothPct ?? 0)).toFixed(1);
      const dR = (Number(cs?.downSmoothPct||0) - Number(ref?.dn ?? cs?.downSmoothPct ?? 0)).toFixed(1);
      addLog(b, `Scanner status · UP: ${Number(cs?.upSmoothPct||0).toFixed(0)}% (${Number(uR)>=0?"+":""}${uR}%/2.5s, ask ${b.quote?.upAsk??"--"}¢, ${el}m/${(Cm150.ENTRY.startSec/60).toFixed(1)}-${(Cm150.ENTRY.endSec/60).toFixed(1)}m) | DOWN: ${Number(cs?.downSmoothPct||0).toFixed(0)}% (${Number(dR)>=0?"+":""}${dR}%/2.5s, ask ${b.quote?.downAsk??"--"}¢, bar +$1.50/3s | stop -$1.25/3s)`);
    } else {
      addLog(b,'Scanner status · UP: '+upWhy+' | DOWN: '+dnWhy);
    }
  }
    const safetyCfg=lateRideSide(b,m)===side?{...b.settings.safety,confirmSeconds:1.5}:{...b.settings.safety,confirmSeconds:Math.min(Number(b.settings.safety?.confirmSeconds||2.5),2.5)};
    b.safetyEntries[side]=Safety.confirm(b.safetyEntries[side]?.state,safetyCfg,{
      key:`${b.settings.mode}:${b.market?.ticker}:${side}`,now,
      rawPassed:rawBuySignal(b,m,side),filtersPassed:f.automaticAllowed,
      eligible:(eligible||(isLate&&b.running&&!b.open&&!b.position&&limits.allowed&&m?.ready===true&&Safety.quoteFresh(b.quote,b.market,now)))&&(!validFeed.enabled||validFeed.passed),
      lastSellAt:rec.lastSellAt,running:b.running,
    });
  }
}
async function refreshBook(b,force=false){
  if(!b.settings.safety.depthEnabled||!b.market||b.open)return;
  const now=Date.now();
  if(now<b.bookRetryAt||(!force&&now-b.lastBookFetch<1500))return;
  b.lastBookFetch=now;
  const ticker=b.market.ticker;
  try{
    const r=await kalshi(envOf(b),'GET',`/markets/${encodeURIComponent(ticker)}/orderbook?depth=100`,{creds:readCreds(b)});
    if(b.market?.ticker!==ticker)return;
    b.book=Safety.parseBook(r,ticker,Date.now());b.bookRetryAt=0;
  }catch(e){
    b.book={ticker,ts:null,error:e.status===429?'Orderbook rate-limited; buys paused.':`Orderbook unavailable: ${e.message}`};
    b.bookRetryAt=Date.now()+(e.status===429?5000:3000);
  }
}
function assertSafeBuy(b,side,count,automatic){
  const r=updateRiskLimits(b,Date.now());
  if(b.armedLive&&b.safetyStatus?.dayLossBreached){b.armedLive=false;b.running=false;b.phase='IDLE';ledger(()=>TradeLedger.eventRow(b,'day-loss-breach','Daily loss limit breached; Live trading disarmed and bot stopped.'));addLog(b,'Daily loss limit breached — Live trading automatically disarmed.','bad');persist();}
  if(!r.allowed)throw new Error(r.blockers.join(' '));
  const s=b.settings.safety;
  const signalRequired=automatic&&(s.confirmEnabled||s.freshReentryEnabled&&Entry.record(b).lastSellAt!=null);
  const isLateAssert=lateRideSide(b,marketFeed(b).snapshot(b.market?.strike,b.quote?.ts))===side;
  const cashout=isLateAssert?{allowed:true}:Cashout.entryGuard(b.settings.rules,b.quote,b.market,side,Date.now());
  if(!cashout.allowed)throw new Error('Safety entry blocked: '+cashout.reason);
  if(s.blockNowOnlyEntry&&b.settings.rules[(side==='UP'?'up':'down')+'NowOnlyEnabled']){
    const nowOnly=Safety.nowOnlyEntry(s,b.settings.rules,
      marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side);
    if(!nowOnly.allowed)throw new Error('Safety entry blocked: '+nowOnly.reason);
  }
  if(automatic){
    if(s.requireEntryProtection){
      const protection=entryProtectionGate(b,marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side);
      if(!protection.allowed)throw new Error(protection.reason);
    }
    if(b.settings[(side==='UP'?'up':'down')+'RebuyEnabled']){
      const rebuy=Entry.rebuy(b,marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side);
      if(!rebuy.allowed)throw new Error(rebuy.reason);
    }
    const volume=Volume.evaluate(b.settings.rules,contractVolume.snapshot(envOf(b),b.market?.ticker),
      b.market,side,Date.now(),envOf(b));
    if(!volume.allowed)throw new Error(volume.reason);
  }
  if(!s.spreadEnabled&&!s.depthEnabled&&!s.feedEnabled&&!signalRequired)return;
  const m=marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),f=buyFilters(b,m,side,count);
  if(!f.allowed)throw new Error('Safety entry blocked: '+f.blockers.join(' '));
  if(signalRequired){
    const proof=b.safetyEntries[side];
    if(!proof?.passed||!Number.isFinite(proof.state.last)||Date.now()<proof.state.last||
      Date.now()-proof.state.last>3500||!rawBuySignal(b,m,side))
      throw new Error('Fresh safety entry confirmation is required. No buy sent.');
  }
}

const WATCH_ENTRY = Symbol('watch-entry');
function observeBuyingEntry(b,side){
  if(!b.running||b.phase!=='BUYING'||!b.market||b.open||heldSide(b))return;
  const now=Date.now(),m=marketFeed(b).snapshot(b.market.strike,b.quote?.ts);
  refreshNowDirection(b,m,needsEntryIndex(b)?indexFeed.snapshot(b):null,now);
  if(chopBuyOptions(b)[side.toLowerCase()]===true)observeVolatility(b,now);
  updateRiskLimits(b,now);
  updateSafetyEntries(b,m,now);
}
async function buyWithRetry(b, side) {
  const s = b.settings;
  // Shared across all attempts. Even a zero-fill response means an order was
  // submitted; later signal changes must not re-arm an uncertain execution.
  const submission={attempted:false};
  const watchIfNeverSent=()=>!submission.attempted?WATCH_ENTRY:false;
  // The main loop awaits this function. Keep its read-only observations alive
  // during network waits, without new account/order requests or wider TTLs.
  // Index snapshots retain their existing shared refresh/reconnect throttles.
  let observationError=null;
  const observer=setInterval(()=>{
    try{observeBuyingEntry(b,side);observationError=null;}
    catch(e){b.safetyEntries={};b.nowDirection=null;observationError=e;}
  },750);
  observer.unref?.();
  try{
  for (let i = 1; i <= 4; i++) {
    if (!b.running && b.phase !== 'MANUAL') return false;
    try {
      await refreshQuote(b);
      await refreshPosition(b, true);
      if (!b.running && b.phase !== 'MANUAL') return false;
      // Never send a second buy when an earlier response/position is ambiguous.
      if (ownedSide(b)) return ownedSide(b)===side;
      if (heldSide(b)) return heldSide(b) === side;
      await refreshBook(b,true);
      const eligibility = Entry.status(b);
      if (!eligibility.allowed) { addLog(b, eligibility.reason, 'warn'); return false; }
      const fresh = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts);
      if (!fresh.ready) { addLog(b, 'Entry paused: fresh market data is required.', 'warn'); return (!b.open&&!b.position)?WATCH_ENTRY:false; }
      if (s.nowEntry?.enabled||b.phase !== 'MANUAL'&&s.entryMethod !== 'spread') {
        const _lk=b._smoothInstantLock;
        const _lkValid=_lk&&_lk.side===side&&_lk.ticker===b.market?.ticker&&(Date.now()-_lk.ts)<=3000;
        const _srR=b.smoothRules||(b.smoothRules=loadSmoothRules());
        const _lkAsk=Number(side==='UP'?b.quote?.upAsk:b.quote?.downAsk);
        const _lkBid=Number(side==='UP'?b.quote?.upBid:b.quote?.downBid);
        const _lkPriceOk=Number.isFinite(_lkAsk)&&_lkAsk>=_srR.minAsk&&_lkAsk<=_srR.maxAsk&&(!Number.isFinite(_lkBid)||(_lkAsk-_lkBid)<=_srR.maxSpread);
        const signal = isCrowdMomentum150Profile(b)?{passed:true,side,reason:'Crowd Momentum +$1.50 confirmed'}:((_lkValid&&_lkPriceOk)?{passed:true,side,reason:'SmoothScore Instant Lock confirmed'}:automaticBuySignal(b,fresh,side));
        if (!signal.passed) {
          addLog(b, `Automatic buy signal no longer agrees: ${signal.reason} No buy sent.`, 'warn');
          return (!b.open&&!b.position)?WATCH_ENTRY:false;
        }
      }
      if (b.phase !== 'MANUAL' && !s.nowEntry?.enabled && s.entryMethod === 'spread') {
        const m = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts);
        const checks = Guard.entryChecks(s.rules,m,side).filter(c=>c.enabled);
        if (!m.ready || !checks.length || !checks.every(c => c.passed)) {
          addLog(b, 'Spread entry signal no longer agrees. No buy sent.', 'warn');
          b.entrySignals = {};
          return (!b.open&&!b.position)?WATCH_ENTRY:false;
        }
      }
      const _rawPx = side === 'UP' ? b.quote.upAsk : b.quote.downAsk;
      const _srMax = Math.min(55, Number(b.smoothRules?.maxAsk || 58));
      const px = (s.mode === 'live' && b.smoothRules?.mode === 'pure' && Number.isFinite(_rawPx)) ? Math.min(_srMax, _rawPx + 1) : _rawPx;
      const _effCents = Math.max(1, px + (s.mode === 'paper' ? 0 : Number(s.slippage) || 0));
      let count = Math.floor((Math.max(1, Number(s.dollars) - 0.45) * 100) / _effCents);
      while (count > 1 && (count * (_effCents / 100) + feeFor(count, _effCents / 100)) > (Number(s.dollars) - 0.25)) count--;
      if (LiveTrial.active(b)) count = LiveTrial.capCount(count, px, feeFor);
      if (count < 1) { addLog(b, `Dollar amount too small to buy 1 contract at ${px}¢`, 'bad'); return false; }
      if(observationError)throw entrySignalChanged('Entry observations unavailable. No retry buy sent.');
      if(b.phase!=='MANUAL'&&!(b._smoothInstantLock&&b._smoothInstantLock.side===side&&(Date.now()-b._smoothInstantLock.ts)<=3000)){
        const chop=chopBuyDecision(b,side,Date.now(),true);
        if(!chop.allowed)throw entrySignalChanged(chop.reason+' No buy sent.');
      }
      addLog(b, `Placing ${side} order: ${count} @ ≤${px}¢ (attempt ${i})`);
      submission.attempt = i; submission.isLateRide = (lateRideSide(b, marketFeed(b).snapshot(b.market?.strike, b.quote?.ts)) === side);
      const r = await placeOrder(b, side, 'buy', count, submission);
      ledgerBuy(b, r?._fill);
      if (r?._fill?.filled > 0) { b.enteredTicker = b.market.ticker; b.guard = Guard.blank(); persist(); }
      if (r && r.fill_count != null) addLog(b, `Filled ${parseFloat(r.fill_count)} contracts${r.average_fill_price ? ' @ ' + Math.round(parseFloat(r.average_fill_price) * 100) + '¢' : ''}`);
      if (ownedSide(b)===side) {
        addLog(b, `${side} fill recorded. Keeping exit monitoring active while exchange positions synchronize.`, 'good');
        return true;
      }
    } catch (e) {
      if(e.code==='ENTRY_SIGNAL_CHANGED')ledgerOnce(`skip:${b.market?.ticker}:${side}:${e.message}`,()=>TradeLedger.eventRow(b,'skipped-signal',`${side}: ${e.message}`));
      if(e.code==='ENTRY_SIGNAL_CHANGED'&&!submission.attempted){
        addLog(b, `Entry check changed before submission: ${e.message}`, 'warn');
        return WATCH_ENTRY;
      }
      if(e.code==='ENTRY_SIGNAL_CHANGED'){
        if(!b.open && !b.position){
          addLog(b, `Retry skipped (0 contracts filled): ${e.message} Returning to entry watch.`, 'warn');
          return WATCH_ENTRY;
        }
        addLog(b, `Retry blocked: ${e.message} An earlier buy order was submitted; entry stays paused to avoid a duplicate. Check orders and positions before retrying.`, 'warn');
        return false;
      }
      ledger(() => TradeLedger.eventRow(b, 'order-error', e.message));
      addLog(b, `Order error: ${e.message}. Check account before retrying.`, 'bad'); return false;
    }
    await sleep(s.mode === 'paper' ? 300 : 1500);
    try { await refreshPosition(b, true); } catch (e) { addLog(b, `Position check failed: ${e.message}; no repeat buy sent.`, 'bad'); return false; }
    if (heldSide(b) === side) { addLog(b, `${side} position confirmed (${Math.abs(b.position)})`, 'good'); return true; }
    addLog(b, 'Position not confirmed. Retrying...', 'warn');
    await sleep(1000);
  }
  return false;
  }finally{clearInterval(observer);}
}

async function sellWithRetry(b, side) {
  const automated = b.phase === 'SELLING';
  for (let i = 1; i <= 4; i++) {
    if (automated && !b.running) return false;
    ExitAudit.event(b.open,Date.now(),b.settings.mode,{type:'exit-attempt',attempt:i});
    persist();
    const T={a:Date.now(),attempt:i}; // v339 record only: step times for this sell attempt
    try {
      await refreshQuote(b); T.q=Date.now();
      try { await refreshPosition(b, true); }
      catch(e) {
        if(!ownedTrade(b)||b.settings.mode==='paper')throw e;
        b.position=null;
        addLog(b, `Position refresh unavailable; retaining recorded ownership for reduce-only exit: ${e.message}`, 'warn');
      }
      if (heldSide(b) && heldSide(b) !== side) throw new Error('Position side changed; close blocked.');
      // Manage only inventory opened and recorded by this independent strategy.
      const own = ownedSide(b)===side?ownedTrade(b).count:0;
      const qty = own>0&&(!Number.isFinite(b.position)||b.position===0)?own:
        Math.min(Math.abs(b.position), own);
      if (!own) {
        addLog(b, 'No strategy-owned position. External inventory is not managed.', 'warn');
        return false;
      }
      if (!(qty>0)) return false;
      if (automated) {
        const m = marketFeed(b).snapshot(b.market.strike, b.quote?.ts);
        const d = updateExitDecision(b,m,side,Date.now());
        if (d.action !== 'SELL' || !b.running) return false;
      }
      addLog(b, `Closing ${side}: ${qty} contracts (attempt ${i})`);
      T.p=T.p||T.q; T.o=Date.now();
      const r = await placeOrder(b, side, 'sell', qty); T.d=Date.now(); b._sellTiming=T;
      ledgerSell(b, r?._fill, b.phase === 'SELLING' ?
        /spot-reversal/i.test(String(b.guardDecision?.reason || '')) ? 'spot-reversal exit' :
        b.guardDecision?.exitKind === 'contract-stop' ? 'contract stop' :
        b.guardDecision?.exitKind === 'dip-exit' ? 'high-price dip exit' :
        b.guardDecision?.exitKind === 'contract-loss' ? 'contract loss protection' :
        b.guardDecision?.exitKind === 'contract-profit' ?
          b.guardDecision.contractProfit?.kind==='staged'?'staged profit trailing exit':
          b.guardDecision.contractProfit?.kind==='volatility'?'volatility trailing exit':'contract profit trailing exit' :
        b.guardDecision?.exitKind === 'candle-reversal' ? 'candle reversal exit' :
        b.guardDecision?.exitKind === 'contract-volume' ? 'contract-volume exit' :
        b.guardDecision?.exitKind === 'trailing-line' ? 'trailing-line exit' :
        b.guardDecision?.exitKind === 'timed-cashout' ? 'timed percentage cash-out' :
        b.guardDecision?.exitKind === 'entry-protection' ? 'entry protection exit' :
        b.guardDecision?.exitKind === 'staircase' ? 'staircase exit' :
        b.guardDecision?.exitKind === 'trailing' ? 'trailing exit' :
        b.guardDecision?.exitKind === 'now-only' ? 'now-only exit' :
        b.guardDecision?.exitKind === 'low-high' ? 'LOW/HIGH sell exit' : 'spread exit' : 'sold');
    } catch (e) {
      ExitAudit.event(b.open,Date.now(),b.settings.mode,{type:'exit-attempt-error',
        attempt:i,error:String(e.message).slice(0,240)});
      persist();
      addLog(b, `Close error: ${e.message}`, 'bad');
    }
    if (!ownedTrade(b)) { addLog(b, `${side} strategy position closed by confirmed fills`, 'good'); return true; }
    await sleep(b.settings.mode === 'paper' ? 120 : 180);
    try { await refreshPosition(b, true); await refreshQuote(b); } catch {}
    if (!ownedTrade(b) || (b.settings.mode === 'live' && b.position === 0)) {
      if (b.open) {
        b.lastClosedTrade = { closedAt: Date.now(), side, soldNow: Number(b.fairValue?.nowDiff ?? 0), ticker: b.market?.ticker };
        b.open = null;
        b.entrySignals = {};
        b.safetyEntries = {};
        b.phase = 'MONITOR_ENTRY';
        persist();
      }
      addLog(b, `${side} strategy position closed by confirmed fills`, 'good');
      return true;
    }
    addLog(b, 'Close not confirmed. Retrying...', 'warn');
    await sleep(120);
  }
  return false;
}

// Independent from entry depth. Paper only, public GET only, one request in
// flight per bot; never await it in the protective/manual exit path.
const netProfitBooks=new WeakMap();
function kickNetProfitBook(b,market,trade,now){
  let state=netProfitBooks.get(b);
  if(state?.pending)return;
  if(state?.market!==market||state?.trade!==trade){
    state={market,trade,next:0,book:null,pending:false};
    netProfitBooks.set(b,state);
  }
  if(now<state.next)return;
  state.pending=true;state.next=now+400;
  void (async()=>{
    try{
      const r=await kalshi('live','GET',`/markets/${encodeURIComponent(market.ticker)}/orderbook?depth=100`);
      const book={yes:NetProfit.bids(r?.orderbook_fp?.yes_dollars),no:NetProfit.bids(r?.orderbook_fp?.no_dollars)};
      state.book=NetProfit.fresh(now,Date.now())?{...book,at:now}:null;
    }catch(e){
      state.book=null;
      state.next=Date.now()+(e.status===429?5000:3000);
    }finally{state.pending=false;}
  })();
}
function paperNetProfitPlan(b,side,now,seekDepth=false){
  const {market,quote,paper:p}=b,o=ownedTrade(b),s=b.settings;
  if(s.mode!=='paper'||!b.running||!o||o.mode!==s.mode||ownedSide(b)!==side)return null;
  const config=s.netProfit?.[s.mode],key=side.toLowerCase();
  if(config?.[key+'Enabled']!==true||!matchesMarket(s.asset,market.ticker)||
    !Number.isFinite(market.openTime)||now<market.openTime||
    !Number.isFinite(market.closeTime)||now>=market.closeTime||quote?.ticker!==market.ticker||
    !['open','active'].includes(quote?.status)||!NetProfit.fresh(quote?.requestedAt,now)||
    !NetProfit.fresh(quote?.ts,now)||quote.ts<quote.requestedAt)return null;
  const entryPrice=o.netProfitPaperEntryPrice;
  if(heldSide(b)!==side||Math.abs(b.position)!==o.count||!Number.isFinite(o.avg)||!Number.isFinite(entryPrice))return null;
  if(p.ticker!==o.ticker||p.side!==o.side||p.pos!==o.count||!Number.isFinite(o.fee)||o.fee<0||
    !Number.isFinite(p.avg)||Math.abs(o.avg-entryPrice)>1e-10||Math.abs(p.avg/100-entryPrice)>1e-10)return null;
  const lateScale=(config.lateSessionHalf!==false&&(market.closeTime-now)<=180000)?0.5:1;
  const entry=NetProfit.basis(o.count,entryPrice,o.fee,Math.max(0.01,Number((config[key+'Percent']*lateScale).toFixed(2))),Number(((config[key+'Dollars']||0)*lateScale).toFixed(2)));
  if(!entry)return null;
  if(seekDepth)kickNetProfitBook(b,market,o,now);
  const bid=quote.netProfitBid?.[key];
  const bestPossible=NetProfit.level(bid,o.count);
  // Screen only on gross here: this must be an upper bound, independent
  // of how fees round at the actually consumed depth levels.
  if(!bestPossible)return null;
  const state=netProfitBooks.get(b);
  const book=state?.market===market&&state.trade===o&&NetProfit.fresh(state.book?.at,now)?
    state.book[o.side]:null;
  if(book?.[0]?.p===bestPossible.p){
    const plan=NetProfit.proceeds(entry,book);
    if(NetProfit.grossCanReach(entry,bestPossible)&&plan?.qualifies)return plan;
    if(plan){
      const costDollars=Number(entry.cost)/1000000;
      const curNet=(plan.gross-plan.fee)-costDollars;
      if(!Number.isFinite(o.peakNetProfit)||curNet>o.peakNetProfit){
        o.peakNetProfit=curNet;
        o.dropTicks=0;
      }else if(Number.isFinite(o.lastNetProfit)&&curNet<o.lastNetProfit-1e-6){
        o.dropTicks=(o.dropTicks||0)+1;
      }
      o.lastNetProfit=curNet;
      // If trade reached >= +$0.75 net after fees, lock in remaining profit on >= $0.35 pullback or 2 consecutive downward ticks
      if(o.peakNetProfit>=0.75&&curNet>=0.15&&((o.peakNetProfit-curNet)>=0.35||o.dropTicks>=2)){
        return {...plan,qualifies:true,reversalExit:true};
      }
    }
  }
  return null;
}
async function sellAtNetProfit(b,side,count){
  try{
    const r=await placeOrder(b,side,'sell',count,null,'net-profit');
    netProfitBooks.delete(b);
    ledgerSell(b,r._fill,'Sell at Net Profit %');
    await refreshPosition(b);
    return !ownedTrade(b);
  }catch(e){
    netProfitBooks.delete(b);
    addLog(b,`Net profit exit skipped: ${e.message}`,'warn');
    return false;
  }
}

async function settlePaper(b) {
  const p = b.paper;
  if (!p.pending?.length) return;
  for (const item of [...p.pending]) {
    if (Date.now() - item.at < 20000) continue;
    if(b.root&&!matchesMarket(b.settings.asset,item.ticker))continue;
    try {
      const r = await kalshi(envOf(b), 'GET', `/markets/${item.ticker}`);
      if(b.root&&r.market?.ticker!==item.ticker)continue;
      const res = r.market?.result;
      if (res === 'yes' || res === 'no') {
        const won = res === item.side;
        const payout = won ? item.count : 0;
        const pnl = payout - (item.avg * item.count) / 100;
        p.cash += payout; p.pnl += pnl; p.trades += 1; if (pnl > 0) p.wins += 1;
        addLog(b, `Paper settlement ${item.ticker}: ${won ? 'WON' : 'LOST'} ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`, won ? 'good' : 'bad');
        p.pending = p.pending.filter((x) => x !== item);
        persist();
      }
    } catch {}
  }
}

function candleMark(b,now){
  if(!b.quote)return null;
  const q={...b.quote},key=b.open?.side==='no'?'downBid':'upBid';
  const slip=b.settings.mode==='paper'?0:Number(b.settings.slippage)||0;
  if(Number.isFinite(q[key])&&b.settings.mode!=='paper'){
    const adjusted=Math.max(1,Math.min(99,q[key]-slip));
    // Match YES-price rounding for sell NO as well as sell YES. Never mark
    // above either the slippage-adjusted bid or the actual rounded limit.
    const limit=b.open.side==='no'?100-clampC(100-adjusted):clampC(adjusted);
    q[key]=Math.min(adjusted,limit);
  }
  // A missing/zero bid must never be turned into invented executable liquidity.
  if(!(b.quote[key]>0&&b.quote[key]<100))return null;
  return Safety.mark(b.open,q,b.market,b.settings.mode,now,feeFor);
}

function activeProfileName(b) {
  const list = [...(sharedProfiles?.profiles || []), ...(b.profiles || []), ...(Profiles.list(b, defaultsFor(b)) || [])];
  const hit = list.find(p => p && p.id === b.activeProfileId) || Profiles.active(b, defaultsFor(b));
  return String(hit?.name || '').trim().toLowerCase();
}
function isPureWorkProfile(b) {
  const nm = activeProfileName(b);
  return nm.startsWith('work 2') && !nm.includes('hybrid') && !nm.includes('full stack');
}
function isCrowdMomentum150Profile(b) {
  return (b?.settings?.mode === 'paper' || LiveTrial.active(b)) && activeProfileName(b).startsWith('crowd momentum +$1.50');
}
// activeProfileName() is not cheap; refresh the answer at most once a second.
function cm150ProfileCached(b) {
  const n = Date.now();
  if (!b._cm150Chk || n - b._cm150Chk.t > 1000) b._cm150Chk = { t: n, v: isCrowdMomentum150Profile(b) };
  return b._cm150Chk.v;
}
// Decision log: at most one line per 5s, only when a side is within one check of a buy.
// It reads the same inputs the buy decision uses and never changes the decision.
function cm150Diag(b, inp, now) {
  const text = Cm150.nearMiss(inp);
  if (!text || now - Number(b._cm150DiagAt || 0) < 5000) return;
  b._cm150DiagAt = now;
  const last = Number(b._cm150LastGap), mx = Number(b._cm150MaxGap);
  addLog(b, `Crowd Momentum check: ${text} · bot checks ${Number.isFinite(last) ? (last / 1000).toFixed(1) : '--'}s apart (longest ${Number.isFinite(mx) ? (mx / 1000).toFixed(1) : '--'}s)`, 'info');
  b._cm150MaxGap = 0;
}
function evaluateCrowdMomentum150Entry(b, m, q) {
  // Do not test b.busy here: the main loop sets busy=true around every step(), so inside
  // step() it is always true and would block every buy. The loop never runs two steps at once.
  if (!isCrowdMomentum150Profile(b) || !b.running || !m?.ready || !q || b.open) return null;
  const now = Date.now();
  if (Number.isFinite(b._cm150EvalAt)) {
    b._cm150LastGap = now - b._cm150EvalAt;
    b._cm150MaxGap = Math.max(Number(b._cm150MaxGap) || 0, b._cm150LastGap);
  }
  b._cm150EvalAt = now;
  const elapsedSec = b.market?.openTime ? (now - b.market.openTime) / 1000 : 0;
  const remSec = b.market?.closeTime ? (b.market.closeTime - now) / 1000 : 0;
  if (elapsedSec < Cm150.ENTRY.startSec || elapsedSec > Cm150.ENTRY.endSec || remSec < 90) return null;
  const cs = b.crowdSentiment || computeCrowdSentiment(b, m);
  const upPct = Number(cs?.upSmoothPct), dnPct = Number(cs?.downSmoothPct);
  if (!Number.isFinite(upPct) || !Number.isFinite(dnPct)) return null;
  // History is sampled once per tick in step(); this function only reads it.
  const hist = Array.isArray(b.cm150Hist) ? b.cm150Hist : [];
  const ref = hist.find(x => (now - x.t) >= 2500) || hist[0];
  const upRise = upPct - Number(ref?.up ?? upPct);
  const dnRise = dnPct - Number(ref?.dn ?? dnPct);
  const inp = { upPct, dnPct, upRise, dnRise, upAsk: Number(q.upAsk), downAsk: Number(q.downAsk),
    nowDiff: m.nowDiff, spotAgree: b.settings?.cm150SpotAgree };
  const side = Cm150.entrySide(inp);
  if (!side) cm150Diag(b, inp, now);
  if (side === 'UP') return { side, reason: `Crowd Momentum UP: ${upPct.toFixed(1)}% (+${upRise.toFixed(1)}%/2.5s) vs DOWN ${dnPct.toFixed(1)}% at ${(elapsedSec/60).toFixed(1)}m` };
  if (side === 'DOWN') return { side, reason: `Crowd Momentum DOWN: ${dnPct.toFixed(1)}% (+${dnRise.toFixed(1)}%/2.5s) vs UP ${upPct.toFixed(1)}% at ${(elapsedSec/60).toFixed(1)}m` };
  return null;
}
function evaluateTwoMinuteWarningEntry(b, metrics, q) {
  if (isPureWorkProfile(b)) return null;
  const cfg = b.settings?.twoMinuteWarning;
  if (!cfg?.enabled) return null;
  const closeMs = Number(b.market?.closeTime);
  const rem = Number.isFinite(closeMs) ? (closeMs - Date.now()) / 1000 : NaN;
  if (!Number.isFinite(rem) || rem > (Number(cfg.maxRemainingSec) || 120) || rem < (Number(cfg.minRemainingSec) || 30)) return null;
  const nd = Number(metrics?.nowDiff);
  const _kSnap = typeof indexFeed !== 'undefined' ? indexFeed.snapshot(b) : null;
  const kd = Number(_kSnap?.diff ?? _kSnap?.diffUsd ?? _kSnap?.signedDiff ?? _kSnap?.nowMinusTarget ?? (Number.isFinite(Number(_kSnap?.price)) && Number.isFinite(Number(b.market?.strike)) ? Number(_kSnap.price) - Number(b.market.strike) : NaN));
  const _kAge = Number.isFinite(Number(_kSnap?.ageMs)) ? Number(_kSnap.ageMs) : 0;
  const feedAge = Math.max(_kAge, Number.isFinite(Number(metrics?.ts)) ? (Date.now() - Number(metrics.ts)) : 0);
  if (!Number.isFinite(nd) || !Number.isFinite(kd) || feedAge > 1500) return null;
  const minSpot = Number(cfg.minSpotCushionUsd) || 100;
  const minKalshi = Number(cfg.minKalshiCushionUsd) || 90;
  const upOk = nd >= minSpot && kd >= minKalshi;
  const dnOk = nd <= -minSpot && kd <= -minKalshi;
  if (!upOk && !dnOk) return null;
  const side = upOk ? 'UP' : 'DOWN';
  const askCents = Number(side === 'UP' ? q?.upAsk : q?.downAsk);
  const maxAsk = Math.min(89, Number(cfg.maxAskCents) || 89);
  if (!Number.isFinite(askCents) || askCents <= 0 || askCents > maxAsk) return null;
  const budget = Number(b.settings?.maxSpendUsd);
  if (!Number.isFinite(budget) || budget <= 0) return null;
  const askDollars = askCents / 100;
  let count = Math.floor(budget / askDollars);
  while (count >= 1 && ((count * askDollars) + feeFor(count, askDollars)) > budget) count--;
  if (count < 1) return null;
  const entryFee = feeFor(count, askDollars);
  const totalOutlay = (count * askDollars) + entryFee;
  const netIfWinAtLimit = (count * 1.00) - totalOutlay;
  const minNet = Number.isFinite(Number(cfg.minNetProfitUsd)) ? Number(cfg.minNetProfitUsd) : 1.00;
  if (netIfWinAtLimit < minNet) return null;
  const windowGroup = rem < 60 ? '30-59s-final-min' : '60-120s-pre-final';
  return {
    side, count, askCents,
    netIfWinAtLimit: Number(netIfWinAtLimit.toFixed(2)),
    fullLossAtSettle: Number((-totalOutlay).toFixed(2)),
    windowGroup,
    reason: `2-Min Warning [${windowGroup}] (${side}): ${Math.round(rem)}s left, spot $${Math.abs(nd).toFixed(0)} / Kalshi $${Math.abs(kd).toFixed(0)}, ${count}x @ ${askCents}¢ -> win +$${netIfWinAtLimit.toFixed(2)} | full loss -$${totalOutlay.toFixed(2)}`
  };
}

function updateExitDecision(b,m,side,now){
  const oldProfitLatched=b.open.profitTrail?.latched===true;
  const oldLossLatched=b.open.safetyStop?.dollars===true||b.open.safetyStop?.percent===true;
  const key=`${b.market.ticker}:${side}:${b.open.startedAt||0}`;
  const protectionRules=NowEntry.exitRules(b.settings.rules,b.open.nowEntryConfig);
  // Crowd Momentum uses only its own exits. A Now-only exit left on in the saved settings must not sell it.
  const guardRules=cm150ProfileCached(b)?{...b.settings.rules,upNowOnlyEnabled:false,downNowOnlyEnabled:false}:b.settings.rules;
  const d=Guard.evaluate(b.guard,guardRules,m,side,key,now);
  const lowHigh=NowExit.evaluate(b.lowHighExit,b.settings.nowExit,m,side,key,now,b.running,indexFeed.snapshot(b));
  b.lowHighExit=lowHigh.state;d.lowHigh=lowHigh;
  // Replace only the regular compound exit. Independent now-only and all
  // protective overrides below retain their original behavior and priority.
  if(lowHigh.enabled&&d.exitKind!=='now-only'){
    d.action=lowHigh.action;d.reason=lowHigh.reason;d.exitKind=lowHigh.exitKind;
  }
  const remExitSec=b.market?Math.max(0,(b.market.closeTime-Date.now())/1000):600;
  const gammaPb=remExitSec>420?14:(remExitSec>180?10:6);
  const dynRules={...protectionRules,upTrailPullback:gammaPb,downTrailPullback:gammaPb};
  const oldBest=b.open.trail?.best;
  const t=Trailing.evaluate(b.open.trail,dynRules,m,side,key,now,b.running,b.market.openTime,b.open.entryNow);
  if(t&&Number.isFinite(t.best)&&Number.isFinite(b.open.entryNow)){
    if(side==='UP'&&(t.best-b.open.entryNow)>=18&&Number.isFinite(t.level)&&t.level<b.open.entryNow+2){
      t.level=b.open.entryNow+2;
      if(Number.isFinite(m.nowDiff)&&m.nowDiff<=t.level&&b.running){t.action='SELL';t.reason=`UP break-even Now shield (+$2 over entry) hit after +${(t.best-b.open.entryNow).toFixed(1)} move.`;}
    }else if(side==='DOWN'&&(b.open.entryNow-t.best)>=18&&Number.isFinite(t.level)&&t.level>b.open.entryNow-2){
      t.level=b.open.entryNow-2;
      if(Number.isFinite(m.nowDiff)&&m.nowDiff>=t.level&&b.running){t.action='SELL';t.reason=`DOWN break-even Now shield (-$2 under entry) hit after -${(b.open.entryNow-t.best).toFixed(1)} move.`;}
    }
  }
  b.open.trail=t.state;
  if(oldBest!==t.best)persist();
  d.trailing=t;
  const oldStair=b.open.stair;
  const stair=Trailing.evaluateStair(b.open.stair,protectionRules,m,side,key,now,b.running,b.market.openTime,b.open.entryNow);
  b.open.stair=stair.state;d.staircase=stair;
  if(oldStair?.level!==stair.state.level||oldStair?.best!==stair.best)persist();
  const entry=Trailing.evaluateEntryProtection(b.settings.rules,m,side,b.open.entryNow,b.running);
  d.entryProtection=entry;
  const c=Cashout.evaluate(b.settings.rules,b.quote,m,side,
    b.market?(b.market.closeTime-Date.now())/1000:null,now,b.running);
  d.cashout=c;
  const loss=Safety.lossExit(b.settings.safety,b.open,
    Safety.mark(b.open,b.quote,b.market,b.settings.mode,now,feeFor),b.running,now,b.lossCooldown);
  b.lossCooldown=loss.state;
  d.contractLoss=loss;
  const needsCandles=Following.needsCandles(b.settings.following,b.settings.safety);
  const peakProf=Number(b.open.profitTrail?.best||0);
  const dynSafety=peakProf>=1.0?{...b.settings.safety,upProfitTrailPullback:0.15,downProfitTrailPullback:0.15}:b.settings.safety;
  const markNow=Safety.mark(b.open,b.quote,b.market,b.settings.mode,now,feeFor);
  let curNet=Number(markNow?.pnl);
  if((!Number.isFinite(curNet)||(b.settings?.mode==='paper'&&curNet===0))&&b.open&&b.open.count>0&&b.quote){
    const _qBid=Number(side==='UP'?b.quote.upBid:b.quote.downBid);
    if(Number.isFinite(_qBid)&&_qBid>0){
      const _bPx=_qBid/100;
      curNet=(_bPx-Number(b.open.avg||0))*b.open.count-feeFor(b.open.count,_bPx);
    }
  }
  const _hasRealBid=Number.isFinite(curNet);
  if(!_hasRealBid&&b.open&&b.open.count>0&&b.quote){
    const _fbAsk=Number(side==='UP'?b.quote.upAsk:b.quote.downAsk);
    if(Number.isFinite(_fbAsk)&&_fbAsk>0){
      const _fbBid=Math.max(0.01,(_fbAsk-1)/100);
      curNet=(_fbBid-Number(b.open.avg||0))*b.open.count-feeFor(b.open.count,_fbBid);
    }
  }
  const holdSec=b.open?.startedAt?(Date.now()-b.open.startedAt)/1000:0;
  let _realDip=false;
  if(_hasRealBid){
    b.open.peakNet=Math.max(Number(b.open.peakNet||0),curNet);
    if(b.open.peakNet>=1.20)b.open.hardFloor=Math.max(Number(b.open.hardFloor||0),0.65);
    const _spotDropFromPk=Number.isFinite(b.open?.ballBestNow)&&Number.isFinite(m?.nowDiff)?(side==='UP'?(b.open.ballBestNow-m.nowDiff):(m.nowDiff-b.open.ballBestNow)):0;
    _realDip=_spotDropFromPk>=4&&Number.isFinite(curNet)&&(Number(b.open?.peakNet||0)-curNet)>=0.40;
    if(_realDip&&curNet>=1.50&&b.open.peakNet>=2.00&&curNet<=b.open.peakNet-0.45){
      b.open.stallSince=b.open.stallSince||Date.now();
    }else{b.open.stallSince=null;}
  }
  const profit=Following.evaluate(b.settings.following,dynSafety,b.open,
    Safety.mark(b.open,b.quote,b.market,b.settings.mode,now,feeFor),m,
    needsCandles?atrFeed(b).snapshot().candles:[],now,b.running);
  d.contractProfit=profit;
  if(JSON.stringify(b.open.profitTrail)!==JSON.stringify(profit.state)){
    b.open.profitTrail=profit.state;persist();
  }
  if(JSON.stringify(b.open.safetyStop||{})!==JSON.stringify(loss.latched)){
    b.open.safetyStop=loss.latched;persist();
  }
  let lateEmergencyUnwind=remExitSec<=60&&Number.isFinite(m.nowDiff)&&((side==='UP'&&m.nowDiff<35)||(side==='DOWN'&&m.nowDiff>-35))&&Number.isFinite(curNet)&&curNet<-0.50;
  let hardFloorHit=Number.isFinite(b.open?.hardFloor)&&Number.isFinite(curNet)&&curNet<=b.open.hardFloor;
  let halfSecStallHit=b.open?.stallSince&&(Date.now()-b.open.stallSince)>=500;
  let deadMoneyHit=holdSec>=75&&remExitSec>180&&Number(b.open?.peakNet||0)<0.40&&Number.isFinite(curNet)&&curNet<=-0.40;
  // Toggleable Bounce Bail (Failed-Bounce & Slope Bail)
  let bounceBailHit=false,bounceBailReason='';
  const bounceOn=b.settings.safety?.bounceBailEnabled!==false;
  if(bounceOn&&Number.isFinite(curNet)){
    b.open.worstNet=Math.min(Number(b.open.worstNet??curNet),curNet);
    if(b.open.worstNet<=-0.55){
      b.open.postDipBestNet=Math.max(Number(b.open.postDipBestNet??curNet),curNet);
      const bounceRec=b.open.postDipBestNet-b.open.worstNet;
      if(bounceRec>=Math.abs(b.open.worstNet)*0.50&&curNet<=b.open.postDipBestNet-0.25){
        b.open.bounceRollSince=b.open.bounceRollSince||Date.now();
        if((Date.now()-b.open.bounceRollSince)>=1500){
          bounceBailHit=true;
          bounceBailReason=`Bounce bail (${side}): dipped to ${b.open.worstNet.toFixed(2)}, bounced to ${b.open.postDipBestNet.toFixed(2)}, rolled back 1.5s.`;
        }
      }else{b.open.bounceRollSince=null;}
    }
    const vel3B=Number(b.fairValue?.binanceVel3s||0);
    const adverseSlope=(side==='UP'&&vel3B<=-4)||(side==='DOWN'&&vel3B>=4);
    const violentSpike=(side==='UP'&&vel3B<=-18)||(side==='DOWN'&&vel3B>=18);
    if(!bounceBailHit&&((holdSec>=15&&Number(b.open.peakNet||0)<=0.05&&curNet<=-1.15&&adverseSlope)||(holdSec>=3&&violentSpike))){
      bounceBailHit=true;
      bounceBailReason=`Slope bail (${side}): net ${curNet.toFixed(2)} with adverse 3s spot velocity (${vel3B.toFixed(1)}).`;
    }
  }
  const isContrarian=(b.smoothRules?.mode!=='pure')&&Number(b.open?.avg||1)<=0.45;
  const contrarianProfitHit=isContrarian&&Number.isFinite(curNet)&&curNet>=2.25;
  let contrarianStopHit=isContrarian&&Number.isFinite(curNet)&&curNet<=-1.05;
  // Ball-Follower Moving Barrier (tracks $10 default behind peak Now; 1.0s collision confirmation)
  let ballBarrierHit=false,ballBarrierReason='',crowdDropTighten=false;
  if(b.running&&b.open&&m?.ready){
    const _csNow=computeCrowdSentiment(b,m);
    const _rawC=side==='UP'?_csNow.upPct:_csNow.downPct;const _smC=side==='UP'?_csNow.upSmoothPct:_csNow.downSmoothPct;const _sideCrowd=Number.isFinite(_smC)?_smC:_rawC;
    if(Number.isFinite(_sideCrowd)){
      b.open.peakCrowdPct=Number.isFinite(b.open.peakCrowdPct)?Math.max(b.open.peakCrowdPct,_sideCrowd):_sideCrowd;
      const _crowdDrop=b.open.peakCrowdPct-_sideCrowd;
      if(_crowdDrop>=8||_sideCrowd<52){
        b.open.crowdDropSince=b.open.crowdDropSince||Date.now();
        if((Date.now()-b.open.crowdDropSince)>=1500){
          crowdDropTighten=true;
          if(Number.isFinite(curNet)&&curNet>=0.95){
            ballBarrierHit=true;
            ballBarrierReason=`Crowd-drop profit lock (${side}): crowd fell ${b.open.peakCrowdPct}% -> ${_sideCrowd}% for 1.5s at +$${curNet.toFixed(2)} net.`;
          }
        }
      }else{b.open.crowdDropSince=null;}
    }
  }
  const _baseBallDist=18;
  const _pkProf=Number(b.open?.peakNet||0);
  const _entryFavMove=(side==='UP'?(Number(b.open?.ballBestNow??m?.nowDiff)-Number(b.open?.ballEntryNow??m?.nowDiff)):(Number(b.open?.ballEntryNow??m?.nowDiff)-Number(b.open?.ballBestNow??m?.nowDiff)))||0;
  const _tierDist=(_pkProf>=3.20||_entryFavMove>=45)?5:((_pkProf>=2.00||_entryFavMove>=32)?7:((_pkProf>=1.20||_entryFavMove>=22)?9:_baseBallDist));
  if(b.open?.twoMinuteWarning){
    const _tmCfg=b.open.twoMinuteWarning;
    const _tmNd=Number(m?.nowDiff);
    if(!Number.isFinite(_tmNd))return {action:'HOLD',reason:'2-Min Warning DATA_UNAVAILABLE: waiting for fresh spot'};
    const _tmCush=side==='UP'?_tmNd:-_tmNd;
    if(_tmCfg.bailoutEnabled&&_tmCush<Number(_tmCfg.bailoutCushionUsd||40)){
      return {action:'SELL',exitKind:'two-min-bailout',reason:`2-Min Warning bailout ON: cushion shrank to $${_tmCush.toFixed(2)} (< $${_tmCfg.bailoutCushionUsd||40})`};
    }
    if(!_tmCfg.bailoutEnabled)return {action:'HOLD',reason:`2-Min Warning bailout OFF: riding to expiration (cushion $${_tmCush.toFixed(2)})`};
  }
  const ballDist=_tierDist;
  if(!(b.running&&b.open&&ballDist>0&&m?.ready&&Number.isFinite(m.nowDiff))){if(b.open)b.open.ballBreachSince=null;}
  if(b.running&&b.open&&ballDist>0&&m?.ready&&Number.isFinite(m.nowDiff)){
    if(!Number.isFinite(b.open.ballEntryNow))b.open.ballEntryNow=m.nowDiff;
    let breached=false,movedFav=0;
    if(side==='UP'){
      b.open.ballBestNow=Number.isFinite(b.open.ballBestNow)?Math.max(b.open.ballBestNow,m.nowDiff):m.nowDiff;
      const _candUp=b.open.ballBestNow-ballDist;
      b.open.ballBarrier=Number.isFinite(b.open.ballBarrier)?Math.max(b.open.ballBarrier,_candUp):_candUp;
      movedFav=b.open.ballBestNow-b.open.ballEntryNow;
      breached=m.nowDiff<=b.open.ballBarrier;
    }else{
      b.open.ballBestNow=Number.isFinite(b.open.ballBestNow)?Math.min(b.open.ballBestNow,m.nowDiff):m.nowDiff;
      const _candDn=b.open.ballBestNow+ballDist;
      b.open.ballBarrier=Number.isFinite(b.open.ballBarrier)?Math.min(b.open.ballBarrier,_candDn):_candDn;
      movedFav=b.open.ballEntryNow-b.open.ballBestNow;
      breached=m.nowDiff>=b.open.ballBarrier;
    }
    if(breached&&holdSec>=2){
      b.open.ballBreachSince=b.open.ballBreachSince||Date.now();
      const _breachReqMs=(Number.isFinite(curNet)&&curNet<=-1.85)?0:(_pkProf>=1.20?150:500);
      if((Date.now()-b.open.ballBreachSince)>=_breachReqMs){
        ballBarrierHit=true;
        ballBarrierReason='$'+ballDist+' ball-follower barrier ('+side+'): '+(Date.now()-b.open.ballBreachSince)+'ms breach confirmed ($'+b.open.ballBestNow.toFixed(2)+' -> $'+m.nowDiff.toFixed(2)+') at '+(Number.isFinite(curNet)?((curNet>=0?'+$':'-$')+Math.abs(curNet).toFixed(2)):'mark')+' net.';
      }
    }else{b.open.ballBreachSince=null;}
  }
  let smoothPureExitHit=false,smoothPureExitReason='';
  const _srEx=b.smoothRules||(b.smoothRules=loadSmoothRules());
  if(b.running&&b.open&&m?.ready){
    const _csP=computeCrowdSentiment(b,m), _curSm=side==='UP'?_csP.upSmoothPct:_csP.downSmoothPct, _sellFloor=side==='UP'?_srEx.upSellMax:_srEx.downSellMax;
    if(Number.isFinite(_curSm)){
      b.open.peakSmoothPct=Number.isFinite(b.open.peakSmoothPct)?Math.max(b.open.peakSmoothPct,_curSm):_curSm;
      if(((b.open.peakSmoothPct-_curSm)>=_srEx.peakDropPct||_curSm<_sellFloor)&&(holdSec>=35||(Number.isFinite(curNet)&&curNet>=1.25))){
        b.open.smoothDropSince=b.open.smoothDropSince||Date.now();
        if((Date.now()-b.open.smoothDropSince)>=(_srEx.confirmSec*1000)){smoothPureExitHit=true;smoothPureExitReason=`SmoothScore Exit (${side}): S:${b.open.peakSmoothPct.toFixed(1)}% -> S:${_curSm.toFixed(1)}% (${_srEx.confirmSec.toFixed(1)}s) at ${Number.isFinite(curNet)?((curNet>=0?'+$':'-$')+Math.abs(curNet).toFixed(2)):'mark'} net.`;}
      }else{b.open.smoothDropSince=null;}
    }
  }
  const _msFloor=Number(b.open?.peakNet||0)>=2.00?Math.max(1.35,Number((Number(b.open.peakNet)*0.75).toFixed(2))):null;
  const _spotDrop2=Number.isFinite(b.open?.ballBestNow)&&Number.isFinite(m?.nowDiff)?(side==='UP'?(b.open.ballBestNow-m.nowDiff):(m.nowDiff-b.open.ballBestNow)):0;
  const _realDip2=_spotDrop2>=4&&Number.isFinite(curNet)&&(Number(b.open?.peakNet||0)-curNet)>=0.40;
  let peakFloorHit=_msFloor!==null&&_hasRealBid&&_realDip2&&curNet<=_msFloor;
  // Crowd Momentum has its own exits; the shared SmoothScore rules must not sell it.
  if(smoothPureExitHit&&!isCrowdMomentum150Profile(b)){
    d.action='SELL';d.reason=smoothPureExitReason;d.exitKind='smooth-score';
    // The exit phase reads b.guardDecision, not the return value. Store it or the SELL never runs.
    if(ExitAudit.observe(b.open,{now,quote:b.quote,decision:d,running:b.running,
      oldProfitLatched,oldLossLatched,safety:b.settings.safety,mode:b.settings.mode}))persist();
    b.guard=d.state;b.guardDecision=d;
    return d;
  }
  // v289 Paper test: spot-reversal exit, on in Paper unless cm150SpotReversalEnabled is false. Live is untouched.
  const _srOn = isCrowdMomentum150Profile(b) && !!b.open && (b.settings?.mode === 'paper' || LiveTrial.active(b)) && b.settings?.cm150SpotReversalEnabled !== false;
  let _srGap = null;
  if (_srOn) { try { const _sm = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts); if (_sm && _sm.ready === true && Number.isFinite(_sm.nowDiff)) _srGap = _sm.nowDiff; } catch {} }
  if (isCrowdMomentum150Profile(b) && b.open) {
    const hit = Cm150Exit.step(b.open, {
      side, bidCents: Number(side === 'UP' ? b.quote?.upBid : b.quote?.downBid), feeFn: feeFor, nowMs: Date.now(),
      fastDrop: b.settings?.cm150FastDropEnabled !== false, breakEven: b.settings?.cm150BreakEvenEnabled === true,
      stop: b.settings?.cm150StopEnabled === true, spotReversal: _srOn, spotGap: _srGap, noTrail: LiveTrial.noTrailOn(b) }); // v357 no-trail switch; v280 Paper test: stop and break-even lock are OFF unless a setting turns them on.
    if (hit) { d.action = hit.action; d.reason = hit.reason; d.exitKind = hit.exitKind; }
    else if (LiveTrial.stopOn(b) && b.running && b.quote?.source === 'book' && Date.now() - b.quote.bookTs < LiveTrial.DIP.bookMaxAgeMs && Number(b.open.avg) > 0) { // v320 contract stop, real bid only
      b.open.stopState = b.open.stopState || {};
      const sx = LiveTrial.contractStop(b.open.stopState, Number(side === 'UP' ? b.quote.upBid : b.quote.downBid), Number(b.open.avg) * 100, Date.now(), { size: b.liveTrial.stopSize });
      if (sx.sell) { d.action = 'SELL'; d.exitKind = 'contract-stop'; d.reason = `Contract stop (${side}): the real bid is ${sx.bid}c, at or below the ${sx.limit}c stop (bought ${Math.round(sx.entry * 10) / 10}c, stop ${b.liveTrial.stopSize}c), for ${sx.seconds.toFixed(1)}s.`; }
    }
    else if (LiveTrial.dipOn(b) && b.running && b.quote?.source === 'book' && Date.now() - b.quote.bookTs < LiveTrial.DIP.bookMaxAgeMs) { // v312 high-price dip exit, real bid only
      b.open.dip = b.open.dip || {};
      const dx = LiveTrial.dipExit(b.open.dip, Number(side === 'UP' ? b.quote.upBid : b.quote.downBid), Date.now(), { minBid: b.liveTrial.dipMinBid, drop: b.liveTrial.dipDrop });
      if (dx.sell) { d.action = 'SELL'; d.exitKind = 'dip-exit'; d.reason = `High-price dip exit (${side}): the real bid peaked at ${dx.peak}c and has been ${b.liveTrial.dipDrop}c or more below it for ${dx.seconds.toFixed(1)}s (now ${dx.bid}c).`; }
    }
    try { // v282 read-only price path. Never used in a decision.
      const _pm = marketFeed(b).snapshot(b.market?.strike, b.quote?.ts);
      const _pk = typeof indexFeed !== 'undefined' ? indexFeed.snapshot(b) : null;
      PathRec.sample(b.open, { nowMs: Date.now(), bid: Number(side === 'UP' ? b.quote?.upBid : b.quote?.downBid), net: cm150OpenNet(b),
        spot: _pm && _pm.ready === true ? _pm.nowDiff : null, kalshi: _pk ? _pk.nowDiff : null,
        ask: Number(side === 'UP' ? b.quote?.upAsk : b.quote?.downAsk),
        xspread: _pm && _pm.ready === true ? _pm.spread : null, all: _pm && _pm.ready === true ? _pm.targetDiff : null,
        binance: _pm ? _pm.binanceVel3s : null }); // v332 recorded only
    } catch {}
    if (b.open.cm150Notice) { addLog(b, b.open.cm150Notice, 'info'); b.open.cm150Notice = null; }
    // The exit phase reads b.guardDecision, not this return value. Store it exactly as the
    // normal end of this function does, or a SELL decided here is never acted on.
    if (ExitAudit.observe(b.open, { now, quote: b.quote, decision: d, running: b.running,
      oldProfitLatched, oldLossLatched, safety: b.settings.safety, mode: b.settings.mode })) persist();
    b.guard = d.state; b.guardDecision = d;
    return d;
  }
  const _pureWork = isPureWorkProfile(b);
  if (_pureWork) {
    deadMoneyHit = false; bounceBailHit = false; ballBarrierHit = false;
    hardFloorHit = false; peakFloorHit = false; lateEmergencyUnwind = false;
    contrarianStopHit = false; halfSecStallHit = false;
  }
  if((loss.action==='SELL'&&holdSec>=2.5&&b.smoothRules?.mode!=='pure')||smoothPureExitHit||hardFloorHit||peakFloorHit||lateEmergencyUnwind||bounceBailHit||ballBarrierHit||contrarianStopHit||(!_pureWork&&Number.isFinite(curNet)&&((holdSec>=35&&curNet<=-1.35)||curNet<=-1.85))){
    if(contrarianStopHit){d.action='SELL';d.reason=`Contrarian tight stop (${curNet.toFixed(2)} net): snap-back failed.`;d.exitKind='contract-loss';}else{
    d.action='SELL';d.reason=ballBarrierHit?ballBarrierReason:(bounceBailHit?bounceBailReason:(lateEmergencyUnwind?`Final-minute lead drop unwind (${m.nowDiff.toFixed(0)} USD).`:(peakFloorHit?`Milestone lock line (${side}): second crossing at +${curNet.toFixed(2)} net after +${Number(b.open?.peakNet||0).toFixed(2)} peak.`:loss.reason)));d.exitKind=ballBarrierHit?'ball-barrier':(bounceBailHit?'bounce-bail':'contract-loss');}
  }else if(contrarianProfitHit){
    d.action='SELL';d.reason=`Contrarian snap-back target (+${curNet.toFixed(2)} net): fast in-and-out profit locked.`;d.exitKind='contract-profit';
  }else if(hardFloorHit||halfSecStallHit||deadMoneyHit){
    d.action='SELL';
    d.reason=hardFloorHit?`Profit ground floor (+${b.open.hardFloor.toFixed(2)}) hit after +${b.open.peakNet.toFixed(2)} peak.`:(halfSecStallHit?`0.5s peak stall exit (+${curNet.toFixed(2)} net locked near +${b.open.peakNet.toFixed(2)} peak).`:`75s dead-money theta exit (${curNet.toFixed(2)} net, peak +${Number(b.open.peakNet||0).toFixed(2)}).`);
    d.exitKind=deadMoneyHit?'contract-loss':'contract-profit';
  }else if(_realDip&&profit.action==='SELL'&&b.fairValue?.twapLockedSide!==side&&!lateRideSide(b,m)){
    d.action='SELL';d.reason=profit.reason;d.exitKind='contract-profit';
  }else if(c.action==='SELL'){
    d.action='SELL';d.reason=c.reason;d.exitKind='timed-cashout';
  }else if(entry.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=entry.reason;d.exitKind='entry-protection';
  }else if(stair.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=stair.reason;d.exitKind='staircase';
  }else if(t.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=t.reason;d.exitKind='trailing';
  }else if(t.action==='EXIT_WAIT'&&d.action!=='SELL'){
    d.action='TRAIL_WAIT';d.reason=t.reason;d.exitKind='trailing';
  }else if(t.action==='WARMUP'&&d.action!=='SELL'){
    d.action='TRAIL_WARMUP';d.reason=t.reason;d.exitKind='trailing';
  }else if(['EXIT_WAIT','WARMUP'].includes(stair.action)&&d.action!=='SELL'){
    d.action=stair.action==='EXIT_WAIT'?'STAIR_WAIT':'STAIR_WARMUP';d.reason=stair.reason;d.exitKind='staircase';
  }
  if(loss.breached&&['NO_BID','PAUSED'].includes(loss.action)&&d.action!=='SELL'){
    d.action=loss.action==='NO_BID'?'LOSS_NO_BID':'LOSS_PAUSED';d.reason=loss.reason;d.exitKind='contract-loss';
  }
  if(loss.action==='EXIT_WAIT'&&d.action!=='SELL'){
    d.action='LOSS_WAIT';d.reason=loss.reason;d.exitKind='contract-loss';
  }
  if(profit.latched&&['NO_BID','PAUSED'].includes(profit.action)&&d.action!=='SELL'){
    d.action=profit.action==='NO_BID'?'PROFIT_NO_BID':'PROFIT_PAUSED';d.reason=profit.reason;d.exitKind='contract-profit';
  }
  const candle=Candle.evaluate(b.settings.candleReversal,b.open,candleMark(b,now),
    marketFeed(b).candleFeed.snapshot(now),now,b.running,b.candleReversalState);
  b.candleReversalState=candle.state;d.candleReversal=candle;
  // Additive independent exit: no change to any existing exit's precedence.
  if(candle.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=candle.reason;d.exitKind='candle-reversal';
  }
  // Settlement-index divergence lock: if All vs Target & Kalshi vs Target both cross $0 against us while in profit (>= +$0.60)
  if(b.running&&b.open&&d.action!=='SELL'&&(b.open.peakNetProfit||0)>=0.60&&m?.ready&&Number.isFinite(m.targetDiff)){
    const kSnap=indexFeed.snapshot(b);
    if(kSnap?.fresh&&Number.isFinite(kSnap.nowDiff)){
      const entryWasAbove=Number(b.open?.entryNow||0)>=0;
      const entryWasBelow=Number(b.open?.entryNow||0)<=0;
      const allAgainst=side==='UP'?(entryWasAbove&&m.targetDiff<=-4):(entryWasBelow&&m.targetDiff>=4);
      const kalshiAgainst=side==='UP'?kSnap.nowDiff<=-4:kSnap.nowDiff>=4;
      if(allAgainst&&kalshiAgainst){
        d.action='SELL';
        d.reason=`Settlement-index divergence (${side}): All ($${m.targetDiff.toFixed(2)}) and Kalshi ($${kSnap.nowDiff.toFixed(2)}) crossed strike against position.`;
        d.exitKind='index-flip';
      }
    }
  }
  // Now velocity reversal profit-lock: exit if holding >= +$0.85 net and Now snaps >= $12 against us in 6s
  if(b.running&&b.open&&d.action!=='SELL'&&(b.open.peakNetProfit||0)>=0.85&&Array.isArray(b.nowHistory)&&b.nowHistory.length>=3){
    const curPt=b.nowHistory.at(-1);
    const oldPt=[...b.nowHistory].reverse().find(p=>Number.isFinite(p.now)&&curPt&&curPt.t-p.t>=5000&&curPt.t-p.t<=10000);
    if(curPt&&Number.isFinite(curPt.now)&&oldPt){
      const vel=curPt.now-oldPt.now;
      if(side==='UP'&&vel<=-12){
        d.action='SELL';d.reason=`Now velocity snap-back (${side}): spot dropped $${Math.abs(vel).toFixed(2)} in 6s while in profit.`;d.exitKind='now-stall';
      }else if(side==='DOWN'&&vel>=12){
        d.action='SELL';d.reason=`Now velocity snap-back (${side}): spot jumped +$${vel.toFixed(2)} in 6s while in profit.`;d.exitKind='now-stall';
      }
    }
  }
  // Intra-minute exhaustion wick exit when holding a profitable position (>= +$0.50 net)
  if(b.running&&b.open&&d.action!=='SELL'&&(b.open.peakNetProfit||0)>=0.50){
    const cSnap=marketFeed(b).candleFeed.snapshot(now);
    const cur=cSnap?.ready?cSnap.current:null;
    if(cur&&cur.startAt>=b.open.startedAt-60000){
      const range=cur.high-cur.low;
      if(range>=10){
        const upperWick=(cur.high-Math.max(cur.open,cur.close))/range;
        const lowerWick=(Math.min(cur.open,cur.close)-cur.low)/range;
        if(side==='UP'&&upperWick>=0.62){
          d.action='SELL';d.reason=`Candle exhaustion wick (${side}): ${Math.round(upperWick*100)}% upper rejection wick while in profit.`;d.exitKind='candle-wick';
        }else if(side==='DOWN'&&lowerWick>=0.62){
          d.action='SELL';d.reason=`Candle exhaustion wick (${side}): ${Math.round(lowerWick*100)}% lower rejection wick while in profit.`;d.exitKind='candle-wick';
        }
      }
    }
  }
  const previousLine=b.open.lineTrail;
  const lineEnabled=Line.validate(b.settings.lineTrail)[(side==='UP'?'up':'down')+'Enabled'];
  const line=Line.evaluate(b.settings.lineTrail,b.open,candleMark(b,now),
    lineEnabled&&b.running?marketFeed(b).candleFeed.trailingFrame(b.market.ticker,b.market.strike,previousLine?.sequence,now):null,
    now,b.running,previousLine);
  d.lineTrail=line;
  if(line.enabled||previousLine){
    b.open.lineTrail=line.state;
    if(previousLine?.best!==line.best||previousLine?.level!==line.level)persist();
  }
  if(line.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=line.reason;d.exitKind='trailing-line';
  }
  const volume=volumeExitDecision(b,side,now);
  d.contractVolumeExit=volume;
  if(volume.action==='SELL'&&d.action!=='SELL'){
    d.action='SELL';d.reason=volume.reason;d.exitKind='contract-volume';
  }
  const curNetNow=Number(d.contractProfit?.mark?.pnl??d.contractLoss?.mark?.pnl);
  if(d.action==='SELL'&&(d.exitKind==='trailing'||d.exitKind==='profit-trail'||d.exitKind==='staged'||d.exitKind==='following'||d.exitKind==='contract-profit')&&Number.isFinite(curNetNow)&&curNetNow<0.75){d.action='HOLD';d.exitKind=null;d.reason='Profit trail gated: waiting for net profit >= +$0.75 after fees.';}
  // Unique Barrier 1: Liquidity-Vacuum Spread-Expansion Exit (spread >= 5c before bid gaps down)
  if(b.running&&b.open&&d.action!=='SELL'&&b.quote){
    const myAsk=side==='UP'?Number(b.quote.upAsk):Number(b.quote.downAsk);
    const myBid=side==='UP'?Number(b.quote.upBid):Number(b.quote.downBid);
    const spr=myAsk-myBid;
    if(Number.isFinite(spr)&&spr>=3&&Number.isFinite(curNetNow)&&curNetNow<=-0.25){
      d.action='SELL';
      d.reason=`Liquidity-vacuum barrier (${side}): bid-ask spread widened to ${spr}¢ (${myBid}¢/${myAsk}¢); exiting before bid gap.`;
      d.exitKind='spread-vacuum';
    }
  }
  // Unique Barrier 2: Sigma-Decay Final-3-Minute Cushion Barrier (avoids late Gamma coin flips)
  if(b.running&&b.open&&d.action!=='SELL'&&m?.ready&&Number.isFinite(m.nowDiff)){
    const rem=remainingSec(b);
    const favNow=side==='UP'?m.nowDiff:-m.nowDiff;
    if(rem!=null&&rem>0&&rem<=240&&favNow<=12&&Number.isFinite(curNetNow)&&curNetNow<0.40){
      d.action='SELL';
      d.reason=`Sigma-decay time barrier (${side}): only ${Math.round(rem)}s left with thin ${favNow.toFixed(2)} strike cushion; exiting before Gamma flip.`;
      d.exitKind='sigma-decay';
    }
  }
  // Smart Whale Guard (1.5s confirmed bid-pull + opposing wall floor/bail)
  if(b.running&&b.open&&d.action!=='SELL'){
    const tsNow=Date.now();
    const vel3=Number(b.fairValue?.binanceVel3s||0);
    const adverseVel=(side==='UP'&&vel3<=-3)||(side==='DOWN'&&vel3>=3);
    const npState=netProfitBooks.get(b);
    const liveBids=npState?.market===b.market&&npState?.trade===b.open&&NetProfit.fresh(npState.book?.at,tsNow)?
      npState.book[b.open.side]:null;
    if(Array.isArray(liveBids)&&liveBids.length){
      const top3Depth=liveBids.slice(0,3).reduce((acc,l)=>acc+(Number(l.q)/100),0);
      if(!b.open.bidPullSince&&Number.isFinite(b.open.prevTop3Depth)&&b.open.prevTop3Depth>=120&&top3Depth<=b.open.prevTop3Depth*0.25){
        b.open.bidPullBaseline=b.open.prevTop3Depth;
        b.open.bidPullSince=tsNow;
      }else if(b.open.bidPullSince){
        if(top3Depth>b.open.bidPullBaseline*0.35){
          b.open.bidPullSince=null;b.open.bidPullBaseline=null;
        }else if(top3Depth<1500&&Number.isFinite(curNetNow)&&curNetNow<=-0.25&&((tsNow-b.open.bidPullSince)>=1500||adverseVel)){
          d.action='SELL';
          d.reason=`Confirmed whale bid-pull (${side}): top-3 depth stayed depleted (${Math.round(b.open.bidPullBaseline)} → ${Math.round(top3Depth)}) for ${((tsNow-b.open.bidPullSince)/1000).toFixed(1)}s.`;
          d.exitKind='whale-pull';
          b.whaleAlert={type:'PULL',message:`Confirmed whale bid-pull (${side}): ${Math.round(b.open.bidPullBaseline)} → ${Math.round(top3Depth)}`,at:tsNow};
        }
      }
      b.open.prevTop3Depth=top3Depth;
    }
    if(d.action!=='SELL'&&b.book&&b.book.ticker===b.market?.ticker){
      const oppBids=side==='UP'?b.book.noBids:b.book.yesBids;
      const myBid=side==='UP'?b.quote?.upBid:b.quote?.downBid;
      if(Array.isArray(oppBids)&&Number.isFinite(myBid)){
        const nearWall=oppBids.filter(l=>{const askC=100-(Number(l.price)*100);return askC>=myBid&&askC<=myBid+2.5;})
          .reduce((s,l)=>s+(Number(l.q)||0),0);
        if(nearWall>=500){
          b.whaleAlert={type:'WALL',message:`Opposing whale wall (${Math.round(nearWall)} contracts blocking ${side})`,at:tsNow};
          if(Number.isFinite(curNetNow)&&curNetNow>=0.35){
            b.open.hardFloor=Math.max(Number(b.open.hardFloor||0),0.12);
          }else if(Number.isFinite(curNetNow)&&curNetNow<=-0.45&&adverseVel){
            d.action='SELL';
            d.reason=`Opposing whale wall (${Math.round(nearWall)} contracts) + adverse momentum (${vel3.toFixed(1)}): bailing at ${curNetNow.toFixed(2)}.`;
            d.exitKind='whale-wall';
          }
        }
      }
    }
  }
  // Rapid strike-flip guard: exit if position was on winning side and spot crosses strike >= $6 against us
  if(b.running&&b.open&&m?.ready&&Number.isFinite(m.nowDiff)){
    const favNow=side==='UP'?m.nowDiff:-m.nowDiff;
    if(favNow>=5)b.open.hadWinningSide=true;
    if(b.open.hadWinningSide&&favNow<=-6&&d.action!=='SELL'){
      d.action='SELL';
      d.reason=`Strike-flip protection (${side}): spot crossed target strike against position (Now ${m.nowDiff>=0?'+':''}${m.nowDiff.toFixed(2)}).`;
      d.exitKind='strike-flip';
      b.whaleAlert={type:'FLIP',message:`Rapid strike-flip (${side}): spot crossed target (Now ${m.nowDiff>=0?'+':''}${m.nowDiff.toFixed(2)})`,at:now};
    }
  }
  if(ExitAudit.observe(b.open,{now,quote:b.quote,decision:d,running:b.running,
    oldProfitLatched,oldLossLatched,safety:b.settings.safety,mode:b.settings.mode}))persist();
  b.guard=d.state;b.guardDecision=d;return d;
}
function volumeExitDecision(b,side,now=Date.now()){
  const env=envOf(b),market=b.market;
  return Volume.evaluateExit(b.settings.rules,sellContractVolume.snapshot(env,market?.ticker),
    market,b.quote,side,now,env,b.running,ownedSide(b)===side);
}
function sampleNow(b,m,now){
  if(b.chartTicker!==b.market?.ticker){b.chartTicker=b.market?.ticker;b.nowHistory=[];}
  const last=b.nowHistory.at(-1);
  if(last&&now-last.t<1000)return;
  const t=b.guardDecision?.trailing,ready=m?.ready&&Number.isFinite(m.nowDiff);
  b.nowHistory.push({t:now,now:ready?m.nowDiff:null,best:ready&&b.open?t?.best??null:null,
    exit:ready&&b.open&&t?.active?t.level:null,
    stair:ready&&b.open&&b.guardDecision?.staircase?.active?b.guardDecision.staircase.level:null,
    entryStop:ready&&b.open&&b.guardDecision?.entryProtection?.active?b.guardDecision.entryProtection.level:null,
    line:ready&&b.open&&b.guardDecision?.lineTrail?.active?b.guardDecision.lineTrail.level:null,ballBarrier:ready&&b.open&&Number.isFinite(b.open.ballBarrier)?b.open.ballBarrier:null,
    position:b.open?.startedAt??null});
  b.nowHistory=b.nowHistory.filter(x=>now-x.t<=900000).slice(-901);
}
// One iteration of the strategy state machine (mirrors the Nightshark v2 script)
async function step(b) {
  const s = b.settings;
  const now = Date.now();
  if(Following.needsCandles(s.following,s.safety))atrFeed(b).snapshot();

  // Session discovery / rollover
  const needMarket = !b.market || now >= b.market.closeTime || now - b.lastMarketFetch > 60000;
  if (needMarket && now - b.lastMarketFetch < 3000) return; // throttle lookups during rollover
  if (needMarket) {
    b.lastMarketFetch = now;
    const m = await findMarket(b);
    if (m && (!b.market || m.ticker !== b.market.ticker)) {
      // Paper: carry an open position into settlement
      if (s.mode === 'paper' && b.paper.pos > 0 && b.paper.ticker && b.paper.ticker !== m.ticker) {
        b.paper.pending.push({ ticker: b.paper.ticker, side: b.paper.side, count: b.paper.pos, avg: b.paper.avg, at: Date.now() });
        addLog(b, `Paper position held to resolution on ${b.paper.ticker}`);
        b.paper.pos = 0; b.paper.side = null; persist();
      }
      if (b.open && b.open.ticker !== m.ticker) {
        b.pendingSettle.push({ ...b.open, at: Date.now() });
        addLog(b, `Holding ${b.open.side === 'yes' ? 'UP' : 'DOWN'} ${b.open.count} to resolution on ${b.open.ticker}`);
        b.open = null; persist();
      }
      b.market = m;
      b.cm150Hist = [];
      b.book=null;b.lastBookFetch=0;b.bookRetryAt=0;b.safetyEntries={};
      b.entrySignals = {};
      b.guard = Guard.blank();
      if (b.running) addLog(b, `Loaded session ${m.ticker}`);
      if (b.running) {
        b.phase = b.open?.ticker === m.ticker ? 'MONITOR_EXIT' : 'MONITOR_ENTRY';
        addLog(b, b.phase === 'MONITOR_EXIT' ? 'Resuming this copy’s position monitor' : 'Monitoring entry price in the new session');
      }
    } else if (!m) { b.market = null; b.quote = null; }
  }
  if (!b.market) {
    volatilityScratch.delete(b);b.nowDirection=null;b.entrySignals = {}; b.guard = Guard.blank(); b.guardDecision = null;
    if (b.running) b.phase = 'NO_MARKET';
    if(b.root){
      if(s.mode==='paper')await settlePaper(b);
      await settleLedger(b);
    }
    return;
  }
  if(s.mode==='paper'&&b.running&&b.paperMarketPair.markets[0]?.ticker!==b.market.ticker){
    if(PaperPair.observe(b.paperMarketPair,b.market,Date.now()))persist();
  }
  await refreshQuote(b);
  if(s.rules.upVolumeEnabled||s.rules.downVolumeEnabled)
    void contractVolume.kick(envOf(b),b.market.ticker,
      Math.max(s.rules.upVolumeEnabled?s.rules.upVolumeLookback:0,
        s.rules.downVolumeEnabled?s.rules.downVolumeLookback:0));
  const volumeExitSide=b.running&&ownedSide(b);
  if(volumeExitSide){
    const key=Volume.exitKey(volumeExitSide);
    if(s.rules[key+'Enabled'])void sellContractVolume.kick(envOf(b),b.market.ticker,s.rules[key+'Lookback']);
  }
  try { await refreshPosition(b); }
  catch(e) {
    if(!ownedTrade(b))throw e;
    b.position=null;
    if(now-(b.lastPositionWarning||0)>15000) {
      addLog(b, `Position snapshot unavailable. Recorded trade remains monitored: ${e.message}`, 'warn');
      b.lastPositionWarning=now;
    }
  }
  await refreshBook(b);
  // Settlement queries are bookkeeping, never a dependency of an owned
  // position's exit loop. Defer them until flat/rollover; process them before
  // any subsequent entry so retained risk accounting is not bypassed.
  if(!ownedTrade(b)){
    if (s.mode === 'paper') await settlePaper(b);
    await settleLedger(b);
  }
  const metrics = marketFeed(b).snapshot(b.market.strike, b.quote?.ts);
  b.crowdSentiment = computeCrowdSentiment(b, metrics);
  if (b.crowdSentiment && Number.isFinite(Number(b.crowdSentiment.upSmoothPct))) {
    const _tCm = Date.now();
    b.cm150Hist = Array.isArray(b.cm150Hist) ? b.cm150Hist.filter(x => (_tCm - x.t) <= 8000) : [];
    b.cm150Hist.push({ t: _tCm, up: Number(b.crowdSentiment.upSmoothPct), dn: Number(b.crowdSentiment.downSmoothPct) });
  }
  refreshNowDirection(b,metrics,needsEntryIndex(b)?indexFeed.snapshot(b):null,Date.now());
  updateRiskLimits(b,Date.now());
  updateSafetyEntries(b,metrics,Date.now());
  if (LiveTrial.active(b)) trialWatch(b);
  if (!LiveTrial.active(b) && (!b.open || b.open.ticker !== b.market?.ticker) && !ownedTrade(b) && b.running && b.position !== 0 && b.market?.ticker) {
    const _adSide = b.position > 0 ? 'yes' : 'no';
    const _adCnt = Math.abs(b.position);
    const _adPx = Number(b.positionAvg) > 0 ? Number(b.positionAvg) : ((_adSide === 'yes' ? Number(b.quote?.upAsk) : Number(b.quote?.downAsk)) / 100 || 0.50);
    b.open = { ticker: b.market.ticker, side: _adSide, count: _adCnt, avg: _adPx, fee: 0, closeTime: b.market.closeTime, mode: b.settings.mode, startedAt: Date.now(), entryNow: (typeof m !== 'undefined' ? m?.nowDiff : 0) ?? 0 };
    persist();
    addLog(b, `Adopted open ${_adSide === 'yes' ? 'UP' : 'DOWN'} ${_adCnt}x position @ ${Math.round(_adPx*100)}¢ into active exit protection.`, 'warn');
  }
  if (ownedTrade(b) || (b.open && b.open.count > 0 && b.open.ticker === b.market?.ticker)) {
    const side = b.open.side === 'yes' ? 'UP' : 'DOWN';
    updateExitDecision(b,metrics,side,Date.now());
  } else {
    b.guard = Guard.blank();
    b.guardDecision = null;
    b.lowHighExit=null;
  }
  sampleNow(b,metrics,Date.now());
  observeVolatility(b,Date.now());
  if (!b.running) return;
  if(ownedTrade(b)&&!['MONITOR_EXIT','SELLING'].includes(b.phase)) {
    b.phase='MONITOR_EXIT';
    addLog(b,'Recorded open trade found. Restoring exit monitoring; no new buy sent.','warn');
  }

  const rem = remainingSec(b);
  const last5 = rem != null && rem <= 5;
  const q = b.quote;

  if (b.running && ((b.open && b.open.count > 0) || b.position !== 0) && b.phase !== 'MONITOR_EXIT' && b.phase !== 'SELLING') { b.phase = 'MONITOR_EXIT'; }

  switch (b.phase) {
    case 'NO_MARKET':
    case 'STARTING':
      b.phase = b.open && b.open.ticker === b.market.ticker ? 'MONITOR_EXIT' : 'MONITOR_ENTRY';
      b.entrySignals = {};
      addLog(b, b.phase === 'MONITOR_EXIT' ? 'Monitoring this copy’s position with spread rules' :
        s.nowEntry?.enabled ? 'Monitoring ONLY checked low/high entry conditions; no contract-price trigger' :
        s.entryMethod === 'spread' ? 'Monitoring spread + target + now for confirmed entry' :
          `Monitoring UP ask > ${Buy.priceThreshold(s,'UP')}¢ / DOWN ask > ${Buy.priceThreshold(s,'DOWN')}¢ AND Now (UP ≥ ${s.upBuyNow}, DOWN ≤ ${s.downBuyNow} USD)`);
      break;

    case 'MONITOR_ENTRY': {
      if (last5) { b.entrySignals = {}; addLog(b, 'Last 5 seconds of session'); b.phase = 'WAIT_NEXT'; addLog(b, 'Waiting for next session'); break; }
      if (activeProfileName(b).startsWith('crowd momentum +$1.50')) {
        if (!isCrowdMomentum150Profile(b)) { b.entrySignals = {}; break; } // Paper-only: no Live/Demo entries
        if (!b.open && b.position === 0 && b.safetyStatus?.allowed && !(LiveTrial.active(b) && b.liveTrial.halt)) {
          const _cmSig = evaluateCrowdMomentum150Entry(b, metrics, q);
          if (_cmSig) {
            addLog(b, _cmSig.reason, 'accent');
            b.phase = 'BUYING';
            const okCm = await buyWithRetry(b, _cmSig.side);
            b.phase = (okCm === true && b.open) ? 'MONITOR_EXIT' : 'MONITOR_ENTRY';
          }
        }
        break;
      }
      if (b.settings?.twoMinuteWarning?.enabled && !b.open && b.position === 0 && b.safetyStatus?.allowed) {
        const _tmEarly = evaluateTwoMinuteWarningEntry(b, metrics, q);
        if (_tmEarly) {
          addLog(b, _tmEarly.reason, 'accent');
          b._pendingTwoMinTag = { bailoutEnabled: !!b.settings?.twoMinuteWarning?.exitBailoutEnabled, bailoutCushionUsd: Number(b.settings?.twoMinuteWarning?.bailoutCushionUsd || 25), windowGroup: _tmEarly.windowGroup };
          b._forceBuyCount = _tmEarly.count;
          b._forceBuyMaxAsk = _tmEarly.askCents;
          b.phase = 'BUYING';
          const okTm = await buyWithRetry(b, _tmEarly.side);
          b._forceBuyCount = null; b._forceBuyMaxAsk = null;
          if (okTm === true && b.open) { b.open.twoMinuteWarning = b._pendingTwoMinTag; persist(); b.phase = 'MONITOR_EXIT'; }
          else { b._pendingTwoMinTag = null; b.phase = 'MONITOR_ENTRY'; }
          break;
        }
      }
      const eligibility=Entry.status(b,Date.now());
      if (!eligibility.allowed) {
        b.entrySignals = {};
        // A waiting first-entry clock must keep observing this market, not
        // become stranded in WAIT_NEXT (which only unlocks completed re-entries).
        if(eligibility.window.allowed)b.phase='WAIT_NEXT';
        break;
      }
      if(!b.safetyStatus.allowed){b.entrySignals={};break;}
      const up = q?.upAsk, down = q?.downAsk;
      let side;
      const _tmSig = evaluateTwoMinuteWarningEntry(b, metrics, q);
      if (_tmSig && !b.open && b.position === 0) {
        addLog(b, _tmSig.reason, 'accent');
        b._pendingTwoMinTag = { bailoutEnabled: !!b.settings?.twoMinuteWarning?.exitBailoutEnabled, bailoutCushionUsd: Number(b.settings?.twoMinuteWarning?.bailoutCushionUsd || 40), windowGroup: _tmSig.windowGroup };
        b._forceBuyCount = _tmSig.count;
        b._forceBuyMaxAsk = _tmSig.askCents;
        b.phase = 'BUYING';
        const okTm = await buyWithRetry(b, _tmSig.side);
        b._forceBuyCount = null; b._forceBuyMaxAsk = null;
        if (okTm === true && b.open) { b.open.twoMinuteWarning = b._pendingTwoMinTag; persist(); b.phase = 'MONITOR_EXIT'; }
        else { b._pendingTwoMinTag = null; b.phase = 'MONITOR_ENTRY'; }
        break;
      }
      if (b.smoothRules?.mode === 'pure' || b.smoothRules?.mode === 'combined') {
        const _nd = Number(metrics?.nowDiff || 0);
      const _kd = Number(b.kalshiNowDiff ?? b.kalshiNow ?? _nd);
      const _elOpen = b.market?.openTime ? (Date.now() - b.market.openTime) / 1000 : 999;
      const _lc = b.lastClosedTrade && b.lastClosedTrade.ticker === b.market?.ticker ? b.lastClosedTrade : null;
      const _reentryOk = !_lc || (_elOpen >= 45 && (Date.now() - _lc.closedAt) >= 20000 && ((_nd > 0 && _nd >= _lc.soldNow + 5) || (_nd < 0 && _nd <= _lc.soldNow - 5)));
      const _spotAligned = _reentryOk && Math.abs(_nd) >= 14 && Math.abs(_nd - _kd) <= 15 && ((_nd > 0 && _kd >= 4) || (_nd < 0 && _kd <= -4));
      const _origMinSm = b.smoothRules?.minSmoothPct; if (_elOpen < 25 && b.smoothRules) b.smoothRules.minSmoothPct = Math.min(Number(_origMinSm || 60), 55); const _smHits = _spotAligned ? ['UP', 'DOWN'].map(dir => automaticBuySignal(b, metrics, dir)).filter(r => r && r.passed) : []; if (_origMinSm !== undefined && b.smoothRules) b.smoothRules.minSmoothPct = _origMinSm;
        if (_smHits.length === 1) {
          side = _smHits[0].side;
          b.entrySignals[side] = Date.now();
          addLog(b, `${side} SmoothScore triggered at ${side === 'UP' ? up : down}¢. Placing ${side} order`, 'accent');
          b.phase = 'BUYING';
          const ok = await buyWithRetry(b, side);
          if (ok === true) { b.phase = 'MONITOR_EXIT'; }
          else if (!b.open && !b.position && !heldSide(b) && Entry.status(b).allowed) { b.entrySignals = {}; b.safetyEntries = {}; b.phase = 'MONITOR_ENTRY'; }
          else { b.phase = 'WAIT_NEXT'; }
          break;
        }
      }
      if (s.nowEntry?.enabled) {
        const hits=['UP','DOWN'].filter(dir=>nowEntrySignal(b,metrics,dir).passed&&b.safetyEntries[dir]?.passed);
        if(hits.length!==1)break;
        side=hits[0];
      } else if (s.entryMethod === 'spread') {
        for (const dir of ['UP','DOWN']) {
          b.entrySignals[dir] = Guard.evaluateEntry(b.entrySignals[dir]?.state,s.rules,metrics,dir,b.market.ticker,Date.now());
        }
        const hits = ['UP','DOWN'].filter(dir=>b.entrySignals[dir].action === 'READY'&&b.safetyEntries[dir]?.passed);
        if (hits.length !== 1) break; // Ambiguous overlapping custom rules must not choose a side.
        side = hits[0];
      } else {
        if (!metrics.ready) break;
        const hits = ['UP','DOWN'].filter(dir => {
          const sig = automaticBuySignal(b, metrics, dir);
          if (!sig.passed) return false;
          if (/SmoothScore/.test(sig.reason || '')) return true;
          return !!b.safetyEntries[dir]?.passed;
        });
        if (!hits.length) break;
        side = hits[0];
      }
      if (b.position !== 0) {
        addLog(b, 'Position already exists, skipping this session', 'warn');
        b.phase = 'WAIT_NEXT'; addLog(b, 'Waiting for next session'); break;
      }
      // Apply after the pre-existing side selection. Chop never resolves a
      // two-side ambiguity or switches the bot to the other side.
      const _sigChk = automaticBuySignal(b, metrics, side);
      if(!/SmoothScore/.test(_sigChk.reason || '') && !chopBuyDecision(b,side,Date.now(),true).allowed)break;
      addLog(b, `${side} ${s.nowEntry?.enabled?'checked low/high entry conditions met':s.entryMethod === 'spread' ? 'spread signal confirmed' : 'contract price + signed Now triggered'} at ${side === 'UP' ? up : down}¢. Placing ${side} order`, 'accent');
      if(/SmoothScore/.test(_sigChk.reason||''))b._smoothInstantLock={side,ticker:b.market?.ticker,ts:Date.now()};
      b.phase = 'BUYING';
      const ok = await buyWithRetry(b, side);
      if (!b.running) { b.phase = 'IDLE'; break; }
      if (ok===true||(b.open&&b.open.count>0)||b.position!==0) { b.phase = 'MONITOR_EXIT'; addLog(b, 'Monitoring selected sell rules and enabled independent safety exits'); }
      else if(ok===WATCH_ENTRY&&!b.open&&!heldSide(b)&&Entry.status(b).allowed){
        b.entrySignals={};b.safetyEntries={};
        b.phase='MONITOR_ENTRY';
        addLog(b, 'No buy order sent. Continuing to watch this market for a fresh valid entry.', 'warn');
      }
      else if (!b.open && !b.position && !heldSide(b) && Entry.status(b).allowed) {
        b.entrySignals = {}; b.safetyEntries = {};
        b.phase = 'MONITOR_ENTRY';
        addLog(b, 'Order unfilled (0 contracts). Staying active in MONITOR_ENTRY for next valid trigger.', 'warn');
      }
      else { b.phase = 'WAIT_NEXT'; addLog(b, 'Entry paused. Waiting for next market; review Activity for the reason.', 'warn'); }
      break;
    }

    case 'MONITOR_EXIT': {
      const side = ownedSide(b)||heldSide(b);
      if (!side) { addLog(b, 'Position no longer open'); b.phase = 'WAIT_NEXT'; addLog(b, 'Waiting for next session'); break; }
      if (!ownedTrade(b)) {
      if (b.running && b.position !== 0 && b.market?.ticker && !LiveTrial.active(b)) { // v304: the trial never adopts a position it did not record
        const adoptSide = b.position > 0 ? 'yes' : 'no';
        const adoptCnt = Math.abs(b.position);
        const adoptPx = Number(b.positionAvg) > 0 ? Number(b.positionAvg) : ((adoptSide === 'yes' ? Number(b.quote?.upAsk) : Number(b.quote?.downAsk)) / 100 || 0.50);
        b.open = { ticker: b.market.ticker, side: adoptSide, count: adoptCnt, avg: adoptPx, fee: 0, closeTime: b.market.closeTime, mode: b.settings.mode, startedAt: Date.now(), entryNow: metrics?.nowDiff ?? 0 };
        persist();
        addLog(b, `Adopted open ${adoptSide === 'yes' ? 'UP' : 'DOWN'} ${adoptCnt}x position into active exit protection.`, 'warn');
      } else {
        if (LiveTrial.active(b) && b.position !== 0) ledgerOnce(`unrec:${b.market?.ticker}:${b.position}`, () => TradeLedger.eventRow(b, 'unrecorded-position', `Exchange shows ${b.position}; the trial does not adopt positions.`));
        if (LiveTrial.active(b)) addLog(b, 'Exchange position not in the recorded fills yet; waiting. The trial halts if it lasts.', 'info');
        else addLog(b, 'External position detected; this copy will not manage it.', 'warn');
        b.phase = 'WAIT_NEXT'; break;
      }
    }
      if (rem <= 0) break;
      // Lowest priority: preserve every existing exit's decision and order path.
      // This branch never enters the legacy sell retry loop or uses its slippage.
      const netPlan=b.guardDecision?.action!=='SELL'&&paperNetProfitPlan(b,side,Date.now(),true);
      if(netPlan){
        const reason=netPlan.reversalExit?`Profit-lock reversal exit (${side}): peaked at +$${(b.open?.peakNetProfit||0).toFixed(2)}, locking in remaining gain before reversal.`:`Net profit target met on executable ${s.mode==='live'?'Live':'Paper'} bids after modeled sell fees (${side}).`;
        Object.assign(b.guardDecision,{action:'SELL',exitKind:'net-profit',reason});
        addLog(b,reason,'warn');
        b.phase='SELLING';
        const closed=await sellAtNetProfit(b,side,netPlan.count);
        b.phase=!b.running?'IDLE':closed?'WAIT_NEXT':'MONITOR_EXIT';
        if(closed)addLog(b,`Exit confirmed. ${Entry.status(b).reason}`,'good');
        break;
      }
      if (b.guardDecision?.action === 'SELL') {
        addLog(b, b.guardDecision.exitKind === 'timed-cashout' ? b.guardDecision.reason :
          ['contract-loss','contract-profit','low-high','candle-reversal','candle-wick','now-stall','index-flip','trailing-line','contract-volume','whale-pull','strike-flip','ball-barrier','bounce-bail','smooth-score'].includes(b.guardDecision.exitKind)?b.guardDecision.reason:
          b.guardDecision.reason||`Selected-rule exit ${side}`, 'warn');
        b.phase = 'SELLING';
        const closed = await sellWithRetry(b, side);
        // A failed/partial close must remain monitored rather than being abandoned.
        b.phase = closed ? 'WAIT_NEXT' : 'MONITOR_EXIT';
        addLog(b, closed ? `Exit confirmed. ${Entry.status(b).reason}` : 'Close incomplete; still monitoring.', closed ? 'good' : 'bad');
      }
      break;
    }

    case 'WAIT_NEXT':
      // Only a recorded, completed sell may unlock same-market re-entry.
      if (Entry.record(b).entries > 0 && Entry.status(b, Date.now()).allowed) {
        b.phase = 'MONITOR_ENTRY'; b.entrySignals = {};
        addLog(b, 'Re-entry eligible. Monitoring a fresh entry signal.');
      }
      break;
  }
}

function ensureLoop(b) {
  if (process.env.NODE_ENV === 'test') return;
  if (b.loopActive) return;
  b.loopActive = true;
  (async () => {
    while (b.running || Date.now() - b.lastPoll < 20000 ||
      (b.root&&(b.open||b.pendingSettle.length||b.paper.pos||b.paper.pending.length))) {
      const t0 = Date.now();
      if (!b.busy) {
        b.busy = true;
        try { await step(b); b.error = null; }
        catch (e) {
          b.error = e.message;
          b.entrySignals = {};
          b.guard = Guard.blank();
          b.guardDecision = b.open ? Guard.evaluate(null, b.settings.rules,
            { ready: false, reason: 'Market refresh failed. Qualification resets.' },
            b.open.side === 'yes' ? 'UP' : 'DOWN', '', Date.now()) : null;
          if (e.status === 429) { b.backoffUntil = Date.now() + 3000; if (b.running) addLog(b, 'Kalshi rate limit hit. Slowing down for 3s', 'warn'); }
          else if (b.running) addLog(b, `Error: ${e.message}`, 'bad');
        }
        finally { b.busy = false; }
      }
      const fast = b.running && (b.phase === 'MONITOR_ENTRY' || b.phase === 'MONITOR_EXIT');
      const fastMs = b.phase === 'MONITOR_EXIT' ? 350 : 750;
      const wait = b.backoffUntil && b.backoffUntil > Date.now() ? b.backoffUntil - Date.now() : 0;
      const _delayMs = Math.max(250, wait, (fast ? (b.phase === 'MONITOR_EXIT' ? 300 : 500) : 1500) - (Date.now() - t0));
      if (wait > 0) { await sleep(_delayMs); }
      else { await new Promise((res) => { const t = setTimeout(() => { b._wakeResolve = null; res(); }, _delayMs); b._wakeResolve = () => { clearTimeout(t); res(); }; }); }
    }
    b.loopActive = false;
  })();
}

function refreshIdleAccount(b) {
  if (!b || b.running || b.settings?.mode !== 'live' || !tradeCreds(b) || !b.market) return;
  if (Date.now() - (b.lastBalFetch || 0) > 4000) {
    refreshPosition(b).catch(() => {});
  }
}
function publicState(b) {
  refreshIdleAccount(b);
  const p = b.paper;
  const nowTs = Date.now();
  let activeWhaleAlert = (b.whaleAlert && (Date.now() - b.whaleAlert.at) <= 15000) ? b.whaleAlert : null;
  if (!activeWhaleAlert && b.book && b.book.ticker === b.market?.ticker && b.quote?.ticker === b.market?.ticker) {
    for (const [checkSide, oppBids, askCents] of [
      ['UP', b.book.noBids, b.quote.upAsk],
      ['DOWN', b.book.yesBids, b.quote.downAsk]
    ]) {
      if (Array.isArray(oppBids) && Number.isFinite(askCents)) {
        const wallQty = oppBids.filter(l => {
          const ac = 100 - (Number(l.price) * 100);
          return ac >= askCents - 0.5 && ac <= askCents + 3.5;
        }).reduce((sum, l) => sum + (Number(l.qty) || 0), 0);
        if (wallQty >= 350) {
          activeWhaleAlert = { type: 'WALL', message: `Whale wall: ${Math.round(wallQty)} contracts blocking ${checkSide} within 3¢`, at: Date.now() };
          break;
        }
      }
    }
  }
  const fvSnap = computeFairValue(b, marketFeed(b).snapshot(b.market?.strike, b.quote?.ts));
  return {
    whaleAlert: activeWhaleAlert,
    crowdSentiment: (b.market ? computeCrowdSentiment(b, marketFeed(b).snapshot(b.market.strike, b.quote?.ts)) : b.crowdSentiment) || { upPct: 50, downPct: 50, btnUpPct: 50, btnDownPct: 50, avgUpPct: 50, avgDownPct: 50 },
    fairValue: fvSnap,
    smoothMatrix: evaluateSmoothMatrix(b, marketFeed(b).snapshot(b.market?.strike, b.quote?.ts)),
    settings: b.settings,
    hasKey: !!b.creds,
    keyEnv: b.creds?.env || null,
    keyIdHint: b.creds ? b.creds.keyId.slice(0, 8) + '…' : null,
    running: b.running,
    phase: b.phase,
    twoMinuteWarning: b.settings.twoMinuteWarning || { enabled: false, exitBailoutEnabled: true },
    market: b.market,
    quote: b.quote,
    remaining: remainingSec(b),
    position: b.position,
    positionStatus: positionStatus(b),
    balance: b.balance,
    paper: b.settings.mode === 'paper' ? { cash: p.cash, pnl: p.pnl, trades: p.trades, wins: p.wins, pending: p.pending.length } : null,
    results: resultsSummary(b),
    openTrade: b.open,
    awaitingSettle: b.pendingSettle.length,
    error: b.error,
    log: b.log.slice(-80),
    serverTime: Date.now(),
    feeds: marketFeed(b).snapshot(b.market?.strike, b.quote?.ts),
    candleChart:marketFeed(b).candleFeed.snapshot(),
    kalshiIndex: indexFeed.snapshot(b),
    guard: b.guardDecision,
    armedLive: b.armedLive,
    liveTrial: b.liveTrial ? { on: b.liveTrial.on === true, halt: b.liveTrial.halt || null, realBook: b.liveTrial.realBook === true, dipExit: b.liveTrial.dipExit === true, dipMinBid: b.liveTrial.dipMinBid || LiveTrial.DIP.minBid, dipDrop: b.liveTrial.dipDrop || LiveTrial.DIP.drop, contractStop: b.liveTrial.contractStop === true, stopSize: b.liveTrial.stopSize || LiveTrial.STOP.size, pauseDown: b.liveTrial.pauseDown === true, noTrail: b.liveTrial.noTrail === true } : null,
    enteredTicker: b.enteredTicker,
    entryEligibility: Entry.status(b),
    entryWindow: EntryWindow.evaluate(b.settings,b.market,Date.now()),
    entrySignals: b.entrySignals,
    nowChart: {ticker:b.chartTicker,points:b.nowHistory,sales:Entry.sales(b),
      rebuy:Object.fromEntries(['UP','DOWN'].map(side=>[side,Entry.rebuy(b,marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side)]))},
    priceBuySignals: Object.fromEntries(['UP','DOWN'].map(side => [side,
      Buy.evaluate(b.settings, b.quote, marketFeed(b).snapshot(b.market?.strike, b.quote?.ts), side)])),
    safety: {...riskSnapshot(b),entries:b.safetyEntries,
      filters:Object.fromEntries(['UP','DOWN'].map(side=>[side,buyFilters(b,
        marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side)])),
      contractLoss:b.guardDecision?.contractLoss||null,
      contractProfit:b.guardDecision?.contractProfit||null,
      followingCandles:Following.needsCandles(b.settings.following,b.settings.safety)?
        (({ready,atr,reason,observedAt})=>({ready,atr,reason,observedAt}))(atrFeed(b).snapshot()):null,
      bookAgeMs:Number.isFinite(b.book?.ts)?Math.max(0,Date.now()-b.book.ts):null},
    profiles: Profiles.list(b, defaultsFor(b)),
    profilesShared:!!b.profilesShared,
    activeProfile: Profiles.active(b, defaultsFor(b)),
    profilePaperOnly: Profiles.paperOnly(b, defaultsFor(b)),
    profileUndoAvailable: !!b.profileUndo,
    session:{label:sessionLabel(b.id),known:connections.known(b.id)||!!b.creds||
      !!b.activeProfileId||!!b.history.length,running:b.running,armed:b.armedLive},
    volatilityObservations:volatilitySnapshot(b,Date.now()),
    chopBuyFilter:{switches:chopBuyOptions(b),
      sides:Object.fromEntries(['UP','DOWN'].map(side=>[side,chopBuyDecision(b,side)]))},
    coinWorkspaces:workspaceStatus(b),coinReviewed:!b.root||b.coinReviewed,
    contractCounter:{enabled:b.showContractCounter,
      ...(b.showContractCounter?contractCounter.snapshot(envOf(b),b.market):{status:'off'})},
    sellContractVolume:Object.fromEntries(['UP','DOWN'].map(side=>[side,volumeExitDecision(b,side)])),
    features: {coinWorkspaces:true,chopBuyFilter:true,chopBuyCrossings:true,volatilityObservations:true,paperNowChop:true,lineTrail:true,candleReversal:true,followingTrails:true,ownedPositionGuard:true,entryRelativeTrailing:true,requireEntryProtection:true,sessionReconnect:true,
      sessionIdentityGate:STRICT_SESSION_IDENTITY,singleAutomationLock:SINGLE_AUTOMATION_LOCK,nowEntryMonitor:true,nowEntryConditions:true,nowEntrySignedKalshi:true,nowEntryDirection:true,lowHighSell:true,percentageExitDistance:true,entryTimeWindow:true,lowHighExchangeSpread:true,profitProtection:true,exitAudit:true,settlementIndependentExits:true,conditionalSpreadBuys:true,marketTimeBuyConditions:true,sellCooldowns:true,stopLossCooldown:true,buyChartHistory:true},
    nowEntrySignals:Object.fromEntries(['UP','DOWN'].map(side=>[side,nowEntrySignal(b,marketFeed(b).snapshot(b.market?.strike,b.quote?.ts),side)])),
    netProfitExecution:{paper:true,live:false},
    appVersion: 'spread-guard-62-net-profit-paper',
  };
}

// ---------- HTTP ----------
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
  });
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    return res.end();
  }
  if (!url.pathname.startsWith('/api/')) {
    // local static serving (deployed static files are served separately)
    let f = path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!f.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      res.end(data);
    });
    return;
  }

  let asset='BTC';
  if(url.pathname.startsWith('/api/coins/')){
    const scoped=/^\/api\/coins\/([A-Z]+)\/([a-z][a-z/-]*)$/.exec(url.pathname);
    if(!scoped||!Object.hasOwn(assets,scoped[1])||scoped[2].startsWith('session/'))
      return send(res,404,{error:'Unsupported coin or action. No settings or orders changed.'});
    asset=scoped[1];
    url.pathname='/api/'+scoped[2];
  }
  const vid = String(req.headers['x-visitor-id'] || url.searchParams.get('vid') || 'local').slice(0, 128);
  const resolved=connections.resolve(vid);
  // Unknown browser identities must not create a new bot, inherit account
  // permissions, or receive factory settings. Recovery endpoints remain usable.
  const root=hasSession(resolved)?getBot(resolved):
    STRICT_SESSION_IDENTITY?null:getBot(resolved);
  const b=root?getCoinBot(root,asset):null;
  if(b){b.lastPoll = Date.now();ensureLoop(b);}

  try {
    if(url.pathname==='/api/session/code'&&req.method==='POST'){
      if(!b)return send(res,409,{code:'SESSION_RECONNECT_REQUIRED',
        error:'Reconnect to your saved bot first. No new bot was created.'});
      persist();
      return send(res,200,{code:connections.issue(b.id),label:sessionLabel(b.id)});
    }
    if(url.pathname==='/api/session/find'&&req.method==='POST'){
      connections.limit(req.socket.remoteAddress||'proxy');
      const body=await readBody(req);
      if(typeof body.privateKey!=='string'||body.privateKey.length>16000||
        typeof body.keyId!=='string'||body.keyId.length>128)
        return send(res,400,{error:'Enter the original Kalshi key ID and full private key.'});
      const fp=connectionFingerprint({keyId:body.keyId,privateKey:body.privateKey,env:body.env});
      if(!fp)return send(res,400,{error:'Enter the original Kalshi key ID, environment and readable private key.'});
      // Proof of the exact saved private-key connection is required before any
      // other session labels or state are disclosed. Never save submitted keys.
      const matches=Object.entries({...store,...bots}).filter(([id,v])=>
        [v,...Object.values(store[id]?.coinWorkspaces||{}),...(coinBots.get(bots[id])?.values()||[])]
          .some(workspace=>connectionFingerprint(workspace.creds)===fp));
      if(!matches.length)return send(res,403,{error:'No saved session matches this key connection.'});
      return send(res,200,{sessions:matches.map(([id,v])=>({
        code:connections.issue(id),label:sessionLabel(id),mode:v.settings?.mode,
        running:workspaceStatus(getBot(id)).some(coin=>coin.running),profile:Profiles.active(getBot(id),DEFAULT_SETTINGS)?.name||'Custom settings',
      }))});
    }
    if(url.pathname==='/api/session/connect'&&req.method==='POST'){
      connections.limit(req.socket.remoteAddress||'proxy');
      const body=await readBody(req),target=connections.target(body.code);
      if(!target||!hasSession(target))return send(res,403,{error:'Invalid recovery code. No session changed.'});
      const next=getBot(target);
      if(b&&b!==next&&[b,...coinBots.get(b).values()].some(bot=>sessionOccupied(bot)||bot.armedLive))
        return send(res,409,{error:'This session has running or armed automation, an order, a position or settlement. It cannot switch sessions. No bot was stopped.'});
      connections.connect(vid,b||{id:resolved},next);
      // A view reconnect only. Do not start, stop, disarm, reset timers, load a
      // profile, copy credentials or replace any strategy/position ownership.
      return send(res,200,publicState(next));
    }
    if(!b)return send(res,409,{code:'SESSION_RECONNECT_REQUIRED',
      error:'This view is not connected to a saved bot. Reconnect using your private recovery code or original Kalshi key. No new bot was created.'});
    // Display-only snapshot. The index client may refresh its shared public cache;
    // this endpoint never evaluates rules or places orders.
    if (url.pathname === '/api/prices' && req.method === 'GET') return send(res, 200, {
      ...(b.root?{asset:b.settings.asset}:{}),
      marketTicker: b.market?.ticker ?? null, strike: b.market?.strike ?? null,
      feeds: marketFeed(b).snapshot(b.market?.strike, b.quote?.ts),
      kalshiIndex: indexFeed.snapshot(b), serverTime: Date.now(),
    });
    if (url.pathname === '/api/state' && req.method === 'GET') {
      if(b.showContractCounter&&process.env.NODE_ENV!=='test')
        void contractCounter.kick(envOf(b),b.market);
      return send(res, 200, publicState(b));
    }
    if(url.pathname==='/api/contract-counter'&&req.method==='POST'){
      const body=await readBody(req);
      if(typeof body?.enabled!=='boolean'||typeof body?.expected!=='boolean')
        return send(res,400,{error:'Choose whether to show the contract counter.'});
      if(body.expected!==b.showContractCounter)
        return send(res,409,{error:'The counter setting changed in another view. Refresh and try again.'});
      if(b.showContractCounter!==body.enabled){b.showContractCounter=body.enabled;persist();}
      if(b.showContractCounter&&process.env.NODE_ENV!=='test')
        void contractCounter.kick(envOf(b),b.market);
      return send(res,200,publicState(b));
    }
    if(url.pathname==='/api/coin-review'&&req.method==='POST'){
      if(!b.root)return send(res,400,{error:'Your existing BTC setup does not require coin review.'});
      const body=await readBody(req);
      if(body.confirm!==`REVIEW ${asset}`||b.running||b.armedLive)
        return send(res,400,{error:'Review the selected coin’s entry, exit and risk settings while stopped and disarmed.'});
      b.coinReviewed=true;
      addLog(b,`${asset} settings review confirmed. Nothing started or armed.`);
      persist();
      return send(res,200,publicState(b));
    }

    if(url.pathname==='/api/chop-buy-filter'&&req.method==='POST'){
      const body=await readBody(req),mode=b.settings.mode;
      if(!ChopBuy.available(mode))return send(res,400,{error:'Skip choppy buys is available in Live and Paper only.'});
      if(body.mode!==mode)return send(res,409,{error:'Mode changed. Reload the applied filter.'});
      if(b.running||b.armedLive||['BUYING','SELLING','MANUAL'].includes(b.phase))
        return send(res,409,{error:'Stop and disarm before changing the buy filter.'});
      let next,expected;
      try{next=ChopBuy.writeOptions(body.options);expected=ChopBuy.writeOptions(body.expected);}
      catch(e){return send(res,400,{error:e.message});}
      const current=chopBuyOptions(b);
      if(Object.hasOwn(next,ChopBuy.STRICT)&&!Object.hasOwn(expected,ChopBuy.STRICT))
        return send(res,400,{error:'Include the expected crossing setting when changing the crossing requirement.'});
      if(Object.keys(next).some(k=>current[k]!==expected[k]))
        return send(res,409,{error:'Filter changed in another view. Reload the applied filter.'});
      next={...current,...next};
      if(ChopBuy.KEYS.some(k=>current[k]!==next[k])){
        b.chopBuyOptions[mode]=next;chopBuyLogs.delete(b);persist();
      }
      return send(res,200,publicState(b));
    }

    if(url.pathname==='/api/paper-market-pair'&&req.method==='GET'){return send(res,200,PaperPair.report(b.paperMarketPair,Date.now()));}
    if (url.pathname === '/api/volatility-observations' && req.method === 'POST') {
      const body=await readBody(req),mode=b.settings.mode;
      if(!Observations.available(mode))return send(res,400,{error:'Volatility observations are available in Paper and Live only.'});
      if(body.mode!==mode)return send(res,409,{error:'Mode changed. Reload the applied observation options.'});
      let next,expected;
      try{next=Observations.writeOptions(body.options);expected=Observations.writeOptions(body.expected);}
      catch(e){return send(res,400,{error:e.message});}
      const current=observationOptions(b);
      if(Observations.KEYS.some(k=>current[k]!==expected[k]))
        return send(res,409,{error:'Observation options changed in another view. Reload before applying.'});
      if(Observations.KEYS.some(k=>current[k]!==next[k])){
        const scratch=volatilityScratch.get(b);
        const filter=chopBuyOptions(b);
        if(scratch&&current.chop!==next.chop&&!filter.up&&!filter.down)scratch.chop.reset();
        if(scratch&&current.atr!==next.atr)scratch.atr=null;
        b.observationOptions[mode]=next;persist();
      }
      return send(res,200,publicState(b));
    }

    // Read-only. /api/trade-log?profile=crowd&format=text  (mode defaults to the current mode)
    if (url.pathname === '/api/trade-log' && req.method === 'GET') {
      const rep = TradeLog.report(b.history, { mode: url.searchParams.get('mode') || b.settings.mode, profile: url.searchParams.get('profile') || '' });
      if (url.searchParams.get('format') === 'text') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(TradeLog.text(rep) + '\n'); }
      return send(res, 200, rep);
    }
    // Read-only. /api/trade-replay?profile=crowd&format=text
    if (url.pathname === '/api/trade-replay' && req.method === 'GET') {
      const rep = TradeReplay.replay(TradeReplay.trades(b.history, { mode: url.searchParams.get('mode') || b.settings.mode, profile: url.searchParams.get('profile') || '' }));
      if (url.searchParams.get('format') === 'text') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(TradeReplay.text(rep) + '\n'); }
      return send(res, 200, rep);
    }
    // v336 read-only: whole-market records saved by v335. /api/market-records lists them; ?ticker=... returns one with its rows.
    if (url.pathname === '/api/market-records' && req.method === 'GET') {
      try {
        const MR = require('./market-recorder'), V = require('./market-record-view'), tk = url.searchParams.get('ticker');
        if (!tk) return send(res, 200, { records: V.list(MR.FILE) });
        if (tk.length > 80) return send(res, 400, { error: 'Bad ticker.' });
        const r = V.get(MR.FILE, TradeLedger.FILE, tk); return r ? send(res, 200, r) : send(res, 404, { error: 'No saved record for that market.' });
      } catch { return send(res, 500, { error: 'Could not read the market records.' }); }
    }
    if (url.pathname === '/api/exit-audit' && req.method === 'GET') {
      const tradeId=url.searchParams.get('tradeId');
      if(!tradeId||tradeId.length>200)return send(res,400,{error:'A valid tradeId is required.'});
      // Existing session resolution above is the boundary: never search other
      // visitors, and never disclose credentials/settings with the audit.
      const record=[b.open,...b.pendingSettle,...b.history.slice().reverse()].find(r=>
        r&&r.tradeId===tradeId&&(!r.mode||r.mode===b.settings.mode));
      if(!record)return send(res,404,{tradeId,audit:null,status:'not-found'});
      return send(res,200,{tradeId,audit:record.exitAudit||null,
        status:record.exitAudit?'recorded':'not-recorded'});
    }

    if (url.pathname === '/api/profiles' && req.method === 'POST') {
      let rollback=null;
      try {
      const body = await readBody(req);
      if(b.profilesShared&&['save','update','trial','delete'].includes(body.action))rollback={
        profiles:structuredClone(sharedProfiles.profiles),
        settings:structuredClone(b.settings),activeProfileId:b.activeProfileId,
        profilePaperOnly:b.profilePaperOnly,profileUndo:structuredClone(b.profileUndo),
        guard:structuredClone(b.guard),guardDecision:structuredClone(b.guardDecision),
        entrySignals:structuredClone(b.entrySignals),safetyEntries:structuredClone(b.safetyEntries),
        log:structuredClone(b.log),
      };
      if(['update','delete'].includes(body.action)&&Object.hasOwn(body,'expectedUpdatedAt')){
        const current=Profiles.find(b,defaultsFor(b),String(body.id||''));
        if(!current||current.updatedAt!==body.expectedUpdatedAt)
          throw Error('This saved profile changed in another session. Review the latest version before replacing or deleting it.');
      }
      if (body.action === 'save' || body.action === 'update') {
        if (body.action === 'update' && !body.id) throw new Error('Choose a saved profile to replace.');
        const p = Profiles.save(b, defaultsFor(b), body.name, body.action === 'update' ? String(body.id || '') : null);
        persist(); addLog(b, `Settings profile saved: ${p.name}. No trading started.`, 'info');
      } else if (body.action === 'trial') {
        const p=Profiles.applyTrial(b,defaultsFor(b));
        persist();addLog(b,`Applied ${p.name}. Buy settings retained; bot stays stopped.`,'info');
      } else if (body.action === 'load' || body.action === 'restore') {
        const restoring = body.action === 'restore';
        const p = restoring ? b.profileUndo : Profiles.find(b, defaultsFor(b), String(body.id || ''));
        if (!p) throw new Error(restoring ? 'No previous settings to restore.' : 'Profile not found.');
        Profiles.assertLoadable(b, p);
        // Confirm account inventory before changing a stopped exchange strategy.
        if (b.settings.mode !== 'paper') await refreshPosition(b, true);
        Profiles.apply(b, defaultsFor(b), p, restoring);
        persist(); addLog(b, restoring ? 'Previous settings restored. Bot remains stopped.' : `Profile loaded: ${p.name}. Bot remains stopped.`, 'info');
      } else if (body.action === 'delete') {
        if(b.profilesShared&&Object.values(bots).some(other=>other!==b&&
          other.activeProfileId===body.id&&(other.running||other.open||other.position)))
          throw Error('Another session is using this profile for trading or an open position. Stop that session before deleting it.');
        Profiles.remove(b, defaultsFor(b), String(body.id || '')); persist();
      } else throw new Error('Choose save, update, load, restore or delete.');
      if(b.profilesShared&&['save','update','trial','delete'].includes(body.action))sharedProfiles.flush();
      rollback=null;
      return send(res, 200, publicState(b));
      } catch (e) {
        if(rollback){
          sharedProfiles.profiles=rollback.profiles;
          for(const key of ['settings','activeProfileId','profilePaperOnly','profileUndo',
            'guard','guardDecision','entrySignals','safetyEntries','log'])b[key]=rollback[key];
        }
        return send(res, 400, { error: e.message });
      }
    }

    if (url.pathname === '/api/smooth-rules' && req.method === 'POST') { const body = await readBody(req); b.smoothRules = saveSmoothRules(body); return send(res, 200, { ok: true, smoothRules: b.smoothRules }); }
    if (url.pathname === '/api/bounce-bail' && req.method === 'POST') {
      const cur = b.settings.safety?.bounceBailEnabled !== false;
      b.settings.safety = { ...(b.settings.safety || {}), bounceBailEnabled: !cur };
      persist();
      return send(res, 200, { ok: true, bounceBailEnabled: b.settings.safety.bounceBailEnabled });
    }
    if (url.pathname === '/api/contrarian-scalp' && req.method === 'POST') {
      const cur = b.settings.contrarianScalpEnabled === true;
      b.settings.contrarianScalpEnabled = !cur;
      persist();
      return send(res, 200, { ok: true, contrarianScalpEnabled: b.settings.contrarianScalpEnabled });
    }
    if (url.pathname === '/api/live-trial-options' && req.method === 'POST') {
      const body = await readBody(req);
      if (!LiveTrial.active(b)) return send(res, 400, { error: 'Turn the Live trial on first.' });
      if (b.open || (Number.isFinite(b.position) && b.position !== 0)) return send(res, 400, { error: 'Close the open position first.' });
      const r = LiveTrial.parseOptions(body, b.liveTrial);
      if (r.error) return send(res, 400, { error: r.error });
      Object.assign(b.liveTrial, r.options);
      const o = r.options;
      addLog(b, `Live trial options: real-book exits ${o.realBook ? 'ON' : 'off'}, high-price dip exit ${o.dipExit ? `ON (from ${o.dipMinBid}c, ${o.dipDrop}c dip)` : 'off'} Contract stop ${o.contractStop ? `ON (${o.stopSize}c)` : 'off'}. DOWN buys ${o.pauseDown ? 'PAUSED' : 'allowed'}. Profit trail ${o.noTrail ? 'OFF (no trail test)' : 'on'}.`, 'warn');
      ledger(() => TradeLedger.eventRow(b, 'trial-options', JSON.stringify(o)));
      persist();
      return send(res, 200, publicState(b));
    }
    if (url.pathname === '/api/live-trial' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.enabled === false) { b.liveTrial = null; addLog(b, 'Live trial switched off.', 'warn'); persist(); return send(res, 200, publicState(b)); }
      if (body.confirm !== LiveTrial.CONFIRM) return send(res, 400, { error: `Type the confirmation ${LiveTrial.CONFIRM}.` });
      const blockers = LiveTrial.enableBlockers(b, activeProfileName(b).startsWith('crowd momentum +$1.50'));
      if (!tradeCreds(b)) blockers.push('Add a verified Live Kalshi API key first.');
      if (blockers.length) return send(res, 400, { error: blockers.join(' ') });
      const cur = b.settings.safety || {};
      b.settings.safety = { ...cur, dayLossEnabled: true, dayLoss: cur.dayLossEnabled === true && Number(cur.dayLoss) > 0 ? Math.min(Number(cur.dayLoss), LiveTrial.LIMITS.dayLossDollars) : LiveTrial.LIMITS.dayLossDollars };
      b.liveTrial = { on: true, halt: null, mismatchSince: null, since: Date.now() };
      addLog(b, `Live trial ON: up to ${LiveTrial.LIMITS.maxContracts} contracts and $${LiveTrial.LIMITS.maxTradeDollars} per trade, ask at or under ${LiveTrial.LIMITS.maxAskCents}c, day-loss cap $${b.settings.safety.dayLoss}. Not armed and not started.`, 'warn');
      persist();
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/crowd-filter' && req.method === 'POST') {
      b.settings.crowdFilterEnabled = b.settings.crowdFilterEnabled === false ? true : false;
      persist();
      return send(res, 200, { ok: true, crowdFilterEnabled: b.settings.crowdFilterEnabled });
    }
    if (url.pathname === '/api/ball-barrier' && req.method === 'POST') {
      const body = await readBody(req);
      const val = Number(body?.dollars);
      b.settings.ballBarrierDollars = Number.isFinite(val) && val >= 0 ? Math.min(200, val) : 10;
      persist();
      return send(res, 200, { ok: true, ballBarrierDollars: b.settings.ballBarrierDollars });
    }
    if (url.pathname === '/api/two-minute-warning' && req.method === 'POST') {
      const body = await readBody(req);
      b.settings.twoMinuteWarning = Object.assign(
        { enabled: false, exitBailoutEnabled: true, maxRemainingSec: 120, minRemainingSec: 30, minSpotCushionUsd: 100, minKalshiCushionUsd: 90, bailoutCushionUsd: 40, minNetProfitUsd: 1.00, maxAskCents: 89 },
        b.settings.twoMinuteWarning || {},
        body || {}
      );
      if (b.settings.mode === 'live') b.settings.twoMinuteWarning.enabled = false;
      persist();
      return send(res, 200, { ok: true, twoMinuteWarning: b.settings.twoMinuteWarning });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const body = await readBody(req);
      if (b.phase === 'BUYING' || b.phase === 'SELLING' || b.phase === 'MANUAL') {
        return send(res, 409, { error: 'An order is being processed. Apply settings after it finishes.' });
      }
      const s = b.settings;
      let netProfitUpdate;
      if(Object.hasOwn(body,'netProfit')){
        if(body.netProfitMode!==s.mode||!NetProfit.MODES.includes(s.mode)||
          (body.mode!=null&&body.mode!==s.mode))
          return send(res,409,{error:'Mode changed. Reload the net profit settings for the current mode.'});
        if(b.running||b.armedLive)
          return send(res,400,{error:'Stop and disarm before editing net profit settings.'});
        try{
          const saved=NetProfit.settings(s.netProfit);
          const expected=NetProfit.validateMode(body.expectedNetProfit);
          if(JSON.stringify(expected)!==JSON.stringify(saved[s.mode]))
            return send(res,409,{error:'Saved net profit settings changed elsewhere. Reload before applying.'});
          netProfitUpdate={...saved,[s.mode]:NetProfit.validateMode(body.netProfit)};
        }catch(err){return send(res,400,{error:err.message});}
      }
      if(body.expectedEntryWindow&&JSON.stringify(EntryWindow.pick(body.expectedEntryWindow))!==JSON.stringify(EntryWindow.pick(s)))
        return send(res,409,{error:'Entry time window changed elsewhere. Reload saved window settings before applying.'});
      if (body.mode && body.mode !== 'paper' && Profiles.paperOnly(b, defaultsFor(b)))
        return send(res, 400, { error: 'The loaded trial and its saved copies are Paper-only. Load Factory baseline or a non-trial profile before changing to Demo/Live.' });
      if (body.mode && body.mode !== s.mode) {
        if (b.running) return send(res, 400, { error: 'Stop the bot before switching modes' });
        const deadline = Date.now() + 9000;
        while (b.busy && Date.now() < deadline) await sleep(100);
        if (b.busy) return send(res, 409, { error: 'Market refresh is busy; try again shortly.' });
      }
      // Validate the complete request before mutating any setting.
      try { Entry.validateSettings(body, s, b.running); }
      catch (err) { return send(res, 400, { error: err.message }); }
      try { Buy.validate(body, s, b.running); }
      catch (err) { return send(res, 400, { error: err.message }); }
      let nowExit;
      try{
        if(Object.hasOwn(body,'nowExit')){
          nowExit=NowExit.validate(LowHighSpread.preserve(body.nowExit,s.nowExit),true);
          if(Object.hasOwn(body,'expectedNowExit')&&JSON.stringify(NowExit.validate(LowHighSpread.preserve(body.expectedNowExit,s.nowExit)))!==JSON.stringify(NowExit.validate(s.nowExit)))
            return send(res,409,{error:'Saved SELL settings changed elsewhere. Reload saved sell settings before applying.'});
          if(b.running&&JSON.stringify(nowExit)!==JSON.stringify(NowExit.validate(s.nowExit)))
            throw Error('Stop the bot before changing LOW/HIGH sell settings.');
        }
      }catch(err){return send(res,400,{error:err.message});}
      let nowEntry;
      try{
        if(Object.hasOwn(body,'nowEntry')){
          const preservePercent=c=>{
            if(!c||typeof c!=='object'||Array.isArray(c))return c;
            const out={...c};
            for(const p of ['up','down'])for(const kind of ['Trail','Stair'])for(const suffix of ['PercentEnabled','Percent']){
              const key=p+kind+suffix;
              if(!Object.hasOwn(out,key))out[key]=s.nowEntry?.[key]??NowEntry.DEFAULTS[key];
            }
            return out;
          };
          nowEntry=NowEntry.validateForApply(LowHighSpread.preserve(preservePercent(body.nowEntry),s.nowEntry));
          if(Object.hasOwn(body,'expectedNowEntry')&&JSON.stringify(NowEntry.validate(LowHighSpread.preserve(preservePercent(body.expectedNowEntry),s.nowEntry)))!==JSON.stringify(NowEntry.validate(s.nowEntry)))
            return send(res,409,{error:'Saved Now settings changed elsewhere. Reload saved Now settings before applying.'});
          if(b.running&&JSON.stringify(nowEntry)!==JSON.stringify(s.nowEntry))
            throw Error('Stop the bot before changing the Now buy monitor.');
        }
      }catch(err){return send(res,400,{error:err.message});}
      let buyConditions;
      try{
        if(Object.hasOwn(body,'buyConditions')){
          buyConditions=BuyConditions.validate(body.buyConditions);
          if(Object.hasOwn(body,'expectedBuyConditions')&&
            JSON.stringify(BuyConditions.validate(body.expectedBuyConditions))!==JSON.stringify(BuyConditions.validate(s.buyConditions)))
            return send(res,409,{error:'Saved buy conditions changed elsewhere. Reload the affected side before applying.'});
          if((b.running||b.busy||b.armedLive)&&JSON.stringify(buyConditions)!==JSON.stringify(BuyConditions.validate(s.buyConditions)))
            throw Error('Stop/disarm and wait for the current operation before changing buy conditions.');
        }
        if(nowEntry||buyConditions)BuyConditions.assertUsage(buyConditions||s.buyConditions,nowEntry||s.nowEntry);
      }catch(err){return send(res,400,{error:err.message});}
      let safety;
      try{
        if(Object.hasOwn(body,'safety')){
          if(!body.safety||typeof body.safety!=='object'||Array.isArray(body.safety))
            throw new Error('Safety settings must be an object.');
          safety=Safety.validate({...s.safety,...body.safety});
          if(Object.hasOwn(body,'expectedSafety')&&(!body.expectedSafety||
            typeof body.expectedSafety!=='object'||Array.isArray(body.expectedSafety)))
            throw new Error('Expected Safety Controls must be an object.');
          if(Object.hasOwn(body,'expectedSafety')&&
            JSON.stringify(Safety.validate({...s.safety,...body.expectedSafety}))!==JSON.stringify(Safety.validate(s.safety)))
            return send(res,409,{error:'Saved Safety Controls changed elsewhere. Revert drafts before applying again.'});
        }
      }catch(err){return send(res,400,{error:err.message});}
      let lineTrail;
      try{
        if(Object.hasOwn(body,'lineTrail')){
          if(!body.lineTrail||typeof body.lineTrail!=='object'||Array.isArray(body.lineTrail))
            throw Error('Trailing-line settings must be an object.');
          lineTrail=Line.validate({...s.lineTrail,...body.lineTrail});
          if(Object.hasOwn(body,'expectedLineTrail')&&
            JSON.stringify(Line.validate(body.expectedLineTrail))!==JSON.stringify(Line.validate(s.lineTrail)))
            return send(res,409,{error:'Saved trailing-line settings changed elsewhere. Reload before applying.'});
          if(JSON.stringify(lineTrail)!==JSON.stringify(Line.validate(s.lineTrail))&&
            (b.running||b.armedLive||b.busy||b.open||b.position||b.paper.pos||b.pendingSettle.length||b.paper.pending.length||
              ['BUYING','SELLING','MANUAL'].includes(b.phase)))
            throw Error('Stop, disarm and finish positions/settlements before changing trailing-line exits.');
        }
      }catch(err){return send(res,400,{error:err.message});}
      let candleReversal;
      try{
        if(Object.hasOwn(body,'candleReversal')){
          if(!body.candleReversal||typeof body.candleReversal!=='object'||Array.isArray(body.candleReversal))
            throw Error('Candle exit settings must be an object.');
          candleReversal=Candle.validate({...s.candleReversal,...body.candleReversal});
          if(Object.hasOwn(body,'expectedCandleReversal')&&
            JSON.stringify(Candle.validate(body.expectedCandleReversal))!==JSON.stringify(Candle.validate(s.candleReversal)))
            return send(res,409,{error:'Saved candle exit settings changed elsewhere. Reload before applying.'});
          if(JSON.stringify(candleReversal)!==JSON.stringify(Candle.validate(s.candleReversal))&&
            (b.running||b.armedLive||b.busy||b.open||b.position||b.paper.pos||b.pendingSettle.length||b.paper.pending.length||
              ['BUYING','SELLING','MANUAL'].includes(b.phase)))
            throw Error('Stop, disarm and finish positions/settlements before changing candle exits.');
        }
      }catch(err){return send(res,400,{error:err.message});}
      let following;
      try{
        if(Object.hasOwn(body,'following')){
          if(!body.following||typeof body.following!=='object'||Array.isArray(body.following))
            throw Error('Following options must be an object.');
          following=Following.validate({...s.following,...body.following});
          if(Object.hasOwn(body,'expectedFollowing')&&
            JSON.stringify(Following.validate(body.expectedFollowing))!==JSON.stringify(Following.validate(s.following)))
            return send(res,409,{error:'Saved trail choices changed elsewhere. Revert drafts before applying.'});
          if(JSON.stringify(following)!==JSON.stringify(Following.validate(s.following))&&
            (b.running||b.armedLive||b.open||b.position||b.paper.pos||b.pendingSettle.length||b.paper.pending.length))
            throw Error('Stop, disarm and close positions/settlements before changing following choices.');
        }
        Following.assertPlan(following||s.following,safety||s.safety);
      }catch(err){return send(res,400,{error:err.message});}
      let rules;
      try {
        if (body.rules) {
          const input={...body.rules};
          // An already-open older tab must not silently disable the new stop.
          for(const side of ['up','down'])for(const suffix of ['Enabled','Buffer']){
            const key=side+'EntryProtection'+suffix;
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Guard.DEFAULT_RULES[key];
          }
          for(const side of ['up','down']){
            const key=side+'CashoutBlockEntry';
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Guard.DEFAULT_RULES[key];
          }
          for(const key of Object.keys(Volume.DEFAULTS))
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Volume.DEFAULTS[key];
          for(const side of ['up','down'])for(const suffix of ['Enabled','Move']){
            const key=side+'TrailFromEntry'+suffix;
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Guard.DEFAULT_RULES[key];
          }
          for(const side of ['up','down'])for(const kind of ['Trail','Stair'])for(const suffix of ['PercentEnabled','Percent']){
            const key=side+kind+suffix;
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Guard.DEFAULT_RULES[key];
          }
          for(const key of Object.keys(Volume.EXIT_DEFAULTS))
            if(!Object.hasOwn(input,key))input[key]=s.rules[key]??Volume.EXIT_DEFAULTS[key];
          rules=Guard.validateRules(input);
          if(Object.keys(Volume.EXIT_DEFAULTS).some(key=>rules[key]!==s.rules[key])&&
            (b.running||b.armedLive||b.open||b.position||b.paper.pos||b.pendingSettle.length||b.paper.pending.length))
            throw Error('Stop, disarm and finish positions/settlements before changing contract-volume exits.');
        }
      }
      catch (err) { return send(res, 400, { error: err.message }); }
      if (body.entryMethod != null && !['price','spread'].includes(body.entryMethod)) return send(res,400,{error:'Choose contract-price or spread-signal entry.'});
      if (body.entryMethod != null && body.entryMethod !== s.entryMethod && b.running) return send(res,400,{error:'Stop the bot before changing the entry method.'});
      const fields = { triggerPoint: [1,99], dollars: [1,10000], slippage: [0,10] };
      for (const [k, [lo,hi]] of Object.entries(fields)) {
        if (body[k] != null && (body[k] === '' || !Number.isFinite(Number(body[k])) ||
            Number(body[k]) < lo || Number(body[k]) > hi)) return send(res, 400, { error: `${k}: enter ${lo} to ${hi}.` });
      }
      if (body.asset != null && body.asset !== s.asset) return send(res, 400, { error: 'Use the coin picker. This workspace cannot change its coin.' });
      if (body.mode && ['paper', 'demo', 'live'].includes(body.mode) && body.mode !== s.mode) {
        if (b.running) return send(res, 400, { error: 'Stop the bot before switching modes' });
        if (b.open || b.paper.pos || b.pendingSettle.length || b.paper.pending.length) return send(res, 400, { error: 'Close positions and wait for settlements before switching modes.' });
        s.mode = body.mode; b.market = null; b.quote = null; b.lastMarketFetch = 0; b.position = 0; b.balance = null;
        b.nowHistory=[];b.chartTicker=null;volatilityScratch.delete(b);
        b.armedLive = false; b.enteredTicker = null; b.guard = Guard.blank(); b.guardDecision = null;
      }
      for (const k of Object.keys(fields)) if (body[k] != null) s[k] = Number(body[k]);
      // An older client still edits one shared trigger. Honor it for both sides.
      if(body.triggerPoint!=null)for(const side of ['up','down'])
        if(body[side+'BuyCents']===undefined)s[side+'BuyCents']=Number(body.triggerPoint);
      for(const key of ['upBuyCents','downBuyCents'])if(body[key]!==undefined)s[key]=Number(body[key]);
      for (const k of Object.keys(Buy.DEFAULTS)) if (body[k] !== undefined) s[k] = Number(body[k]);
      for (const k of Object.keys(Entry.DEFAULTS)) {
        if (body[k] !== undefined) s[k] = Entry.settingValue(k,body[k]);
      }
      if(EntryWindow.KEYS.some(k=>body[k]!==undefined)){
        b.entrySignals={};b.safetyEntries={};b.nowDirection=null;
        addLog(b,'Entry time window saved. No bot started or armed; exits unchanged.');
      }
      if (body.entryMethod != null) { s.entryMethod = body.entryMethod; b.entrySignals = {}; }
      if(nowEntry){s.nowEntry=nowEntry;b.nowDirection=null;b.entrySignals={};b.safetyEntries={};}
      if(buyConditions){s.buyConditions=buyConditions;b.nowDirection=null;b.entrySignals={};b.safetyEntries={};}
      if(nowExit){s.nowExit=nowExit;b.lowHighExit=null;b.guard=Guard.blank();b.guardDecision=null;}
      if(netProfitUpdate){s.netProfit=netProfitUpdate;netProfitBooks.delete(b);}
      if(following)s.following=following;
      if(candleReversal){s.candleReversal=candleReversal;b.candleReversalState=null;}
      if(lineTrail)s.lineTrail=lineTrail;
      if(safety){
        s.safety=safety;b.safetyEntries={};b.entrySignals={};b.lossCooldown=null;
        addLog(b,'Safety controls saved. Entry timers reset; existing loss locks and position anchors retained.','info');
      }
      if (rules) {
        s.rules = rules; b.guard = Guard.blank(); b.guardDecision = null;
        if(b.open?.trail){b.open.trail.since=null;b.open.trail.last=null;}
        if(b.open?.stair){b.open.stair.since=null;b.open.stair.last=null;}
        b.entrySignals = {};
        addLog(b, 'UP/DOWN buy and sell rules applied. Entry and exit confirmation timers reset.', 'info');
      }
      persist();
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/keys' && req.method === 'POST') {
      const body = await readBody(req);
      if (b.running || b.phase === 'MANUAL' || b.open) return send(res, 400, { error: 'Stop the bot and close this copy’s position before changing credentials.' });
      b.armedLive = false;
      if (body.clear) { b.creds = null; persist(); addLog(b, 'API key removed'); return send(res, 200, publicState(b)); }
      const keyId = String(body.keyId || '').trim();
      let pem = String(body.privateKey || '').trim().replace(/\r/g, '');
      if (!keyId || !pem) return send(res, 400, { error: 'Key ID and private key are both required' });
      try { crypto.createPrivateKey(pem); } catch { return send(res, 400, { error: 'Private key could not be read. Paste the full key including the BEGIN/END lines.' }); }
      const env = b.settings.mode === 'demo' ? 'demo' : 'live';
      try {
        const bal = await kalshi(env, 'GET', '/portfolio/balance', { creds: { keyId, privateKey: pem } });
        b.creds = { keyId, privateKey: pem, env };
        b.balance = bal.balance_dollars != null ? parseFloat(bal.balance_dollars) : bal.balance / 100;
        persist();
        addLog(b, `API key verified on ${env} (balance $${(b.balance ?? 0).toFixed(2)})`, 'good');
        return send(res, 200, publicState(b));
      } catch (e) {
        return send(res, 400, { error: `Kalshi rejected the key on ${env}: ${e.message}` });
      }
    }

    if (url.pathname === '/api/start' && req.method === 'POST') {
      if(b.root&&!b.coinReviewed)return send(res,400,{error:`Review and confirm your ${asset} settings before starting.`});
      if(singleBotBlocked(res,b))return;
      if(duplicateConnection(b))return send(res,409,{error:'Another bot is running with this Kalshi key. Reconnect to that session instead of starting a duplicate.'});
      if (Profiles.paperOnly(b, defaultsFor(b)) && b.settings.mode !== 'paper')
        return send(res, 400, { error: 'The loaded trial profile is Paper-only.' });
      if (b.phase === 'MANUAL') return send(res, 409, { error: 'Wait for the manual order to finish.' });
      if (b.settings.mode !== 'paper' && !tradeCreds(b)) return send(res, 400, { error: `Add a ${envOf(b)} Kalshi API key in Settings first, or use Paper mode` });
      if (b.settings.mode !== 'paper' && !b.armedLive) return send(res, 400, { error: 'Arm trading in Settings before starting.' });
      if (!b.running) {
        b.running = true; b.phase = 'STARTING';
        b.nowDirection=null;
        b.entrySignals = {};b.safetyEntries={};b.lossCooldown=null;
        addLog(b, `Bot started (${b.settings.mode.toUpperCase()}, ${asset}): ${b.settings.nowEntry?.enabled?'ONLY checked low/high entry conditions':b.settings.entryMethod === 'spread' ? 'confirmed spread entry' : `UP > ${Buy.priceThreshold(b.settings,'UP')}¢ / DOWN > ${Buy.priceThreshold(b.settings,'DOWN')}¢ plus signed Now`}; selected exits.`, 'accent');
        persist();
      }
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/stop' && req.method === 'POST') {
      b.candleReversalState=null;
      if(b.open?.lineTrail){
        b.open.lineTrail.since=null;b.open.lineTrail.last=null;
        b.open.lineTrail.sourceAt=null;b.open.lineTrail.observedAt=null;
        b.open.lineTrail.monitorAt=Date.now();
      }
      b.entrySignals = {};b.safetyEntries={};b.lowHighExit=null;b.nowDirection=null;b.lossCooldown=null;
      if (b.running) {
        b.running = false;
        // Do not hide an order already submitted. A second bot must wait for
        // its outcome even though future automation has been stopped.
        if(!['BUYING','SELLING','MANUAL'].includes(b.phase))b.phase='IDLE';
        addLog(b, 'Bot stopped', 'warn'); persist();
      }
      b.armedLive = false;
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/arm' && req.method === 'POST') {
      const body = await readBody(req);
      if(b.root&&!b.coinReviewed)return send(res,400,{error:`Review and confirm your ${asset} settings before arming.`});
      if(singleBotBlocked(res,b))return;
      if(duplicateConnection(b))return send(res,409,{error:'Another bot is running with this Kalshi key. Reconnect to that session instead of arming a duplicate.'});
      if (Profiles.paperOnly(b, defaultsFor(b)))
        return send(res, 400, { error: 'The loaded trial profile cannot arm exchange trading. It is Paper-only.' });
      if (body.confirm !== 'ARM TRADING') return send(res, 400, { error: 'Explicit trading confirmation is required.' });
      if (b.running) return send(res, 400, { error: 'Stop before arming.' });
      if (b.settings.mode === 'paper' || !tradeCreds(b)) return send(res, 400, { error: 'Select Demo/Live and verify a matching API key first.' });
      b.armedLive = true;
      addLog(b, `${b.settings.mode.toUpperCase()} trading armed by user.`, 'warn');
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/trade' && req.method === 'POST') {
      if(duplicateConnection(b))return send(res,409,{error:'Another bot is running with this Kalshi key. Reconnect before placing a manual order here.'});
      const body = await readBody(req);
      const side = body.side === 'DOWN' ? 'DOWN' : 'UP';
      if (b.running) return send(res, 400, { error: 'Stop the bot to trade manually' });
      if (b.settings.mode !== 'paper' && !tradeCreds(b)) return send(res, 400, { error: `Add a ${envOf(b)} Kalshi API key in Settings first` });
      if (b.settings.mode !== 'paper' && !b.armedLive) return send(res, 400, { error: 'Arm trading in Settings first.' });
      if (!b.market) return send(res, 400, { error: 'No open session right now' });
      const waitUntil = Date.now() + 9000;
      while (b.busy && Date.now() < waitUntil) await sleep(100);
      if (b.busy) return send(res, 409, { error: 'Market refresh is busy. Try again shortly.' });
      // Closing an existing position remains available. New manual positions
      // must not bypass the one-active-bot guard.
      if(!ownedSide(b)&&!heldSide(b)&&singleBotBlocked(res,b))return;
      b.busy = true; b.phase = 'MANUAL';
      try {
        await refreshPosition(b, true);
        const held = ownedSide(b)||heldSide(b);
        if (held === side) { addLog(b, `Manual SELL ${side}`, 'accent'); await sellWithRetry(b, side); }
        else if (held) { addLog(b, `You hold ${held}. Close it before buying ${side}.`, 'warn'); }
        else {
          if(b.root&&!b.coinReviewed)return send(res,400,{error:`Review and confirm your ${asset} settings before buying.`});
          if(singleBotBlocked(res,b))return;
          const eligibility = Entry.status(b);
          if (!eligibility.allowed) return send(res, 400, { error: eligibility.reason });
          if (!marketFeed(b).snapshot(b.market.strike, b.quote?.ts).ready) return send(res, 400, { error: 'Fresh Coinbase, two venues, and a target are required before buying.' });
          addLog(b, `Manual BUY ${side}`, 'accent'); await buyWithRetry(b, side);
        }
      } finally { b.busy = false; b.phase = 'IDLE'; }
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/paper/reset' && req.method === 'POST') {
      if (b.settings.mode !== 'paper' || b.running) return send(res, 400, { error: 'Stop in Paper mode before resetting.' });
      const deadline = Date.now() + 9000;
      while (b.busy && Date.now() < deadline) await sleep(100);
      if (b.busy) return send(res, 409, { error: 'Market refresh is busy; try again shortly.' });
      if (b.paper.pos || b.paper.pending.length) return send(res, 400, { error: 'Close paper positions and wait for settlement before resetting.' });
      b.paper = { cash: 1000, pos: 0, side: null, avg: 0, pnl: 0, trades: 0, wins: 0, pending: [] };
      b.position = 0; addLog(b, 'Paper account reset to $1,000'); persist();
      return send(res, 200, publicState(b));
    }

    if (url.pathname === '/api/log/clear' && req.method === 'POST') { b.log = []; return send(res, 200, publicState(b)); }
    if (url.pathname === '/api/results/clear' && req.method === 'POST') { b.history = (b.history || []).filter((r) => r.mode !== b.settings.mode); persist(); return send(res, 200, publicState(b)); }

    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

if (require.main === module) {
  feed.start();
  for(const [id,saved] of Object.entries(store)){
    if(Object.values(saved.coinWorkspaces||{}).some(v=>v.open||v.paper?.pos||v.pendingSettle?.length||v.paper?.pending?.length))
      getBot(id);
  }
  server.listen(PORT, process.env.SPREAD_GUARD_HOST || '0.0.0.0', () => console.log('Spread Guard server on :' + PORT));
}
module.exports = { evaluateCm150Matrix, cm150FloorBid, cm150SpotGapText, server, getBot, getCoinBot, hasSession, step, publicState, placeOrder, sellWithRetry, ledgerBuy, ledgerSell, candleMark, DEFAULT_SETTINGS, feed, indexFeed, contractVolume,sellContractVolume,connections,volatilityCandles,observationCandles };
