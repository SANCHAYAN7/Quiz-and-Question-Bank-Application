import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const categories = Object.freeze([
  'relations','columns','constraints','indexes','sequences','routines','policies',
  'triggers','relation_grants','column_grants','routine_grants',
  'public_schema_grants','extensions',
]);

function validate(rows, label) {
  if (!Array.isArray(rows)) throw new Error(label + ': expected a JSON array');
  const byCategory = new Map();
  for (const row of rows) {
    if (!row || !categories.includes(row.category) ||
        !Number.isSafeInteger(row.object_count) || row.object_count < 0 ||
        typeof row.digest !== 'string' || !/^[0-9a-f]{32}$/.test(row.digest)) {
      throw new Error(label + ': malformed or unexpected fingerprint row');
    }
    if (byCategory.has(row.category)) throw new Error(label + ': duplicate category ' + row.category);
    byCategory.set(row.category, row);
  }
  for (const category of categories) {
    if (!byCategory.has(category)) throw new Error(label + ': missing category ' + category);
  }
  if (byCategory.get('relations').object_count === 0 ||
      byCategory.get('columns').object_count === 0 ||
      byCategory.get('routines').object_count === 0) {
    throw new Error(label + ': empty application schema; verify the selected database');
  }
  return byCategory;
}

export function compareFingerprints(reference, candidate) {
  const a = validate(reference, 'reference');
  const b = validate(candidate, 'candidate');
  return categories.flatMap(category => {
    const x = a.get(category), y = b.get(category);
    return x.object_count === y.object_count && x.digest === y.digest ? [] : [{
      category, referenceCount:x.object_count, candidateCount:y.object_count,
      reason:x.object_count !== y.object_count ? 'count mismatch' : 'definition mismatch',
    }];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node scripts/compare-schema-fingerprints.mjs REFERENCE.json CANDIDATE.json');
    const [a,b] = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, 'utf8')));
    const differences = compareFingerprints(a,b);
    if (differences.length) {
      console.error('Schema fingerprint mismatch:');
      for (const row of differences) console.error(
        row.category + ': ' + row.reason + ' (' + row.referenceCount + ' vs ' + row.candidateCount + ')');
      process.exitCode = 1;
    } else {
      console.log('All ' + categories.length + ' schema fingerprint categories match. Functional and security tests are still required.');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
