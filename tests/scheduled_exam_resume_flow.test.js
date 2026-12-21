const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const helperStart = html.indexOf("const scheduledAttemptKey =");
const helperEnd = html.indexOf('\nfunction clearQuizSession', helperStart);
const joinStart = html.indexOf('function scheduledExamJoin(');
const joinEnd = html.indexOf('\nfunction setupForm', joinStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'scheduled attempt helpers are present');
assert.ok(joinStart >= 0 && joinEnd > joinStart, 'scheduled exam join flow is present');

async function runScenario(resuming) {
  const {document} = parseHTML('<html><body><main></main></body></html>');
  const values = new Map();
  const sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const attemptId = '236a7a3c-8d02-4a2d-8ec9-d51498939b48';
  if (resuming) {
    values.set('quiznexa-scheduled-attempts', JSON.stringify({
      'exam-1': {attemptId, answers:[3, 'kept answer', 9], index:1},
    }));
  }

  const calls = [];
  let identityChecks = 0;
  let cameraStarts = 0;
  let questionShown = false;
  const context = {
    document,
    main:document.querySelector('main'),
    sessionStorage,
    session:null,
    timer:null,
    examCamera:{},
    cameraStarting:false,
    crypto:{randomUUID:() => attemptId},
    esc:String,
    requireExamReadiness:() => true,
    scheduledExamAction:async (action, data) => {
      calls.push([action, data]);
      if (action === 'start') {
        return {
          questions:[{type:'mcq'}, {type:'short'}, {type:'mcq'}],
          closes_at:'2026-12-22T03:00:00Z',
          server_time:'2026-12-22T02:00:00Z',
          set_label:'A',
        };
      }
      return {ok:true};
    },
    verifyLiveExamId:async () => {identityChecks++; return true;},
    startExamCamera:async () => {cameraStarts++; return true;},
    stopExamCamera:() => {},
    showQuestion:() => {questionShown = true;},
    setInterval:() => 1,
    Date,
    Error,
    Array,
    Number,
    Object,
    JSON,
    RegExp,
    String,
    Math,
  };
  vm.createContext(context);
  vm.runInContext(
    html.slice(helperStart, helperEnd) + '\n' + html.slice(joinStart, joinEnd),
    context,
  );
  vm.runInContext("scheduledExamJoin({id:'exam-1', title:'Recovery exam'})", context);

  const form = context.main.querySelector('form');
  const code = form.querySelector('input');
  code.value = '0427';
  Object.defineProperty(form, 'elements', {value:{namedItem:() => code}});
  assert.equal(form.querySelector('button').textContent, resuming ? 'Resume exam' : 'Verify ID and start');
  await form.onsubmit({preventDefault() {}});

  assert.equal(identityChecks, resuming ? 0 : 1);
  assert.equal(cameraStarts, 1);
  assert.equal(questionShown, true);
  assert.deepEqual(calls.map(([action, data]) => [action, data.attempt_id, data.code]), [
    ['gate', attemptId, '0427'],
    ['start', attemptId, '0427'],
  ]);
  assert.equal(context.session.attemptId, attemptId);
  assert.equal(context.session.index, resuming ? 1 : 0);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.session.answers)),
    resuming ? [3, 'kept answer', 0] : [0, '', 0],
  );
  const stored = JSON.parse(values.get('quiznexa-scheduled-attempts'))['exam-1'];
  assert.equal(stored.attemptId, attemptId);
  assert.deepEqual(stored.answers, resuming ? [3, 'kept answer', 0] : [0, '', 0]);
}

Promise.all([runScenario(false), runScenario(true)])
  .then(() => console.log('PASS scheduled exam fresh start and same-tab resume flow'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
