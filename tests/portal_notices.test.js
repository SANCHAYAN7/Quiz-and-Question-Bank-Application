const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const h=readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const start=h.indexOf('let portalNoticeAuthorizedGeneration=');
const s=h.slice(start>=0?start:h.indexOf('let portalNoticeRequest='),h.indexOf('async function readSiteSettings()'));
function fixture(role, signedIn=true, preferences=new Map()){
  const node={hidden:true}, message={textContent:''}, close={}, mark={}, calls=[], events={};
  node.querySelector=()=>message;
  let clock=0;
  const document={hidden:false,querySelector:selector=>({'[data-notice-close]':close,'[data-notice-read]':mark}[selector]??node),addEventListener:(key,fn)=>events[key]=fn};
  const token='fixture.'+Buffer.from(JSON.stringify({sub:'synthetic-user',aal:'aal2'})).toString('base64url')+'.fixture';
  const ctx={portalRole:role,authToken:signedIn?token:null,authGeneration:1,platformAdmin:role==='admin',teacher:role==='teacher',teacherFactor:role!=='student'?{}:null,
    tokenAal:token=>JSON.parse(atob(token.split('.')[1])).aal,
    atob,main:{focus(){}},localStorage:{getItem:k=>preferences.get(k),setItem:(k,v)=>preferences.set(k,v),removeItem:k=>preferences.delete(k)},
    document, window:{addEventListener:(key,fn)=>events[key]=fn},
    setInterval:(fn,ms)=>{assert.equal(ms,30000);events.poll=fn;},
    performance:{now:()=>clock},
    supabase:(path,opts,token)=>new Promise((resolve,reject)=>calls.push({path,opts,token,resolve,reject})),
  };
  vm.createContext(ctx);vm.runInContext(s,ctx);
  const authorize=()=>vm.runInContext('portalNoticeAuthorizedGeneration=authGeneration',ctx);
  if(signedIn)authorize();
  return {node,message,close,mark,token,calls,events,ctx,document,authorize,next:()=>clock+=30000};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const role of ['admin','teacher','student']){
  test(role+' portal refreshes announcements and clears removed messages',async()=>{
    const f=fixture(role);
    f.ctx.startPortalNoticeRefresh();
    assert.equal(f.calls[0].token,null);
    assert.deepEqual(JSON.parse(f.calls[0].opts.body),{p_portal:role});
    f.calls[0].resolve('First');await tick();assert.equal(f.message.textContent,'First');
    f.next();f.events.poll();
    f.calls[1].resolve('Updated');await tick();assert.equal(f.message.textContent,'Updated');
    f.next();f.events.focus();
    f.calls[2].resolve('');await tick();assert.equal(f.node.hidden,true);
  });
}
test('stale and failed requests preserve the latest confirmed announcement',async()=>{
  const f=fixture('student');
  f.ctx.startPortalNoticeRefresh();
  f.next();f.events.online();
  f.calls[1].resolve('Current');await tick();
  f.calls[0].resolve('Old');await tick();assert.equal(f.message.textContent,'Current');
  f.next();f.events.poll();
  f.calls[2].reject(Error('offline'));await tick();assert.equal(f.node.hidden,false);
  f.document.hidden=true;f.next();f.events.poll();assert.equal(f.calls.length,3);
});

test('banner is hidden before login and returns after login without another fetch',async()=>{
  const f=fixture('student',false);
  f.ctx.startPortalNoticeRefresh();
  f.calls[0].resolve('Welcome');await tick();
  assert.equal(f.node.hidden,true);
  f.ctx.authToken=f.token;f.authorize();f.ctx.paintPortalNotice();
  assert.equal(f.message.textContent,'Welcome');
  f.ctx.authToken=null;f.ctx.paintPortalNotice();
  assert.equal(f.node.hidden,true);
});
test('close hides this announcement and changed content reopens the banner',async()=>{
  const f=fixture('teacher');
  f.ctx.startPortalNoticeRefresh();
  f.calls[0].resolve('A');await tick();
  f.close.onclick();assert.equal(f.node.hidden,true);
  f.next();f.events.poll();f.calls[1].resolve('A');await tick();
  assert.equal(f.node.hidden,true);
  f.next();f.events.poll();f.calls[2].resolve('B');await tick();
  assert.equal(f.message.textContent,'B');
});
test('mark as read survives a reload for the same account and portal',async()=>{
  const preferences=new Map();
  const first=fixture('student',true,preferences);
  first.ctx.startPortalNoticeRefresh();
  first.calls[0].resolve('Old message');await tick();
  first.mark.onclick();
  assert.equal(first.node.hidden,true);
  const reload=fixture('student',true,preferences);
  reload.ctx.startPortalNoticeRefresh();
  reload.calls[0].resolve('Old message');await tick();
  assert.equal(reload.node.hidden,true);
  reload.next();reload.events.poll();reload.calls[1].resolve('New message');await tick();
  assert.equal(reload.message.textContent,'New message');
});

test('a restored but unverified session cannot reveal announcements',async()=>{
  const f=fixture('teacher',false);
  f.ctx.authToken=f.token;
  f.ctx.startPortalNoticeRefresh();
  f.calls[0].resolve('Welcome');await tick();
  assert.equal(f.node.hidden,true);
  f.authorize();f.ctx.paintPortalNotice();
  assert.equal(f.node.hidden,false);
  f.ctx.authGeneration++;f.ctx.paintPortalNotice();
  assert.equal(f.node.hidden,true);
});
test('admin and teacher announcements wait for completed MFA and matching role',async()=>{
  for(const role of ['admin','teacher']){
    const f=fixture(role);
    f.ctx.teacherFactor=null;
    f.ctx.startPortalNoticeRefresh();
    f.calls[0].resolve('Staff notice');await tick();
    assert.equal(f.node.hidden,true);
    f.ctx.teacherFactor={};
    f.ctx.authToken='fixture.'+Buffer.from(JSON.stringify({sub:'synthetic-user',aal:'aal1'})).toString('base64url')+'.fixture';
    f.ctx.paintPortalNotice();
    assert.equal(f.node.hidden,true);
    f.ctx.authToken=f.token;f.ctx.paintPortalNotice();
    assert.equal(f.node.hidden,false);
    f.ctx.teacher=f.ctx.platformAdmin=false;f.ctx.paintPortalNotice();
    assert.equal(f.node.hidden,true);
  }
});
