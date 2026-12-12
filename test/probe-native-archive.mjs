// Explicit operator fixture: node test/probe-native-archive.mjs. Synthetic loopback only; no production storage or credentials.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'mh-native-archive-')));
let child,server,calls=0; const messages=[]; let reqId=0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const hash=async p=>createHash('sha256').update(await fs.readFile(p)).digest('hex');
try {
 const home=path.join(root,'home'),codexHome=path.join(home,'.codex'),project=path.join(root,'fixture');
 await fs.mkdir(codexHome,{recursive:true}); await fs.mkdir(project);
 server=http.createServer(async(req,res)=>{
   try{
    const chunks=[]; for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
    if(req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({object:'list',data:[]}));return;}
    calls++;
    const message={id:'fixture-message',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Synthetic archive fixture',annotations:[]}]};
    const response={id:'fixture-response',object:'response',model:body.model,created_at:1,status:'completed',output:[message],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const [type,extra] of [['response.created',{response:{...response,status:'in_progress',output:[]}}],['response.output_item.added',{output_index:0,item:{...message,status:'in_progress',content:[]}}],['response.output_item.done',{output_index:0,item:message}],['response.completed',{response}]])res.write('event: '+type+'\ndata: '+JSON.stringify({type,...extra})+'\n\n');
    res.end();
   }catch(error){res.writeHead(500);res.end(String(error));}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 await fs.writeFile(path.join(codexHome,'config.toml'),['model = "gpt-5.4"','model_provider = "fixture"','approval_policy = "never"','sandbox_mode = "read-only"','check_for_update_on_startup = false','[model_providers.fixture]','name = "Synthetic loopback fixture"','base_url = "http://127.0.0.1:'+server.address().port+'/v1"','wire_api = "responses"','request_max_retries = 0','stream_max_retries = 0','[features]','apps = false','plugins = false','hooks = false'].join('\n'));
 const codex=spawnSync('which',['codex'],{encoding:'utf8'}).stdout.trim();assert(codex);
 child=spawn(codex,['app-server'],{cwd:project,env:{HOME:home,CODEX_HOME:codexHome,PATH:process.env.PATH,TMPDIR:root},stdio:['pipe','pipe','pipe']});
 let diagnostics='';child.stderr.on('data',x=>{diagnostics+=x;});
 createInterface({input:child.stdout}).on('line',line=>{try{messages.push(JSON.parse(line));}catch{}});
 async function waitFor(filter,label,from=0){const end=Date.now()+15000;while(Date.now()<end&&child.exitCode===null){const found=messages.slice(from).find(filter);if(found)return found;await sleep(20);}throw Error('Timed out: '+label+' '+diagnostics.slice(-500));}
 async function rpc(method,params){const id=++reqId;child.stdin.write(JSON.stringify({id,method,params})+'\n');const result=await waitFor(m=>m.id===id,method);if(result.error)throw Error(method+': '+result.error.message);return result.result;}
 await rpc('initialize',{clientInfo:{name:'metaharness-storage-contract-fixture',version:'1'},capabilities:{experimentalApi:true}});
 child.stdin.write(JSON.stringify({method:'initialized'})+'\n');
 const started=await rpc('thread/start',{cwd:project,approvalPolicy:'never'});
 const id=started.thread.id;
 const before=messages.length;
 const turn=await rpc('turn/start',{threadId:id,input:[{type:'text',text:'Synthetic storage fixture only'}]});
 const done=await waitFor(m=>m.method==='turn/completed'&&m.params?.threadId===id,'fixture turn',before);assert.equal(done.params.turn.status,'completed');
 assert.equal(calls,1);
 const read=await rpc('thread/read',{threadId:id,includeTurns:true});assert.equal(read.thread.id,id);
 const list=async archived=>(await rpc('thread/list',{archived,includedThreadIds:[id],limit:20})).data;
 assert((await list(false)).some(t=>t.id===id));
 const initialPath=read.thread.path;assert(typeof initialPath==='string');assert(initialPath.startsWith(codexHome+path.sep));
 const initialHash=await hash(initialPath);
 await rpc('thread/archive',{threadId:id});
 const archived=(await list(true)).find(t=>t.id===id);assert(archived);assert(!(await list(false)).some(t=>t.id===id));
 assert(archived.path.startsWith(codexHome+path.sep));assert.equal(await hash(archived.path),initialHash);
 const restored=(await rpc('thread/unarchive',{threadId:id})).thread;assert.equal(restored.id,id);
 assert((await list(false)).some(t=>t.id===id));assert(!(await list(true)).some(t=>t.id===id));
 assert.equal(await hash(restored.path),initialHash);
 const after=await rpc('thread/read',{threadId:id,includeTurns:true});
 assert.equal(after.thread.id,id);assert.deepEqual(after.thread.turns,read.thread.turns);assert.equal(calls,1);
 console.log(JSON.stringify({ok:true,version:spawnSync(codex,['--version'],{encoding:'utf8'}).stdout.trim(),fixtureOnly:true,loopbackRequests:calls,archiveRestoreNetworkCalls:0,archiveRestoredExactId:true,byteIdentical:true,turnsIdentical:true}));
}finally{if(child){child.stdin.end();child.kill('SIGTERM');await sleep(100);}if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await fs.rm(root,{recursive:true,force:true});}
