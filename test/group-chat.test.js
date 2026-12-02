import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from '../core.js';
import {createGroups} from '../groups.js';

test('群聊按玩家话题生成，多成员发言、失败重试、闲聊一次收住，私聊不入群',async t=>{
  const store=createStore(),cfg=store.settings();
  Object.assign(cfg.api,{apiKey:'test-only',model:'local'});
  store.saveSettings(cfg);
  for(const id of ['a','b','c'])store.saveCharacter({id,name:id,persona:'书店店员',playerOverride:{name:'私人称呼'}});
  store.addMessage('a','user','私信里的秘密');
  let calls=0,fail=false,time=new Date(2026,11,2,9).getTime();
  const groups=createGroups({store,now:()=>time,makeProvider:()=>({complete:async m=>{
    calls++;const ctx=JSON.parse(m[1].content);
    assert.equal(ctx.成员.length,2);
    assert.doesNotMatch(JSON.stringify(ctx),/秘密|私人称呼/);
    if(fail)throw Error('offline');
    return JSON.stringify({replies:[{member:1,content:'旧书到了。'},{member:2,content:'给我留一本。'}]});
  }})});
  t.after(()=>{groups.stop();store.db.close();});
  const {id}=groups.save({name:'午后书店',members:['a','b'],ambient:true});
  const send=()=>groups.send(id,{content:'大家在看什么书？',clientId:'first'});
  send();send();await Promise.all([groups.run(id),groups.run(id)]);
  assert.equal(calls,1);
  assert.deepEqual(groups.history(id).messages.map(m=>m.speaker),[null,'a','b']);
  time+=groups.nextDelay();await groups.tick();await groups.tick();
  assert.equal(calls,2);assert.equal(groups.nextDelay(),0);
  fail=true;groups.send(id,{content:'第二版呢？',clientId:'second'});await groups.run(id);
  assert.equal(groups.history(id).status,'failed');
  fail=false;groups.retry(id);await groups.run(id);
  assert.equal(groups.history(id).messages.filter(m=>m.role==='user').length,2);
  assert.throws(()=>groups.save({name:'旧书',members:['a','a'],ambient:false},id));
  groups.save({name:'旧书',members:['a','c'],ambient:false},id);
  assert.equal(groups.nextDelay(),0);
  assert.ok(groups.history(id).messages.some(m=>m.name==='b'));
});

test('解散只清除指定群，并阻止进行中的生图或回复再次写入',async t=>{
  const store=createStore(),settings=store.settings();
  Object.assign(settings.api,{apiKey:'test',model:'local'});
  store.saveSettings(settings);
  for(const id of ['a','b'])store.saveCharacter({id,name:id,persona:'群成员'});
  store.addMessage('a','user','私聊里的书单');
  let signal;
  const started=Promise.withResolvers(),drawing=Promise.withResolvers();
  const groups=createGroups({store,makeProvider:()=>({complete:async()=>JSON.stringify({
    replies:[{member:1,content:'给你看。',sendImage:true}]
  })}),media:{choices:()=>({actions:['none','draw']}),chat:async(_provider,_card,_history,s)=>{
    signal=s;started.resolve();return drawing.promise;
  }}});
  t.after(()=>{groups.stop();store.db.close();});
  const make=name=>groups.save({name,members:['a','b'],ambient:true}).id;
  const removed=make('读书会'),kept=make('散步群');
  const send=id=>groups.send(id,{content:'发一张照片吧',clientId:'1',mentions:['a']});
  send(removed);send(kept);
  const running=groups.run(removed);
  await started.promise;
  const messageId=groups.history(removed).messages[0].id;
  assert.deepEqual(groups.dissolve(removed),{removed:true});
  assert.equal(signal.aborted,true);
  drawing.resolve({asset:{id:'late-picture'}});
  await running;
  assert.deepEqual(groups.dissolve(removed),{removed:false});
  assert.throws(()=>groups.history(removed),{status:404});
  for(const table of ['group_messages','group_members']){
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE group_id=?').get(removed).n,0);
  }
  assert.equal(store.db.prepare('SELECT mentions FROM group_message_details WHERE message_id=?').get(messageId),undefined);
  assert.deepEqual(groups.list().map(g=>g.id),[kept]);
  assert.equal(groups.history(kept).messages.length,1);
  assert.equal(store.messages('a').at(-1).content,'私聊里的书单');
  assert.ok(store.character('b'));
});
