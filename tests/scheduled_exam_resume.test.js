const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  new vm.Script(script);
}

const helperStart = html.indexOf("const scheduledAttemptKey =");
const helperEnd = html.indexOf('\nfunction clearQuizSession', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'scheduled attempt helpers are present');

const values = new Map();
const sessionStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
};
const context = {sessionStorage};
vm.createContext(context);
vm.runInContext(html.slice(helperStart, helperEnd), context);

const scheduleA = 'schedule-a';
const scheduleB = 'schedule-b';
const attemptA = '236a7a3c-8d02-4a2d-8ec9-d51498939b48';
const attemptB = '4080da7a-cffe-4c8c-a271-8d565caf1510';

assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleA}')`, context), null);
vm.runInContext(`rememberScheduledAttempt('${scheduleA}','${attemptA}',[2,'answer'],1)`, context);
vm.runInContext(`rememberScheduledAttempt('${scheduleB}','${attemptB}',[4],0)`, context);
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleA}')`, context), attemptA);
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleB}')`, context), attemptB);
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext(`scheduledAttemptState('${scheduleA}')`, context))), {
  attemptId:attemptA, answers:[2,'answer'], index:1,
});

vm.runInContext(`forgetScheduledAttempt('${scheduleA}')`, context);
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleA}')`, context), null);
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleB}')`, context), attemptB);

values.set('quiznexa-scheduled-attempts', '{broken');
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleB}')`, context), null);
vm.runInContext(`rememberScheduledAttempt('${scheduleA}','${attemptA}')`, context);
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleA}')`, context), attemptA);

values.set('quiznexa-scheduled-attempts', JSON.stringify({[scheduleA]:'not-a-uuid'}));
assert.equal(vm.runInContext(`scheduledAttemptId('${scheduleA}')`, context), null);

context.items=[{type:'mcq'},{type:'short'},{type:'coding'},{type:'mcq'}];
context.saved={answers:[3,'written answer','x'.repeat(1600),9]};
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('scheduledResumeAnswers(items,saved)', context))), [
  3,'written answer','x'.repeat(1500),0,
]);
context.saved={answers:['unsafe',7,null,-1]};
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('scheduledResumeAnswers(items,saved)', context))), [0,'','',0]);

assert.match(html, /Resume exam in this tab/);
assert.match(html, /let verifiedAttempt=savedAttempt\?\.attemptId/);
assert.match(html, /rememberScheduledAttempt\(exam\.id,attemptId,answers,index\)/);
assert.match(html, /onclick="previousQuestion\(\)"/);
assert.ok((html.match(/forgetScheduledAttempt\(attempt\.scheduleId\)/g) || []).length >= 2);

console.log('PASS scheduled exam same-tab resume storage and lifecycle');
