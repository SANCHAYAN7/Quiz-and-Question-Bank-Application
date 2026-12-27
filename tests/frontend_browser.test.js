const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

// Serve the exact static build (including its headers) through an isolated,
// reserved .invalid origin. Every browser request is fulfilled locally or
// aborted. Never call a real Supabase endpoint, use a real student account,
// or submit a real exam, even if a fixture is missing.
const root=path.join(__dirname,'..');
const origin='https://quiznexa-browser-test.invalid';
const output=path.join(root,'site-output');
const html=fs.readFileSync(path.join(output,'index.html'));
const config=require('../vercel.json');
const headers=Object.fromEntries(config.headers[0].headers.map(({key,value})=>[key,value]));
const token='fixture.'+Buffer.from(JSON.stringify({aal:'aal2',exp:4102444800})).toString('base64url')+'.fixture';
const exam={
  id:'synthetic-schedule',title:'Synthetic scheduled exam',state:'upcoming',
  opens_at:'2099-06-01T08:00:00.000Z',closes_at:'2099-06-01T09:00:00.000Z',
  total:5,manageable:true,
};
let browser;
before(async()=>{
  browser=await chromium.launch({
    ...(process.env.QUIZNEXA_CHROMIUM_EXECUTABLE?{executablePath:process.env.QUIZNEXA_CHROMIUM_EXECUTABLE}:{}),
  });
});
after(async()=>{await browser?.close();});

function deferred(){
  let resolve;
  const promise=new Promise(r=>{resolve=r;});
  return {promise,resolve};
}

async function fixture(t,role,handleSchedule,viewport={width:1280,height:900}){
  const context=await browser.newContext({serviceWorkers:'block',viewport});
  const unexpected=[],errors=[],calls=[];
  const cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS',
    'access-control-allow-headers':'apikey,authorization,content-type'};
  const json=(route,body,status=200)=>route.fulfill({status,headers:cors,contentType:'application/json',body:JSON.stringify(body)});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin&&url.pathname==='/')return route.fulfill({
      status:200,headers,contentType:'text/html',body:html,
    });
    if(url.origin===origin&&url.pathname==='/vendor/qrcode.min.js')return route.fulfill({
      status:200,contentType:'application/javascript',body:fs.readFileSync(path.join(output,'vendor/qrcode.min.js')),
    });
    if(url.hostname==='challenges.cloudflare.com'&&url.pathname==='/turnstile/v0/api.js'){
      // Widget stub only; no CAPTCHA token is issued and no login is submitted.
      return route.fulfill({status:200,contentType:'application/javascript',
        body:'window.turnstile={render:()=>1,remove(){},reset(){}};'});
    }
    if(url.hostname.endsWith('.supabase.co')){
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
      if(url.pathname==='/auth/v1/user'&&role)return json(route,role==='teacher'?{
        email:'synthetic-teacher@example.invalid',email_confirmed_at:'2026-01-01',
        app_metadata:{},factors:[{id:'fixture-factor',status:'verified',factor_type:'totp'}],
      }:{email:'synthetic123@quiznexa.ai',app_metadata:{role:'student'}});
      if(url.pathname==='/rest/v1/rpc/quiz_college_access'&&role==='teacher')return json(route,{
        memberships:[{role:'teacher',college_id:'fixture-college',college_name:'Synthetic College'}],
      });
      if(url.pathname==='/rest/v1/rpc/quiz_read_site_settings')return json(route,{exam_lead_minutes:5,exam_duration_minutes:60});
      if(url.pathname==='/rest/v1/rpc/quiz_my_header'&&role==='student')return json(route,{full_name:'Synthetic Student',class_roll:'123'});
      if(url.pathname==='/rest/v1/rpc/quiz_profile_photo'&&role==='student')return json(route,{});
      if(url.pathname==='/functions/v1/quiz-exams'&&role==='student'&&url.searchParams.get('action')==='profile-presence')return json(route,{});
      if(url.pathname==='/rest/v1/rpc/quiz_scheduled_exam'&&role&&handleSchedule){
        const {p_action,p_data}=request.postDataJSON();
        calls.push({action:p_action,data:p_data});
        return handleSchedule(p_action,p_data,(body,status)=>json(route,body,status));
      }
    }
    unexpected.push(url.origin+url.pathname);
    return route.abort('blockedbyclient');
  });
  if(role)await context.addInitScript(value=>{sessionStorage.setItem('quiznexa-session',value);},token);
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  t.after(async()=>{
    await context.close();
    assert.deepEqual(unexpected,[],'unexpected requests were blocked');
    assert.deepEqual(errors,[],'uncaught browser errors');
  });
  return {page,calls};
}

async function textVisible(page,selector,text){
  await page.locator(selector).filter({hasText:text}).waitFor({state:'visible'});
}

test('signed-out deep link is redirected to sign-in; password visibility works',async t=>{
  const {page,calls}=await fixture(t,null);
  await page.goto(origin+'/#/scheduled-exams');
  await page.getByRole('heading',{name:'Sign in to Quiznexa'}).waitFor();
  assert.match(page.url(),/#\/sign-in$/);
  assert.equal(await page.locator('[data-scheduled-list]').count(),0);
  assert.equal(await page.getByRole('button',{name:'Scheduled exams'}).count(),0);
  const password=page.locator('#sign-in-password');
  await page.getByRole('button',{name:'Show password'}).click();
  assert.equal(await password.getAttribute('type'),'text');
  await page.getByRole('button',{name:'Hide password'}).click();
  assert.equal(await password.getAttribute('type'),'password');
  assert.deepEqual(calls,[]);
});

test('student schedule survives a temporary failure, recovers, and clears on denied access',async t=>{
  let response=[exam],status=200;
  const {page,calls}=await fixture(t,'student',(action,data,reply)=>{
    assert.equal(action,'list');return reply(response,status);
  },{width:1024,height:768});
  await page.goto(origin+'/#/scheduled-exams');
  // Verify the real system-check gate first. Complete only its test fixture
  // state, not actual camera/microphone/identity checks, which remain untested.
  await page.waitForURL('**/#/system-check');
  assert.equal(await page.locator('[data-scheduled-list]').count(),0);
  await page.evaluate(()=>{readinessToken=authToken;route('Scheduled exams',true);});
  const list='[data-scheduled-list]',notice='[data-schedule-refresh-status]';
  await textVisible(page,list,exam.title);
  assert.equal(await page.locator('[data-manage]').count(),0);
  assert.equal(await page.locator('[data-results]').count(),0);
  await page.getByLabel('Search exams').fill('no matching synthetic title');
  await textVisible(page,list,'No exams match these filters.');
  await page.getByLabel('Search exams').fill('');
  await textVisible(page,list,exam.title);
  response={message:'Synthetic temporary failure'};status=503;
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await textVisible(page,notice,'Showing last loaded schedule');
  await textVisible(page,list,exam.title);
  response=[exam];status=200;
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-schedule-refresh-status]').textContent==='');
  await textVisible(page,list,exam.title);
  response={message:'Synthetic access denied'};status=403;
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await textVisible(page,notice,'Synthetic access denied');
  assert.equal(await page.locator(list).textContent(),'');
  assert.equal(await page.locator('[data-next-exam]').isVisible(),false);
  assert.deepEqual(calls.map(c=>c.action),['list','list','list','list']);
});

test('teacher cancellation wins over an older in-flight automatic refresh',async t=>{
  let lists=0;
  const pollStarted=deferred(),releasePoll=deferred();
  const {page,calls}=await fixture(t,'teacher',async(action,data,reply)=>{
    if(action==='cancel'){
      assert.deepEqual(data,{schedule_id:exam.id});return reply({ok:true});
    }
    assert.equal(action,'list');
    if(++lists===1)return reply([exam]);
    if(lists===2){
      pollStarted.resolve();
      await releasePoll.promise;
      return reply([exam]);
    }
    return reply([{...exam,state:'cancelled',manageable:false}]);
  });
  await page.clock.install();
  await page.goto(origin+'/#/scheduled-exams');
  const list='[data-scheduled-list]';
  await textVisible(page,list,'Upcoming');
  await page.clock.fastForward(15000);
  await Promise.race([pollStarted.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Automatic poll did not start')),10000);timer.unref();})]);
  let staleResponse;
  try{
    await page.getByRole('button',{name:'Cancel exam',exact:true}).click();
    await page.getByRole('button',{name:'Confirm cancellation'}).click();
    await textVisible(page,list,'Cancelled');
    assert.equal(await page.getByRole('button',{name:'Cancel exam',exact:true}).count(),0);
    staleResponse=page.waitForResponse(response=>response.url().endsWith('/rpc/quiz_scheduled_exam')&&response.request().postDataJSON().p_action==='list');
  }finally{
    // Always release the pending mocked request, even on assertion failure.
    releasePoll.resolve();
  }
  await (await staleResponse).finished();
  await page.waitForFunction(()=>document.querySelector('[data-refresh-schedule]').disabled===false);
  // Let the old response and DOM microtasks complete before asserting it
  // did not resurrect the cancelled exam.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await textVisible(page,list,'Cancelled');
  assert.equal(await page.getByRole('button',{name:'Cancel exam',exact:true}).count(),0);
  assert.deepEqual(calls.map(c=>c.action),['list','list','cancel','list']);
});

test('teacher scheduling validates dates and submits a synthetic CSV using IST',async t=>{
  let scheduled=false;
  const {page,calls}=await fixture(t,'teacher',(action,data,reply)=>{
    if(action==='list')return reply(scheduled?[exam]:[]);
    assert.equal(action,'create');
    scheduled=true;
    return reply({ok:true});
  });
  await page.goto(origin+'/#/scheduled-exams');
  const form=page.locator('#schedule-create'),list='[data-scheduled-list]';
  await textVisible(page,list,'No scheduled exams.');
  await form.getByLabel('Exam name').fill(exam.title);
  await form.getByLabel('Opens (IST)').fill('2099-06-01T13:30');
  await form.getByLabel('Closes (IST)').fill('2099-06-01T13:29');
  await form.getByLabel('Access code').fill('1234');
  await form.getByLabel('Question CSV').setInputFiles({
    name:'synthetic.csv',mimeType:'text/csv',
    buffer:Buffer.from('subject,difficulty,prompt,a,b,c,d,correct\nMath,Easy,2 + 2?,2,3,4,5,C'),
  });
  await form.getByRole('button',{name:'Schedule exam',exact:true}).click();
  await textVisible(page,'#schedule-create [role=status]','closing time must be after opening');
  assert.deepEqual(calls.map(c=>c.action),['list'],'invalid dates must not submit');
  await form.getByLabel('Closes (IST)').fill('2099-06-01T14:30');
  await form.getByRole('button',{name:'Schedule exam',exact:true}).click();
  await textVisible(page,list,exam.title);
  await textVisible(page,'#schedule-create [role=status]','Exam scheduled.');
  assert.deepEqual(calls.map(c=>c.action),['list','create','list']);
  assert.deepEqual(calls[1].data,{
    title:exam.title,code:'1234',college_id:'fixture-college',
    opens_at:exam.opens_at,closes_at:exam.closes_at,
    questions:[{subject:'Math',difficulty:'Easy',prompt:'2 + 2?',a:'2',b:'3',c:'4',d:'5',correct:3}],
  });
});

test('student resumes saved answers, retries a failed recovered draft and submits the edited paper',async t=>{
  const open={...exam,state:'open',started:true,manageable:false};
  const attemptId='236a7a3c-8d02-4a2d-8ec9-d51498939b48';
  const revision=Date.now();
  const answers=[3,'Recovered written answer'];
  let drafts=0;
  const {page,calls}=await fixture(t,'student',(action,data,reply)=>{
    if(action==='list')return reply([open]);
    assert.equal(data.schedule_id,open.id);
    assert.equal(data.attempt_id,attemptId);
    if(action==='gate')return reply({ok:true});
    if(action==='start')return reply({
      questions:[{type:'mcq',marks:1,prompt:'Synthetic choice',a:'One',b:'Two',c:'Three',d:'Four'},
        {type:'short',marks:2,prompt:'Synthetic written question'}],
      set_label:'A',closes_at:'2099-06-01T09:00:00Z',server_time:'2099-06-01T08:00:00Z',
    });
    if(action==='draft')return ++drafts===1?reply({message:'Synthetic network failure'},503):reply({ok:true});
    assert.equal(action,'submit');return reply({ok:true});
  });
  await page.goto(origin+'/#/scheduled-exams');
  await page.waitForURL('**/#/system-check');
  await page.evaluate(({id,attemptId,revision,answers})=>{
    // Only synthetic browser state; camera/identity/monitoring are outside
    // this test's scope. The actual scheduling, answer and RPC code runs.
    readinessToken=authToken;
    sessionStorage.setItem('quiznexa-scheduled-attempts',JSON.stringify({[id]:{attemptId,answers,index:1,draftRevision:revision}}));
    startExamCamera=async()=>{examCamera={stream:{getTracks:()=>[]},video:document.createElement('video')};return true;};
    startStudentExamMessages=()=>{};startExamMonitoring=()=>{};checkExamCamera=()=>{};
    route('Scheduled exams',true);
  },{id:open.id,attemptId,revision,answers});
  await page.getByRole('button',{name:'Resume exam in this tab'}).click();
  await page.getByLabel('4-digit exam code').fill('0427');
  await page.getByRole('button',{name:'Resume exam',exact:true}).click();
  const written=page.getByLabel('Write your answer');
  await written.waitFor();
  assert.equal(await written.inputValue(),answers[1]);
  await page.waitForFunction(()=>session?.savedRevision===session?.draftRevision&&Number.isFinite(session?.savedRevision));
  const recovered=calls.filter(c=>c.action==='draft');
  assert.equal(recovered.length,2);
  for(const {data} of recovered){assert.equal(data.revision,revision);assert.deepEqual(data.answers,answers);}
  await written.fill('Edited written answer');
  await page.getByRole('button',{name:'Previous question'}).click();
  assert.equal(await page.locator('.option[aria-pressed=true]').textContent(),'CThree');
  await page.locator('.option').nth(1).click();
  await page.getByRole('button',{name:'Next question'}).click();
  assert.equal(await written.inputValue(),'Edited written answer');
  await page.waitForFunction(()=>session?.savedRevision===session?.draftRevision);
  const latest=calls.filter(c=>c.action==='draft').at(-1).data;
  assert.ok(latest.revision>revision);
  assert.deepEqual(latest.answers,[2,'Edited written answer']);
  await page.getByRole('button',{name:'Submit quiz'}).click();
  await page.getByRole('heading',{name:'Exam submitted'}).waitFor();
  assert.deepEqual(calls.find(c=>c.action==='submit').data.answers,[2,'Edited written answer']);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('quiznexa-scheduled-attempts')),null);
});
