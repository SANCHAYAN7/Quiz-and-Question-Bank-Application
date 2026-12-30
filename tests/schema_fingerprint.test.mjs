import test from 'node:test';
import assert from 'node:assert/strict';
import {categories,compareFingerprints} from '../scripts/compare-schema-fingerprints.mjs';

const sample = () => categories.map(category => ({category,object_count:2,digest:'a'.repeat(32)}));
test('identical complete snapshots compare equal regardless of order', () => {
  assert.deepEqual(compareFingerprints(sample(),sample().reverse()),[]);
});
test('same-count routine change is detected', () => {
  const candidate=sample(); candidate.find(x=>x.category==='routines').digest='b'.repeat(32);
  assert.deepEqual(compareFingerprints(sample(),candidate),[
    {category:'routines',referenceCount:2,candidateCount:2,reason:'definition mismatch'},
  ]);
});
test('missing grant triggers a count mismatch', () => {
  const candidate=sample(); candidate.find(x=>x.category==='routine_grants').object_count=1;
  assert.equal(compareFingerprints(sample(),candidate)[0].reason,'count mismatch');
});
test('reject missing or duplicate categories, invalid digest and empty schema', () => {
  assert.throws(()=>compareFingerprints(sample(),sample().slice(1)),/missing category/);
  assert.throws(()=>compareFingerprints(sample(),[...sample(),sample()[0]]),/duplicate/);
  const corrupt=sample(); corrupt[0].digest='not-a-digest';
  assert.throws(()=>compareFingerprints(sample(),corrupt),/malformed/);
  const empty=sample(); empty.find(x=>x.category==='relations').object_count=0;
  assert.throws(()=>compareFingerprints(empty,empty),/empty application schema/);
});

import {compareMigrationVersions} from '../scripts/check-migration-versions.mjs';
test('version audit identifies remote-only and local-only histories', () => {
  const local=['20261201000000_first.sql','20261203000000_third.sql','README.md'];
  const remote=[{version:'20261201000000'},{version:'20261202000000'}];
  assert.deepEqual(compareMigrationVersions(local,remote),
    {remoteOnly:['20261202000000'],localOnly:['20261203000000']});
});
test('version audit matches exact timestamps and rejects malformed or missing input', () => {
  const local=['20261201000000_first.sql'];
  const remote=[{version:'20261201000000'}];
  assert.deepEqual(compareMigrationVersions(local,remote),{remoteOnly:[],localOnly:[]});
  assert.throws(()=>compareMigrationVersions([...local,'20261201000000_other.sql'],remote),/Duplicate local/);
  assert.throws(()=>compareMigrationVersions(local,[...remote,...remote]),/Duplicate remote/);
  assert.throws(()=>compareMigrationVersions(local,[{version:20261201000000}]),/Invalid remote/);
  assert.throws(()=>compareMigrationVersions(local,[]),/Empty migration/);
  assert.throws(()=>compareMigrationVersions(['malformed.sql'],remote),/Invalid migration filename/);
});
