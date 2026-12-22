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
const source=html.slice(start,end);
const exam={
  id:'scheduled-1',title:'Synthetic exam',opens_at:'2026-12-23T02:00:00Z',
  closes_at:'2026-12-23T03:00:00Z',state:'upcoming',total:5,manageable:true,
};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function setup(teacher=false){
  const {document,window}=parseHTML('<html><body><main></main></body></html>');
  const main=document.querySelector('main');
  const calls=[], pending=[], pendingResults=[], timers=new Map();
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
    scheduledAttemptId:()=>null,esc:s=>String(s),route:()=>{},
    readSiteSettings:()=>Promise.reject(Error('Settings unavailable in fixture')),
    FormData:class {},
    scheduledExamAction:(action,data)=>{
      calls.push([action,data]);
      if(action==='list')return new Promise((resolve,reject)=>pending.push({resolve,reject}));
      if(action==='cancel')return Promise.resolve({ok:true});
      if(action==='results')return new Promise(resolve=>pendingResults.push(resolve));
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
    main,calls,pending,pendingResults,timers,resolve,reject,poll,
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
