const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const autosaveStart = html.indexOf('function saveScheduledDraft(');
const autosaveEnd = html.indexOf('\nfunction submitHostedExam', autosaveStart);
assert.ok(autosaveStart >= 0 && autosaveEnd > autosaveStart, 'scheduled autosave flow is present');

const timers = [];
let requests = 0;
const context = {
  session:null,
  main:{querySelector:()=>null},
  Date:{now:() => 10_000},
  Number,
  Math,
  Promise,
  setTimeout:(callback, delay) => {
    timers.push({callback, delay});
    return timers.length;
  },
  clearTimeout:() => {},
  rememberScheduledAttempt:() => {},
  scheduledExamAction:async () => {
    requests++;
    if (requests === 1) throw new Error('temporary network failure');
    return {ok:true};
  },
};
vm.createContext(context);
vm.runInContext(html.slice(autosaveStart, autosaveEnd), context);

context.session = {
  scheduleId:'exam-1',
  attemptId:'236a7a3c-8d02-4a2d-8ec9-d51498939b48',
  answers:[2],
  index:0,
  deadline:20_000,
  draftRevision:10_000,
  savedRevision:0,
};

(async () => {
  assert.equal(await vm.runInContext('saveScheduledDraft(session)', context), false);
  assert.equal(timers.length, 1, 'a transient failure schedules one retry');
  assert.equal(timers[0].delay, 1000);

  timers[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2, 'the retry sends the latest draft');
  assert.equal(context.session.savedRevision, 10_000);
  assert.equal(context.session.draftRetryTimer, null);

  context.session = {...context.session, draftRevision:10_001, savedRevision:10_000};
  context.scheduledExamAction = async () => {
    const error = new Error('not allowed');
    error.status = 403;
    throw error;
  };
  assert.equal(await vm.runInContext('saveScheduledDraft(session)', context), false);
  assert.equal(timers.length, 1, 'permanent authorization failures are not retried');

  console.log('PASS scheduled exam autosave network retry');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
