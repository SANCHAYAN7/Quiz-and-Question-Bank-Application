import {readFileSync,readdirSync,realpathSync,lstatSync} from 'node:fs';
import {join,relative,isAbsolute,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const validSlug=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
const validName=value=>typeof value==='string'&&value.length<=240&&
  value.split('/').every(part=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part));
const invalid=()=>{throw Error('Invalid edge function inventory. Review the private input locally.');};

function index(items,withFiles){
  if(!Array.isArray(items)||!items.length)invalid();
  const result=new Map();
  for(const item of items){
    if(!item||!validSlug(item.slug)||typeof item.verify_jwt!=='boolean'||result.has(item.slug))invalid();
    const files=new Map(),seen=new Set();
    if(withFiles){
      if(!Array.isArray(item.files)||!item.files.length)invalid();
      for(const file of item.files){
        if(!file||!validName(file.name)||typeof file.content!=='string'||seen.has(file.name.toLowerCase()))invalid();
        seen.add(file.name.toLowerCase());
        files.set(file.name,Buffer.from(file.content,'utf8'));
      }
      // All reviewed Quiznexa handlers use index.ts. A partial download
      // (only helper files or an empty entrypoint) cannot prove parity.
      if(!files.get('index.ts')?.length)invalid();
    }
    result.set(item.slug,{verify_jwt:item.verify_jwt,files});
  }
  return result;
}

// Never follow symlinks or compare files outside the selected source tree.
// Invalid local names/types are errors, not silently omitted dependencies.
function readTree(root,prefix=''){
  const files=new Map();
  for(const entry of readdirSync(root,{withFileTypes:true})){
    const name=prefix+entry.name,path=join(root,entry.name);
    if(!validName(name))invalid();
    if(entry.isDirectory()){
      for(const [child,content] of readTree(path,name+'/'))files.set(child,content);
    }else if(entry.isFile()){
      files.set(name,readFileSync(path));
    }else invalid();
  }
  return files;
}

export function compareEdgeFunctions(localRoot,manifest,snapshot){
  const expected=index(manifest?.functions,false);
  const live=index(snapshot?.functions,true);
  const local=new Map();
  for(const entry of readdirSync(localRoot,{withFileTypes:true})){
    if(!entry.isDirectory()||!validSlug(entry.name))invalid();
    local.set(entry.name,readTree(join(localRoot,entry.name)));
  }
  const rows=[...expected].map(([slug,policy])=>{
    const deployed=live.get(slug),files=local.get(slug);
    let missingFiles=0,extraFiles=0,changedFiles=0;
    if(deployed&&files){
      for(const [name,content] of deployed.files){
        if(!files.has(name))missingFiles++;
        else if(!content.equals(files.get(name)))changedFiles++;
      }
      for(const name of files.keys())if(!deployed.files.has(name))extraFiles++;
    }
    return {slug,livePresent:!!deployed,localPresent:!!files,
      jwtMatches:!!deployed&&deployed.verify_jwt===policy.verify_jwt,
      missingFiles,extraFiles,changedFiles};
  });
  const unexpectedLive=[...live.keys()].filter(slug=>!expected.has(slug)).length;
  const unexpectedLocal=[...local.keys()].filter(slug=>!expected.has(slug)).length;
  const ok=!unexpectedLive&&!unexpectedLocal&&rows.every(r=>r.livePresent&&r.localPresent&&r.jwtMatches&&
    !r.missingFiles&&!r.extraFiles&&!r.changedFiles);
  return {ok,unexpectedLive,unexpectedLocal,rows};
}

function within(path,root){
  const rel=relative(root,path);
  return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));
}

export function auditFromFiles(local,manifest,snapshot,repoRoot){
  // Require a private snapshot outside the checkout. Never print read/parse errors
  // (they can contain source text or paths with personal information).
  if(lstatSync(local).isSymbolicLink()||lstatSync(snapshot).isSymbolicLink())invalid();
  const root=realpathSync(local),privateFile=realpathSync(snapshot);
  if(within(privateFile,realpathSync(repoRoot))||within(privateFile,root))invalid();
  return compareEdgeFunctions(root,JSON.parse(readFileSync(manifest,'utf8')),JSON.parse(readFileSync(privateFile,'utf8')));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==5)invalid();
    const repoRoot=resolve(fileURLToPath(new URL('..',import.meta.url)));
    const report=auditFromFiles(...process.argv.slice(2),repoRoot);
    // Only reviewed manifest slugs and counts, never deployed file names,
    // source code, hashes, runtime environment values or credentials.
    console.log(JSON.stringify(report,null,2));
    process.exitCode=report.ok?0:1;
  }catch{
    console.error('Edge function parity audit could not run: invalid inputs, unreadable files, or snapshot inside the checkout.');
    process.exitCode=2;
  }
}
