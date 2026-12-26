const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const h=readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const s=h.slice(h.indexOf('let portalNoticeRequest='),h.indexOf('async function readSiteSettings()'));
function fixture(role){
  const node={textContent:'',hidden:true}, calls=[], events={};
  let clock=0;
  const document={hidden:false,querySelector:()=>node,addEventListener:(key,fn)=>events[key]=fn};
  const ctx={portalRole:role, document, window:{addEventListener:(key,fn)=>events[key]=fn},
    setInterval:(fn,ms)=>{assert.equal(ms,30000);events.poll=fn;},
    performance:{now:()=>clock},
    supabase:(path,opts,token)=>new Promise((resolve,reject)=>calls.push({path,opts,token,resolve,reject})),
  };
  vm.createContext(ctx);vm.runInContext(s,ctx);
  return {node,calls,events,ctx,document,next:()=>clock+=30000};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const role of ['admin','teacher','student']){
  test(role+' portal refreshes announcements and clears removed messages',async()=>{
    const f=fixture(role);
    f.ctx.startPortalNoticeRefresh();
    assert.equal(f.calls[0].token,null);
    assert.deepEqual(JSON.parse(f.calls[0].opts.body),{p_portal:role});
    f.calls[0].resolve('First');await tick();assert.equal(f.node.textContent,'First');
    f.next();f.events.poll();
    f.calls[1].resolve('Updated');await tick();assert.equal(f.node.textContent,'Updated');
    f.next();f.events.focus();
    f.calls[2].resolve('');await tick();assert.equal(f.node.hidden,true);
  });
}
test('stale and failed requests preserve the latest confirmed announcement',async()=>{
  const f=fixture('student');
  f.ctx.startPortalNoticeRefresh();
  f.next();f.events.online();
  f.calls[1].resolve('Current');await tick();
  f.calls[0].resolve('Old');await tick();assert.equal(f.node.textContent,'Current');
  f.next();f.events.poll();
  f.calls[2].reject(Error('offline'));await tick();assert.equal(f.node.hidden,false);
  f.document.hidden=true;f.next();f.events.poll();assert.equal(f.calls.length,3);
});
