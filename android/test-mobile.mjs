import {build} from 'esbuild';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';

// API 34+ rejects a network-constrained JobScheduler job without this manifest permission.
assert.match(await readFile('AndroidManifest.xml','utf8'),/<uses-permission\s+android:name="android\.permission\.ACCESS_NETWORK_STATE"\s*\/>/);
await build({stdin:{contents:"export {createApp} from '../server.js'; export {installNetwork} from './runtime/network.js'; export {webPortraitCandidates} from '../portrait-web.js';",resolveDir:process.cwd()},outfile:'build/mobile-test-bundle.mjs',bundle:true,format:'esm',platform:'browser',target:'chrome100',inject:[resolve('runtime/platform.js')],plugins:[{name:'android-platform',setup(build){build.onResolve({filter:/^node:/},()=>({path:resolve('runtime/platform.js')}));}}]});
const nativeFetch=globalThis.fetch,db=new DatabaseSync(':memory:');
const iteratorDescriptor=Object.getOwnPropertyDescriptor(ReadableStream.prototype,Symbol.asyncIterator);
const unpack=v=>JSON.parse(v,(_key,x)=>x?.__blob?Buffer.from(x.__blob,'base64'):x);
const pack=v=>JSON.stringify(v,(_key,x)=>x instanceof Uint8Array?{__blob:Buffer.from(x).toString('base64')}:x);
const controllers=new Map(),received=[];
globalThis.location=new URL('https://appassets.androidplatform.net/');
globalThis.BetweenNative={
  sql(mode,sql,args){try{const values=unpack(args);if(mode==='exec'){db.exec(sql);return '{}';}const statement=db.prepare(sql);return mode==='all'?pack(statement.all(...values)):JSON.stringify(statement.run(...values));}catch(error){return JSON.stringify({error:error.message});}},
  sha256:value=>createHash('sha256').update(value).digest('hex'),
  cancel(id){controllers.get(id)?.abort();},
  async request(id,raw){const data=JSON.parse(raw),controller=new AbortController();controllers.set(id,controller);
    try{const response=await nativeFetch(data.url,{method:data.method,headers:data.headers,body:data.body?Buffer.from(data.body,'base64'):undefined,signal:controller.signal});
      globalThis.__betweenNetwork(id,{type:'headers',status:response.status,headers:Object.fromEntries(response.headers)});
      for await(const chunk of response.body)globalThis.__betweenNetwork(id,{type:'data',data:Buffer.from(chunk).toString('base64')});globalThis.__betweenNetwork(id,{type:'end'});
    }catch(error){globalThis.__betweenNetwork(id,{type:'error',message:error.message});}finally{controllers.delete(id);}
  },
};
const upstream=http.createServer(async(req,res)=>{
  if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({data:[{id:'mobile-test',context_window:131072}]}));}
  let bytes='';for await(const chunk of req)bytes+=chunk;const input=JSON.parse(bytes);received.push(input);
  res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta:{content:'手机独立回复'}}]})+'\n\n');res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
});
upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
try{
  const {createApp,installNetwork,webPortraitCandidates}=await import('./build/mobile-test-bundle.mjs');
  // On Android only known reference sites may be opened, including after redirects.
  const visited=[];
  const sample={name:'月兔娘',query:'月兔娘',sources:[
    {url:'https://fgo.wiki/w/sample',title:'月兔娘角色资料'},
    {url:'https://bgm.tv/character/101',title:'月兔娘'},
    {url:'https://unlisted.example.org/test',title:'月兔娘资料'}
  ]};
  const preview='https://tse1-mm.cn.bing.net/th?id=sample';
  const candidates=await webPortraitCandidates(sample,undefined,async url=>{
    visited.push(url.hostname);
    if(url.hostname==='bgm.tv')return new Response(null,{status:302,headers:{location:'https://unlisted.example.org/redirect'}});
    if(url.hostname==='fgo.wiki')return new Response('<title>月兔娘角色资料</title><body>月兔娘<img alt="月兔娘立绘" src="https://media.fgo.wiki/portrait.png"></body>');
    if(url.hostname==='image.so.com')return Response.json({list:[{title:'月兔娘头像',link:'https://gallery.art/character',img:'https://gallery.art/art.png',thumb:preview}]});
    return new Response('');
  });
  assert.ok(candidates.some(item=>item.url==='https://media.fgo.wiki/portrait.png'));
  assert.ok(candidates.some(item=>item.url===preview));
  assert.ok(!candidates.some(item=>item.url==='https://gallery.art/art.png'));
  assert.ok(!visited.includes('unlisted.example.org'));
  const scheduled=[];
  const app=createApp({schedule:delay=>scheduled.push(delay)});
  delete ReadableStream.prototype[Symbol.asyncIterator];
  installNetwork(app.server);
  const call=async(path,method='GET',body)=>{const response=await fetch(location.origin+path,{method,headers:{'X-Companion':'1','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;};
  let state=await call('/api/state');assert.equal(state.characters.length,0);assert.equal(state.settings.api.hasKey,false);assert.equal(state.settings.api.webSearch,true);
  const settings={...state.settings.api,provider:'openai',baseUrl:`http://127.0.0.1:${upstream.address().port}/v1`,model:'mobile-test',apiKey:'test-mobile-only',autoMemory:false};
  const models=await call('/api/models','POST',settings);assert.equal(models.models[0].id,'mobile-test');
  await call('/api/settings','PUT',{api:settings});
  await call('/api/preferences','PUT',{trackProgress:false,relationshipUpdates:false});
  const png=await readFile('../test/fixtures/attachment.png');
  const draft={name:'手机角色',persona:'这是手机端长篇角色设定。'.repeat(450),origin:'测试作品',
    speechExamples:Array.from({length:5},(_,i)=>`我：问题 ${i}\nTA：慢慢讲。`),
    avatar:'data:image/png;base64,'+png.toString('base64'),greeting:'今天想讲什么故事？'};
  const saveMessage=app.store.addMessage;
  app.store.addMessage=()=>{throw new Error('模拟开场白写入失败');};
  await assert.rejects(call('/api/characters','POST',draft));
  app.store.addMessage=saveMessage;
  assert.equal((await call('/api/state')).characters.length,0,'开场白写入失败应回滚角色');
  const character=await call('/api/characters','POST',draft);
  assert.ok(scheduled.at(-1)>0,'首个角色创建后应登记动态任务');
  assert.deepEqual((await call('/api/state')).characters[0].speechExamples,draft.speechExamples);
  const other=await call('/api/characters','POST',{name:'另一个角色',persona:'独立记忆'});
  const upload=await fetch(location.origin+`/api/characters/${character.id}/attachments?name=mobile.png`,{method:'POST',headers:{'X-Companion':'1'},body:new Blob([png])});assert.equal(upload.status,201);const attachment=await upload.json();
  const foreign=await fetch(location.origin+`/api/characters/${other.id}/attachments/${attachment.id}`);assert.equal(foreign.status,404);
  const response=await fetch(location.origin+`/api/characters/${character.id}/chat`,{method:'POST',headers:{'X-Companion':'1'},body:JSON.stringify({content:'看看图片',attachmentIds:[attachment.id]})});
  const events=(await response.text()).trim().split('\n').map(JSON.parse);assert.equal(events.at(-1).type,'done',JSON.stringify(events));assert.ok(events.some(e=>e.type==='delta'&&e.text==='手机独立回复'));
  assert.ok(received[0].messages.at(-1).content.some(p=>p.type==='image_url'));
  assert.match(received[0].messages[0].content,/当前设备时间/);
  await call('/api/preferences','PUT',{webSearch:true,readUrl:true,thinking:false,voice:'tide',showReasoning:false,sendKey:'modifier',messageSize:'large'});
  await call(`/api/characters/${character.id}/memories`,'POST',{title:'生日',content:'9月12日',category:'个人信息'});
  await call(`/api/characters/${character.id}`,'PUT',{name:'已更新的手机角色'});
  assert.equal((await call(`/api/characters/${character.id}/messages`)).length,3,'更新角色保留开场白和聊天');
  assert.equal((await call(`/api/characters/${other.id}/memories`)).length,0);
  const restarted=createApp();const persisted=await(await restarted.server.dispatch('/api/state')).json();assert.equal(persisted.characters.length,2);assert.equal(persisted.settings.api.hasKey,true);assert.ok(!JSON.stringify(persisted).includes('test-mobile-only'));
  assert.equal(persisted.settings.api.webSearch,true);assert.equal(persisted.settings.api.voice,'tide');
  assert.equal(persisted.settings.api.showReasoning,false);assert.equal(persisted.settings.api.sendKey,'modifier');assert.equal(persisted.settings.api.messageSize,'large');
  const downloaded=await restarted.server.dispatch(`/api/characters/${character.id}/attachments/${attachment.id}`);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),png);
  console.log('PASS: Android runtime startup, SQLite bridge, model discovery, settings, role isolation, attachment round trip, SSE replies and restart persistence.');
}finally{
  globalThis.fetch=nativeFetch;
  if(iteratorDescriptor)Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,iteratorDescriptor);
  await new Promise(r=>upstream.close(r));db.close();
}
