import test from 'node:test';
import assert from 'node:assert/strict';
import {splitSql,prepareMigration} from '../scripts/prepare-private-migration-replay.mjs';

test('sanitizes only the known top-level roster seed while retaining DDL and routine SQL',()=>{
  const ddl="create table public.quiz_student_roster(id text);";
  const seed="insert into public.quiz_student_roster values ('synthetic@example.invalid');";
  const routine="create function public.example() returns void language plpgsql as $$ begin insert into public.quiz_student_roster values ('placeholder;value'); end; $$;";
  const result=prepareMigration('20261207213905',ddl+'\n'+seed+'\n'+routine);
  assert.equal(result.removed,1);
  assert.ok(result.sql.includes(ddl));
  assert.ok(result.sql.includes(routine));
  assert.ok(!result.sql.includes('synthetic@example.invalid'));
});
test('redacts only the four identified history versions, not arbitrary SQL',()=>{
  const cases=[
    ['20261207203524',"insert into public.quiz_questions values ('synthetic question');"],
    ['20261207214626',"update public.quiz_student_roster as target set id = 'synthetic';"],
    ['20261208072735',"insert into public.quiz_security_settings values ('synthetic hash');"],
  ];
  for(const [version,statement] of cases){
    const src='alter table public.example add column synthetic text;\n'+statement;
    assert.equal(prepareMigration(version,src).removed,1);
    assert.ok(!prepareMigration(version,src).sql.includes(statement));
    assert.equal(prepareMigration('20261217000000',src).sql,src);
  }
});
test('fails closed on missing, duplicate or schema-less seed statement',()=>{
  const seed="insert into public.quiz_questions values ('synthetic');";
  const ddl='create table public.quiz_questions(id text);';
  assert.throws(()=>prepareMigration('20261207203524',ddl),/exactly one/);
  assert.throws(()=>prepareMigration('20261207203524',ddl+seed+seed),/exactly one/);
  assert.throws(()=>prepareMigration('20261207203524',seed),/No remaining schema/);
});
test('lexer preserves comments, escaped quotes, quoted identifiers and dollar bodies',()=>{
  const statements=["/* nested /* ; */ ; */ select E'one\\\'two;three';",'select "a;b";',
    'create function f() returns text language sql as $body$ select \';\'; $body$;',' -- end ;\n'];
  assert.deepEqual(splitSql(statements.join('')),statements);
  assert.throws(()=>splitSql("select 'unterminated"),/Unterminated/);
  assert.throws(()=>splitSql('/* unterminated'),/Unterminated/);
});

import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('CLI writes only a new private rehearsal directory and rejects mismatched inventory',()=>{
  const root=mkdtempSync(join(tmpdir(),'quiznexa-rehearsal-'));
  try{
    const input=join(root,'source'),inventory=join(root,'inventory.json'),out=join(root,'rehearsal');
    mkdirSync(input);
    const name='20261207203524_synthetic.sql';
    writeFileSync(join(input,name),"create table public.quiz_questions(id text); insert into public.quiz_questions values ('synthetic only');");
    writeFileSync(inventory,JSON.stringify([{version:'20261207203524'}]));
    const script=fileURLToPath(new URL('../scripts/prepare-private-migration-replay.mjs',import.meta.url));
    const run=(dest)=>spawnSync(process.execPath,[script,input,inventory,dest],{encoding:'utf8'});
    const good=run(out);
    assert.equal(good.status,0,good.stderr);
    assert.ok(readFileSync(join(out,name),'utf8').includes('create table'));
    assert.ok(!readFileSync(join(out,name),'utf8').includes('synthetic only'));
    assert.notEqual(run(out).status,0);
    writeFileSync(inventory,JSON.stringify([{version:'20261201000000'}]));
    const bad=join(root,'bad');
    assert.notEqual(run(bad).status,0);
    assert.equal(existsSync(bad),false);
  }finally{rmSync(root,{recursive:true,force:true});}
});
