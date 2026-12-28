const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('function scheduledExamsView()');
const end=html.indexOf('\nfunction scheduledExamJoin(',start);
assert.ok(start>=0&&end>start);
const reviewStart=html.indexOf('function scheduledCodingMarking(');
const reviewEnd=html.indexOf('const studentExamRules',reviewStart);
const source=html.slice(reviewStart,reviewEnd)+html.slice(start,end);
const exam={
  id:'scheduled-1',title:'Synthetic exam',opens_at:'2026-12-23T02:00:00Z',
  closes_at:'2026-12-23T03:00:00Z',state:'upcoming',total:5,manageable:true,
};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function setup(teacher=false){
  const {document,window}=parseHTML('<html><body><main></main></body></html>');
  const main=document.querySelector('main');
  const calls=[], pending=[], pendingResults=[], pendingMutations=[], timers=new Map();
  let nextTimer=0;
  // Linkedom lacks form.elements and scrollIntoView. Supply only the browser APIs
  // used by the actual teacher schedule form; keep its event handlers intact.
  if(!Object.getOwnPropertyDescriptor(window.HTMLElement.prototype,'elements')){
    Object.defineProperty(window.HTMLElement.prototype,'elements',{configurable:true,
      get(){return {namedItem:name=>this.querySelector('[name="'+name+'"]')};}});
  }
  if(!window.HTMLElement.prototype.scrollIntoView)window.HTMLElement.prototype.scrollIntoView=()=>{};
  const context={
    document,main,teacher,teacherExamGuide:'',studentExamRules:'',teacherColleges:[],
    collegeTeacher:false,authToken:'synthetic-token',studentPopupKey:'popup',
    sessionStorage:{getItem:()=>null},
    scheduledAttemptId:()=>null,esc:s=>String(s),route:()=>{},keys:['a','b','c','d'],
    readSiteSettings:()=>Promise.reject(Error('Settings unavailable in fixture')),
    FormData:class {constructor(form){this.form=form;}get(name){return this.form.querySelector('[name="'+name+'"]')?.value??null;}},
    scheduledExamAction:(action,data)=>{
      calls.push([action,data]);
      if(action==='list')return new Promise((resolve,reject)=>pending.push({resolve,reject}));
      if(action==='cancel')return Promise.resolve({ok:true});
      if(action==='results')return new Promise(resolve=>pendingResults.push(resolve));
      if(action==='submission')return Promise.resolve({set:'Set 1',questions:[{type:'short',prompt:'Explain',marks:5}],answers:['Synthetic answer'],grades:[3]});
      if(action==='accept-draft'||action==='grade')return new Promise((resolve,reject)=>pendingMutations.push({resolve,reject}));
      throw Error('Unexpected action: '+action);
    },
    setTimeout:fn=>{const id=++nextTimer;timers.set(id,fn);return id;},
    clearTimeout:id=>timers.delete(id),
  };
  vm.createContext(context);
  vm.runInContext(source+'\nscheduledExamsView()',context);
  function resolve(index,value){pending[index].resolve(value);}
  function reject(index,error){pending[index].reject(error);}
  function poll(){
    assert.equal(timers.size,1,'one poll timer expected');
    const [id,fn]=timers.entries().next().value;
    timers.delete(id);return fn();
  }
  return {
    main,calls,pending,pendingResults,pendingMutations,timers,resolve,reject,poll,
    list:main.querySelector('[data-scheduled-list]'),
    count:main.querySelector('[data-exam-count]'),
    next:main.querySelector('[data-next-exam]'),
    refresh:main.querySelector('[data-refresh-schedule]'),
    results:main.querySelector('[data-scheduled-results]'),
    status:()=>main.querySelector('[data-schedule-refresh-status]')?.textContent||'',
  };
}

test('teacher cancellation is not overwritten by a stale in-flight poll',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  assert.match(view.list.textContent,/Upcoming/);
  const stale=view.poll();
  assert.equal(view.pending.length,2);
  // A teacher can cancel an exam while the automatic poll is still in flight;
  // the real form handler performs a new refresh after that successful RPC.
  const cancel=view.list.querySelector('[data-manage="cancel"]');
  await view.list.onclick({target:cancel});
  const form=view.main.querySelector('[data-scheduled-management] form');
  const mutation=form.onsubmit({preventDefault(){}});
  await flush();
  assert.equal(view.pending.length,3);
  assert.deepEqual(view.calls.map(c=>c[0]),['list','list','cancel','list']);
  view.resolve(2,[{...exam,state:'cancelled',manageable:false}]);
  await mutation;
  assert.match(view.list.textContent,/Cancelled/);
  assert.equal(view.list.querySelector('[data-manage="cancel"]'),null);
  view.resolve(1,[exam]);
  await stale;
  assert.match(view.list.textContent,/Cancelled/,'older data must not resurrect the cancelled exam');
  assert.equal(view.list.querySelector('[data-manage="cancel"]'),null);
  assert.equal(view.timers.size,1,'stale completion must not schedule a second poll');
});

test('a stale completion cannot re-enable refresh or schedule a timer while a newer request is pending',async()=>{
  const view=setup(false);
  // Model an internal refresh starting before the initial request returns.
  // The teacher mutation test above exercises the actual internal call path.
  const current=view.refresh.onclick();
  assert.equal(view.pending.length,2);
  view.resolve(0,[exam]);await flush();
  assert.equal(view.refresh.disabled,true,'newer request remains in progress');
  assert.equal(view.timers.size,0);
  view.resolve(1,[{...exam,title:'Latest exam'}]);
  await current;
  assert.match(view.list.textContent,/Latest exam/);
  assert.equal(view.refresh.disabled,false);
  assert.equal(view.timers.size,1);
});

test('transient refresh failure keeps the last verified schedule and marks it stale; matching success clears the notice',async()=>{
  const view=setup(false);
  view.resolve(0,[exam]);await flush();
  assert.equal(view.count.textContent,'1 of 1 exams');
  assert.equal(view.next.hidden,false);
  const failing=view.poll();
  view.reject(1,Error('Network disconnected'));await failing;
  assert.match(view.list.textContent,/Synthetic exam/);
  assert.equal(view.count.textContent,'1 of 1 exams');
  assert.match(view.next.textContent,/Synthetic exam/);
  assert.match(view.status(),/last loaded|stale/i);
  const recovery=view.refresh.onclick();
  view.resolve(2,[exam]);
  await recovery;
  assert.equal(view.status(),'');
  assert.match(view.list.textContent,/Synthetic exam/);
  assert.equal(view.timers.size,1);
});

test('initial failure is not rendered as an empty schedule; retry displays verified empty state',async()=>{
  const view=setup(false);
  view.reject(0,Error('Unable to contact service'));await flush();
  assert.doesNotMatch(view.list.textContent,/No scheduled exams/);
  assert.match(view.status(),/could not load/i);
  assert.equal(view.refresh.disabled,false);
  const retry=view.refresh.onclick();
  view.resolve(1,[]);await retry;
  assert.equal(view.status(),'');
  assert.match(view.list.textContent,/No scheduled exams/);
  assert.equal(view.count.textContent,'0 of 0 exams');
});

test('an authorization failure clears previously visible schedule information',async()=>{
  const view=setup(false);
  view.resolve(0,[exam]);await flush();
  const failing=view.poll();
  view.reject(1,Object.assign(Error('Access denied'),{status:403}));await failing;
  assert.doesNotMatch(view.list.textContent,/Synthetic exam/);
  assert.equal(view.count.textContent,'');
  assert.equal(view.next.hidden,true);
  assert.doesNotMatch(view.next.textContent,/Synthetic exam/);
  assert.match(view.status(),/Access denied/);
  assert.doesNotMatch(view.status(),/last loaded/i);
});

test('invalid list payload cannot erase a previously verified list',async()=>{
  const view=setup(false);
  view.resolve(0,[exam]);await flush();
  const bad=view.poll();
  view.resolve(1,[{id:'broken',title:null}]);await bad;
  assert.match(view.list.textContent,/Synthetic exam/);
  assert.match(view.status(),/last loaded/i);
  const retry=view.refresh.onclick();
  view.resolve(2,[exam]);await retry;
  assert.equal(view.status(),'');
});

test('a scheduled poll does not send requests after navigation away from the schedule',async()=>{
  const view=setup(false);
  view.resolve(0,[exam]);await flush();
  assert.equal(view.calls.length,1);
  view.main.innerHTML='<h1>Other view</h1>';
  const late=view.poll();
  if(view.pending.length>1)view.resolve(1,[]);
  await late;
  assert.equal(view.calls.length,1);
  assert.equal(view.timers.size,0);
  assert.match(view.main.textContent,/Other view/);
});


test('an obsolete rejection cannot erase newer data or set a stale warning',async()=>{
  const view=setup(false);
  const newest=view.refresh.onclick();
  view.resolve(1,[{...exam,title:'Newly verified exam'}]);
  await newest;
  view.reject(0,Object.assign(Error('Obsolete request failed'),{status:403}));
  await flush();
  assert.match(view.list.textContent,/Newly verified exam/);
  assert.equal(view.status(),'');
  assert.equal(view.timers.size,1);
});

test('authorization failure also discards teacher results still in flight',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  const open=view.list.querySelector('[data-results]');
  const resultRequest=view.list.onclick({target:open});
  assert.equal(view.pendingResults.length,1);
  const authFailure=view.poll();
  view.reject(1,Object.assign(Error('Access denied'),{status:403}));
  await authFailure;
  assert.equal(view.results.textContent,'');
  view.pendingResults[0]([{full_name:'Synthetic result',student_id:'synthetic',score:1,total:1}]);
  await resultRequest;
  assert.equal(view.results.textContent,'','revoked result request must not reappear');
});


const draft={attempt_id:'draft-1',full_name:'Synthetic Draft',student_id:'D1',set_label:'Set 1',pending_draft:true,score:0,total:5};
const written={...draft,attempt_id:'written-1',full_name:'Synthetic Written',pending_draft:false,needs_grading:true};
const otherExam={...exam,id:'scheduled-2',title:'Other exam'};

async function review(view,examId,row){
  const target=view.list.querySelector('[data-results="'+examId+'"]');
  const load=view.list.onclick({target});
  view.pendingResults.at(-1)([row]);
  await load;
  view.results.onclick({target:view.results.querySelector('[data-review-attempt]')});
  await flush();
  return view.results.querySelector('[data-scheduled-review] div');
}

test('accepting a draft cannot reopen a different exam after the teacher switches',async()=>{
  const view=setup(true);
  view.resolve(0,[exam,otherExam]);await flush();
  const panel=await review(view,exam.id,draft);
  const accept=panel.querySelector('button').onclick();
  assert.equal(view.pendingMutations.length,1);
  await review(view,otherExam.id,written);
  const count=view.pendingResults.length;
  view.pendingMutations[0].resolve({ok:true});
  await flush();
  assert.equal(view.pendingResults.length,count,'obsolete acceptance must not start a results request');
  await accept;
  assert.match(view.results.textContent,/Other exam results/);
  assert.match(view.results.textContent,/Synthetic Written/);
});

test('late acceptance cannot reload results after schedule access is revoked',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  const panel=await review(view,exam.id,draft);
  const accept=panel.querySelector('button').onclick();
  const failure=view.poll();
  view.reject(1,Object.assign(Error('Access denied'),{status:403}));
  await failure;
  const count=view.pendingResults.length;
  view.pendingMutations[0].resolve({ok:true});
  await flush();
  assert.equal(view.pendingResults.length,count);
  await accept;
  assert.equal(view.results.textContent,'');
});

test('a pending draft acceptance cannot be sent twice',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  const panel=await review(view,exam.id,draft);
  const button=panel.querySelector('button');
  const first=button.onclick();
  const second=button.onclick();
  assert.equal(view.pendingMutations.length,1);
  view.pendingMutations[0].reject(Error('Temporary failure'));
  await first;await second;
  assert.equal(button.disabled,false);
  assert.match(panel.textContent,/Temporary failure/);
});

test('a pending grade submission cannot be sent twice and failure allows retry',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  const panel=await review(view,exam.id,written);
  const form=panel.querySelector('form');
  const first=form.onsubmit({preventDefault(){}});
  const second=form.onsubmit({preventDefault(){}});
  assert.equal(view.pendingMutations.length,1);
  view.pendingMutations[0].reject(Error('Temporary failure'));
  await first;await second;
  assert.equal(form.querySelector('button').disabled,false);
  assert.match(panel.textContent,/Temporary failure/);
  const retry=form.onsubmit({preventDefault(){}});
  assert.equal(view.pendingMutations.length,2);
  view.pendingMutations[1].reject(Error('Retry failed'));await retry;
});

test('review refresh keeps the teacher\'s current student search',async()=>{
  const view=setup(true);
  view.resolve(0,[exam]);await flush();
  const panel=await review(view,exam.id,written);
  view.results.querySelector('[data-result-search]').value='Synthetic Written';
  const save=panel.querySelector('form').onsubmit({preventDefault(){}});
  view.pendingMutations[0].resolve({score:4});
  await flush();
  view.pendingResults.at(-1)([{...written,score:4,needs_grading:false},draft]);
  await save;await flush();
  assert.equal(view.results.querySelector('[data-result-search]').value,'Synthetic Written');
  assert.match(view.results.textContent,/1 of 2 attempts/);
  assert.doesNotMatch(view.results.textContent,/Synthetic Draft/);
});
