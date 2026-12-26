const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const html=readFileSync(join(__dirname,'../index.html'),'utf8');
const from=html.indexOf('async function verifiedAdminOperation(');
const to=html.indexOf('async function platformBackendView(',from);
assert.ok(from>=0&&to>from);
function fixture(allowed,changeSession=false){
  const calls=[];
  const context={authGeneration:1,authToken:'fake-admin'};
  context.supabase=async(path,options)=>{
    calls.push([path,options]);
    if(calls.length===1){
      if(changeSession)context.authGeneration++;
      return {platform_admin:allowed};
    }
    return {success:true};
  };
  vm.createContext(context);
  vm.runInContext(html.slice(from,to),context);
  return {calls,request:context.verifiedAdminOperation};
}
test('admin console denies requests without a verified session',async()=>{
  for(const fixtureArgs of [[false],[true,true],['true']]){
    const f=fixture(...fixtureArgs);
    await assert.rejects(f.request('/auth/v1/logout?scope=others'),/authenticator/);
    assert.equal(f.calls.length,1);
  }
});
test('admin password change sends only the current and new password to the self-service endpoint',async()=>{
  const f=fixture(true);
  await f.request('/auth/v1/user','PUT',{current_password:'synthetic-current',password:'synthetic-replacement'});
  assert.equal(f.calls[1][0],'/auth/v1/user');
  assert.equal(f.calls[1][1].method,'PUT');
  assert.deepEqual(JSON.parse(f.calls[1][1].body),{current_password:'synthetic-current',password:'synthetic-replacement'});
});
test('sign out other devices uses the restricted logout scope after authorization',async()=>{
  const f=fixture(true);
  await f.request('/auth/v1/logout?scope=others');
  assert.equal(f.calls[1][0],'/auth/v1/logout?scope=others');
  assert.equal(f.calls[1][1].method,'POST');
  assert.equal(f.calls[1][1].body,undefined);
});
