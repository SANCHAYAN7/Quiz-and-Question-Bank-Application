const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {parseHTML}=require('linkedom');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
function section(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a);
  assert.ok(a>=0&&b>a);
  return html.slice(a,b);
}
const source=[section('const scheduledAttemptKey =','\nfunction clearQuizSession'),
  section('function saveScheduledDraft(','\nfunction submitHostedExam'),
  section('function scheduledExamJoin(','\nfunction setupForm')].join('\n');
const scheduleId='synthetic-exam',attemptId='236a7a3c-8d02-4a2d-8ec9-d51498939b48';
const storageKey='quiznexa-scheduled-attempts';
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture({values=new Map(),now=10000,storageFails=false,handle=async()=>({ok:true})}={}){
  const {document}=parseHTML('<html><body><main></main></body></html>');
  const timers=new Map(),calls=[];
  let nextTimer=0;
  const context={main:document.querySelector('main'),session:null,examCamera:{},cameraStarting:false,timer:null,
    Date:class extends Date{static now(){return now;}},
    sessionStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>{if(storageFails)throw Error('Quota exceeded');values.set(k,v);},removeItem:k=>values.delete(k)},
    setTimeout:(fn,delay)=>{const id=++nextTimer;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),setInterval:()=>1,
    esc:String,requireExamReadiness:()=>true,crypto:{randomUUID:()=>attemptId},verifyLiveExamId:async()=>true,startExamCamera:async()=>true,
    stopExamCamera:()=>{},showQuestion:()=>{},tick:()=>{},checkExamCamera:()=>{},
    scheduledExamAction:(action,data)=>{calls.push({action,data});return handle(action,data);}};
  vm.createContext(context);vm.runInContext(source,context);
  const run=code=>vm.runInContext(code,context);
  const state=()=>JSON.parse(values.get(storageKey)||'{}')[scheduleId];
  const setAttempt=()=>{context.session={scheduleId,attemptId,answers:[1,'first'],index:0,deadline:now+60000};return context.session;};
  const submit=async()=>{
    run(`scheduledExamJoin({id:'${scheduleId}',title:'Synthetic exam'})`);
    const form=context.main.querySelector('form'),code=form.querySelector('input');code.value='0427';
    Object.defineProperty(form,'elements',{value:{namedItem:()=>code}});
    await form.onsubmit({preventDefault(){}});
  };
  return {context,run,state,setAttempt,submit,timers,calls};
}
const assignment={questions:[{type:'mcq'},{type:'short'}],closes_at:'2026-12-28T10:01:00Z',server_time:'2026-12-28T10:00:00Z',set_label:'A'};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('an older successful save must not cancel the newest failed revision retry',async()=>{
  const old=deferred();let n=0;
  const f=fixture({handle:async()=>{if(++n===1)return old.promise;if(n===2)throw Error('offline');return {ok:true};}});
  const a=f.setAttempt();
  f.run('queueScheduledDraft()');const first=f.run('saveScheduledDraft(session)');
  a.answers[0]=3;f.run('queueScheduledDraft()');
  assert.equal(await f.run('saveScheduledDraft(session)'),false);
  const retry=a.draftRetryTimer;assert.ok(f.timers.has(retry));
  old.resolve({ok:true});await first;
  assert.ok(f.timers.has(retry),'newest unsaved revision still has a retry');
  f.timers.get(retry).fn();await flush();
  assert.equal(a.savedRevision,a.draftRevision);
  assert.equal(f.calls.at(-1).data.answers[0],3);
});

test('reload retries the exact locally persisted revision even if the clock moved backwards',async()=>{
  const values=new Map();const before=fixture({values,now:20000});
  const a=before.setAttempt();a.answers=[4,'recover this answer'];before.run('queueScheduledDraft()');
  assert.equal(a.draftRevision,20000);
  assert.equal(before.state().draftRevision,20000);
  assert.deepEqual(before.state().answers,[4,'recover this answer']);
  const after=fixture({values,now:10000,handle:async action=>action==='start'?assignment:{ok:true}});
  await after.submit();await flush();
  assert.deepEqual(after.calls.map(c=>c.action),['gate','start','draft']);
  const replay=after.calls[2].data;
  assert.equal(replay.revision,20000);assert.deepEqual(Array.from(replay.answers),[4,'recover this answer']);
  after.context.session.answers[0]=2;after.run('queueScheduledDraft()');
  assert.equal(after.context.session.draftRevision,20001);
});

test('storage quota failure during an active exam must not block remote autosave',async()=>{
  const f=fixture({storageFails:true});const a=f.setAttempt();
  assert.doesNotThrow(()=>f.run('queueScheduledDraft()'));
  assert.equal(await f.run('saveScheduledDraft(session)'),true);
  assert.equal(a.savedRevision,a.draftRevision);
  assert.deepEqual(Array.from(f.calls[0].data.answers),[1,'first']);
});

test('late failure for an older save does not retry an already confirmed newer revision',async()=>{
  const old=deferred();let n=0;
  const f=fixture({handle:async()=>++n===1?old.promise:{ok:true}});
  const a=f.setAttempt();f.run('queueScheduledDraft()');const first=f.run('saveScheduledDraft(session)');
  a.answers[0]=4;f.run('queueScheduledDraft()');
  assert.equal(await f.run('saveScheduledDraft(session)'),true);
  old.reject(Error('late network failure'));assert.equal(await first,false);
  assert.equal(a.savedRevision,a.draftRevision);
  assert.equal(f.timers.size,0);
});

test('legacy recovery keeps answers without inventing an unverified revision',async()=>{
  const values=new Map([[storageKey,JSON.stringify({[scheduleId]:{attemptId,answers:[2,'legacy'],index:1}})]]);
  const f=fixture({values,handle:async action=>action==='start'?assignment:{ok:true}});
  await f.submit();await flush();
  assert.deepEqual(f.calls.map(c=>c.action),['gate','start']);
  assert.deepEqual(Array.from(f.context.session.answers),[2,'legacy']);
  f.run('queueScheduledDraft()');
  assert.equal(f.state().draftRevision,10000);
  f.run(`rememberScheduledAttempt('${scheduleId}','4080da7a-cffe-4c8c-a271-8d565caf1510')`);
  assert.equal(f.state().draftRevision,undefined,'a different attempt cannot inherit an old revision');
  assert.deepEqual(f.state().answers,[]);
});
