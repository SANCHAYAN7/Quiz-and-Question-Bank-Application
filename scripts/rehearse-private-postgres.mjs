import {chmodSync,mkdtempSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {splitSql} from './prepare-private-migration-replay.mjs';
import {compareMigrationVersions} from './check-migration-versions.mjs';

const repository=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const seedRules=new Map([
  ['20261207203524',['Historical question seed omitted; never publish exam-bank contents.',/^insert\s+into\s+public\.quiz_questions\b/i]],
  ['20261207213905',['Historical roster seed omitted; student data stays private.',/^insert\s+into\s+public\.quiz_student_roster\b/i]],
  ['20261207214626',['Historical identity backfill omitted; student data stays private.',/^update\s+public\.quiz_student_roster\s+as\s+target\b/i]],
  ['20261208072735',['Historical admin credential seed omitted; use a synthetic test credential.',/^insert\s+into\s+public\.quiz_security_settings\b/i]],
]);

function within(child,parent){
  const r=relative(parent,child);
  return r===''||(!r.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&r!=='..'&&!isAbsolute(r));
}

export function privateInputs(source,inventory,repo=repository){
  const dir=realpathSync(source),list=realpathSync(inventory);
  if(within(dir,repo)||within(list,repo))throw Error('Keep reviewed history and inventory outside the repository');
  const entries=readdirSync(dir,{withFileTypes:true}).filter(e=>e.name.endsWith('.sql'));
  if(entries.some(e=>!e.isFile()))throw Error('Refusing non-regular migration files');
  const names=entries.map(e=>e.name).sort();
  const {remoteOnly,localOnly}=compareMigrationVersions(names,JSON.parse(readFileSync(list,'utf8')));
  if(remoteOnly.length||localOnly.length)throw Error('Private replay version inventory differs');
  const files=names.map(name=>({version:name.slice(0,14),sql:readFileSync(join(dir,name),'utf8')}));
  // Require the preparer's known omission markers; this is not a general
  // privacy sanitizer. Operators must privately review every statement first.
  for(const [version,[marker,pattern]] of seedRules){
    const sql=files.find(f=>f.version===version)?.sql;
    if(!sql?.includes(marker))throw Error('Missing reviewed omission marker for '+version);
    if(splitSql(sql).some(part=>pattern.test(stripLeadingComments(part))))throw Error('Known private seed statement remains in '+version);
  }
  return files;
}

function stripLeadingComments(statement){
  let s=statement.trimStart();
  for(;;){
    if(s.startsWith('--')){const i=s.indexOf('\n');s=i<0?'':s.slice(i+1).trimStart();}
    else if(s.startsWith('/*')){
      let depth=1,i=2;
      while(depth&&i<s.length){if(s.slice(i,i+2)==='/*'){depth++;i+=2;}else if(s.slice(i,i+2)==='*/'){depth--;i+=2;}else i++;}
      if(depth)throw Error('Unterminated SQL comment');
      s=s.slice(i).trimStart();
    }else return s;
  }
}

export function standaloneInput(sql){
  const statements=splitSql(sql).filter(s=>stripLeadingComments(s).trim());
  return statements.map(statement=>{
    const body=statement.trim();
    // postgres --single -j treats semicolon + two newlines as end-of-input,
    // even in quoted routine bodies. Use exact UTF-8 bytes in dynamic SQL for
    // those statements, preserving their text instead of rewriting literals.
    if(/;\n\n/.test(body)){
      return "DO $replay$ BEGIN EXECUTE convert_from(decode('"+Buffer.from(statement,'utf8').toString('hex')+"','hex'),'UTF8'); END $replay$;";
    }
    return body.endsWith(';')?body:body+';';
  }).join('\n\n')+'\n\n';
}

export function rehearse(binDirectory,source,inventory){
  const bin=realpathSync(binDirectory);
  const files=privateInputs(source,inventory);
  const root=mkdtempSync(join(tmpdir(),'quiznexa-private-replay-'));
  chmodSync(root,0o700);
  if(within(root,repository))throw Error('Temporary replay directory must be outside the repository');
  const data=join(root,'data');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|HOME|LANG|LC_[A-Z_]+|TZ|LD_LIBRARY_PATH)$/.test(key)));
  function run(program,args,input,label){
    const r=spawnSync(join(bin,program),args,{input,encoding:'utf8',env,maxBuffer:32*1024*1024});
    const output=(r.stdout??'')+(r.stderr??'');
    writeFileSync(join(root,label+'.log'),output,{mode:0o600});
    if(r.error||r.status!==0||/\b(?:ERROR|FATAL|PANIC):/.test(output))throw Error(label+' failed; review private log locally');
    return output;
  }
  const pgArgs=['--single','-j','-D',data,'-c','search_path=public,extensions','-c','log_min_error_statement=panic','-c','log_error_verbosity=terse','-c','log_min_messages=notice','postgres'];
  try{
    const version=run('postgres',['--version'],undefined,'version');
    if(!/PostgreSQL\) 17\./i.test(version))throw Error('Expected a local PostgreSQL 17 binary');
    run('initdb',['-D',data,'-U','postgres','-A','trust','--no-locale','-E','UTF8'],undefined,'initdb');
    const bootstrap=readFileSync(join(repository,'tests','migration_postgres_fixture.sql'),'utf8');
    run('postgres',pgArgs,standaloneInput(bootstrap),'bootstrap');
    for(const file of files)run('postgres',pgArgs,standaloneInput(file.sql),'migration-'+file.version);
    run('postgres',pgArgs,standaloneInput(readFileSync(join(repository,'tests','migration_replay_smoke.sql'),'utf8')),'schema-smoke');
    const flowArgs=[...pgArgs.slice(0,-1),'-c','quiznexa.replay_fixture=isolated','postgres'];
    const flow=run('postgres',flowArgs,standaloneInput(readFileSync(join(repository,'tests','migration_scheduled_exam_flow.sql'),'utf8')),'exam-flow');
    if(!flow.includes('Synthetic scheduled exam flow passed'))throw Error('Exam-flow success marker missing');
    const query=readFileSync(join(repository,'scripts','quiznexa_schema_fingerprint.sql'),'utf8').trim().replace(/;$/,'');
    const output=run('postgres',pgArgs,'SELECT jsonb_agg(to_jsonb(f)) FROM (\n'+query+'\n) f;\n\n','fingerprint');
    const match=output.match(/jsonb_agg = "(\[.*\])"\s*\(typeid/);
    if(!match)throw Error('Fingerprint output missing');
    const fingerprint=JSON.parse(match[1]);
    writeFileSync(join(root,'candidate-fingerprint.json'),JSON.stringify(fingerprint,null,2)+'\n',{mode:0o600});
    console.log('Private standalone replay: '+files.length+' migrations, schema and synthetic exam-flow smoke checks passed.');
    console.log('Private logs/fingerprint: '+root);
    console.log('This is a minimal PostgreSQL fixture, NOT a full Supabase stack or permission to repair production history.');
    return root;
  }catch(error){
    // Do not print SQL, stderr, or sensitive literals. The local folder is mode 0700.
    console.error('Private replay stopped: '+error.message+'; logs: '+root);
    return null;
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==5)throw Error('Usage: node scripts/rehearse-private-postgres.mjs POSTGRES_BIN_DIR REVIEWED_PRIVATE_REPLAY_DIR PRIVATE_VERSIONS_JSON');
    if(!rehearse(...process.argv.slice(2)))process.exitCode=1;
  }catch(error){console.error('Private replay refused: '+error.message);process.exitCode=2;}
}
