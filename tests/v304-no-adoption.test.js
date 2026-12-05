const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
test('every position adoption path is closed to the Live trial',()=>{
  const lines=src.split('\n');
  const idx=lines.map((l,i)=>/b\.open\s*=\s*\{\s*ticker:\s*b\.market\.ticker,\s*side:\s*(adoptSide|_adSide)/.test(l)?i:-1).filter(i=>i>=0);
  assert.ok(idx.length>=2);
  for(const i of idx){
    const ctx=lines.slice(Math.max(0,i-8),i).join('\n');
    assert.match(ctx,/!LiveTrial\.active\(b\)/,`adoption near line ${i+1} is not gated`);
  }
});
