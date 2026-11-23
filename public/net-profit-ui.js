(function(root){
  'use strict';
  root.NetProfitUI={create(save){
    const E=root.NetProfit,$=id=>document.getElementById(id),field=k=>$('np-'+k);
    const fields=$('netProfitFields'),feedback=$('netProfitFeedback');
    fields.innerHTML=`<label class="rule-toggle" style="margin-bottom:10px;"><input id="np-lateSessionHalf" type="checkbox" disabled>Late-session profit lock (halve %/$ target in final 3 mins)</label>`+E.SIDES.map(p=>`<fieldset><legend>${p.toUpperCase()}</legend>
      <label class="rule-toggle"><input id="np-${p}Enabled" type="checkbox" disabled>Enable ${p.toUpperCase()} net profit exit</label>
      <div class="field-row"><label for="np-${p}Percent">${p.toUpperCase()} net profit target (%)</label>
      <input id="np-${p}Percent" type="number" min="${E.MIN}" max="${E.MAX}" step="0.01" inputmode="decimal" disabled></div>
      <div class="field-row"><label for="np-${p}Dollars">${p.toUpperCase()} min amount won after fees ($ · 0 = % only)</label>
      <input id="np-${p}Dollars" type="number" min="0" max="100000" step="0.01" inputmode="decimal" disabled></div>
    </fieldset>`).join('');
    let state,baseline,scope,mode,pending=false,offline=false,conflict=false;
    const draft=()=>Object.fromEntries(E.KEYS.map(k=>[k,(k.endsWith('Enabled')||k==='lateSessionHalf')?field(k).checked:
      field(k).value===''?(k.endsWith('Dollars')?0:NaN):Number(field(k).value)]));
    const dirty=()=>!!baseline&&Object.entries(draft()).some(([k,v])=>v!==baseline[k]);
    const saved=()=>E.settings(state?.settings?.netProfit)[mode]||E.DEFAULTS;
    const supported=()=>state?.netProfitExecution?.[mode]===true&&E.MODES.includes(mode);
    function fill(config){
      baseline=config;conflict=false;
      for(const k of E.KEYS)if((k.endsWith('Enabled')||k==='lateSessionHalf'))field(k).checked=config[k];else field(k).value=config[k];
    }
    function update(){
      const on=supported(),locked=!on||pending||offline||state?.running||state?.armedLive;
      const cfg=saved(),modeLabel=mode==='live'?'LIVE':'PAPER';
      $('netProfitBadge').textContent=!on?(mode==='demo'?'DEMO UNAVAILABLE':'UNAVAILABLE'):
        `${modeLabel} · UP ${cfg.upEnabled?cfg.upPercent+'%'+(cfg.upDollars>0?' / +$'+cfg.upDollars.toFixed(2):''):'OFF'} / DOWN ${cfg.downEnabled?cfg.downPercent+'%'+(cfg.downDollars>0?' / +$'+cfg.downDollars.toFixed(2):''):'OFF'}`;
      $('netProfitAvailability').textContent=!on?(mode==='demo'?'Available in Paper and as saved settings in Live only.':
        'The connected backend does not provide this exit.'):
        mode==='live'?'Live execution enabled: submits IOC limit orders at or above your net profit target after modeled taker fees.':
          'Paper only: sells are simulated. This exit deducts modeled taker fees; existing Paper buys remain fee-free.';
      for(const k of E.KEYS)field(k).disabled=locked;
      $('netProfitSaveState').textContent=offline?'Offline. Saved settings cannot be updated.':
        conflict?'Saved settings changed elsewhere. Reload before applying.':
        state?.running||state?.armedLive?'Stop and disarm to edit these settings.':
        dirty()?'Unsaved draft. Apply to save for this coin and mode.':
        on?'Saved for this coin and mode. Apply never starts or arms trading.':'';
      $('applyNetProfit').disabled=locked||conflict||!dirty();
      $('reloadNetProfit').disabled=!on||pending||offline;
    }
    $('applyNetProfit').onclick=async()=>{
      if($('applyNetProfit').disabled)return;
      const applyScope=scope;
      try{
        await save({netProfitMode:mode,netProfit:E.validateMode(draft()),expectedNetProfit:baseline});
        if(scope===applyScope){
          fill(saved());update();
          feedback.textContent=mode==='live'?'Live Net Profit settings saved. No bot started or order sent.':
            'Paper settings saved. No bot started or order sent.';
        }
      }catch(e){if(scope===applyScope)feedback.textContent=e.message;}
    };
    $('reloadNetProfit').onclick=()=>{fill(saved());update();feedback.textContent='Saved settings reloaded. Draft discarded.';};
    fields.addEventListener('input',update);
    return {dirty,reload(){if(state){fill(saved());update();feedback.textContent='';}},
      render(s,flags={}){
        state=s;mode=s.settings.mode;pending=!!flags.pending;offline=!!flags.disconnected;
        const nextScope=JSON.stringify([flags.epoch,s.settings.asset,mode]);
        const cfg=saved();
        if(scope!==nextScope){scope=nextScope;fill(cfg);feedback.textContent='';}
        else if(JSON.stringify(cfg)!==JSON.stringify(baseline)){
          if(dirty())conflict=true;else fill(cfg);
        }
        update();
      }};
  }};
})(globalThis);
