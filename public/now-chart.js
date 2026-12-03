(function(root){
  'use strict';
  const NS='http://www.w3.org/2000/svg';
  const money=n=>Number.isFinite(n)?`${n>=0?'+':'−'}$${Math.abs(n).toFixed(2)}`:'—';
  function el(name,attrs={},text){
    const n=document.createElementNS(NS,name);
    for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));
    if(text!=null)n.textContent=text;return n;
  }
  function draw(container,readout,points,own,minutes,now,trailing,staircase,entryProtection,salePoints=[],rebuy={},buyPoints=[],view=null,lineTrail=null,livePnl=null,whaleAlert=null,entryLevels=null,fairValue=null,feedMeta=null){
    const bounded=view&&Number.isFinite(view.start)&&Number.isFinite(view.end)&&
      view.end>view.start&&view.end<=now;
    const windowStart=bounded?view.start:now-minutes*60000,windowEnd=bounded?view.end:now;
    const overlays=!(bounded&&!view.live);
    if(own&&Number.isFinite(own.startedAt)&&own.startedAt>windowEnd)own=null;
    if(bounded&&!view.live){trailing=null;staircase=null;entryProtection=null;lineTrail=null;rebuy={};}
    // Crowd Momentum exits on contract profit, not on Now dollars. The staircase barrier and the $ BAR
    // ball barrier do not apply to it, so hide them and show its real exit status instead.
    const cmExit=window.__lastSgState?.smoothMatrix;
    const cmMode=!!own&&typeof cmExit?.profile==='string'&&cmExit.profile.startsWith('Crowd Momentum')&&Array.isArray(cmExit.exitChecks)&&cmExit.exitChecks.length>0;
    if(cmMode){staircase=null;points=(points||[]).map(p=>({...p,stair:undefined,ballBarrier:undefined}));}
    const data=(points||[]).filter(p=>p.t>=windowStart&&p.t<=windowEnd);
    const sales=salePoints.filter(s=>Number.isFinite(s.now)&&s.at>=windowStart&&s.at<=windowEnd);
    // The latest completed sale is the reference, not the last visible marker.
    // A missing fresh Now on that sale must not expose an older false anchor.
    const lastCompleted=salePoints.filter(s=>s.completed&&s.at<=windowEnd).at(-1);
    const sold=Number.isFinite(lastCompleted?.now)?lastCompleted:null;
    const buysByPoint=new Map();
    for(const b of buyPoints)if(Number.isFinite(b.now)&&Number.isFinite(b.at)&&
      b.at>=windowStart&&b.at<=windowEnd)buysByPoint.set(`${b.at}:${b.side}`,b);
    if(Number.isFinite(own?.entryNow)&&Number.isFinite(own.startedAt)){
      const key=`${own.startedAt}:${own.side}`;
      buysByPoint.set(key,{...buysByPoint.get(key),id:own.tradeId||buysByPoint.get(key)?.id||key,
        at:own.startedAt,now:own.entryNow,side:own.side,price:own.avg,active:true});
    }
    const buys=[...buysByPoint.values()].sort((a,b)=>a.at-b.at);
    const referenceBuy=own?(Number.isFinite(own.entryNow)?{now:own.entryNow}:null):
      Number.isFinite(lastCompleted?.buy?.now)?lastCompleted.buy:null;
    const levels=Object.entries(rebuy).filter(([,r])=>r.enabled&&Number.isFinite(r.level));
    const activeSale=document.activeElement?.getAttribute('data-sale-at');
    const activeBuy=document.activeElement?.getAttribute('data-buy-id');
    const w=Math.max(300,container.clientWidth||900),h=260,L=70,R=w-14,T=16,B=224;
    const svg=el('svg',{viewBox:`0 0 ${w} ${h}`,role:'img',tabindex:0,
      ...(bounded?{'data-window-start':windowStart,'data-window-end':windowEnd}:{}),
      'aria-label':`Now versus target over ${minutes} minutes${bounded&&!view.live?', historical review':''}. Arrow keys inspect observed readings. BUY triangles and SOLD diamonds are selectable.`});
    svg.append(el('title',{},'Observed Now with recorded BUY and SOLD markers, optional rebuy levels and position exit levels'));
    const focused=document.activeElement===container.firstElementChild;
    container.replaceChildren(svg);
    svg.onwheel=(e)=>{e.preventDefault();const rect=svg.getBoundingClientRect();const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left-L)/Math.max(1,R-L)));const span=(end-start)*(e.deltaY>0?1.25:0.8);const minSpan=15000,maxSpan=Math.max(60000,(data.at(-1)?.t||now)-(data[0]?.t||now-minutes*60000));const clamped=Math.max(minSpan,Math.min(maxSpan,span));const anchor=start+(end-start)*ratio;let ns=anchor-clamped*ratio,ne=ns+clamped;if(ne>now){ne=now;ns=Math.max(data[0]?.t||now-minutes*60000,ne-clamped);}window.dispatchEvent(new CustomEvent('sg-chart-view',{detail:{start:ns,end:ne,live:ne>=now-1500}}));};
    if(focused)svg.focus({preventScroll:true});
    const numbers=data.flatMap(p=>[p.now,...(overlays&&own&&p.position===own.startedAt?[p.best,p.exit,p.stair,p.entryStop,p.line,p.ballBarrier]:[])]).filter(Number.isFinite);
    numbers.push(...sales.map(s=>s.now),...levels.map(([,r])=>r.level));
    numbers.push(...buys.map(b=>b.now));
    if(referenceBuy)numbers.push(referenceBuy.now);
    if(sold)numbers.push(sold.now);
    if(Number.isFinite(own?.entryNow))numbers.push(own.entryNow);
    if(own&&trailing)numbers.push(...[trailing.best,trailing.level].filter(Number.isFinite));
    if(own&&staircase)numbers.push(...[staircase.level].filter(Number.isFinite));
    if(own&&entryProtection)numbers.push(...[entryProtection.level].filter(Number.isFinite));
    if(own&&lineTrail)numbers.push(...[lineTrail.level].filter(Number.isFinite));
    if(!data.some(p=>Number.isFinite(p.now))&&!sales.length&&!sold&&!buys.length&&!referenceBuy){
      svg.append(el('text',{x:w/2,y:125,'text-anchor':'middle',class:'chart-label'},'Waiting for fresh observed prices'));
      readout.textContent='No chart data yet. Samples begin when prices are ready.';return;
    }
    const min=Math.min(0,...numbers),max=Math.max(0,...numbers),pad=Math.max(5,(max-min)*.12);
    const lo=min-pad,hi=max+pad;
    const start=bounded?windowStart:Math.max(windowStart,Math.min(data[0]?.t??now,...sales.map(s=>s.at),...buys.filter(b=>!b.active).map(b=>b.at))-1000);
    const end=bounded?windowEnd:Math.max(start+1000,now);
    const x=t=>L+(t-start)/(end-start)*(R-L),y=v=>B-(v-lo)/(hi-lo)*(B-T);
    for(let i=0;i<=4;i++){
      const v=lo+(hi-lo)*i/4,yy=y(v);
      svg.append(el('line',{x1:L,x2:R,y1:yy,y2:yy,class:'chart-grid'}));
      svg.append(el('text',{x:L-8,y:yy+4,'text-anchor':'end',class:'chart-label'},
        `${v>=0?'+':'−'}${Math.abs(v).toFixed(0)}`));
    }
    svg.append(el('line',{x1:L,x2:R,y1:y(0),y2:y(0),class:'chart-zero'}));
    for(const [t,anchor]of [[start,'start'],[(start+end)/2,'middle'],[end,'end']])
      svg.append(el('text',{x:x(t),y:247,'text-anchor':anchor,class:'chart-label'},
        new Date(t).toLocaleTimeString([],{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'})));
    for(const [key,cls]of [['now','chart-now'],['best','chart-best'],['exit','chart-exit'],['stair','chart-stair'],['entryStop','chart-entry-stop'],['line','chart-line-trail']]){
      let path='',prev=null;
      for(const p of data){
        const v=key==='now'||overlays&&own&&p.position===own.startedAt?p[key]:null;
        if(!Number.isFinite(v)){prev=null;continue;}
        const continuous=prev&&p.t-prev.t<=3500;
        path+=continuous&&['stair','entryStop','line'].includes(key)?`H${x(p.t).toFixed(2)} V${y(v).toFixed(2)} `:
          `${continuous?'L':'M'}${x(p.t).toFixed(2)},${y(v).toFixed(2)} `;
        if(!continuous)svg.append(el('circle',{cx:x(p.t),cy:y(v),r:2,class:cls}));
        prev=p;
      }
      svg.append(el('path',{d:path,fill:'none',class:cls,'stroke-width':key==='now'?2.5:1.5,
        ...(key==='entryStop'?{'stroke-dasharray':'8 5'}:{})}));
    }
    if(referenceBuy){
      svg.append(el('line',{x1:L,x2:R,y1:y(referenceBuy.now),y2:y(referenceBuy.now),
        class:'chart-entry','stroke-dasharray':'3 5','data-testid':'buy-line','data-buy-now':referenceBuy.now}));
    }
    if(own&&trailing){
      for(const [v,cls]of [[trailing.best,'chart-best'],[trailing.level,'chart-exit']]){
        if(Number.isFinite(v))svg.append(el('line',{x1:x(Math.max(start,Number.isFinite(own.startedAt)?own.startedAt:start)),x2:R,
          y1:y(v),y2:y(v),class:cls,'stroke-width':1,opacity:.8}));
      }
    }
    if(own&&Number.isFinite(staircase?.level)){
      const last=data.filter(p=>p.position===own.startedAt&&Number.isFinite(p.stair)).at(-1);
      svg.append(el('line',{x1:x(last?.stair===staircase.level?last.t:now),x2:R,y1:y(staircase.level),y2:y(staircase.level),
        class:'chart-stair','stroke-width':1.5}));
      svg.append(el('circle',{cx:R,cy:y(staircase.level),r:2.5,class:'chart-stair'}));
    }
    if(own&&Number.isFinite(entryProtection?.level)){
      const last=data.filter(p=>p.position===own.startedAt&&Number.isFinite(p.entryStop)).at(-1);
      svg.append(el('line',{x1:x(last?.entryStop===entryProtection.level?last.t:now),x2:R,
        y1:y(entryProtection.level),y2:y(entryProtection.level),class:'chart-entry-stop',
        'stroke-width':2,'stroke-dasharray':'8 5','data-testid':'chart-entry-stop'}));
    }
    const labelYs=[];
    const levelLabel=(value,text,cls)=>{
      const yy=y(value),preferred=yy-6;
      const labelY=[preferred,yy+16,yy-24,yy+34,yy-42,yy+52,yy-60,yy+70]
        .find(v=>v>=T+12&&v<=B-3&&labelYs.every(other=>Math.abs(v-other)>=16))??T+12;
      labelYs.push(labelY);
      if(Math.abs(labelY-yy)>20)svg.append(el('line',{x1:R-8,x2:R-8,
        y1:yy,y2:labelY+3,class:cls,'stroke-width':.8}));
      svg.append(el('text',{x:R-4,y:labelY,'text-anchor':'end',class:cls+'-label'},text));
    };
    if(referenceBuy)levelLabel(referenceBuy.now,`BUY ${money(referenceBuy.now)}`,'chart-entry');
    if(own&&Number.isFinite(lineTrail?.level)){
      const last=data.filter(p=>p.position===own.startedAt&&Number.isFinite(p.line)).at(-1);
      svg.append(el('line',{x1:x(Math.max(start,last?.t??now)),x2:R,
        y1:y(lineTrail.level),y2:y(lineTrail.level),class:'chart-line-trail',
        'stroke-width':2,'stroke-dasharray':'6 4','data-testid':'trailing-line',
        'data-now-level':lineTrail.level}));
      svg.append(el('circle',{cx:R,cy:y(lineTrail.level),r:3,class:'chart-line-trail'}));
      levelLabel(lineTrail.level,`${lineTrail.side} LINE ${money(lineTrail.level)}`,'chart-line-trail');
    }
    const buyText=b=>`${new Date(b.at).toLocaleTimeString([],{hour12:false})} · BUY ${b.side==='yes'?'UP':'DOWN'} · recorded Now ${money(b.now)} at first-fill confirmation.`+
      (Number.isFinite(b.price)?` Entry average ${(b.price*100).toFixed(2)}¢.`:'')+
      ' Now is Coinbase minus target, not contract cost.'+(b.at<start?' Entry predates this window; point pinned at left edge.':'');
    for(const b of buys){
      const text=buyText(b),id=b.id||`${b.at}:${b.side}`;
      const buy=el('g',{tabindex:0,role:'button','aria-label':text,'data-testid':'buy-point','data-buy-id':id});
      buy.append(el('title',{},text));
      // When entry predates the selected range, keep its level inspectable.
      const xx=x(Math.max(start,Math.min(end,b.at))),yy=y(b.now);
      buy.append(el('circle',{cx:xx,cy:yy,r:14,fill:'transparent'}));
      const bCol = b.side === 'yes' ? '#4ade80' : '#f87171';
      const bLbl = `BUY ${b.side === 'yes' ? 'UP' : 'DOWN'}${Number.isFinite(b.price) ? ' ' + Math.round(b.price * 100) + '¢' : ''}`;
      svg.append(el('line',{x1:xx,x2:R,y1:yy,y2:yy,stroke:bCol,'stroke-width':1.2,'stroke-dasharray':'3 3',opacity:.8}));
      buy.append(el('path',{d:`M${xx},${yy-8} L${xx+8},${yy+6} L${xx-8},${yy+6} Z`,fill:bCol,stroke:'#0f172a','stroke-width':1.2}));
      const lx = Math.min(R - 86, xx + 10);
      const ly = Math.max(T + 38, yy - 12);
      buy.append(el('rect',{x:lx,y:ly-11,width:82,height:16,rx:4,fill:'rgba(15,23,20,0.9)',stroke:bCol,'stroke-width':1}));
      buy.append(el('text',{x:lx+5,y:ly,fill:bCol,'font-size':'10','font-weight':'800','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},bLbl));
      const inspectBuy=()=>{delete container.dataset.inspectSale;delete container.dataset.inspectTime;
        container.dataset.inspectBuy=id;readout.textContent=text;};
      buy.addEventListener('click',inspectBuy);buy.addEventListener('focus',inspectBuy);
      buy.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();inspectBuy();}});
      svg.append(buy);
      if(activeBuy===String(id))buy.focus({preventScroll:true});
    }
    if(!buys.length)delete container.dataset.inspectBuy;
    if(own&&Number.isFinite(staircase?.level))
      levelLabel(staircase.level,`BARRIER ${money(staircase.level)}`,'chart-stair');
    if(sold){
      svg.append(el('line',{x1:L,x2:R,y1:y(sold.now),y2:y(sold.now),class:'chart-sold',
        'stroke-width':1.8,'data-testid':'sold-line','data-sold-now':sold.now,'data-sale-at':sold.at}));
      levelLabel(sold.now,`SOLD ${money(sold.now)}`,'chart-sold');
    }
    for(const [side,r]of levels){
      svg.append(el('line',{x1:L,x2:R,y1:y(r.level),y2:y(r.level),class:'chart-rebuy','stroke-dasharray':side==='UP'?'8 4':'2 4',
        'data-testid':'rebuy-level-'+side}));
      levelLabel(r.level,`${side} rebuy ${r.direction==='above'?'≥':'≤'} ${money(r.level)}`,'chart-rebuy');
    }
    const saleText=s=>`${new Date(s.at).toLocaleTimeString([],{hour12:false})} · ${s.completed?'SOLD':'PARTIAL SELL'} ${s.side==='yes'?'UP':'DOWN'} ${s.count} · observed Now ${money(s.now)} · contract fill ${(s.price*100).toFixed(2)}¢. Recorded at confirmation, not exchange-time BTC.`;
    for(const s of sales){
      const exactX=x(s.at),exactY=y(s.now);
      const overlaps=buys.some(b=>Math.abs(x(Math.max(start,b.at))-exactX)<18&&Math.abs(y(b.now)-exactY)<18);
      const xx=overlaps?Math.max(L+7,Math.min(R-7,exactX+15)):exactX;
      const yy=overlaps?Math.max(T+7,Math.min(B-7,exactY-18)):exactY;
      if(overlaps){
        svg.append(el('line',{x1:exactX,x2:xx,y1:exactY,y2:yy,class:'chart-sold','stroke-width':1}));
        svg.append(el('circle',{cx:exactX,cy:exactY,r:2,class:'chart-sold-marker'}));
      }
      const g=el('g',{tabindex:0,role:'button','aria-label':saleText(s)+(overlaps?' Marker offset to avoid overlap; leader ends at exact value.':''),
        'data-sale-at':s.at,'data-testid':'sold-point'});
      g.append(el('title',{},saleText(s)));
      g.append(el('circle',{cx:xx,cy:yy,r:14,fill:'transparent'}));
      const sLbl = `SELL ${Math.round(s.price * 100)}¢`;
      g.append(el('path',{d:`M${xx},${yy-7} L${xx+7},${yy} L${xx},${yy+7} L${xx-7},${yy} Z`,fill:'#fbbf24',stroke:'#0f172a','stroke-width':1.2}));
      const slx = Math.min(R - 74, xx + 10);
      const sly = Math.min(B - 8, yy + 14);
      g.append(el('rect',{x:slx,y:sly-11,width:70,height:16,rx:4,fill:'rgba(15,23,20,0.9)',stroke:'#fbbf24','stroke-width':1}));
      g.append(el('text',{x:slx+5,y:sly,fill:'#fbbf24','font-size':'10','font-weight':'800','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},sLbl));
      const inspectSale=()=>{container.dataset.inspectSale=s.at;delete container.dataset.inspectTime;delete container.dataset.inspectBuy;readout.textContent=saleText(s);};
      g.addEventListener('click',inspectSale);g.addEventListener('focus',inspectSale);
      g.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();inspectSale();}});
      svg.append(g);
      if(String(s.at)===activeSale)g.focus({preventScroll:true});
    }
    if(!data.length){
      const inspectedBuy=buys.find(b=>(b.id||`${b.at}:${b.side}`)===container.dataset.inspectBuy);
      const inspectedSale=sales.find(s=>String(s.at)===container.dataset.inspectSale);
      readout.textContent=inspectedBuy?buyText(inspectedBuy):inspectedSale?saleText(inspectedSale):
        sales.length?saleText(sales.at(-1)):
        sold?`Sold line ${money(sold.now)} · ${saleText(sold)} Waiting for new chart samples.`:
        buys.length?buyText(buys.at(-1)):'Waiting for chart samples.';
      return;
    }
    const cursor=el('line',{x1:R,x2:R,y1:T,y2:B,class:'chart-cursor',visibility:'hidden'});
    svg.append(cursor);
    const inspect=i=>{
      delete container.dataset.inspectSale;
      delete container.dataset.inspectBuy;
      const p=data[Math.max(0,Math.min(data.length-1,i))];
      container.dataset.inspectTime=p.t;
      cursor.setAttribute('x1',x(p.t));cursor.setAttribute('x2',x(p.t));cursor.setAttribute('visibility','visible');
      readout.textContent=`${new Date(p.t).toLocaleTimeString([],{hour12:false})} · Now ${money(p.now)}`+
        (own&&p.position===own.startedAt?` · Best ${money(p.best)} · Exit ${money(p.exit)} · Staircase ${money(p.stair)} · Entry stop ${money(p.entryStop)} · Trailing line ${money(p.line)}`:'');
    };
    let index=data.length-1;
    const inspectAt=e=>{
      if(e.target?.closest?.('[data-testid="buy-point"],[data-testid="sold-point"]'))return;
      const r=svg.getBoundingClientRect(),target=start+((e.clientX-r.left-L)/(R-L))*(end-start);
      index=data.reduce((best,p,i)=>Math.abs(p.t-target)<Math.abs(data[best].t-target)?i:best,0);inspect(index);
    };
    svg.addEventListener('pointermove',inspectAt);
    svg.addEventListener('pointerdown',inspectAt);
    svg.addEventListener('pointerleave',()=>{delete container.dataset.inspectTime;});
    svg.addEventListener('keydown',e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault();index=Math.max(0,Math.min(data.length-1,index+(e.key==='ArrowLeft'?-1:1)));inspect(index);
      }
    });
    readout.textContent=`Chart sample ${new Date(data.at(-1).t).toLocaleTimeString([],{hour12:false})} · Now ${money(data.at(-1)?.now)} · Point, touch or use arrow keys to inspect.`;
    if(container.dataset.inspectTime){
      const t=Number(container.dataset.inspectTime);
      index=data.reduce((best,p,i)=>Math.abs(p.t-t)<Math.abs(data[best].t-t)?i:best,0);inspect(index);
    }
    const inspected=sales.find(s=>String(s.at)===container.dataset.inspectSale);
    if(inspected)readout.textContent=saleText(inspected);
    const inspectedBuy=buys.find(b=>(b.id||`${b.at}:${b.side}`)===container.dataset.inspectBuy);
    if(inspectedBuy)readout.textContent=buyText(inspectedBuy);
    if(whaleAlert&&whaleAlert.message){
      const isCrit=['PULL','FLIP'].includes(whaleAlert.type);
      const maxChars=Math.max(28,Math.floor((R-L-24)/6.5));
      const rawTxt='⚠ '+whaleAlert.message;
      const txt=rawTxt.length>maxChars?rawTxt.slice(0,maxChars-1)+'…':rawTxt;
      const bannerY=livePnl&&Number.isFinite(livePnl.net)?T+36:T+6;
      svg.append(el('rect',{x:L+8,y:bannerY,width:R-L-16,height:24,rx:6,
        fill:isCrit?'rgba(220, 38, 38, 0.28)':'rgba(245, 158, 11, 0.24)',
        stroke:isCrit?'#ef4444':'#f59e0b','stroke-width':1.4}));
      svg.append(el('text',{x:L+16,y:bannerY+16,fill:isCrit?'#fca5a5':'#fcd34d',
        'font-size':'11.5','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},txt));
    }
    // Draw UP/DOWN Entry Trigger Lines when flat
    if(!own&&entryLevels){
      const drawEntryLine=(val,col,lbl)=>{
        if(!Number.isFinite(val))return;
        const yy=y(val);
        if(yy<T||yy>B)return;
        svg.append(el('line',{x1:L,x2:R,y1:yy,y2:yy,stroke:col,'stroke-width':1.1,'stroke-dasharray':'4 4',opacity:.75}));
        svg.append(el('text',{x:R-6,y:yy-4,'text-anchor':'end',fill:col,'font-size':'10.5','font-weight':'700'},lbl));
      };
      drawEntryLine(entryLevels.up,'#4ade80','BUY UP ≥ +$'+entryLevels.up);
      drawEntryLine(entryLevels.down,'#f87171','BUY DOWN ≤ -$'+Math.abs(entryLevels.down));
    }
    // Compute & display 10-second Now Velocity Badge
    const freshPts=points.filter(p=>Number.isFinite(p.now));
    const latestPt=freshPts.at(-1);
    const refPt=latestPt?[...freshPts].reverse().find(p=>latestPt.t-p.t>=8000&&latestPt.t-p.t<=15000):null;
    if(latestPt&&refPt){
      const vel=latestPt.now-refPt.now;
      const vTxt=(vel>=0?'▲ +$':'▼ -$')+Math.abs(vel).toFixed(1)+'/10s';
      const vCol=Math.abs(vel)>=12?(vel>0?'#4ade80':'#f87171'):'#94a3b8';
      const vx=livePnl&&Number.isFinite(livePnl.net)?L+195:L+8;
      svg.append(el('rect',{x:vx,y:T+6,width:118,height:24,rx:6,fill:'rgba(15,23,20,0.86)',stroke:'rgba(148,163,184,0.3)'}));
      svg.append(el('text',{x:vx+10,y:T+22,fill:vCol,'font-size':'11','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},vTxt));
    }
    if(!own&&fairValue&&Number.isFinite(fairValue.upFair)){
      const bestSide=(fairValue.upEdge??-99)>=(fairValue.downEdge??-99)?'UP':'DOWN';
      const fair=bestSide==='UP'?fairValue.upFair:fairValue.downFair;
      const edge=bestSide==='UP'?fairValue.upEdge:fairValue.downEdge;
      if(Number.isFinite(edge)){
        const flowTag=fairValue.twapLockedSide?` · 🔒TWAP ${fairValue.twapLockedSide}`:(fairValue.panicFadeSide?` · 🎯FADE ${fairValue.panicFadeSide}`:(fairValue.highGamma?' · ⚡GAMMA':(Number.isFinite(fairValue.obi)?` · OBI ${fairValue.obi>=0?'+':''}${Math.round(fairValue.obi*100)}%`:'')));
        const fTxt=`FAIR ${bestSide} ${fair.toFixed(0)}¢ (${edge>=0?'+':''}${edge.toFixed(1)}¢)${flowTag}`;
        const fCol=edge>=2?'#4ade80':edge>=0?'#fbbf24':'#94a3b8';
        svg.append(el('rect',{x:L+8,y:T+6,width:214,height:24,rx:6,fill:'rgba(15,23,20,0.86)',stroke:'rgba(148,163,184,0.3)'}));
        svg.append(el('text',{x:L+16,y:T+22,fill:fCol,'font-size':'11','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},fTxt));
      }
    }
    if(!own&&feedMeta&&Number.isFinite(feedMeta.nowDiff)&&Number.isFinite(feedMeta.targetDiff)){
      const gap=Math.abs(feedMeta.nowDiff-feedMeta.targetDiff);
      const sameSide=(feedMeta.nowDiff>=0)===(feedMeta.targetDiff>=0);
      const kDiff=feedMeta.kalshiDiff;
      const leadLag=sameSide&&gap<=18&&Math.abs(feedMeta.targetDiff)>=15&&Number.isFinite(kDiff)&&Math.abs(feedMeta.targetDiff)-Math.abs(kDiff)>=6;
      let cTxt='✓ VENUES ALIGNED ($'+gap.toFixed(0)+' gap)',cCol='#4ade80';
      if(gap>18||!sameSide){cTxt='⚠ VENUE DIVERGENCE ($'+gap.toFixed(0)+')';cCol='#f87171';}
      else if(leadLag){cTxt='⚡ LEAD-LAG INDEX EDGE';cCol='#38bdf8';}
      const cx=L+320;
      if(R-cx>=155){
        svg.append(el('rect',{x:cx,y:T+6,width:162,height:24,rx:6,fill:'rgba(15,23,20,0.86)',stroke:'rgba(148,163,184,0.3)'}));
        svg.append(el('text',{x:cx+8,y:T+22,fill:cCol,'font-size':'10.5','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},cTxt));
      }
    }
    const bPts=data.filter(p=>own&&p.position===own.startedAt&&Number.isFinite(p.ballBarrier)&&p.t>=start&&p.t<=end);
    if(bPts.length){
      const dPath=bPts.map((p,i)=>`${i===0?'M':'L'}${x(p.t).toFixed(1)} ${y(p.ballBarrier).toFixed(1)}`).join(' ');
      const lastB=bPts.at(-1);
      svg.append(el('path',{d:dPath,fill:'none',stroke:'#f59e0b','stroke-width':2,'stroke-dasharray':'5 4',opacity:'0.95'}));
      svg.append(el('line',{x1:x(lastB.t),x2:R,y1:y(lastB.ballBarrier),y2:y(lastB.ballBarrier),stroke:'#f59e0b','stroke-width':1.5,'stroke-dasharray':'3 3',opacity:'0.8'}));
      svg.append(el('circle',{cx:R,cy:y(lastB.ballBarrier),r:3.5,fill:'#f59e0b'}));
      const dVal=Number.isFinite(Number(window.__lastSgState?.settings?.ballBarrierDollars))?Number(window.__lastSgState.settings.ballBarrierDollars):14;
      svg.append(el('text',{x:Math.max(L+8,R-98),y:Math.max(T+14,y(lastB.ballBarrier)-6),fill:'#fbbf24','font-size':'10','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},`$${dVal} BAR ${money(lastB.ballBarrier)}`));
    }
    if(cmMode){
      const ec=cmExit.exitChecks,bar=ec[1]?.pass,be=ec[2]?.pass;
      const tag=v=>(/^OFF/.test(String(v||''))?'OFF':'on'),sr=String(ec[4]?.val||''),l1=`CM net / peak ${ec[0]?.val||'--'}`,l2=`${bar?'Barrier '+(ec[1]?.val||'ARMED'):'Barrier +$1.50 waiting'} · BE ${tag(ec[2]?.val)} · Stop ${tag(ec[3]?.val)} · Spot-rev ${ec[4]?tag(sr):'--'}`;
      svg.append(el('rect',{x:L+8,y:T+34,width:Math.min(R-L-16,380),height:34,rx:6,fill:'rgba(15,23,20,0.86)',stroke:'#f59e0b','stroke-width':1}));
      svg.append(el('text',{x:L+16,y:T+48,fill:'#fbbf24','font-size':'10.5','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace','data-testid':'cm-exit-status'},l1));
      svg.append(el('text',{x:L+16,y:T+62,fill:'#e2e8f0','font-size':'10','font-weight':'600','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},l2));
    }
    const liveTip=data.filter(p=>Number.isFinite(p.now)&&p.t>=start&&p.t<=end).at(-1);
    if(liveTip){
      const tx=x(liveTip.t),ty=y(liveTip.now);
      svg.append(el('circle',{cx:tx,cy:ty,r:15,fill:'rgba(56, 189, 248, 0.22)'}));
      svg.append(el('circle',{cx:tx,cy:ty,r:9,fill:'rgba(56, 189, 248, 0.42)'}));
      svg.append(el('circle',{cx:tx,cy:ty,r:4.5,fill:'#ffffff',stroke:'#38bdf8','stroke-width':2}));
    }
    if(livePnl&&Number.isFinite(livePnl.net)){
      const up=livePnl.net>=0;
      const pctStr=Number.isFinite(livePnl.pct)?` (${livePnl.pct>=0?'+':''}${livePnl.pct.toFixed(1)}%)`:'';
      const label=`${livePnl.mode==='live'?'LIVE':'PAPER'} NET P&L: ${money(livePnl.net)}${pctStr}`;
      const bw=Math.max(195,label.length*7.4+20);
      svg.append(el('rect',{x:L+8,y:T+6,width:bw,height:24,rx:6,
        fill:up?'rgba(16, 185, 129, 0.18)':'rgba(239, 68, 68, 0.18)',
        stroke:up?'#10b981':'#ef4444','stroke-width':1.2}));
      svg.append(el('text',{x:L+18,y:T+22,fill:up?'#34d399':'#f87171',
        'font-size':'12','font-weight':'700','font-family':'ui-monospace, SFMono-Regular, Menlo, monospace'},label));
    }
  }
  root.NowChart={draw};
})(globalThis);
