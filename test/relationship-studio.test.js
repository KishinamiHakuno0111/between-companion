import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createStore,prepareContext,summaryInput} from '../core.js';
import {relationshipStore} from '../relationship.js';
import {createApp} from '../server.js';
import {generateCharacterDraft} from '../character-draft.js';

const role={id:'one',name:'澄',persona:'温柔，慢热',greeting:'',avatar:'',playerOverride:null};
const update={impression:'愿意关心我的感受',attitude:'更加放松，但仍慢慢熟悉',delta:2,evidence:'辛苦了',reason:'玩家主动表达关心'};
function setup(){const store=createStore();store.saveCharacter(role);store.saveCharacter({...role,id:'two'});return store;}
test('主观印象逐步改变、需要玩家证据、不重复处理、不串角色、不进入摘要',async()=>{
 const store=setup(),r=relationshipStore(store);r.learn('one',update,{seq:1,content:'辛苦了'});assert.equal(r.get('one').affinity,52);assert.equal(r.get('two'),null);
 assert.equal(r.learn('one',update,{seq:1,content:'辛苦了'}),null);assert.equal(r.learn('one',{...update,delta:90},{seq:2,content:'辛苦了'}),null);assert.equal(r.learn('one',{...update,evidence:'不在原话'},{seq:2,content:'你好'}),null);
 store.addMessage('one','user','晚上好');const ctx=await prepareContext(store,role,store.settings(),async()=> '');assert.equal(JSON.stringify(ctx.messages).split('愿意关心我的感受').length,2);assert.ok(!JSON.stringify(summaryInput(null,store.messages('one'))).includes('愿意关心我的感受'));
 const second=await prepareContext(store,store.character('two'),store.settings(),async()=> '');assert.ok(!JSON.stringify(second.messages).includes('愿意关心我的感受'));store.db.close();
});
test('聊天后的印象保存、开关停止更新、备份可选迁移、编辑接口隔离',async t=>{
 const store=setup(),s=store.settings();s.api={...s.api,model:'mock',apiKey:'test',naturalChat:false,autoMemory:false,trackProgress:false};store.saveSettings(s);
 const app=createApp({store,makeProvider:()=>({stream:async(_messages,delta)=>{delta('谢谢你。');return {content:'谢谢你。',metadata:{},finishReason:'stop'};},complete:async()=>JSON.stringify({memories:[],relationship:update})})});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.close();store.db.close();});
 const call=async(path,body,method='POST')=>{const res=await fetch(`http://127.0.0.1:${app.server.address().port}/api/${path}`,{method,headers:{'Content-Type':'application/json','X-Companion':'1'},body:body===undefined?undefined:JSON.stringify(body)});return res;};
 await (await call('characters/one/chat',{content:'辛苦了'})).text();const r=relationshipStore(store);assert.equal(r.get('one').affinity,52);
 await call('preferences',{relationshipUpdates:false},'PUT');await(await call('characters/one/chat',{content:'辛苦了'})).text();assert.equal(r.get('one').affinity,52);
 const bare=await(await call('backup/export',{characterIds:['one']})).json();assert.equal(bare.characters[0].relationship,undefined);
 const full=await(await call('backup/export',{characterIds:['one'],relationship:true})).json();const imported=await(await call('backup/import',full)).json();assert.equal(r.get(imported.created[0]).affinity,52);assert.equal(r.get('two'),null);
 assert.equal((await call('characters/missing/relationship',{impression:'a',attitude:'b',affinity:60},'PUT')).status,404);
});
test('供应商要求补充作品时返回澄清；不支持联网的服务仍可扩写',async()=>{
  const body={mode:'idea',idea:'小明',useWeb:true},makeProvider=()=>({
    stream:async()=>({content:'【需要澄清】请补充作品名',metadata:{}})
  });
  const result=await generateCharacterDraft({config:{provider:'deepseek',model:'deepseek-flash'},body,makeProvider});
  assert.equal(result.character,undefined);assert.equal(result.clarification,'请补充作品名');
  await assert.rejects(generateCharacterDraft({config:{provider:'openai',model:'other'},body,makeProvider}),/联网/);
});
