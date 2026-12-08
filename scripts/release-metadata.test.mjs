import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMetadata, resolveCiBase } from './check-release-metadata.mjs';
const sha='a'.repeat(40);
const fixture=()=>{
  const metadata={version:'V1.16.18',sourceCommit:sha,record:'docs/road-to-v2/releases/v1.16.18.md',changes:['First shipped improvement.','Second shipped improvement.']};
  const notes=metadata.changes.map(n=>'- '+n).join('\n');
  return {metadata,record:'# V1.16.18 — Test\n- **Product source commit:** '+String.fromCharCode(96)+sha+String.fromCharCode(96)+"\n## What's new\n"+notes,changelog:"# Changelog\n## V1.16.18 — Test\n[Release record]("+metadata.record+")\n### What's new\n"+notes+"\n## Unreleased — governance\n",sourceChanges:[],eventChanges:[]};
};
test('qualified metadata passes',()=>validateMetadata(fixture()));
test('old version fails against current canonical record',()=>{const f=fixture();f.metadata.version='V1.16.15';assert.throws(()=>validateMetadata(f),/Noncanonical/);});
test('missing and inconsistent notes fail',()=>{for(const changes of [[],['Only one'],['Changed first.','Changed second.']]){const f=fixture();f.metadata.changes=changes;assert.throws(()=>validateMetadata(f),/notes/i);}});
test('missing canonical version or source fails',()=>{for(const record of ['', '# V1.16.18 — Test']){const f=fixture();f.record=record;assert.throws(()=>validateMetadata(f),/record/i);}});
test('changelog latest version and notes must agree',()=>{const f=fixture();f.changelog=f.changelog.replace('V1.16.18','V1.16.17');assert.throws(()=>validateMetadata(f),/Changelog/);const g=fixture();g.changelog=g.changelog.replace('First shipped improvement.','Stale note.');assert.throws(()=>validateMetadata(g),/notes/i);});
test('runtime source drift fails',()=>{const f=fixture();f.sourceChanges=['src/public.ts'];assert.throws(()=>validateMetadata(f),/runtime/);});
test('runtime change cannot keep same version',()=>{const f=fixture();f.previous={...f.metadata};f.eventChanges=['public/icon.svg'];assert.throws(()=>validateMetadata(f),/newer/);});
test('metadata catch-up and documentation changes pass',()=>{const f=fixture();f.previous={...f.metadata,version:'V1.16.15'};f.eventChanges=['CHANGELOG.md','product-release.json'];validateMetadata(f);});
test('rewriting a published version fails',()=>{const f=fixture();f.previous={...f.metadata,sourceCommit:'b'.repeat(40)};assert.throws(()=>validateMetadata(f),/rewritten/);});
test('catalogue HTML entry counts as runtime input',()=>{const drift=fixture();drift.sourceChanges=['staff/catalogue.html'];assert.throws(()=>validateMetadata(drift),/runtime/);const unbumped=fixture();unbumped.previous={...unbumped.metadata};unbumped.eventChanges=['staff/catalogue.html'];assert.throws(()=>validateMetadata(unbumped),/newer/);});
test('resolveCiBase handles normal push, zero-SHA new-branch push, and missing base',()=>{
  const base='b'.repeat(40), head='c'.repeat(40), zero='0'.repeat(40);
  assert.equal(resolveCiBase({event:'push',payload:{before:base},head,gitExec:()=>{throw new Error('unexpected');}}),base);
  assert.equal(resolveCiBase({event:'push',payload:{before:zero,repository:{default_branch:'main'}},head,gitExec:(args)=>args[0]==='merge-base'&&args[1]==='origin/main'?base:''}),base);
  assert.equal(resolveCiBase({event:'push',payload:{before:zero,repository:{default_branch:'main'}},head,gitExec:()=>{throw new Error('missing');}}),null);
});
