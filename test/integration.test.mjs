import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { totalRecallBootstrap } from '../src/worker.mjs';
import { documentationStatus, refreshDocumentation, searchDocumentation, DOC_SOURCES } from '../src/documentation.mjs';
import { manageRuntime } from '../src/runtime.mjs';
import { setupIntegrations } from '../src/setup.mjs';

function fixture(t) { const root=fs.mkdtempSync(path.join(os.tmpdir(),'cli-agents-integration-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root; }
test('every supported adapter owns an official documentation source',()=>{
 assert.deepEqual(DOC_SOURCES.map(source=>source.id),['claude','codex','agy','cursor','dsh','grok','muse','pi','hermes','devin','windsurf','cline','openclaw','aider','goose','openhands','replit','lovable','ollama']);
 for(const source of DOC_SOURCES)assert.match(source.index,/^https:/);
});
test('downloads actual documents, validates hashes, retains last good content and reports refresh failure',async t=>{
 const directory=fixture(t);
 const index='# Official documentation index\nhttps://code.claude.com/docs/en/headless.md\n';
 const page='# Headless reference\nThis is the actual downloaded official page content.\n';
 const fetchImpl=async url=>new Response(String(url).endsWith('llms.txt')?index:page);
 const report=await refreshDocumentation({directory,agent:'claude',fetchImpl});
 assert.equal(report.ok,true);assert.equal(report.agents[0].pages,2);
 assert.equal(documentationStatus({directory,agent:'claude'}).ok,true);
 const saved=JSON.parse(fs.readFileSync(path.join(directory,'claude/index.json'),'utf8'));
 assert.equal(fs.readFileSync(path.join(directory,'claude',saved.pages[1].file),'utf8'),page);
 const failed=await refreshDocumentation({directory,agent:'claude',fetchImpl:async()=>new Response('gone',{status:503})});
 assert.equal(failed.ok,false);assert.equal(documentationStatus({directory,agent:'claude'}).ok,false);
 assert.equal(fs.readFileSync(path.join(directory,'claude',saved.pages[1].file),'utf8'),page);
 fs.writeFileSync(path.join(directory,'claude',saved.pages[1].file),'corrupt');
 assert.equal(documentationStatus({directory,agent:'claude'}).agents[0].complete,false);
});
test('documentation refuses redirects away from official origins',async t=>{
 const result=await refreshDocumentation({directory:fixture(t),agent:'claude',fetchImpl:async()=>new Response('',{status:302,headers:{location:'https://untrusted.invalid/docs'}})});
 assert.equal(result.ok,false);assert.match(result.agents[0].error,/Unapproved/);
});
test('GitHub REST limits fall back to official Git paths and retain documentation integrity', async t => {
 const directory = fixture(t);
 const requests = [];
 const result = await refreshDocumentation({
   directory, agent: 'dsh',
   readGitPaths: async source => {
     assert.equal(source.repo, 'deepseek-ai/deepseek-harness');
     assert.equal(source.branch, 'master');
     return ['docs/CLI guide.md', 'apps/cli/README.md', 'outside/README.md', 'docs/ignore.json'];
   },
   fetchImpl: async url => {
     requests.push(url.href);
     if (url.hostname === 'api.github.com') return new Response('rate limited', { status: 403 });
     return new Response('# Official reference\nThis source is long enough to validate.');
   },
 });
 assert.equal(result.ok, true);
 assert.equal(result.agents[0].treeSource, 'github-git');
 assert.equal(result.agents[0].pages, 2);
 assert.ok(requests.some(url => url.endsWith('/docs/CLI%20guide.md')));
 assert.ok(requests.every(url => !url.includes('outside') && !url.includes('ignore.json')));
 assert.equal(documentationStatus({ directory, agent: 'dsh' }).ok, true);
});
test('partial catalog downloads retain successful pages and report every failed source',async t=>{
 const directory=fixture(t);
 const index='# Official documentation\nhttps://code.claude.com/docs/good.md\nhttps://code.claude.com/docs/missing.md\n';
 const result=await refreshDocumentation({directory,agent:'claude',fetchImpl:async url=>String(url).endsWith('llms.txt')?new Response(index):String(url).endsWith('missing.md')?new Response('missing',{status:404}):new Response('# Reference\nThe successful source remains readable after partial refresh.')});
 assert.equal(result.ok,false);assert.equal(result.agents[0].downloadedPages,2);assert.equal(result.agents[0].failedCount,1);
 const status=documentationStatus({directory,agent:'claude'});assert.equal(status.agents[0].pages,2);assert.equal(status.agents[0].complete,false);
});
test('a missing page that was only discovered by following HTML navigation is skipped, not a refresh failure',async t=>{
 const directory=fixture(t),requested=[];
 const nav='<html><a href="/docs/real">Real</a><a href="/docs/path">placeholder in a code sample</a><a href="/docs/%3C/span%3E%3Cspan">highlight markup</a></html>';
 const fetchImpl=async url=>{url=String(url);requested.push(url);
  if(url.endsWith('/cli/reference'))return new Response(nav);
  if(url.endsWith('/docs/real'))return new Response('# Real page\nThis official page exists and has enough content to keep.');
  return new Response('missing',{status:404});};
 const result=await refreshDocumentation({directory,agent:'agy',fetchImpl});
 assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(result.agents[0].pages,2);
 assert.equal(result.agents[0].skippedCount,1,'the placeholder link is reported as skipped');
 assert.ok(!requested.some(url=>url.includes('%3C')),'markup fragments are never requested');
 const status=documentationStatus({directory,agent:'agy'});
 assert.equal(status.ok,true);assert.equal(status.agents[0].complete,true);
 const saved=JSON.parse(fs.readFileSync(path.join(directory,'agy/index.json'),'utf8'));
 assert.equal(saved.skipped[0].url,'https://antigravity.google/docs/path');
});
test('a discovered link that fails for any reason other than gone still fails the refresh',async t=>{
 const directory=fixture(t);
 const fetchImpl=async url=>String(url).endsWith('/cli/reference')?new Response('<a href="/docs/flaky">Flaky</a>'):new Response('unavailable',{status:503});
 const result=await refreshDocumentation({directory,agent:'agy',fetchImpl});
 assert.equal(result.ok,false);assert.equal(result.agents[0].failedCount,1);
 assert.equal(documentationStatus({directory,agent:'agy'}).ok,false);
});
test('an entry the vendor lists in its own catalog that is missing still fails the refresh',async t=>{
 const directory=fixture(t);
 const catalog='# Official catalog\nhttps://docs.openclaw.ai/plugins/hooks.md\nhttps://docs.openclaw.ai/plugins/gone.md\n';
 const fetchImpl=async url=>String(url).endsWith('llms.txt')?new Response(catalog):String(url).endsWith('gone.md')?new Response('gone',{status:404}):new Response('# Hooks\nOfficial hooks page with enough content.');
 const result=await refreshDocumentation({directory,agent:'openclaw',fetchImpl});
 assert.equal(result.ok,false);assert.equal(result.agents[0].failedCount,1);assert.equal(result.agents[0].downloadedPages,2);
});
test('a catalog entry that redirects to an external site is skipped, never followed, while an index that does so still fails',async t=>{
 const directory=fixture(t),requested=[];
 const catalog='# Catalog\nhttps://docs.devin.ai/enterprise/trust-center.md\nhttps://docs.devin.ai/guide.md\n';
 const fetchImpl=async url=>{url=String(url);requested.push(url);
  if(url.endsWith('llms.txt'))return new Response(catalog);
  if(url.endsWith('trust-center.md'))return new Response('',{status:302,headers:{location:'https://trust.example-vendor.invalid/portal'}});
  return new Response('# Guide\nOfficial guide page with enough content to keep.');};
 const result=await refreshDocumentation({directory,agent:'devin',fetchImpl});
 assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(result.agents[0].pages,2);assert.equal(result.agents[0].skippedCount,1);
 assert.match(result.agents[0].skipped[0].error,/Unapproved official documentation origin/);
 assert.ok(!requested.some(url=>url.includes('trust.example-vendor')),'the external site is never requested');
});
test('data files listed in a catalog are not documentation and are not downloaded',async t=>{
 const directory=fixture(t),requested=[];
 const catalog='# Catalog\nhttps://docs.devin.ai/guide.md\n[package-lock](https://docs.devin.ai/package-lock.json)\nhttps://docs.devin.ai/openapi.yaml\nhttps://docs.devin.ai/bundle.zip\n';
 const fetchImpl=async url=>{url=String(url);requested.push(url);return url.endsWith('llms.txt')?new Response(catalog):new Response('# Guide\nOfficial guide page with enough content to keep.');};
 const result=await refreshDocumentation({directory,agent:'devin',fetchImpl});
 assert.equal(result.ok,true);assert.equal(result.agents[0].pages,2);
 assert.ok(!requested.some(url=>/package-lock|openapi\.yaml|bundle\.zip/.test(url)));
});
test('documentation search matches pages containing every term, not only the exact phrase',async t=>{
 const directory=fixture(t);
 const catalog='# Catalog\nhttps://docs.x.ai/build/features/hooks.md\nhttps://docs.x.ai/build/features/other.md\n';
 const pages={hooks:'# Hooks\nA PreToolUse hook can print JSON with "decision": "deny" and a reason.',other:'# Other\nThis page mentions PreToolUse only.'};
 const fetchImpl=async url=>{url=String(url);return url.endsWith('llms.txt')?new Response(catalog):new Response(url.includes('hooks')?pages.hooks:pages.other);};
 assert.equal((await refreshDocumentation({directory,agent:'grok',fetchImpl})).ok,true);
 const both=searchDocumentation({agent:'grok',query:'pretooluse deny',directory});
 assert.deepEqual(both.matches.map(m=>m.url),['https://docs.x.ai/build/features/hooks.md']);
 assert.match(both.matches[0].excerpt,/PreToolUse/);
 assert.equal(searchDocumentation({agent:'grok',query:'PreToolUse',directory}).matches.length,2);
 assert.equal(searchDocumentation({agent:'grok',query:'pretooluse nonexistentterm',directory}).matches.length,0);
 assert.equal(searchDocumentation({agent:'grok',query:'"decision": "deny"',directory}).matches.length,1,'a quoted phrase with punctuation still matches as written');
});
test('every documentation source is on the approved origin list and uses https',async()=>{
 for(const source of DOC_SOURCES){
  const host=new URL(source.index).hostname;
  const r=await refreshDocumentation({directory:fs.mkdtempSync(path.join(os.tmpdir(),'doc-origin-')),agent:source.id,fetchImpl:async()=>new Response('',{status:500})});
  assert.ok(!/Unapproved official documentation origin/.test(JSON.stringify(r)),`${source.id} (${host}) is not on the approved origin list`);
 }
});
test('Grok indexes the full official Build catalog without unrelated API pages',async t=>{
 const calls=[];
 const result=await refreshDocumentation({directory:fixture(t),agent:'grok',fetchImpl:async url=>{calls.push(String(url));return new Response(String(url).endsWith('llms.txt')?'# Official index\nhttps://docs.x.ai/build/cli/reference.md\nhttps://docs.x.ai/build/settings.md\nhttps://docs.x.ai/developers/api.md\n':'# Actual official reference\nContent for this Build documentation page.');}});
 assert.equal(result.ok,true);assert.equal(calls.length,3);assert.ok(calls.every(url=>!url.includes('/developers/')));
});
test('dispatch bootstrap executes Total Recall context and complete inventories before returning task text',async t=>{
 const root=fixture(t);fs.writeFileSync(path.join(root,'total-recall'),'#!/bin/sh\nexit 0\n',{mode:0o700});
 const calls=[];
 const probe=async(_binary,args)=>{
  calls.push(args);
  const output=args[0]==='context'?{ready:true,context:'REQUIRED RULE'}:args[0]==='preflight'?{ok:true,receipt:path.join(root,'receipt.json')}:args[0]==='plugin'?{commands:['every-plugin-command']}:args[0]==='composable-cli'?{commands:['every-composed-command']}:{ok:true,directory:root};
  return {exitCode:0,stdout:args[0]==='--help'?'FULL CLI HELP':JSON.stringify(output)};
 };
 const prompt=await totalRecallBootstrap({agent:'codex',cwd:root,prompt:'TASK',permissions:{write:true}},{probe,env:{PATH:root,HOME:root}});
 for(const value of ['REQUIRED RULE','FULL CLI HELP','every-plugin-command','every-composed-command','TASK'])assert.ok(prompt.includes(value));
 // Dispatch never runs setup: a read-only task must not rewrite instruction files across repositories.
 assert.deepEqual(calls.map(args=>args[0]),['context','preflight','--help','plugin','composable-cli','meta-harness']);
 assert.ok(!calls.some(args=>args.includes('setup')),'dispatch does not run setup');
 await assert.rejects(totalRecallBootstrap({agent:'codex',cwd:root,prompt:'TASK'},{probe:async()=>({exitCode:0,stdout:'{"ready":false}'}),env:{PATH:root,HOME:root}}),/not ready/);
});
test('unified runtime management passes literal args and refuses secret-bearing argv',async t=>{
 const root=fixture(t);fs.writeFileSync(path.join(root,'hermes'),'#!/bin/sh\nexit 0\n',{mode:0o700});let call;
 const result=await manageRuntime('hermes',['gateway','status'],{env:{PATH:root,HOME:root},probe:async(binary,args)=>{call={binary,args};return {exitCode:0,stdout:'service status'};}});
 assert.equal(result.ok,true);assert.deepEqual(call.args,['gateway','status']);
 await assert.rejects(manageRuntime('hermes',['--api-key','private']),/Credential/);
});
test('runtime cannot launch, resume or host an agent through a native subcommand', async () => {
 const attempts = [
  ['codex', ['exec', 'prompt']], ['codex', ['resume', '--last']], ['codex', ['app-server']],
  ['claude', ['-p', 'prompt']], ['claude', ['auth', 'status', 'prompt']],
  ['agy', ['-p', 'prompt']], ['dsh', ['headless', 'prompt']], ['hermes', ['chat', '--oneshot']],
  ['hermes', ['gateway status']], ['openclaw', ['agent', '--message', 'prompt']],
  ['openclaw', ['cron', 'run', 'job']], ['ollama', ['run', 'model']], ['custom', ['run', 'prompt']],
 ];
 const probe = () => assert.fail('Rejected runtime arguments must never reach a native process');
 for (const [agent, args] of attempts) await assert.rejects(manageRuntime(agent, args, { probe }), /Use meta-harness dispatch/);
});
test('setup configures agent instruction surfaces through Total Recall connect and tolerates unsupported clients',async t=>{
 const root=fixture(t);fs.writeFileSync(path.join(root,'total-recall'),'#!/bin/sh\nexit 0\n',{mode:0o700});fs.writeFileSync(path.join(root,'package.json'),'{"name":"total-recall-brain"}');const calls=[];
 const result=await setupIntegrations({cwd:root,env:{PATH:root,HOME:root,TR_PACKAGE_ROOT:root},probe:async(_binary,args)=>{
   calls.push(args);
   if(args[1]==='muse') return {exitCode:1,stdout:'Unknown client: muse\n'};
   return {exitCode:0};
 }});
 assert.equal(result.ok,true);
 assert.deepEqual(result.connected,['claude-code','codex','antigravity','cursor','dsh','grok','pi','hermes']);
});
