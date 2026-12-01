import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp } from '../server.js';
import { createTestStore as createStore } from './fixtures.js';

async function fixture(t){
  const received=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:[{id:'test-model',name:'Test model',context_window:1048576,max_output_tokens:393216}]}));return;}
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);received.push(body);
    if(body.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta:{content:'记住啦，9月12日。'}}]})+'\n\n');res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');}
    else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({memories:[{key:'birthday',title:'生日',content:'玩家的生日是9月12日',category:'个人信息',evidence:'我的生日是9月12日'}]})}}]}));}
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const store=createStore();const settings=store.settings();settings.api={...settings.api,baseUrl:`http://127.0.0.1:${upstream.address().port}/v1`,apiKey:'test-key-never-return',model:'test-model'};store.saveSettings(settings);
  const app=createApp({store});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(async()=>{await new Promise(r=>app.server.close(r));await new Promise(r=>upstream.close(r));store.db.close();});
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const request=(path,method='GET',body)=>fetch(base+path,{method,headers:{'Content-Type':'application/json','X-Companion':'1'},body:body===undefined?undefined:JSON.stringify(body)});
  return {store,request,received,base};
}

test('逐条台词的边界在保存和备份后保留，改删后下一次聊天采用当前样本',async t=>{
  const {request,received,store}=await fixture(t);
  const samples=['我：收摊了？\nTA：灯还亮着呢。\n\n最后一盏，给你留的。','慢点儿，还烫。'];
  const character=await (await request('/api/characters','POST',{name:'木匠',persona:'经营修理铺。',speechExamples:samples})).json();
  const path='/api/characters/'+character.id;
  assert.deepEqual(character.speechExamples,samples);
  const backup=await (await request('/api/backup/export','POST',{characterIds:[character.id]})).json();
  assert.deepEqual(backup.characters[0].character.speechExamples,samples);
  const restored=await (await request('/api/backup/import','POST',backup)).json();
  assert.deepEqual(store.character(restored.created[0]).speechExamples,samples);
  const kept=[samples[1]];
  await request(path,'PUT',{speechExamples:kept});
  const invalid=await request(path,'PUT',{speechExamples:['话'.repeat(4001)]});assert.equal(invalid.status,400);
  assert.deepEqual(store.character(character.id).speechExamples,kept);
  await (await request(path+'/chat','POST',{content:'好香，能吃了？'})).text();
  const prompt=received.find(p=>p.stream).messages[0].content;
  assert.ok(prompt.includes(kept[0]));assert.ok(!prompt.includes('灯还亮着呢'));
  await request(path,'PUT',{speechExamples:[]});assert.equal(store.character(character.id).examples,'');
  await request(path,'PUT',{examples:'旧版角色台词'});assert.equal(store.character(character.id).speechExamples,undefined);
});

test('新回复逐条未读，已读回执只清除看过的条目，重复回执不影响新消息',async t=>{
  const {request,store}=await fixture(t);
  store.addMessage('lin','assistant','开场白',{greeting:true});
  store.addMessage('lin','assistant','旧记录',{},{historical:true});
  store.addMessage('lin','notice','记忆提示');
  store.addMessage('lin','user','我发的');
  const one=store.addMessage('lin','assistant','第一条'),two=store.addMessage('lin','assistant','第二条');
  const {id}=await (await request('/api/social/posts','POST',{content:'我的动态'})).json();
  store.db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at,unread) VALUES(?,?,?,?,1)').run(id,'lin','回应你',123);
  const unread=async()=> (await request('/api/unread')).json();
  const inbox=await (await request('/api/unread/replies')).json();
  assert.equal(inbox[0].original,'我的动态');
  assert.equal((await unread()).chats[0].count,2);
  const read={chat:[one.id],social:[inbox[0].id]};
  await request('/api/unread/read','POST',read);
  store.addMessage('xia','assistant','另一位角色');
  await request('/api/unread/read','POST',read);
  const result=await unread();
  assert.equal(result.social,0);
  assert.deepEqual(result.chats.map(row=>row.count),[1,1]);
  assert.equal(result.chats[0].latest,two.seq);
});

test('动态接口保存全局和个人权限，关闭总开关保留个人选择',async t=>{
  const {request}=await fixture(t);
  const initial=await (await request('/api/social/settings')).json();
  const [first,second]=Object.keys(initial.characters);
  assert.ok(first && second);
  assert.equal((await request('/api/characters/'+first+'/social','PUT',{postingEnabled:false, frequency:'quiet'})).status,200);
  const paused=await (await request('/api/social/settings','PUT',{commentingEnabled:false})).json();
  assert.equal(paused.global.commentingEnabled,false);
  assert.equal(paused.global.postingEnabled,true);
  assert.equal(paused.characters[first].postingEnabled,false);
  assert.equal(paused.characters[second].postingEnabled,true);
  const resumed=await (await request('/api/social/settings','PUT',{commentingEnabled:true,frequency:'lively'})).json();
  assert.equal(resumed.characters[first].frequency,'quiet');
  assert.equal(resumed.characters[second].frequency,'inherit');
  assert.equal((await request('/api/social/settings','PUT',{postingEnabled:'false'})).status,400);
  assert.equal((await request('/api/characters/missing/social','PUT',{postingEnabled:false})).status,404);
  assert.equal((await request('/api/social/feed?before=-1')).status,400);
  assert.deepEqual(await (await request('/api/social/feed')).json(),{posts:[], nextBefore:null});
});

test('我的动态分页独立，角色新帖、回复与给玩家的赞逐项已读',async t=>{
  const {request,store}=await fixture(t);
  const db=store.db;
  const add=db.prepare('INSERT INTO social_posts(character_id,content,created_at,unread) VALUES(?,?,?,?)');
  add.run(null,'玩家早帖',100,0);add.run('lin','角色新帖',200,1);add.run(null,'玩家新帖',300,0);
  db.prepare('INSERT INTO social_likes(post_id,character_id,unread) VALUES(?,?,1)').run(3,'xia');
  db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at,unread) VALUES(?,?,?,?,1)').run(3,'lin','收到',450);
  const get=async path=>(await request(path)).json();
  const mine=await get('/api/social/feed?scope=mine&limit=1');
  assert.deepEqual(mine.posts.map(p=>p.id),[3]);assert.deepEqual(mine.posts[0].unreadLikes,['xia']);
  assert.deepEqual((await get('/api/social/feed?scope=mine&before='+mine.nextBefore)).posts.map(p=>p.id),[1]);
  assert.equal((await request('/api/social/feed?scope=mine&before=2')).status,400);
  assert.equal((await request('/api/social/feed?scope=mine&characterId=lin')).status,400);
  const summary=await get('/api/unread');
  assert.equal(summary.social,3);assert.equal(summary.replies,1);
  assert.deepEqual(summary.socialAuthors.map(r=>[r.characterId,r.count]),[[null,2],['lin',1]]);
  const read=async body=>(await request('/api/unread/read','POST',body)).json();
  assert.equal((await read({like:['3:xia']})).social,2);
  assert.equal((await read({post:[2],like:['3:xia']})).social,1);
  assert.equal((await read({social:[mine.posts[0].comments[0].id]})).social,0);
});

test('动态接口可按发帖角色翻页，广场仍返回所有角色',async t=>{
  const {request,store}=await fixture(t);
  const add=store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  add.run('lin','书摊上看见老朋友',300);
  add.run('xia','新画的花',400);
  add.run('lin','整理书架',200);
  store.db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at) VALUES(?,?,?,?)')
    .run(1,'xia','那本书真有意思',500);
  const first=await(await request('/api/social/feed?characterId=lin&limit=1')).json();
  assert.deepEqual(first.posts.map(p=>p.content),['书摊上看见老朋友']);
  assert.equal(first.posts[0].comments[0].characterId,'xia');
  assert.equal(first.nextBefore,1);
  const rest=await(await request('/api/social/feed?characterId=lin&limit=1&before='+first.nextBefore)).json();
  assert.deepEqual(rest.posts.map(p=>p.content),['整理书架']);
  assert.equal(rest.nextBefore,null);
  const plaza=await(await request('/api/social/feed')).json();
  assert.deepEqual(plaza.posts.map(p=>p.characterId),['xia','lin','lin']);
  const onlyAuthor=await(await request('/api/social/feed?characterId=xia')).json();
  assert.deepEqual(onlyAuthor.posts.map(p=>p.id),[2]);
  assert.equal((await request('/api/social/feed?characterId=')).status,400);
});

test('主动联系设置验证、角色独立开关、计划取消隔离和增量消息游标',async t=>{
  const {store,request}=await fixture(t);
  assert.equal((await request('/api/proactive/settings','PUT',{idleMinHours:12,idleMaxHours:6})).status,400);
  let response=await request('/api/proactive/settings','PUT',{idleMinHours:4,idleMaxHours:8,quietStart:'23:00',quietEnd:'07:00'});assert.equal(response.status,200);
  assert.equal(store.settings().proactive.idleMinHours,4);assert.ok(!JSON.stringify(await response.json()).includes('test-key-never-return'));
  assert.equal((await request('/api/characters/lin','PUT',{proactiveEnabled:'yes'})).status,400);
  await request('/api/characters/lin','PUT',{proactiveEnabled:true});assert.equal(store.character('lin').proactiveEnabled,true);assert.ok(!store.character('xia').proactiveEnabled);
  store.db.prepare('INSERT INTO proactive_events VALUES(?,?,?,?,?,?,?,?,?)').run('event-one','lin','exam','考试',Date.now()+1000,Date.now()+100000,'考试',1,'pending');
  await request('/api/characters/xia/proactive/event-one','DELETE');assert.equal((await(await request('/api/characters/lin/proactive')).json()).events.length,1);
  await request('/api/characters/lin/proactive/event-one','DELETE');assert.equal((await(await request('/api/characters/lin/proactive')).json()).events.length,0);
  const start=(await(await request('/api/proactive/updates')).json()).cursor;
  store.addMessage('lin','assistant','主动消息',{proactive:'idle'});
  const delta=await(await request('/api/proactive/updates?after='+start)).json();assert.deepEqual(delta.characters,['lin']);assert.ok(delta.cursor>start);
  assert.deepEqual((await(await request('/api/proactive/updates?after='+delta.cursor)).json()).characters,[]);
  await request('/api/characters/lin','PUT',{proactiveEnabled:false});assert.equal(store.character('lin').proactiveEnabled,false);
});

test('完整聊天流、自动记忆提示、角色隔离、密钥不回传',async t=>{
  const {store,request,received}=await fixture(t);
  const response=await request('/api/characters/lin/chat','POST',{content:'我的生日是9月12日'});assert.equal(response.status,200);
  const events=(await response.text()).trim().split('\n').map(JSON.parse);
  assert.ok(events.some(e=>e.type==='delta'));assert.ok(events.some(e=>e.type==='memory'&&e.message.content==='林屿记住了：生日'));assert.equal(events.at(-1).type,'done');
  assert.equal(received.length,2);assert.equal(store.memories('lin').length,1);assert.equal(store.memories('xia').length,0);
  assert.equal('max_tokens' in received[0],false,'兼容接口自动回复不传自定义输出上限');
  const memoryId=store.memories('lin')[0].id;
  assert.equal((await request(`/api/characters/xia/memories/${memoryId}`,'DELETE')).status,404);assert.equal(store.memories('lin').length,1);
  assert.ok(!(await(await request('/api/state')).text()).includes('test-key-never-return'));
  const count=store.messages('lin').length;
  assert.equal((await request('/api/characters/lin/chat','POST',{retryId:events.find(e=>e.type==='user').message.id})).status,400);assert.equal(store.messages('lin').length,count);
});

test('人设覆盖的 API 保存、手动记忆修改删除、禁止跨站写入',async t=>{
  const {store,request,base}=await fixture(t);
  assert.equal((await request('/api/characters/lin','PUT',{playerOverride:{name:'专属名字',persona:'专属背景',avatar:''}})).status,200);
  assert.equal(store.character('lin').playerOverride.name,'专属名字');assert.equal(store.character('xia').playerOverride,null);
  const added=await(await request('/api/characters/lin/memories','POST',{title:'喜好',content:'不喝咖啡',category:'喜好'})).json();
  await request(`/api/characters/lin/memories/${added.id}`,'PUT',{title:'饮品偏好',content:'喜欢红茶',category:'喜好'});assert.equal(store.memories('lin')[0].content,'喜欢红茶');
  await request(`/api/characters/lin/memories/${added.id}`,'DELETE');assert.equal(store.memories('lin').length,0);
  assert.equal((await fetch(base+'/api/settings',{method:'PUT',headers:{'Origin':'https://unrelated.example','Content-Type':'application/json'},body:'{}'})).status,403);
});

test('缺少 API 配置时保留草稿语义，不写入用户消息',async t=>{
  const {store,request}=await fixture(t);const settings=store.settings();settings.api.apiKey='';store.saveSettings(settings);
  const count=store.messages('lin').length;assert.equal((await request('/api/characters/lin/chat','POST',{content:'你好'})).status,422);assert.equal(store.messages('lin').length,count);
});

test('连接获取模型不保存 Key；选择模型后支持 1M 上下文和自动输出',async t=>{
  const {store,request}=await fixture(t);const before=store.settings();
  const response=await request('/api/models','POST',{provider:'openai',baseUrl:before.api.baseUrl,apiKey:'ephemeral-new-key'});
  assert.equal(response.status,200);const data=await response.json();assert.equal(data.models[0].contextTokens,1048576);assert.equal(data.models[0].maxOutputTokens,393216);
  assert.deepEqual(store.settings(),before);assert.ok(!JSON.stringify(data).includes('ephemeral-new-key'));
  const saved=await request('/api/settings','PUT',{api:{...before.api,models:data.models,contextTokens:1048576,outputTokens:null}});
  assert.equal(saved.status,200);assert.equal(store.settings().api.outputTokens,null);
});

test('更换服务地址不能把旧地址的 Key 自动发送给新地址',async t=>{
  const {store,request}=await fixture(t);
  const response=await request('/api/models','POST',{provider:'openai',baseUrl:'http://127.0.0.1:1/v1',apiKey:''});
  assert.equal(response.status,400);assert.match((await response.json()).error,/填写 API Key/);
  assert.equal(store.settings().api.apiKey,'test-key-never-return');
});
