const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const autosaveStart = html.indexOf('function saveScheduledDraft(');
const autosaveEnd = html.indexOf('\nfunction submitHostedExam', autosaveStart);
assert.ok(autosaveStart >= 0 && autosaveEnd > autosaveStart, 'scheduled autosave flow is present');

const delays = [];
const context = {
  session:null,
  main:{querySelector:()=>null},
  Date:{now:() => 10_000},
  Number,
  Math,
  Promise,
  setTimeout:(callback, delay) => {
    delays.push(delay);
    return delays.length;
  },
  clearTimeout:() => {},
  rememberScheduledAttempt:() => {},
  scheduledExamAction:async () => ({ok:true}),
};
vm.createContext(context);
vm.runInContext(html.slice(autosaveStart, autosaveEnd), context);

context.session = {
  scheduleId:'exam-1',
  attemptId:'236a7a3c-8d02-4a2d-8ec9-d51498939b48',
  answers:[2],
  index:0,
  deadline:12_000,
};
vm.runInContext('queueScheduledDraft()', context);
assert.deepEqual(delays, [350], 'normal editing keeps the bounded debounce');

context.session.draftTimer = null;
context.session.deadline = 10_750;
vm.runInContext('queueScheduledDraft()', context);
assert.deepEqual(delays, [350, 0], 'the final second flushes without debounce');

context.session.draftTimer = null;
context.session.deadline = Number.NaN;
vm.runInContext('queueScheduledDraft()', context);
assert.deepEqual(delays, [350, 0, 350], 'missing deadlines retain the normal debounce');

console.log('PASS scheduled exam final-second autosave timing');
