import {readdirSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const versionPattern = /^\d{14}$/;
const filenamePattern = /^(\d{14})_.+\.sql$/;
export function compareMigrationVersions(filenames, remoteRows) {
  if (!Array.isArray(filenames) || !Array.isArray(remoteRows)) throw new Error('Expected arrays of filenames and remote version rows');
  const local=new Set(), remote=new Set();
  for (const filename of filenames) {
    if (typeof filename !== 'string') throw new Error('Invalid migration filename');
    if (!filename.endsWith('.sql')) continue;
    const match=filename.match(filenamePattern);
    if (!match) throw new Error('Invalid migration filename: '+ filename);
    if (local.has(match[1])) throw new Error('Duplicate local migration version: '+match[1]);
    local.add(match[1]);
  }
  for (const row of remoteRows) {
    if (!row || typeof row.version !== 'string' || !versionPattern.test(row.version)) throw new Error('Invalid remote migration version');
    if (remote.has(row.version)) throw new Error('Duplicate remote migration version: '+row.version);
    remote.add(row.version);
  }
  if (!local.size || !remote.size) throw new Error('Empty migration inventory; verify the repository and database');
  return {
    remoteOnly:[...remote].filter(v=>!local.has(v)).sort(),
    localOnly:[...local].filter(v=>!remote.has(v)).sort(),
  };
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv.length!==4) throw new Error('Usage: node scripts/check-migration-versions.mjs MIGRATION_DIRECTORY REMOTE_VERSIONS.json');
    const files=readdirSync(process.argv[2],{withFileTypes:true}).filter(x=>x.isFile()).map(x=>x.name);
    const remote=JSON.parse(readFileSync(process.argv[3],'utf8'));
    const {remoteOnly,localOnly}=compareMigrationVersions(files,remote);
    console.log('Remote-only versions: '+remoteOnly.length+'; local-only versions: '+localOnly.length);
    if (remoteOnly.length || localOnly.length) {
      console.error('Remote-only: '+remoteOnly.join(', '));
      console.error('Local-only: '+localOnly.join(', '));
      console.error('History differs; review before any deployment or repair. No migration was executed.');
      process.exitCode=1;
    } else console.log('Versions match. This does not verify SQL or schema equivalence.');
  } catch (error) {
    console.error(error instanceof Error?error.message:String(error));
    process.exitCode=2;
  }
}
