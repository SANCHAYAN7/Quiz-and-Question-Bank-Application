const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {parseHTML}=require('linkedom');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const start=html.indexOf('const examVideoWatchLeaseMs')>=0?html.indexOf('const examVideoWatchLeaseMs'):html.indexOf('function stopStudentExamVideo(');
const end=html.indexOf('\nfunction teacherNotificationsView(',start);
assert.ok(start>=0&&end>start);
const source=html.slice(start,end);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}

function setup(){
  let now=100000,nextTimer=0;
  const timers=new Map(),heartbeats=[],signals=[],peers=[];
  const {document}=parseHTML('<html><body><main></main></body></html>');
  document.hidden=false;
  const createElement=document.createElement.bind(document);
  document.createElement=name=>{
    const element=createElement(name);
    if(name==='canvas'){element.getContext=()=>({drawImage(){}});element.toDataURL=()=> 'synthetic-frame';}
    return element;
  };
  const track={readyState:'live',stopped:false,stop(){this.stopped=true;}};
  const video={readyState:0,videoWidth:0,videoHeight:0};
  const camera={video,stream:{getVideoTracks:()=>[track]}};
  const attempt={attemptId:'synthetic-attempt',paused:false};
  let listenReply=()=>Promise.resolve({connection:'connection-a',offer:'synthetic-offer'});
  let remoteReply=()=>Promise.resolve();
  const context={
    document,main:document.querySelector('main'),teacher:true,route:()=>{},esc:String,
    examCamera:camera,session:attempt,examVideoIce:{},Math:{random:()=>0,min:Math.min,max:Math.max,round:Math.round},
    Date:{now:()=>now,parse:Date.parse},performance:{now:()=>now},noticeTime:()=> 'fixture-time',
    crypto:{randomUUID:()=> 'teacher-connection'},
    safeProfileImage:v=>v,
    setTimeout:(fn,delay)=>{const id=++nextTimer;timers.set(id,{fn,at:now+delay});return id;},
    clearTimeout:id=>timers.delete(id),
    RTCPeerConnection:class {
      constructor(){
        this.closed=false;this.replaceCount=0;this.connectionState='connected';
        this.transceiver={receiver:{track:{kind:'video'}},sender:{replaceTrack:async()=>{this.replaceCount++;}}};
        peers.push(this);
      }
      close(){this.closed=true;this.connectionState='closed';}
      async setRemoteDescription(){await remoteReply();}
      getTransceivers(){return [this.transceiver];}
      addTransceiver(){}
      async createOffer(){return {type:'offer',sdp:'fixture-offer'};}
      async createAnswer(){return {type:'answer',sdp:'fixture-answer'};}
    },
    completeExamIce:async(peer,description)=>description.sdp,
    examMonitor:(action,fields)=>{
      if(action==='heartbeat'){const d=deferred();heartbeats.push({fields,...d});return d.promise;}
      throw Error('Unexpected monitor action '+action);
    },
    examVideoAction:(action,attemptId,connection,sdp)=>{
      signals.push({action,attemptId,connection,sdp});
      if(action==='listen')return listenReply();
      if(action==='answer')return Promise.resolve({ok:true});
      throw Error('Unexpected signal '+action);
    },
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  function tick(ms){
    const until=now+ms;
    while(true){
      const task=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
      if(!task||task[1].at>until)break;
      const [id,{fn,at}]=task;timers.delete(id);now=at;fn();
    }
    now=until;
  }
  async function startWatching(){
    context.startExamMonitoring(camera,attempt);
    heartbeats[0].resolve({watching:true});await flush();
  }
  return {context,camera,attempt,track,heartbeats,signals,peers,tick,startWatching,
    setListen:fn=>{listenReply=fn;},setRemote:fn=>{remoteReply=fn;}};
}

test('failed monitoring heartbeat immediately stops remote video, not the local exam camera',async()=>{
  const s=setup();await s.startWatching();
  assert.equal(s.peers.length,1);assert.equal(s.peers[0].closed,false);
  s.tick(5000);s.heartbeats[1].reject(Error('Synthetic network failure'));await flush();
  assert.equal(s.peers[0].closed,true,'remote stream must stop when authorization cannot be confirmed');
  assert.equal(s.track.stopped,false);assert.equal(s.attempt.paused,false);
  assert.equal(s.camera.liveVideoPeer,null);
});

test('a hung heartbeat cannot leave the prior remote video sharing indefinitely',async()=>{
  const s=setup();await s.startWatching();
  s.tick(5000);assert.equal(s.heartbeats.length,2);
  s.tick(7000);assert.equal(s.peers[0].closed,true,'confirmed watch expires after twelve seconds');
  s.heartbeats[1].resolve({watching:true});await flush();
  assert.equal(s.peers.length,1,'late heartbeat must not revive an expired watch');
  s.tick(5000);s.heartbeats[2].resolve({watching:true});await flush();
  assert.equal(s.peers.length,2,'fresh heartbeat can recover');
});

test('a first heartbeat arriving after its watch window never starts a peer',async()=>{
  const s=setup();s.context.startExamMonitoring(s.camera,s.attempt);
  s.tick(12001);s.heartbeats[0].resolve({watching:true});await flush();
  assert.equal(s.peers.length,0);
  assert.equal(s.signals.length,0);
});

test('pause and resume require a fresh watch before sending another snapshot',async()=>{
  const s=setup();await s.startWatching();
  Object.assign(s.camera.video,{readyState:2,videoWidth:100,videoHeight:100});
  s.tick(5000);assert.equal(s.heartbeats[1].fields.p_frame,'synthetic-frame');
  s.heartbeats[1].resolve({watching:true});await flush();
  s.attempt.paused=true;s.context.stopStudentExamVideo(s.camera);
  s.attempt.paused=false;
  const resume=s.camera.reportMonitoring();
  assert.equal(s.heartbeats[2].fields.p_frame,null,'stale watch may not upload a snapshot after resume');
  s.heartbeats[2].resolve({watching:true});await resume;
});

test('a malformed truthy watching response is not permission to share video',async()=>{
  const s=setup();await s.startWatching();
  s.tick(5000);s.heartbeats[1].resolve({watching:'true'});await flush();
  assert.equal(s.peers[0].closed,true);
});

test('a valid heartbeat renews the lease and a false response revokes it',async()=>{
  const s=setup();await s.startWatching();
  s.tick(5000);s.heartbeats[1].resolve({watching:true});await flush();
  s.tick(5000);s.heartbeats[2].resolve({watching:true});await flush();
  s.tick(2000);assert.equal(s.peers.length,1);assert.equal(s.peers[0].closed,false,'healthy renewal retains the same peer');
  s.tick(3000);s.heartbeats[3].resolve({watching:false});await flush();
  assert.equal(s.peers[0].closed,true);
});

test('a delayed listen response from before pause cannot open a new peer after resume',async()=>{
  const s=setup(),listen=deferred();
  s.setListen(()=>listen.promise);
  await s.startWatching();assert.equal(s.peers.length,0);
  s.attempt.paused=true;s.context.stopStudentExamVideo(s.camera);
  s.attempt.paused=false;
  listen.resolve({connection:'old-connection',offer:'stale-offer'});await flush();
  assert.equal(s.peers.length,0,'stale offer must not attach the camera');
  assert.equal(s.signals.filter(x=>x.action==='answer').length,0);
});

test('revocation during remote-description negotiation cannot attach a video track or answer',async()=>{
  const s=setup(),remote=deferred();s.setRemote(()=>remote.promise);
  await s.startWatching();assert.equal(s.peers.length,1);
  s.attempt.paused=true;s.context.stopStudentExamVideo(s.camera);
  s.attempt.paused=false;remote.resolve();await flush();
  assert.equal(s.peers[0].closed,true);
  assert.equal(s.peers[0].replaceCount,0,'stale negotiation cannot attach the track');
  assert.equal(s.signals.filter(x=>x.action==='answer').length,0);
});

test('closing the teacher camera while its offer is pending cleans up the exact late connection',async()=>{
  const s=setup(),offer=deferred(),calls=[];
  s.context.document.defaultView.HTMLElement.prototype.scrollIntoView=()=>{};
  s.context.closeTeacherExamVideo=null;
  s.context.examMonitor=async(action)=>{
    if(action==='list')return [{attempt_id:'student-attempt',phase:'in_progress',full_name:'Synthetic student',student_id:'fixture',title:'Fixture exam',started_at:'2026-01-01'}];
    if(action==='frame')return {};
    throw Error('Unexpected monitor action '+action);
  };
  s.context.examVideoAction=(action,attemptId,connection)=>{
    calls.push({action,attemptId,connection});
    if(action==='offer')return offer.promise;
    if(action==='close')return Promise.resolve({ok:true});
    if(action==='receive')return Promise.resolve({});
    throw Error('Unexpected signal '+action);
  };
  s.context.teacherLiveExamView();await flush();
  const list=s.context.main.querySelector('[data-monitor-list]');
  const button=list.querySelector('[data-monitor-open]');
  await list.onclick({target:button});await flush();
  assert.ok(calls.some(x=>x.action==='offer'));
  s.context.main.querySelector('[data-monitor-close]').onclick();await flush();
  const before=calls.filter(x=>x.action==='close').length;
  offer.resolve({ok:true});await flush();
  const closes=calls.filter(x=>x.action==='close');
  assert.equal(closes.length,before+1,'late acknowledged offer must be closed again');
  assert.deepEqual(closes.at(-1),{action:'close',attemptId:'student-attempt',connection:'teacher-connection'});
  assert.equal(calls.filter(x=>x.action==='receive').length,0,'closed view must not poll stale signal');
});
