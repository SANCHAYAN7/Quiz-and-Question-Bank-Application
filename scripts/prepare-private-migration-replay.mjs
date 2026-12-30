import {readdirSync,readFileSync,mkdirSync,writeFileSync,realpathSync,existsSync} from 'node:fs';
import {dirname,basename,join,relative,isAbsolute,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {compareMigrationVersions} from './check-migration-versions.mjs';

const rules = new Map([
  ['20261207203524', [/^insert\s+into\s+public\.quiz_questions\b/i, 'Historical question seed omitted; never publish exam-bank contents.']],
  ['20261207213905', [/^insert\s+into\s+public\.quiz_student_roster\b/i, 'Historical roster seed omitted; student data stays private.']],
  ['20261207214626', [/^update\s+public\.quiz_student_roster\s+as\s+target\b/i, 'Historical identity backfill omitted; student data stays private.']],
  ['20261208072735', [/^insert\s+into\s+public\.quiz_security_settings\b/i, 'Historical admin credential seed omitted; use a synthetic test credential.']],
]);

// Split only at top-level semicolons, retaining all original bytes elsewhere.
// Dollar-quoted routines, escaped literals, quoted identifiers and nested comments
// must not be mistaken for top-level seed statements.
export function splitSql(sql) {
  const parts=[];
  let start=0, quote=null, block=0, escapedString=false;
  for(let i=0;i<sql.length;i++){
    const ch=sql[i],next=sql[i+1];
    if(block){
      if(ch==='/'&&next==='*'){block++;i++;}
      else if(ch==='*'&&next==='/'){block--;i++;}
      continue;
    }
    if(quote==='line'){if(ch==='\n')quote=null;continue;}
    if(quote==="'"){
      if(escapedString&&ch==='\\'){i++;continue;}
      if(ch==="'"&&next==="'"){i++;continue;}
      if(ch==="'")quote=null;
      continue;
    }
    if(quote==='"'){
      if(ch==='"'&&next==='"'){i++;continue;}
      if(ch==='"')quote=null;
      continue;
    }
    if(quote){if(sql.startsWith(quote,i)){i+=quote.length-1;quote=null;}continue;}
    if(ch==='-'&&next==='-'){quote='line';i++;continue;}
    if(ch==='/'&&next==='*'){block=1;i++;continue;}
    if(ch==="'"||ch==='"'){
      quote=ch;
      escapedString=ch==="'"&&/[eE]/.test(sql[i-1]??'')&&!/[\w$]/.test(sql[i-2]??'');
      continue;
    }
    if(ch==='$'){
      const tag=sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/)?.[0];
      if(tag){quote=tag;i+=tag.length-1;continue;}
    }
    if(ch===';'){parts.push(sql.slice(start,i+1));start=i+1;}
  }
  if(block||(quote&&quote!=='line'))throw new Error('Unterminated SQL comment or literal; review input privately');
  if(start<sql.length)parts.push(sql.slice(start));
  return parts;
}

function sqlPrefix(statement) {
  let s=statement.trimStart();
  for(;;){
    if(s.startsWith('--')){
      const i=s.indexOf('\n');
      if(i<0)return '';
      s=s.slice(i+1).trimStart();
    }else if(s.startsWith('/*')){
      // Reject nested leading comments rather than risk matching a wrong statement.
      const i=s.indexOf('*/');
      if(i<0||s.slice(2,i).includes('/*'))return '';
      s=s.slice(i+2).trimStart();
    }else return s;
  }
}

export function prepareMigration(version,source){
  const rule=rules.get(version);
  if(!rule)return {sql:source,removed:0};
  const parts=splitSql(source);
  const matched=parts.filter(p=>rule[0].test(sqlPrefix(p)));
  if(matched.length!==1)throw new Error('Expected exactly one identified private seed statement in '+version);
  const sql=parts.map(p=>p===matched[0]?'\n-- '+rule[1]+'\n':p).join('');
  if(!splitSql(sql).some(p=>/^(create\s+(?:or\s+replace\s+)?(?:table|function)|alter\s+table)\b/i.test(sqlPrefix(p))))
    throw new Error('No remaining schema DDL in '+version);
  return {sql,removed:1};
}

function isWithin(path,parent){
  const rel=relative(parent,path);
  return rel===''||(!rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&rel!=='..'&&!isAbsolute(rel));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==5)throw new Error('Usage: node scripts/prepare-private-migration-replay.mjs PRIVATE_HISTORY_DIR PRIVATE_VERSIONS.json NEW_PRIVATE_OUTPUT_DIR');
    const [inputPath,inventoryPath,outputPath]=process.argv.slice(2);
    const input=realpathSync(inputPath);
    const destination=resolve(realpathSync(dirname(resolve(outputPath))),basename(resolve(outputPath)));
    const repo=realpathSync(resolve(dirname(fileURLToPath(import.meta.url)),'..'));
    if(isWithin(input,repo)||isWithin(realpathSync(inventoryPath),repo))
      throw new Error('Keep the source history and production inventory outside the repository');
    if(existsSync(destination)||isWithin(destination,repo)||isWithin(destination,input))
      throw new Error('Output must be a new directory outside both the repository and source history');
    const entries=readdirSync(input,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.sql'));
    const names=entries.map(e=>e.name);
    const inventory=JSON.parse(readFileSync(inventoryPath,'utf8'));
    const versions=compareMigrationVersions(names,inventory);
    if(versions.remoteOnly.length||versions.localOnly.length)throw new Error('Private history version inventory is incomplete or mismatched');
    const files=names.map(name=>({name,...prepareMigration(name.slice(0,14),readFileSync(join(input,name),'utf8'))}));
    mkdirSync(destination,{mode:0o700});
    for(const file of files)writeFileSync(join(destination,file.name),file.sql,{mode:0o600,flag:'wx'});
    console.log('Private rehearsal candidate prepared: '+files.length+' migrations, '+files.reduce((n,f)=>n+f.removed,0)+' known sensitive seed statements removed.');
    console.log('This is NOT a privacy guarantee or deployment. Review all historical SQL privately; never push this directory automatically.');
  }catch(error){
    // Errors deliberately contain only file/version metadata, not file contents.
    console.error(error instanceof Error?error.message:String(error));
    process.exitCode=1;
  }
}
