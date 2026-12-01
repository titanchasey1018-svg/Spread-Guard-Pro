'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
test('quote refresh keeps the tally counting while the bot runs, only when the toggle is on', () => {
  const i = src.indexOf('async function refreshQuote');
  const body = src.slice(i, src.indexOf('async function refreshPosition'));
  assert.match(body, /if \(b\.running && b\.showContractCounter && process\.env\.NODE_ENV !== 'test'\) void contractCounter\.kick\(envOf\(b\), b\.market\);/);
});
test('entry log tells apart a switched-off counter from a tally that is not ready', () => {
  assert.match(src, /b\.showContractCounter\?' \(tally not ready or older than 20s\)':' \(tally not available; turn on Show live contract flow\)'/);
});
test('tally refresh is still driven by the app poll and the toggle too', () => {
  assert.ok((src.match(/contractCounter\.kick\(/g) || []).length >= 3);
});
