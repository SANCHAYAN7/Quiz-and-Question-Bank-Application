const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const helperStart = html.indexOf('const scheduledAttemptKey =');
const helperEnd = html.indexOf('\nfunction clearQuizSession', helperStart);
const joinStart = html.indexOf('function scheduledExamJoin(');
const joinEnd = html.indexOf('\nfunction setupForm', joinStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart);
assert.ok(joinStart >= 0 && joinEnd > joinStart);
const source = html.slice(helperStart, helperEnd)+'\n'+html.slice(joinStart, joinEnd);

const firstId = '236a7a3c-8d02-4a2d-8ec9-d51498939b48';
const secondId = '4080da7a-cffe-4c8c-a271-8d565caf1510';
const exam = {id:'exam-1', title:'Synthetic exam'};
const storageKey = 'quiznexa-scheduled-attempts';
const assignment = {
  questions:[{type:'mcq'},{type:'short'}],
  closes_at:'2026-12-22T03:00:00Z',server_time:'2026-12-22T02:00:00Z',
  set_label:'A',
};
const stored = values => JSON.parse(values.get(storageKey)||'{}')[exam.id];

function loadTab({values,ids,handle,identityOK=true,cameraOK=true,storageFailure=false}) {
  const {document} = parseHTML('<html><body><main></main></body></html>');
  const calls = [];
  let checks=0, cameraStarts=0, cameraStops=0, shown=0;
  const context = {
    main:document.querySelector('main'), session:null, timer:null,
    cameraStarting:false, examCamera:{},
    sessionStorage:{
      getItem:key=>values.get(key)??null,
      setItem:(key,value)=>{
        if(storageFailure)throw Error('Storage unavailable');
        values.set(key,value);
      },
      removeItem:key=>values.delete(key),
    },
    esc:String, crypto:{randomUUID:()=>{assert.ok(ids.length,'unexpected fresh attempt ID');return ids.shift();}},
    requireExamReadiness:()=>true,
    scheduledExamAction:async(action,data)=>{
      calls.push([action,data.attempt_id]);
      return handle(action,data);
    },
    verifyLiveExamId:async()=>{checks++;return identityOK;},
    startExamCamera:async()=>{cameraStarts++;return cameraOK;},
    stopExamCamera:()=>{cameraStops++;},
    showQuestion:()=>{shown++;},
    tick:()=>{},checkExamCamera:()=>{},setInterval:()=>1,
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  context.exam=exam;
  vm.runInContext('scheduledExamJoin(exam)',context);
  const form=context.main.querySelector('form');
  const code=form.querySelector('input');
  code.value='0427';
  Object.defineProperty(form,'elements',{value:{namedItem:()=>code}});
  return {context,calls,form,stats:()=>({checks,cameraStarts,cameraStops,shown}),
    submit:()=>form.onsubmit({preventDefault(){}})};
}

test('a committed start with a lost response is recoverable after same-tab reload',async()=>{
  const values=new Map();
  let serverAttempt=null, loseResponse=true;
  const handle=(action,data)=>{
    if(serverAttempt&&serverAttempt!==data.attempt_id)throw Error('This exam is already started. Continue in the original tab.');
    if(action==='start'){
      assert.equal(stored(values)?.attemptId,data.attempt_id,'recovery ID must exist before the start request');
      assert.equal(Object.hasOwn(stored(values),'code'),false,'exam code must not be stored');
      serverAttempt=data.attempt_id;
      if(loseResponse){loseResponse=false;throw Error('Failed to fetch');}
      return assignment;
    }
    return {ok:true};
  };
  const first=loadTab({values,ids:[firstId],handle});
  await first.submit();
  assert.equal(serverAttempt,firstId,'server accepted the original start');
  assert.equal(first.context.session,null,'questions were not received');
  assert.equal(stored(values)?.attemptId,firstId,'attempt ID survives a lost start response');
  const reloaded=loadTab({values,ids:[secondId],handle});
  await reloaded.submit();
  assert.deepEqual(reloaded.calls,[['gate',firstId],['start',firstId]]);
  assert.equal(reloaded.stats().checks,0,'already verified attempt is retried');
  assert.equal(reloaded.stats().cameraStarts,1,'camera is checked again');
  assert.equal(reloaded.context.session.attemptId,firstId);
  assert.equal(reloaded.stats().shown,1);
});

test('expired ID verification is cleared and the next attempt scans again',async()=>{
  const values=new Map([[storageKey,JSON.stringify({[exam.id]:{attemptId:firstId,answers:[4,'stale answer'],index:1}})]]);
  let expired=true;
  const tab=loadTab({values,ids:[secondId],handle:(action)=>{
    if(action==='start'&&expired){expired=false;throw Error('Scan your student ID again before starting.');}
    return action==='start'?assignment:{ok:true};
  }});
  await tab.submit();
  assert.equal(stored(values),undefined);
  await tab.submit();
  assert.deepEqual(tab.calls,[['gate',firstId],['start',firstId],['gate',secondId],['start',secondId]]);
  assert.equal(tab.stats().checks,1);
  assert.equal(stored(values).attemptId,secondId);
  assert.equal(tab.context.session.attemptId,secondId);
  assert.deepEqual(JSON.parse(JSON.stringify(tab.context.session.answers)),[0,'']);
  assert.equal(tab.context.session.index,0);
});

test('no start or recovery state is created if code, identity, or camera check fails',async()=>{
  for(const scenario of ['gate','identity','camera']){
    const values=new Map();
    const tab=loadTab({values,ids:[firstId],identityOK:scenario!=='identity',cameraOK:scenario!=='camera',
      handle:(action)=>{if(scenario==='gate'&&action==='gate')throw Error('Incorrect exam code.');return {ok:true};}});
    await tab.submit();
    assert.deepEqual(tab.calls,[['gate',firstId]],scenario);
    assert.equal(stored(values),undefined,scenario);
    assert.equal(tab.context.session,null,scenario);
  }
});

test('storage failure prevents starting an attempt the student could not recover',async()=>{
  const values=new Map();
  const tab=loadTab({values,ids:[firstId],storageFailure:true,
    handle:(action)=>action==='start'?assignment:{ok:true}});
  await tab.submit();
  assert.deepEqual(tab.calls,[['gate',firstId]]);
  assert.equal(tab.context.session,null);
  assert.equal(tab.stats().cameraStops,1);
  assert.match(tab.form.querySelector('#camera-status').textContent,/recovery|storage/i);
});

test('same-page retry reuses the persisted attempt ID after a transient start failure',async()=>{
  const values=new Map();
  let failed=false;
  const tab=loadTab({values,ids:[firstId],handle:(action)=>{
    if(action==='start'&&!failed){failed=true;throw Error('Network unavailable');}
    return action==='start'?assignment:{ok:true};
  }});
  await tab.submit();
  assert.equal(stored(values)?.attemptId,firstId);
  await tab.submit();
  assert.deepEqual(tab.calls,[['gate',firstId],['start',firstId],['gate',firstId],['start',firstId]]);
  assert.equal(tab.stats().checks,1);
  assert.equal(tab.context.session.attemptId,firstId);
});
