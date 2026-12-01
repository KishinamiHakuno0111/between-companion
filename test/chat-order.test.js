import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createStore} from '../core.js';
import {createApp} from '../server.js';

test('新角色的开场白符合 DeepSeek 消息顺序，重试已保存的首条问候不会重复消息',async t=>{
  const greeting='窗边给你留了一盏灯。',reply='你好，外边冷吗？';
  const requests=[];
  const upstream=createServer(async(req,res)=>{
    let text='';
    for await(const chunk of req)text+=chunk;
    const body=JSON.parse(text);
    requests.push(body);
    const first=body.messages.find(message=>message.role!=='system');
    res.setHeader('Content-Type','application/json');
    if(first?.role!=='user'){
      res.statusCode=400;
      res.end(JSON.stringify({error:{message:'an assistant message must follow a user message'}}));
    }else if(requests.length===1){
      // Leave the first player message pending, as in an existing failed conversation.
      res.statusCode=503;
      res.end(JSON.stringify({error:{message:'temporarily unavailable'}}));
    }else res.end(JSON.stringify({choices:[{message:{content:reply},finish_reason:'stop'}]}));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const store=createStore(),settings=store.settings();
  Object.assign(settings.api,{model:'deepseek-flash',apiKey:'mock',baseUrl:`http://127.0.0.1:${upstream.address().port}`,
    naturalChat:false,autoMemory:false,trackProgress:false,relationshipUpdates:false});
  store.saveSettings(settings);
  const app=createApp({store});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(async()=>{
    await Promise.all([app.server,upstream].map(server=>new Promise(resolve=>server.close(resolve))));
    store.db.close();
  });
  const call=(path,body)=>fetch(`http://127.0.0.1:${app.server.address().port}/api/characters${path}`,{
    method:body?'POST':'GET',headers:{'X-Companion':'1','Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const created=await call('',{name:'店主',persona:'经营书店。',greeting});
  assert.equal(created.status,201);
  const path='/'+(await created.json()).id;
  const history=async()=>(await call(path+'/messages')).json();
  const chat=async body=>{
    const response=await call(path+'/chat',body);
    assert.equal(response.status,200);
    return (await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  };
  const failed=await chat({content:'你好'});
  assert.equal(failed.at(-1).type,'error');
  assert.match(failed.at(-1).message,/503/);
  const before=await history();
  assert.deepEqual(before.map(m=>m.content),[greeting,'你好']);
  assert.equal(before[0].metadata.greeting,true);
  const completed=await chat({retryId:before[1].id});
  assert.equal(completed.at(-1).type,'done',JSON.stringify(completed));
  const after=await history();
  assert.deepEqual(after.map(m=>[m.role,m.content]),[['assistant',greeting],['user','你好'],['assistant',reply]]);
  assert.deepEqual(after.slice(0,2).map(m=>m.id),before.map(m=>m.id));
  assert.equal(requests.length,2);
  for(const {messages} of requests){
    assert.equal(messages.at(-1).role,'user');
    assert.ok(JSON.stringify(messages.at(-1).content).includes('你好'));
    assert.equal(messages.filter(m=>JSON.stringify(m.content).includes(greeting)).length,1);
  }
});
