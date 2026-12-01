import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createStore} from '../core.js';
import {createApp} from '../server.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMGgAAAEUAMFfg0CEAAAAAElFTkSuQmCC','base64');
const avatar='data:image/png;base64,'+png.toString('base64');
const persona='戴着细框眼镜的陶艺师，喜欢骑单车。';
const postText='今天把做好的陶杯带到了桥边。';
const draft={action:'draw',positive:'potter holding a cup',negative:'blur',label:'桥边陶杯'};
const refined={positive:'fine rimmed glasses, potter holding a cup in the rain',negative:'blurry, deformed glasses'};

function imageParts(payload){
  return payload.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(part=>part.type==='image_url'):[]);
}

async function fixture(t){
  const calls=[],prompts=[];
  let drawing=false;
  const upstream=createServer(async(req,res)=>{
    if(req.url==='/v1/chat/completions'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const payload=JSON.parse(Buffer.concat(chunks));calls.push(payload);
      let answer;
      if(payload.stream)answer='刚把杯子烧好。';
      else if(imageParts(payload).length||payload.messages[0].content.includes('角色肖像'))answer=JSON.stringify(refined);
      else answer=JSON.stringify({content:postText,caption:'你看。',media:drawing?draft:{action:'none'}});
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({choices:[{message:{content:answer},finish_reason:'stop'}]}));
    }else if(req.url==='/prompt'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      prompts.push(JSON.parse(Buffer.concat(chunks)).prompt);
      res.end('{"prompt_id":"job"}');
    }else if(req.url==='/history/job'){
      res.end('{"job":{"outputs":{"out":{"images":[{"filename":"result.png","type":"output"}]}}}}');
    }else if(req.url?.startsWith('/view?'))res.end(png);
    else{res.writeHead(404);res.end();}
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  t.after(()=>upstream.close());
  const base='http://127.0.0.1:'+upstream.address().port;
  const store=createStore(),character={id:'potter',name:'阿青',persona,avatar};
  store.saveCharacter(character);
  const settings=store.settings();
  Object.assign(settings.api,{provider:'openai',baseUrl:base+'/v1',model:'vision-fixture',apiKey:'fixture',
    naturalChat:false,autoMemory:false,trackProgress:false,relationshipUpdates:false});
  store.saveSettings(settings);
  let now=new Date(2026,11,1,10).getTime();
  const app=createApp({store,socialOptions:{now:()=>now,random:()=>0}});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(()=>{app.close();store.db.close();});
  const local='http://127.0.0.1:'+app.server.address().port;
  const request=(route,method,data)=>fetch(local+route,{method,headers:{'X-Companion':'1','Content-Type':'application/json'},body:JSON.stringify(data)});
  const graph={pos:{class_type:'CLIPTextEncode',inputs:{text:''}},neg:{class_type:'CLIPTextEncode',inputs:{text:''}},out:{class_type:'SaveImage',inputs:{}}};
  const workflow={name:'测试.json',graph,positive:{node:'pos',input:'text'},negative:{node:'neg',input:'text'},output:'out'};
  const result=await request('/api/media/settings','PUT',{drawing:true,base,workflow});assert.equal(result.status,200);
  return {
    calls,prompts,store,character,request,draw(){drawing=true;},
    async chat(text){
      const response=await request('/api/characters/potter/chat','POST',{content:text});
      assert.equal(response.status,200);
      const events=(await response.text()).trim().split('\n').map(JSON.parse);
      assert.equal(events.at(-1)?.type,'done',JSON.stringify(events.at(-1)));
      return events.find(e=>e.type==='reply').message;
    },
    async post(){now+=app.social.nextDelay();await app.social.tick();return app.social.feed({characterId:'potter'}).posts[0];}
  };
}

function assertDrawingReference(calls,prompt,requestText){
  const vision=calls.filter(call=>imageParts(call).length);
  assert.equal(vision.length,1);
  assert.deepEqual(imageParts(vision[0]).map(p=>p.image_url.url),[avatar]);
  const text=JSON.stringify(vision[0].messages);
  assert.ok(text.includes(persona),'vision request contains the authored character description');
  assert.ok(text.includes(requestText),'vision request contains the actual scene requested');
  assert.equal(prompt.pos.inputs.text,refined.positive);
  assert.equal(prompt.neg.inputs.text,refined.negative);
  assert.ok(!JSON.stringify(prompt).includes(avatar),'ComfyUI receives the text prompt only');
}

test('聊天真正画图时才把角色头像、人设和本次要求发给模型，并使用识图后的提示词',async t=>{
  const f=await fixture(t);
  const ordinary=await f.chat('杯子烧好了吗？');
  assert.ok(!ordinary.metadata.media);
  assert.ok(f.calls.every(call=>!imageParts(call).length));
  assert.equal(f.prompts.length,0);

  f.calls.length=0;f.draw();
  const request='给我画一张你骑车过桥的雨中自拍。';
  const reply=await f.chat(request);
  assert.ok(reply.metadata.media?.id);
  assertDrawingReference(f.calls,f.prompts[0],request);

  f.calls.length=0;
  f.store.saveCharacter({...f.character,avatar:''});
  assert.ok((await f.chat('再画一张。')).metadata.media?.id);
  assert.ok(f.calls.every(call=>!imageParts(call).length));
  assert.equal(f.prompts[1].pos.inputs.text,draft.positive);
});

test('动态在选择绘图之后用作者头像和公开正文细化提示词，同时隔离私聊',async t=>{
  const f=await fixture(t);f.draw();
  f.store.addMessage(f.character.id,'user','PRIVATE-DRAWING-CHAT');
  const post=await f.post();
  assert.ok(post.media?.id);
  assertDrawingReference(f.calls,f.prompts[0],postText);
  assert.ok(!JSON.stringify(f.calls).includes('PRIVATE-DRAWING-CHAT'));
});

test('三种创建方式主动生成人物肖像时先整合原始要求、当前草稿和追加描述，再使用模型的正负提示词绘图',async t=>{
  const f=await fixture(t);
  f.store.addMessage('potter','user','PRIVATE-EXISTING-CONVERSATION');
  for(const mode of ['manual','guided','idea']){
    const brief={mode,idea:mode==='idea'?'在海岛上的旅店见面':'',choices:mode==='guided'?{world:'沿海小镇'}:{},
      extra:mode==='guided'?'民宿的老木门':'',speechExamples:mode==='guided'?['窗打开了。']:[]};
    const character={name:'阿晴',persona:'绿色长发的精灵，经营海边旅馆。',tagline:'海边的家',greeting:'来啦。',speechExamples:['等潮落了再走。'],
      avatar:mode==='idea'?avatar:''};
    const extra='清晨逆光，画出小巧的蓝耳钉。';
    const res=await f.request('/api/character-avatar','POST',{character,brief,extra});
    const result=await res.json();assert.equal(res.status,200,result.error);assert.equal(result.avatar,avatar);
    const request=f.calls.at(-1),parts=request.messages.at(-1).content;
    const payload=JSON.parse(Array.isArray(parts)?parts[0].text:parts);
    assert.equal(payload.creationBrief.mode,mode);
    assert.equal(payload.creationBrief.idea,brief.idea);
    if(mode==='guided')assert.equal(payload.creationBrief.choices.world,'沿海小镇');
    assert.deepEqual(payload.creationBrief.speechExamples,brief.speechExamples);
    assert.equal(payload.character.persona,character.persona);
    assert.deepEqual(payload.character.speechExamples,character.speechExamples);
    assert.equal(payload.portraitRequest,extra);
    assert.deepEqual(imageParts(request).map(p=>p.image_url.url),character.avatar?[avatar]:[]);
    assert.ok(!JSON.stringify(payload).includes('PRIVATE-EXISTING-CONVERSATION'));
    assert.equal(request.response_format.type,'json_object');
    assert.equal(f.prompts.at(-1).pos.inputs.text,refined.positive);
    assert.equal(f.prompts.at(-1).neg.inputs.text,refined.negative);
  }
  assert.equal(f.calls.length,3);assert.equal(f.prompts.length,3);
  assert.equal(f.store.characters().length,1);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM media_assets').get().n,0);
});

test('无描述、工作流未启用或完整资料超出上下文时均不发送绘图任务',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/character-avatar','POST',{character:{}})).status,400);
  await f.request('/api/media/settings','PUT',{drawing:false});
  const disabled=await f.request('/api/character-avatar','POST',{character:{persona:'白色的猫'}});
  assert.match((await disabled.json()).error,/启用 ComfyUI/);assert.equal(f.calls.length,0);
  await f.request('/api/media/settings','PUT',{drawing:true});
  const s=f.store.settings();s.api.contextTokens=4096;f.store.saveSettings(s);
  const tooLong=await f.request('/api/character-avatar','POST',{character:{persona:'钟'.repeat(4000)}});
  assert.match((await tooLong.json()).error,/上下文/);
  assert.equal(f.calls.length,0);assert.equal(f.prompts.length,0);
});
