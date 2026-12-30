import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {privateInputs,standaloneInput} from '../scripts/rehearse-private-postgres.mjs';

test('single-user input preserves exact routine source with blank-line delimiter',()=>{
  const sql="CREATE FUNCTION public.synthetic() RETURNS text LANGUAGE plpgsql AS $$\nBEGIN\n  PERFORM 1;\n\n  RETURN 'literal;';\nEND\n$$;";
  const result=standaloneInput(sql);
  const encoded=result.match(/decode\('([a-f0-9]+)','hex'\)/)?.[1];
  assert.ok(encoded);
  assert.equal(Buffer.from(encoded,'hex').toString('utf8'),sql);
  assert.equal(result.split(';\n\n').length,2,'one backend command, not a split routine');
});

test('transaction commands stay explicit and comments alone are skipped',()=>{
  const input=standaloneInput('BEGIN;\nCREATE TABLE synthetic(id integer);\nCOMMIT;\n-- fixture only');
  assert.equal(input,'BEGIN;\n\nCREATE TABLE synthetic(id integer);\n\nCOMMIT;\n\n');
});

function privateFixture(t){
  const root=mkdtempSync(join(tmpdir(),'quiznexa-rehearsal-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const source=join(root,'history'),repo=join(root,'repository'),inventory=join(root,'versions.json');
  mkdirSync(source);mkdirSync(repo);
  const markers=[
    ['20261207203524','Historical question seed omitted; never publish exam-bank contents.'],
    ['20261207213905','Historical roster seed omitted; student data stays private.'],
    ['20261207214626','Historical identity backfill omitted; student data stays private.'],
    ['20261208072735','Historical admin credential seed omitted; use a synthetic test credential.'],
  ];
  for(const [version,marker] of markers)writeFileSync(join(source,version+'_synthetic.sql'),'-- '+marker+'\nCREATE TABLE synthetic_'+version+'(id integer);');
  writeFileSync(inventory,JSON.stringify(markers.map(([version])=>({version}))));
  return {source,inventory,repo,markers};
}

test('read-only rehearsal requires matching version inventory and declared seed omissions',t=>{
  const f=privateFixture(t);
  assert.equal(privateInputs(f.source,f.inventory,f.repo).length,4);
  writeFileSync(f.inventory,JSON.stringify([{version:f.markers[0][0]}]));
  assert.throws(()=>privateInputs(f.source,f.inventory,f.repo),/inventory differs/);
});

test('known private seed still present is rejected even after a nested leading comment',t=>{
  const f=privateFixture(t),[version,marker]=f.markers[0];
  writeFileSync(join(f.source,version+'_synthetic.sql'),'-- '+marker+'\n/* outer /* inner */ comment */\nINSERT INTO public.quiz_questions VALUES (1);');
  assert.throws(()=>privateInputs(f.source,f.inventory,f.repo),/Known private seed statement remains/);
});

test('unreviewed history and in-repository sources are refused',t=>{
  const f=privateFixture(t),[version]=f.markers[0];
  assert.throws(()=>privateInputs(f.source,f.inventory,f.source),/outside the repository/);
  writeFileSync(join(f.source,version+'_synthetic.sql'),'CREATE TABLE synthetic(id integer);');
  assert.throws(()=>privateInputs(f.source,f.inventory,f.repo),/Missing reviewed omission marker/);
});
