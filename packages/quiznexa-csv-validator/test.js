'use strict';

const assert = require('node:assert/strict');
const {readFileSync, writeFileSync, mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {spawnSync} = require('node:child_process');
const vm = require('node:vm');
const {readScheduledCsv} = require('./index.js');

const header = 'subject,difficulty,prompt,a,b,c,d,correct';
const row = 'Math,Easy,2 plus 2?,1,2,3,4,D';
const valid = [
  `${header}\n${row}`,
  '\uFEFFTopic,Level,Question,Option A,Option B,Option C,Option D,Correct Answer\r\nScience,medium,"Which, one?",A,B,C,D,2',
  'English,Hard,"She said ""hello""",Red,Blue,Green,Yellow,A',
  `${header}\n${row}\n\n${row}`,
];
const invalid = [
  '',
  'subject,difficulty,prompt,a,b,c,correct\n' + row,
  `${header}\nMath,Expert,2 plus 2?,1,2,3,4,D`,
  `${header}\nMath,Easy,2 plus 2?,1,2,3,4,5`,
  `${header}\nMath,Easy,"Unclosed,1,2,3,4,D`,
  `${header}\nMath,Easy,2 plus 2?,1,,3,4,D`,
  `${header}\n${Array.from({length:101}, () => row).join('\n')}`,
];
const html = readFileSync(join(__dirname,'..','..','index.html'), 'utf8');
const start = html.indexOf('function readScheduledCsv(csv) {');
const end = html.indexOf('\n\nfunction addCodingTestCase', start);
assert.ok(start >= 0 && end > start, 'portal parser is present');
const context = vm.createContext({});
vm.runInContext(html.slice(start,end), context);
const portalCsv = csv => {
  context.csv = csv;
  return vm.runInContext('readScheduledCsv(csv)', context);
};
for (const csv of valid) {
  assert.deepEqual(readScheduledCsv(csv), JSON.parse(JSON.stringify(portalCsv(csv))));
}
for (const csv of invalid) {
  let portalError;
  try {portalCsv(csv);} catch (error) {portalError = error.message;}
  assert.ok(portalError);
  assert.throws(() => readScheduledCsv(csv), error => error.message === portalError);
}
assert.equal(readScheduledCsv(valid[0])[0].correct, 4);
const dir = mkdtempSync(join(tmpdir(),'quiznexa-csv-'));
try {
  const good = join(dir,'good.csv'), bad = join(dir,'bad.csv');
  writeFileSync(good,valid[0]);
  writeFileSync(bad,invalid[2]);
  const run = (...args) => spawnSync(process.execPath,[join(__dirname,'cli.js'),...args],{encoding:'utf8'});
  assert.equal(run(good).status,0);
  assert.match(run(good).stdout,/1 question\./);
  assert.equal(run(bad).status,1);
  assert.match(run(bad).stderr,/validation failed/);
  assert.equal(run().status,2);
  assert.equal(run('--help').status,0);
} finally {
  rmSync(dir,{recursive:true,force:true});
}
console.log('PASS CSV parser parity, invalid input, and CLI exit codes');
