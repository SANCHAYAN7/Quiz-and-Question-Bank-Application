const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const exitStart = html.indexOf('function exitHostedExam(');
const exitEnd = html.indexOf('\nfunction showExamSubmission', exitStart);
assert.ok(exitStart >= 0 && exitEnd > exitStart, 'hosted exam exit flow is present');

let submitted = 0;
let closed = 0;
const context = {
  session:{paused:false},
  hosted:true,
  authToken:'student-token',
  teacher:false,
  finish:async () => { submitted++; },
  endHostedExam:() => { closed++; },
};
vm.createContext(context);
vm.runInContext(html.slice(exitStart, exitEnd), context);

vm.runInContext('exitHostedExam()', context);
assert.equal(submitted, 1, 'active explicit exit submits the exam');
assert.equal(closed, 0);

context.session = {paused:true};
vm.runInContext('exitHostedExam()', context);
assert.equal(submitted, 1);
assert.equal(closed, 1, 'paused exit keeps the recoverable draft flow');

context.session = {paused:false};
context.teacher = true;
vm.runInContext('exitHostedExam()', context);
assert.equal(submitted, 1, 'teacher sessions cannot submit student attempts');
assert.equal(closed, 1);

console.log('PASS hosted exam exit and submit behavior');
