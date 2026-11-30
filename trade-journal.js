'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const HISTORY = '/var/lib/spread-guard/trade-journal.jsonl';
function createJournal({env=process.env, execArgv=process.execArgv, io=fs,
  tmpdir=os.tmpdir, report=message=>console.error(message)}={}) {
  const isolated = env.NODE_ENV==='test' || env.NODE_TEST_CONTEXT!==undefined || execArgv.includes('--test');
  let file = isolated ? null : HISTORY;
  let attempted = false;
  return line=>{
    if(isolated && !attempted){
      attempted=true;
      const dir=io.mkdtempSync(path.join(tmpdir(),'spread-guard-test-'));
      file=path.join(dir,'trade-journal.test.jsonl');
      report(`[test journal] ${file}`);
    }
    if(file===null)return;
    if(isolated)io.appendFileSync(file,line,{mode:0o600});
    else io.appendFileSync(file,line);
  };
}
module.exports={createJournal};
