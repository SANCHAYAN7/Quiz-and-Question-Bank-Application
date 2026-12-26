const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const vm=require('node:vm');

const source=stripTypeScriptTypes(readFileSync(join(__dirname,'../supabase/functions/quiz-college-password/index.ts'),'utf8'));
const target='00000000-0000-4000-8000-000000000001';
const college='00000000-0000-4000-8000-000000000002';
const actor='00000000-0000-4000-8000-000000000003';
const testPassword='Synthetic passphrase 49!';
const action={
  action:'admin-set-password',college_id:college,user_id:target,
  password:testPassword,password_confirmation:testPassword,
};
function fixture({admin=true,protectedTarget=false,protectionStatus=200,role='student', actorId=actor}={}){
  const calls=[], logs=[];
  let handler;
  vm.runInNewContext(source,{
    Deno:{serve:fn=>{handler=fn;},env:{get:name=>({
      SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',
    })[name]}},
    console:{info:message=>logs.push(message)},Request,Response,URL,TextEncoder,
    fetch:async (url,options)=>{
      const path=new URL(url).pathname;
      calls.push({path,options});
      if(path.endsWith('/quiz_college_access'))return Response.json({platform_admin:admin});
      if(path==='/auth/v1/user')return Response.json({id:actorId});
      if(path.endsWith('/quiz_platform_student_directory'))return Response.json(role==='student'?[{
        uid:target,verified_student:true,college_id:college,membership_active:true,
      }]:[]);
      if(path.endsWith('/quiz_platform_manage'))return Response.json({teachers:role==='teacher'?[{
        user_id:target,college_id:college,active:true,
      }]:[]});
      if(path.endsWith('/quiz_platform_admins'))return Response.json(protectedTarget?[{user_id:target}]:[],{status:protectionStatus});
      if(path.startsWith('/auth/v1/admin/users/'))return Response.json({});
      throw Error('Unexpected request');
    },
  });
  return {calls,logs,submit:body=>handler(new Request('https://fixture.invalid',{
    method:'POST',headers:{Authorization:'Bearer test-admin-token'},body:JSON.stringify(body),
  }))};
}
const authWrite=call=>call.path.startsWith('/auth/v1/admin/users/');

test('sets the selected student or teacher password using server-only Auth access',async()=>{
  for(const role of ['student','teacher']){
    const f=fixture({role});
    const result=await f.submit(action);
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{message:'Password updated.'});
    const updates=f.calls.filter(authWrite);
    assert.equal(updates.length,1);
    assert.equal(updates[0].path,'/auth/v1/admin/users/'+target);
    assert.equal(updates[0].options.headers.authorization,'Bearer fixture-service');
    assert.deepEqual(JSON.parse(updates[0].options.body),{password:testPassword});
    assert.ok(f.logs[0].includes('admin_password_changed'));
    assert.ok(!f.logs[0].includes(testPassword));
  }
});
test('rejects a session that fails the MFA-backed administrator check',async()=>{
  const f=fixture({admin:false});
  assert.equal((await f.submit(action)).status,403);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].options.headers.authorization,'Bearer test-admin-token');
});
test('rejects mismatched or oversized passwords before contacting Auth',async()=>{
  const f=fixture();
  assert.equal((await f.submit({...action,password_confirmation:'different'})).status,400);
  const long='é'.repeat(37);
  assert.equal((await f.submit({...action,password:long,password_confirmation:long})).status,400);
  assert.equal(f.calls.length,0);
});
test('rejects a target outside the selected college',async()=>{
  const f=fixture();
  assert.equal((await f.submit({...action,college_id:actor})).status,404);
  assert.equal(f.calls.some(authWrite),false);
});
test('blocks own account, other admins, and requests when target protection cannot be checked',async()=>{
  for(const [options,status] of [[{actorId:target},403],[{protectedTarget:true},403],[{protectionStatus:403},503]]){
    const f=fixture(options);
    assert.equal((await f.submit(action)).status,status);
    assert.equal(f.calls.some(authWrite),false);
  }
});

test('verified admins can paste without relaxing student clipboard restrictions',()=>{
  const html=readFileSync(join(__dirname,'../index.html'),'utf8');
  const start=html.indexOf("for (const eventName of ['copy', 'cut', 'paste', 'drop'])");
  const end=html.indexOf("document.addEventListener('contextmenu'",start);
  assert.ok(start>=0&&end>start);
  const handlerSource=html.slice(start,end);
  for(const [teacher,platformAdmin,expected] of [[false,true,false],[false,false,true],[true,false,false]]){
    const handlers=new Map();
    vm.runInNewContext(handlerSource,{hosted:true,teacher,platformAdmin,document:{
      addEventListener:(name,callback)=>handlers.set(name,callback),
    }});
    for(const name of ['copy','cut','paste','drop']){
      let blocked=false;
      handlers.get(name)({preventDefault(){blocked=true;}});
      assert.equal(blocked,expected);
    }
  }
});
