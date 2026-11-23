(function(root){
  'use strict';
  function create(engine,apply){
    const $=id=>document.getElementById(id),host=$('candleExitFields');
    const labels={Enabled:'Enable candle-reversal exit',Mode:'Reversal confirmation',
      RequireFavorable:'Require favorable color after buying',ActivationEnabled:'Require profit activation',
      Activation:'Activate at estimated trade profit ($)',Seconds:'Continuous reversal (seconds)',
      MinProfit:'Minimum estimated net trade profit ($)'};
    let expected=engine.validate(),latest=null,ready=false;
    for(const p of ['up','down']){
      const details=document.createElement('details');details.className='safety-group';
      const summary=document.createElement('summary');summary.id='candle_'+p+'Summary';
      const field=document.createElement('fieldset');field.id='candle_'+p+'Fields';
      const legend=document.createElement('legend');legend.textContent=p.toUpperCase()+' candle reversal';
      field.append(legend);
      const note=document.createElement('p');note.className='small muted';
      note.textContent=p==='up'?'UP: observe green, then confirm red.':'DOWN: observe red, then confirm green.';
      field.append(note);
      for(const [suffix,label]of Object.entries(labels)){
        const key=p+suffix,row=document.createElement('div');row.className='field-row';
        const l=document.createElement('label');l.htmlFor='candle_'+key;l.textContent=label;
        let input;
        if(suffix==='Mode'){
          input=document.createElement('select');
          for(const [v,t]of [['timed','Timed forming candle'],['closed','Wait for candle close']]){
            const o=document.createElement('option');o.value=v;o.textContent=t;input.append(o);
          }
        }else{
          input=document.createElement('input');input.type=typeof engine.DEFAULTS[key]==='boolean'?'checkbox':'number';
          if(input.type==='number'){input.step='.01';input.min=suffix==='Activation'?'.01':'0';
            input.max=suffix==='Seconds'?'59':'100000';input.inputMode='decimal';}
        }
        input.id=l.htmlFor;row.append(l,input);field.append(row);
      }
      const help=document.createElement('p');help.className='micro-note';
      help.textContent='1-minute observed Coinbase BTC candles, not Kalshi Now. The timer resets on recovery, neutral color, a new candle, stale data or Stop. Closed mode ignores seconds and requires a fully observed closed candle. Profit values cover the whole trade, including realized partial sales; Paper uses its existing zero-fee model. Live/Demo estimates include fees and configured sell slippage. Every retry rechecks the signal and minimum profit. This is not loss protection or a profit guarantee.';
      field.append(help);details.append(summary,field);host.append(details);
    }
    function read(){
      return engine.validate(Object.fromEntries(Object.keys(engine.DEFAULTS).map(k=>{
        const el=$('candle_'+k);return [k,el.type==='checkbox'?el.checked:el.value];
      })));
    }
    function dirty(){try{return JSON.stringify(read())!==JSON.stringify(expected);}catch{return true;}}
    function fill(c,applied=c){
      expected=engine.validate(applied);
      for(const [k,v]of Object.entries(engine.validate(c))){
        const el=$('candle_'+k);if(el.type==='checkbox')el.checked=v;else el.value=v;
      }
      ready=true;
    }
    function feedback(text,error=false){$('candleExitFeedback').textContent=text;
      $('candleExitFeedback').className='feedback '+(error?'error':'success');}
    function chart(state,disconnected){
      const tape=state.candleChart,plot=$('candleChartPlot');
      const focusedStart=plot.contains(document.activeElement)?document.activeElement.getAttribute('data-candle-start'):null;
      $('candleChartStatus').textContent=disconnected?'Disconnected: last observed candles only; no fresh signal.':
        state.features?.candleReversal!==true?'Candle graph awaits approved backend54 activation. Existing chart and settings are unchanged.':
        tape?.reason||'Waiting for observed Coinbase trades.';
      $('candleChartBadge').textContent=disconnected?'STALE':tape?.ready?'LIVE':tape?.fresh?'PARTIAL':'WAITING';
      const bars=(tape?.bars||[]).slice(-Number($('candleChartRange').value));
      const line=root.LineTrailUI?.overlay(state);
      $('candleLineTrailStatus').textContent=line&&Number.isFinite(line.btcLevel)?
        line.side+' trailing-line sell · BTC $'+line.btcLevel.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+
          ' · same threshold as Now chart. '+(disconnected?'Disconnected: last observed line only.':
          !state.running?'Stopped: automatic sells inactive.':state.guard?.lineTrail?.reason||'Monitoring.'):
        state.features?.lineTrail!==true?'Optional trailing line awaits approved backend55 activation.':
        'Optional trailing line: no enabled owned-position threshold. Configure under Exit settings.';
      if(!bars.length){plot.replaceChildren();plot.textContent='Observed 1-minute candles will appear here. No historical bars are invented.';return;}
      const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
      const width=Math.max(300,plot.clientWidth),inner=width-85;
      svg.setAttribute('viewBox','0 0 '+width+' 220');svg.setAttribute('role','group');
      svg.setAttribute('aria-label','Observed Coinbase BTC USD 1-minute candlestick graph');
      const make=(tag,attrs,text)=>{
        const el=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));
        if(text!=null)el.textContent=text;return el;
      };
      const points=line&&state.nowChart?.ticker===state.market?.ticker?
        (state.nowChart.points||[]).filter(p=>p.position===state.openTrade.startedAt&&Number.isFinite(p.line)&&
          p.t>=bars[0].startAt&&p.t<=state.serverTime):[];
      // Compute rolling 14-bar Bollinger Bands (20-cap) & 7-period RSI
      const allBars=tape?.bars||[];
      const bbUpper=[],bbLower=[];
      for(let idx=0;idx<allBars.length;idx++){
        const slice=allBars.slice(Math.max(0,idx-19),idx+1);
        if(slice.length>=5){
          const mean=slice.reduce((s,x)=>s+x.close,0)/slice.length;
          const sd=Math.sqrt(slice.reduce((s,x)=>s+(x.close-mean)**2,0)/slice.length);
          bbUpper.push(mean+2*sd);bbLower.push(mean-2*sd);
        }else{bbUpper.push(null);bbLower.push(null);}
      }
      const visOffset=allBars.length-bars.length;
      const visBbU=bbUpper.slice(visOffset),visBbL=bbLower.slice(visOffset);
      let rsi7=null;
      if(allBars.length>=8){
        const rSlice=allBars.slice(-8);let gains=0,losses=0;
        for(let i=1;i<rSlice.length;i++){
          const diff=rSlice[i].close-rSlice[i-1].close;
          if(diff>0)gains+=diff;else losses-=diff;
        }
        const rs=losses===0?100:gains/losses;
        rsi7=Math.round(100-(100/(1+rs)));
      }
      const strike=Number(state.market?.strike);
      const nearStrike=Number.isFinite(strike)&&bars.some(b=>Math.abs(b.close-strike)<=Math.max(150,strike*0.003));
      const levels=[...bars.flatMap(b=>[b.low,b.high]),...points.map(p=>p.line+state.market.strike),
        ...visBbU.filter(Number.isFinite),...visBbL.filter(Number.isFinite),
        ...(Number.isFinite(line?.btcLevel)?[line.btcLevel]:[]),
        ...(nearStrike?[strike]:[])];
      const lo=Math.min(...levels),hi=Math.max(...levels),pad=Math.max(2,(hi-lo)*.12);
      const bottom=lo-pad,top=hi+pad,y=v=>180-(v-bottom)/(top-bottom)*160;
      const slot=inner/Math.max(15,bars.length),money=v=>v.toLocaleString('en-US',{maximumFractionDigits:2});
      for(let i=0;i<4;i++){
        const value=bottom+(top-bottom)*i/3,yy=y(value);
        svg.append(make('line',{x1:6,x2:inner+6,y1:yy,y2:yy,stroke:'var(--border,#33413b)'}));
        svg.append(make('text',{x:inner+12,y:yy+4,fill:'var(--muted,#a4b4ac)','font-size':12},money(value)));
      }
      // Compute 5-period EMA across visible candles
      let ema=null,emaPath='';
      const k=2/(5+1);
      bars.forEach((b,i)=>{
        ema=ema==null?b.close:(b.close*k+ema*(1-k));
        const x=6+i*slot+slot/2,col=b.color==='green'?'#78c5a2':b.color==='red'?'#dd9a8d':'#a9b5b0';
        emaPath+=(i===0?'M':'L')+x.toFixed(1)+','+y(ema).toFixed(1)+' ';
        const range=b.high-b.low;
        const upperWick=range>0?(b.high-Math.max(b.open,b.close))/range:0;
        const lowerWick=range>0?(Math.min(b.open,b.close)-b.low)/range:0;
        const g=make('g',{tabindex:0,role:'button','data-candle-start':b.startAt,'aria-label':new Date(b.startAt).toLocaleTimeString()+
          ' open '+money(b.open)+' high '+money(b.high)+' low '+money(b.low)+' close '+money(b.close)});
        g.append(make('line',{x1:x,x2:x,y1:y(b.high),y2:y(b.low),stroke:col,'stroke-width':1.5}));
        g.append(make('rect',{x:x-Math.max(.75,slot*.28),y:Math.min(y(b.open),y(b.close)),
          width:Math.max(1.5,slot*.56),height:Math.max(2,Math.abs(y(b.open)-y(b.close))),
          fill:b.complete?col:'none',stroke:col,'stroke-dasharray':b.complete?'none':'3 2'}));
        if(range>=2&&upperWick>=0.55)g.append(make('circle',{cx:x,cy:Math.max(6,y(b.high)-4),r:2.5,fill:'#f59e0b'}));
        if(range>=2&&lowerWick>=0.55)g.append(make('circle',{cx:x,cy:Math.min(182,y(b.low)+4),r:2.5,fill:'#38bdf8'}));
        const inspect=()=>{$('candleChartReadout').textContent=new Date(b.startAt).toLocaleTimeString()+
          ' · Open $'+money(b.open)+' · High $'+money(b.high)+' · Low $'+money(b.low)+
          ' · Close $'+money(b.close)+(b.complete?' · continuously observed':' · partial/gapped observations');};
        g.addEventListener('click',inspect);g.addEventListener('focus',inspect);
        g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect();}});
        svg.append(g);
      });
      // Draw Bollinger Upper & Lower Envelopes
      let uPath='',lPath='';
      visBbU.forEach((u,i)=>{
        if(!Number.isFinite(u))return;
        const x=6+i*slot+slot/2;
        uPath+=(uPath===''?'M':'L')+x.toFixed(1)+','+y(u).toFixed(1)+' ';
        lPath+=(lPath===''?'M':'L')+x.toFixed(1)+','+y(visBbL[i]).toFixed(1)+' ';
      });
      if(uPath){
        svg.append(make('path',{d:uPath,fill:'none',stroke:'rgba(148,163,184,0.35)','stroke-width':1,'stroke-dasharray':'3 3'}));
        svg.append(make('path',{d:lPath,fill:'none',stroke:'rgba(148,163,184,0.35)','stroke-width':1,'stroke-dasharray':'3 3'}));
      }
      if(emaPath){
        svg.append(make('path',{d:emaPath,fill:'none',stroke:'#38bdf8','stroke-width':1.6,opacity:.85}));
      }
      // Live Pattern Detection Badge (Breakout, EMA Pullback, Squeeze, RSI Exhaustion)
      const lastBar=bars.at(-1),prevBar=bars.at(-2);
      const lastU=visBbU.at(-1),lastL=visBbL.at(-1);
      if(lastBar){
        const bbWidth=Number.isFinite(lastU)&&Number.isFinite(lastL)?lastU-lastL:null;
        let pat='SCANNING',pCol='#94a3b8';
        if(Number.isFinite(rsi7)&&rsi7>=80){pat='⚠ OVERBOUGHT (RSI '+rsi7+')';pCol='#f87171';}
        else if(Number.isFinite(rsi7)&&rsi7<=20){pat='⚠ OVERSOLD (RSI '+rsi7+')';pCol='#f87171';}
        else if(Number.isFinite(lastU)&&lastBar.close>lastU){pat='⚡ BB BREAKOUT UP'+(rsi7?' · RSI '+rsi7:'');pCol='#4ade80';}
        else if(Number.isFinite(lastL)&&lastBar.close<lastL){pat='⚡ BB BREAKOUT DOWN'+(rsi7?' · RSI '+rsi7:'');pCol='#f87171';}
        else if(Number.isFinite(bbWidth)&&bbWidth<22){pat='⏳ BB SQUEEZE ($'+Math.round(bbWidth)+')';pCol='#fbbf24';}
        else if(prevBar&&Number.isFinite(ema)&&lastBar.close>ema&&prevBar.low<=ema){pat='🔄 EMA PULLBACK BOUNCE UP';pCol='#38bdf8';}
        else if(prevBar&&Number.isFinite(ema)&&lastBar.close<ema&&prevBar.high>=ema){pat='🔄 EMA PULLBACK REJECT DOWN';pCol='#fb923c';}
        else if(rsi7!==null){pat='TREND NEUTRAL · RSI '+rsi7;pCol='#cbd5e1';}
        const badgeY=Number.isFinite(line?.btcLevel)?24:4;
        svg.append(make('rect',{x:8,y:badgeY,width:Math.min(inner-8,215),height:18,rx:5,fill:'rgba(15,23,20,0.86)',stroke:'rgba(148,163,184,0.3)'}));
        svg.append(make('text',{x:14,y:badgeY+13,fill:pCol,'font-size':10.5,'font-weight':'700'},pat));
      }
      if(nearStrike){
        const sy=y(strike);
        svg.append(make('line',{x1:6,x2:inner+6,y1:sy,y2:sy,stroke:'#f59e0b','stroke-width':1.4,'stroke-dasharray':'5 4'}));
        svg.append(make('text',{x:inner+4,y:Math.max(13,sy-4),'text-anchor':'end',fill:'#fbbf24','font-size':11,'font-weight':'700'},'TARGET $'+money(strike)));
      }
      if(Number.isFinite(line?.btcLevel)){
        const x=t=>Math.max(6,Math.min(inner+6,6+((t-bars[0].startAt)/60000+.5)*slot));
        let path='',previous=null;
        for(const p of points){
          const xx=x(p.t),yy=y(p.line+state.market.strike),continuous=previous&&p.t-previous.t<=3500;
          path+=continuous?'H'+xx+' V'+yy+' ':'M'+xx+','+yy+' ';previous=p;
        }
        svg.append(make('path',{d:path,fill:'none',class:'chart-line-trail','stroke-width':2}));
        const end=Math.min(inner+6,x(state.serverTime));
        const last=points.at(-1),start=last?Math.min(end,x(last.t)):Math.max(6,Math.min(end,x(line.startedAt)));
        svg.append(make('line',{x1:start,x2:end,y1:y(line.btcLevel),y2:y(line.btcLevel),
          class:'chart-line-trail','stroke-width':2,'stroke-dasharray':'6 4',
          'data-testid':'candle-trailing-line','data-btc-level':line.btcLevel,'data-now-level':line.level}));
        svg.append(make('circle',{cx:end,cy:y(line.btcLevel),r:3,class:'chart-line-trail'}));
        // Fixed top-left legend cannot collide with either candle or axis labels.
        svg.append(make('rect',{x:7,y:1,width:Math.min(inner,210),height:20,fill:'var(--panel,#18201c)'}));
        svg.append(make('text',{x:12,y:15,class:'chart-line-trail-label','font-size':12},
          line.side+' LINE $'+money(line.btcLevel)));
      }
      svg.append(make('text',{x:10,y:210,fill:'var(--muted,#a4b4ac)','font-size':12},
        new Date(bars[0].startAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})));
      svg.append(make('text',{x:inner-65,y:210,fill:'var(--muted,#a4b4ac)','font-size':12},
        new Date(bars.at(-1).startAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})));
      plot.replaceChildren(svg);
      if(focusedStart)plot.querySelector('[data-candle-start="'+focusedStart+'"]')?.focus({preventScroll:true});
    }
    function render(state,disconnected,pending){
      if(!state)return;latest={state,disconnected,pending};
      const saved=engine.validate(state.settings.candleReversal);
      if(!ready||!dirty())fill(saved);
      const supported=state.features?.candleReversal===true;
      const unsafe=disconnected||pending||state.running||state.armedLive||!!state.openTrade||
        !!state.position||state.awaitingSettle>0||state.paper?.pending>0||
        ['BUYING','SELLING','MANUAL'].includes(state.phase);
      const changed=JSON.stringify(expected)!==JSON.stringify(saved);
      $('candleExitCompatibility').hidden=supported;
      $('applyCandleExit').disabled=!supported||unsafe||changed;
      $('reloadCandleExit').disabled=disconnected||pending;
      for(const p of ['up','down']){
        $('candle_'+p+'Fields').disabled=!supported||unsafe;
        const enabled=saved[p+'Enabled'],draft=$('candle_'+p+'Enabled').checked!==enabled||dirty();
        $('candle_'+p+'Summary').textContent=p.toUpperCase()+' candle exit · '+(enabled?'ON':'OFF')+(draft?' · draft':'');
        $('candle_'+p+'Seconds').disabled=!supported||unsafe||$('candle_'+p+'Mode').value==='closed';
      }
      const decision=state.guard?.candleReversal;
      $('candleExitStatus').textContent='Applied: UP '+(saved.upEnabled?'ON':'OFF')+' · DOWN '+
        (saved.downEnabled?'ON':'OFF')+'. '+(changed?'Settings changed elsewhere; reload before applying. ':
        dirty()?'Unsaved draft. ':'')+(!state.running?'Stopped: automatic candle exits inactive. ':decision?decision.reason:'No owned position. ')+
        (unsafe?' Editing requires stopped, disarmed and flat.':'');
      chart(state,disconnected);
    }
    host.addEventListener('input',()=>{if(latest)render(latest.state,latest.disconnected,latest.pending);});
    $('candleChartRange').addEventListener('change',()=>{if(latest)chart(latest.state,latest.disconnected);});
    root.addEventListener('resize',()=>{if(latest)chart(latest.state,latest.disconnected);});
    $('applyCandleExit').onclick=async()=>{
      try{
        if(!latest||latest.state.features?.candleReversal!==true)throw Error('Approved backend54 activation required.');
        await apply({candleReversal:read(),expectedCandleReversal:expected});
        fill(latest.state.settings.candleReversal);render(latest.state,latest.disconnected,latest.pending);
        feedback('Candle exit settings applied. No bot started or armed.');
      }catch(e){feedback(e.message,true);}
    };
    $('reloadCandleExit').onclick=()=>{
      if(latest){fill(latest.state.settings.candleReversal);render(latest.state,latest.disconnected,latest.pending);
        feedback('Reloaded applied candle settings. No trading changed.');}
    };
    fill();ready=false;
    return {read,fill,render,dirty};
  }
  root.CandleReversalUI={create};
})(globalThis);
