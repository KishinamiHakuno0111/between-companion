import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createStore,retrieveMemories,prepareContext,parseExtracted,defaults,assembleContext} from '../core.js';
import {trackingStore} from '../tracking.js';
import {backupService} from '../backup.js';
import {attachmentStore} from '../attachments.js';
import {createProactive} from '../proactive.js';
import {messageSplitter,naturalParts,MESSAGE_BREAK} from '../natural.js';
import {usageLedger} from '../usage.js';
import {createApp} from '../server.js';
const c={id:'one',name:'猫',persona:'一只猫',examples:'我：你好\n猫：喵',greeting:'',avatar:'',playerOverride:null};
function setup(){const store=createStore();store.saveCharacter(c);return store;}
test('三类记忆按需召回，不相关生日不注入，指代检索不暴露全库',async()=>{
  const store=setup(),base={source:'auto',evidence:'证据'};
  store.saveMemory(c.id,{...base,key:'birthday',title:'生日',content:'9月12日',category:'长期事实'});
  store.saveMemory(c.id,{...base,key:'interview',title:'面试准备',content:'一起练习了星海公司的面试，玩家担心自我介绍',category:'共同经历'});
  assert.equal(retrieveMemories(store.memories(c.id),'你好').length,0);
  assert.equal(retrieveMemories(store.memories(c.id),'天气怎么样').length,0);
  assert.equal(retrieveMemories(store.memories(c.id),'那家公司面试怎么样').length,1);
  store.addMessage(c.id,'user','还记得那次练习吗');let called=0;
  const ctx=await prepareContext(store,c,store.settings(),async messages=>{called++;assert.ok(!JSON.stringify(messages).includes('9月12日'));return JSON.stringify({needed:true,query:'星海公司 面试 自我介绍 练习'});});
  assert.equal(called,1);assert.ok(JSON.stringify(ctx.messages).includes('星海公司'));assert.ok(!JSON.stringify(ctx.messages).includes('9月12日'));assert.ok(JSON.stringify(ctx.messages).includes('说话示例'));
  for(const category of ['长期事实','近期事实','共同经历'])assert.equal(parseExtracted(JSON.stringify({memories:[{...base,key:'x',title:'经历',content:'练习过',category,evidence:'练习过'}]}),'练习过')[0].category,category);
  store.db.close();
});
test('进行中事项独立持久保存，明确结束才转记忆，不能由时间或AI猜测完成',()=>{
  const store=setup(),tracking=trackingStore(store);createProactive({store,makeProvider:()=>({})});
  const item={key:'job',title:'找工作',progress:'已投简历，等待面试',status:'active',evidence:'我在找工作'};
  tracking.put(c.id,item,{seq:1,content:'我在找工作'});assert.equal(store.memories(c.id).length,0);
  assert.equal(tracking.put(c.id,{...item,status:'completed',evidence:'今天是周五'},{seq:2,content:'今天是周五'}),null);
  assert.equal(tracking.list(c.id).length,1);assert.equal(tracking.list('other').length,0);
  tracking.put(c.id,{...item,status:'completed',progress:'已收到录用通知',evidence:'我收到录用通知了'},{seq:3,content:'我收到录用通知了'});
  assert.equal(tracking.list(c.id).length,0);assert.equal(store.memories(c.id)[0].category,'近期事实');
  assert.equal(tracking.list(c.id,true)[0].status,'completed');store.db.close();
});
test('手动只改记忆分类仍会保存，角色设定备份不带玩家身份',()=>{
  const store=setup(),tracking=trackingStore(store);attachmentStore(store.db);createProactive({store,makeProvider:()=>({})});
  const value={key:'x',title:'一起聊天',content:'我们谈过书店',category:'长期事实',source:'manual',evidence:''};
  store.saveMemory(c.id,value);store.saveMemory(c.id,{...value,category:'共同经历'});assert.equal(store.memories(c.id)[0].category,'共同经历');
  store.saveCharacter({...c,playerOverride:{name:'私人姓名',persona:'私人设定',avatar:''}});
  assert.ok(!JSON.stringify(backupService(store,tracking).exportData({})).includes('私人'));store.db.close();
});
test('主动联系可以多条分享，同一次只计一次配额且只通知一次',async()=>{
  const store=setup(),settings=store.settings();settings.api={...settings.api,apiKey:'test',model:'test'};settings.proactive={quietEnabled:false,dailyLimit:1};store.saveSettings(settings);store.saveCharacter({...c,proactiveEnabled:true});
  const u=store.addMessage(c.id,'user','今天想聊书'),a=store.addMessage(c.id,'assistant','好呀');let notifications=0;
  const media={choices:()=>({actions:['none','search'],instruction:'可分享风景图'}),deliver:async(plan)=>{assert.equal(plan.query,'rain');return {asset:{id:'rain',label:'雨夜'}};}};
  const engine=createProactive({store,media,makeProvider:()=>({complete:async input=>{assert.match(input[0].content,/可分享风景图/);return JSON.stringify({send:true,media:{action:'search',query:'rain'},content:'想起你说的书。'+MESSAGE_BREAK+'我很喜欢那个故事里的雨夜。'});}}),onMessage:()=>notifications++});
  store.db.prepare('INSERT INTO proactive_state(character_id,value) VALUES(?,?)').run(c.id,JSON.stringify({idleSeq:u.seq,idleAt:Date.now()-1}));
  await engine.tick();const parts=store.messages(c.id).filter(m=>m.metadata.proactive);assert.equal(parts.length,2);assert.equal(parts[0].metadata.media,undefined);assert.equal(parts[1].metadata.media.id,'rain');assert.equal(parts[0].metadata.turnId,parts[1].metadata.turnId);assert.equal(notifications,1);assert.equal(engine.candidate(store.character(c.id)),null);engine.stop();store.db.close();
});
test('自然消息只按模型边界分开，跨chunk标记不泄漏，长段落保持原样',()=>{
  const parts=[''];const parser=messageSplitter(s=>parts[parts.length-1]+=s,()=>parts.push(''));
  const text='一句很长的话。\n还有换行，但不是新消息。'+MESSAGE_BREAK+'第二条';for(const char of text)parser.push(char);parser.end();
  assert.deepEqual(parts,['一句很长的话。\n还有换行，但不是新消息。','第二条']);assert.equal(defaults.naturalChat,true);
});

test('多气泡历史只还原完整回复，压缩过的前半段不会通过原始响应再次注入',()=>{
  const content='第一条'+MESSAGE_BREAK+'第二条',providerResponse={signature:'opaque'};
  const history=[{seq:1,role:'assistant',content:'第一条',metadata:{turnId:'t',turnIndex:0}},{seq:2,role:'assistant',content:'第二条',metadata:{turnId:'t',turnIndex:1,turnParts:2,providerContent:content,providerResponse}}];
  const args={character:c,player:{name:'我'},memories:[],history,natural:true};
  let messages=assembleContext(args);assert.equal(messages.at(-1).content,content);assert.deepEqual(messages.at(-1)._provider,providerResponse);assert.equal(messages.filter(m=>m.role==='assistant').length,1);
  messages=assembleContext({...args,summary:{content:'之前聊过',through_seq:1}});assert.equal(messages.at(-1).content,'第二条');assert.equal(messages.at(-1)._provider,undefined);
  messages=assembleContext({...args,natural:false});assert.ok(!messages.at(-1).content.includes(MESSAGE_BREAK));assert.equal(messages.at(-1)._provider,undefined);
});

test('带外层引号的四段台词在流式发送与重读时一致，保留引用、代码和用户原话',async t=>{
  const lines=['《源氏物语》？','她说“有意思”。','读到一半\n先放下了。','明天再聊。'];
  const original=lines.map(s=>'“'+s+'”').join('\r\n \r\n');
  const {store,request}=await serverFixture(t,()=>({complete:async()=>'{}',stream:async(_m,delta)=>{
    for(const char of original)delta(char);
    return {content:original,finishReason:'stop',metadata:{}};
  }}));
  const player='“怎么说？”';
  const events=(await(await request({content:player})).text()).trim().split('\n').map(JSON.parse);
  assert.deepEqual(events.filter(e=>e.type==='reply').map(e=>e.message.content),lines);
  const rows=store.messages(c.id);
  assert.equal(rows.findLast(m=>m.role==='user').content,player);
  assert.equal(rows.at(-1).metadata.providerContent,original);
  assert.deepEqual(naturalParts(original),lines);
  assert.deepEqual(naturalParts(original,false),[lines.join('\n\n')]);
  assert.deepEqual(naturalParts('“甲”与“乙”'),['“甲”与“乙”']);
  assert.deepEqual(naturalParts('“第一段\n\n第二段”'),['第一段','第二段']);
  assert.deepEqual(naturalParts('“甲”\n“乙”'),['甲','乙']);
  assert.deepEqual(naturalParts('```js\na\n\nb\n```\n\n好'),['```js\na\n\nb\n```','好']);
  assert.equal(naturalParts(Array.from({length:9},(_,i)=>String(i)).join('\n\n')).length,6);
});

test('来源带入角色的系统提示词，可清空；已有记录没有来源时仍可继续对话',()=>{
  const base={player:{name:'我'},memories:[],history:[{role:'user',seq:1,content:'亚瑟王是谁？'}]};
  const system=character=>assembleContext({...base,character})[0].content;
  assert.match(system({...c,origin:'Fate/Grand Order'}),/角色来源：Fate\/Grand Order/);
  assert.doesNotMatch(system(c),/角色来源：/);
  assert.doesNotMatch(system({...c,origin:''}),/角色来源：/);
});
test('备份选择项、附件迁移、角色隔离和事务校验，不携带Key或远端缓存',()=>{
  const store=setup(),tracking=trackingStore(store);attachmentStore(store.db);createProactive({store,makeProvider:()=>({})});
  const settings=store.settings();settings.api.apiKey='private-key-not-exported';store.saveSettings(settings);
  const m=store.addMessage(c.id,'user','你好',{providerResponse:{secret:'not-exported'}});
  store.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run('a',c.id,m.id,JSON.stringify({id:'a',name:'a.txt',kind:'text',mime:'text/plain',size:3,remote:{credential:'remote-secret'}}),Buffer.from('abc'));
  store.saveMemory(c.id,{key:'x',title:'爱好',content:'喜欢茶',category:'长期事实',source:'manual',evidence:''});
  const service=backupService(store,tracking),bare=service.exportData({characterIds:[c.id]});assert.equal(bare.characters[0].messages.length,0);assert.equal(bare.characters[0].memories.length,0);
  const full=service.exportData({history:true,memories:true,attachments:true,tracking:true}),encoded=JSON.stringify(full);for(const secret of ['private-key-not-exported','remote-secret','not-exported'])assert.ok(!encoded.includes(secret));
  const result=service.importData(full),id=result.created[0];assert.notEqual(id,c.id);assert.equal(store.memories(id).length,1);assert.equal(store.messages(id)[0].content,'你好');assert.equal(store.character(id).proactiveEnabled,false);
  const file=store.db.prepare('SELECT * FROM attachments WHERE character_id=?').get(id);assert.equal(Buffer.from(file.bytes).toString(),'abc');assert.notEqual(file.id,'a');assert.equal(store.messages(id)[0].metadata.attachments[0].id,file.id);
  const invalid=structuredClone(full);invalid.characters[0].attachments[0].messageId='foreign';assert.throws(()=>service.importData(invalid));assert.equal(store.characters().length,2);store.db.close();
});
test('费用使用返回token与缓存量，价格快照不追溯更改，未计价与失败单列',()=>{
  const store=setup(),ledger=usageLedger(store),api=store.settings().api;
  ledger.record(api,c.id,'chat',{success:true,usage:{prompt_tokens:100,completion_tokens:20}});
  const settings=store.settings();settings.pricing={[api.provider+'|'+api.baseUrl+'|'+api.model]:{input:2,cached:1,output:4}};store.saveSettings(settings);
  ledger.record(api,c.id,'memory',{success:true,usage:{prompt_tokens:100,prompt_cache_hit_tokens:50,completion_tokens:20}});
  ledger.record(api,c.id,'chat',{success:false,estimated:true,usage:{}});
  const data=ledger.summary();assert.equal(data.month.calls,3);assert.equal(data.month.unpriced,2);assert.equal(data.month.failed,1);assert.equal(data.month.cost,0.00023);store.db.close();
});
async function serverFixture(t,makeProvider){const store=setup(),settings=store.settings();settings.api={...settings.api,apiKey:'test',model:'test',autoMemory:false,trackProgress:false};store.saveSettings(settings);const app=createApp({store,makeProvider});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.close();store.db.close();});const request=body=>fetch(`http://127.0.0.1:${app.server.address().port}/api/characters/one/chat`,{method:'POST',headers:{'Content-Type':'application/json','X-Companion':'1'},body:JSON.stringify(body)});return {app,store,request};}
test('自然聊天合并连续输入，多条回复分别保存；关闭后保持单条模式',async t=>{
  let seen;const {store,request}=await serverFixture(t,()=>({complete:async()=>'',stream:async(messages,delta)=>{seen=messages;delta('先坐一会儿。'+MESSAGE_BREAK+'慢慢说，我听着。');return {content:'先坐一会儿。'+MESSAGE_BREAK+'慢慢说，我听着。',finishReason:'stop',metadata:{}};}}));
  const response=await request({messages:[{content:'今天有点烦'},{content:'又被领导说了'}]});const events=(await response.text()).trim().split('\n').map(JSON.parse);assert.equal(events.filter(e=>e.type==='user').length,2);assert.equal(events.filter(e=>e.type==='reply').length,2);assert.equal(store.messages(c.id).filter(m=>m.role==='assistant').length,2);assert.ok(!events.filter(e=>e.type==='delta').map(e=>e.text).join('').includes('message_break'));assert.ok(JSON.stringify(seen).includes('又被领导说了'));
  const s=store.settings();s.api.naturalChat=false;store.saveSettings(s);const r=await request({messages:[{content:'a'},{content:'b'}]});assert.equal(r.status,400);
});
test('新消息打断旧生成，保留用户消息且不写入过时的后续回复',async t=>{
  let calls=0,started;const ready=new Promise(resolve=>started=resolve);
  const {store,request}=await serverFixture(t,(_a,signal)=>({complete:async()=>'',stream:async(messages,delta)=>{calls++;if(calls===1){delta('完整的第一条'+MESSAGE_BREAK+'尚未发完');started();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('stopped','AbortError')),{once:true}));}delta('接住你的补充');return {content:'接住你的补充',finishReason:'stop',metadata:{}};}}));
  const first=await request({content:'我想聊工作'});const firstBody=first.text();await ready;const next=await request({content:'不过先听我说完'});await next.text();await firstBody;
  const history=store.messages(c.id);assert.equal(history.filter(m=>m.role==='user').length,2);assert.deepEqual(history.filter(m=>m.role==='assistant').map(m=>m.content),['完整的第一条','接住你的补充']);
});
