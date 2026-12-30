import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {compareEdgeFunctions,auditFromFiles} from '../scripts/check-edge-function-parity.mjs';

const manifest={functions:[{slug:'quiz-exams',verify_jwt:true},{slug:'quiz-password-request',verify_jwt:false}]};
const snapshot={functions:[
  {slug:'quiz-exams',verify_jwt:true,files:[{name:'index.ts',content:'export const fixture=1;\n'},{name:'lib/helper.ts',content:'fixture helper\n'}]},
  {slug:'quiz-password-request',verify_jwt:false,files:[{name:'index.ts',content:'fixture reset\n'}]},
]};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'edge-parity-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(dir,'repo'),local=join(root,'functions');
  mkdirSync(local,{recursive:true});
  for(const fn of snapshot.functions)for(const file of fn.files){
    const path=join(local,fn.slug,file.name);
    mkdirSync(join(path,'..'),{recursive:true});
    writeFileSync(path,file.content);
  }
  return {dir,root,local};
}

test('exact function files and explicitly expected JWT flags pass',t=>{
  const {local}=fixture(t);
  assert.equal(compareEdgeFunctions(local,manifest,snapshot).ok,true);
});

test('missing local or deployed functions block an otherwise valid inventory',t=>{
  const {local}=fixture(t);
  rmSync(join(local,'quiz-exams'),{recursive:true});
  const altered={functions:[snapshot.functions[0]]};
  const r=compareEdgeFunctions(local,manifest,altered);
  assert.equal(r.ok,false);
  assert.equal(r.rows[0].localPresent,false);
  assert.equal(r.rows[1].livePresent,false);
});

test('source drift and missing or extra dependency files are detected without revealing contents',t=>{
  const {local}=fixture(t);
  writeFileSync(join(local,'quiz-exams','index.ts'),'synthetic-private-value');
  rmSync(join(local,'quiz-exams','lib','helper.ts'));
  writeFileSync(join(local,'quiz-exams','lib','extra.ts'),'private');
  const r=compareEdgeFunctions(local,manifest,snapshot);
  assert.deepEqual(r.rows[0],{slug:'quiz-exams',livePresent:true,localPresent:true,jwtMatches:true,missingFiles:1,extraFiles:1,changedFiles:1});
  assert.equal(r.ok,false);
  assert.doesNotMatch(JSON.stringify(r),/synthetic-private-value|helper\.ts|extra\.ts/);
});

test('JWT verification drift fails even when source bytes match',t=>{
  const {local}=fixture(t);
  const data=structuredClone(snapshot);
  data.functions[1].verify_jwt=true;
  const r=compareEdgeFunctions(local,manifest,data);
  assert.equal(r.ok,false);
  assert.equal(r.rows[1].jwtMatches,false);
});

test('unexpected local or deployed functions are not silently excluded',t=>{
  const {local}=fixture(t);
  mkdirSync(join(local,'unreviewed-local'));
  const data=structuredClone(snapshot);
  data.functions.push({slug:'unreviewed-live',verify_jwt:true,files:[{name:'index.ts',content:'private'}]});
  const r=compareEdgeFunctions(local,manifest,data);
  assert.equal(r.ok,false);
  assert.equal(r.unexpectedLive,1);
  assert.equal(r.unexpectedLocal,1);
  assert.doesNotMatch(JSON.stringify(r),/unreviewed-/);
});

test('invalid paths, duplicate records, case-colliding names and unknown JWT flags fail closed',t=>{
  const {local}=fixture(t);
  for(const change of [
    data=>data.functions[0].files[0].name='../private.txt',
    data=>data.functions.push(data.functions[0]),
    data=>data.functions[0].files.push({name:'INDEX.ts',content:'x'}),
    data=>delete data.functions[0].verify_jwt,
    data=>data.functions[0].files[0].content=null,
    data=>data.functions[0].files=[],
    data=>data.functions[0].files.shift(),
    data=>data.functions[0].files[0].content='',
  ]){
    const data=structuredClone(snapshot);change(data);
    assert.throws(()=>compareEdgeFunctions(local,manifest,data),/Invalid edge function inventory/);
  }
});

test('local dependency symlinks are rejected rather than followed',t=>{
  const {dir,local}=fixture(t);
  writeFileSync(join(dir,'private.txt'),'synthetic-private-value');
  symlinkSync(join(dir,'private.txt'),join(local,'quiz-exams','other.ts'));
  assert.throws(()=>compareEdgeFunctions(local,manifest,snapshot),/Invalid edge function inventory/);
});

test('private snapshot must be outside the source checkout and errors redact source text',t=>{
  const {dir,root,local}=fixture(t);
  const policy=join(root,'manifest.json'),privateFile=join(dir,'live.json'),unsafe=join(root,'live.json');
  writeFileSync(policy,JSON.stringify(manifest));
  writeFileSync(privateFile,JSON.stringify(snapshot));
  writeFileSync(unsafe,JSON.stringify(snapshot));
  assert.equal(auditFromFiles(local,policy,privateFile,root).ok,true);
  assert.throws(()=>auditFromFiles(local,policy,unsafe,root));
  writeFileSync(privateFile,'synthetic-private-value not valid JSON');
  const result=spawnSync(process.execPath,['scripts/check-edge-function-parity.mjs',local,policy,privateFile],{encoding:'utf8'});
  assert.equal(result.status,2);
  assert.doesNotMatch(result.stderr+result.stdout,/synthetic-private-value/);
});


// The actual role-specific frontend function and Vercel config must agree.
// These legacy functions only allowed the original portal origin, so the
// same-origin rewrites are part of the release contract for the three roles.
test('legacy exam, CSV and reset paths map to matching Vercel rewrites without losing action queries',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  const start=html.indexOf('function quizApiUrl('),end=html.indexOf('\nasync function quizFetch(',start);
  assert.ok(start>=0&&end>start);
  const actualDatabase=html.match(/const database = "([^"]+)";/)?.[1];
  assert.ok(actualDatabase&&new URL(actualDatabase).protocol==='https:');
  for(const role of ['admin','teacher','student','']){
    const context=vm.createContext({portalRole:role,database:actualDatabase});
    vm.runInContext(html.slice(start,end),context);
    for(const slug of ['quiz-exams','quiz-csv-import','quiz-password-request']){
      const original='/functions/v1/'+slug+'?action=fixture%20action';
      const mapped=context.quizApiUrl(original);
      if(!role)assert.equal(mapped,actualDatabase+original);
      else{
        assert.equal(mapped,'/quiz-api/'+slug+'?action=fixture%20action');
        const matches=config.rewrites.filter(rule=>rule.source==='/quiz-api/'+slug);
        assert.equal(matches.length,1);
        assert.equal(matches[0].destination,actualDatabase+'/functions/v1/'+slug);
      }
    }
    assert.equal(context.quizApiUrl('/functions/v1/quiz-college-password'),actualDatabase+'/functions/v1/quiz-college-password');
    assert.equal(context.quizApiUrl('/rest/v1/rpc/quiz_scheduled_exam'),actualDatabase+'/rest/v1/rpc/quiz_scheduled_exam');
  }
});
