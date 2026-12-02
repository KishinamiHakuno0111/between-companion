import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server.js';
import {createStore} from '../core.js';
import {createMedia,webImage} from '../media.js';
import {createGroups} from '../groups.js';
import {backupService} from '../backup.js';
import {trackingStore} from '../tracking.js';
import {fillWorkflow,validateWorkflow,workflowFields,workflowGraph} from '../public/comfy-workflow.js';
import {generateWorkflow} from '../comfy.js';
import {createServer} from 'node:http';

const gif=Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==','base64');

const graph={
  'theme:1':{class_type:'CLIPTextEncode',inputs:{text:'pencil sketch, {{positive}}'}},
  'theme:2':{class_type:'CLIPTextEncode',inputs:{text:'original negative'}},
  'sampler':{class_type:'CustomSampler',inputs:{positive:['theme:1',0],negative:['theme:2',0],seed:123}},
  'picture':{class_type:'PreviewImage',inputs:{images:['sampler',0]}}
};
const workflow={name:'任意工作流.json',graph,positive:{node:'theme:1',input:'text'},negative:{node:'theme:2',input:'text'},output:'picture'};

test('群聊按成员 ID 点名，实际承诺者附图；找图、绘图失败和关闭发图均可正常结束一轮',async t=>{
  const store=createStore(),settings=store.settings();
  Object.assign(settings.api,{apiKey:'test',model:'local'});store.saveSettings(settings);
  for(const id of ['a','b','outside'])store.saveCharacter({id,name:'同名',persona:'朋友'});
  let action='draw',failDraw=false,draws=0,plans=0,repair=false;
  const media=createMedia(store,{draw:async()=>{draws++;if(failDraw)throw Error('offline');return {bytes:gif};},search:async()=>null});
  media.configure({drawing:true,web:true,workflow,frequency:'occasionally'});
  const groups=createGroups({store,media,makeProvider:(_api,_signal,purpose,speaker)=>({complete:async m=>{
    const ctx=JSON.parse(m[1].content);
    if(purpose==='mediaPlan'){
      plans++;assert.equal(speaker,'b');
      return JSON.stringify({media:{action,intent:'requested',fit:3,positive:'portrait',query:'portrait'},caption:'我的照片。'});
    }
    assert.deepEqual(ctx.本轮点名,[2]);
    if(repair){repair=false;return '{"replies":[{"member":1,"content":"好啊"}]}';}
    return JSON.stringify({replies:[{member:2,content:'不过一张，就一张哦。'},{member:1,content:'你俩聊吧。',sendImage:false}]});
  }})});
  t.after(()=>{groups.stop();store.db.close();});
  const {id}=groups.save({name:'茶室',members:['a','b'],ambient:false});
  assert.throws(()=>groups.send(id,{clientId:'bad',content:'照片呢',mentions:['outside']}));
  async function send(key){
    groups.send(id,{content:'给我看照片',clientId:key,mentions:['b']});
    await groups.run(id);
    const history=groups.history(id);assert.equal(history.status,'idle');
    const [user,reply,other]=history.messages.slice(-3);
    assert.match(user.content,/@同名/);assert.equal(reply.speaker,'b');assert.equal(other.media,undefined);
    return reply;
  }
  repair=true;
  const reply=await send('1');
  assert.deepEqual(Buffer.from(media.file(reply.media.id).bytes),gif);
  assert.equal(groups.history(id).messages[1].media.id,reply.media.id);
  failDraw=true;assert.match((await send('2')).content,/没画出来/);
  action='search';assert.match((await send('3')).content,/没找到/);
  media.configure({individual:true,overrides:{b:'never'}});
  const closed=await send('4');assert.equal(closed.media,undefined);assert.match(closed.content,/没能/);
  assert.equal(draws,2);assert.equal(plans,3);
});

test('发图档位、角色覆盖、明确索图与接话中的自发分享',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  const a={id:'a',name:'阿钟',persona:'修钟人'},b={...a,id:'b'};
  store.saveCharacter(a);store.saveCharacter(b);
  const media=createMedia(store,{draw:async()=>({bytes:gif})});
  media.configure({workflow,drawing:true,frequency:'occasionally',individual:true,overrides:{a:'frequently',b:'never'}});
  const signal=new AbortController().signal;
  const history=[{role:'assistant',content:'早上的阳光',metadata:{media:{label:'日出'}}},{role:'user',content:'手里的是什么呀'}];
  let intent='share',calls=0;
  const provider={complete:async()=>{calls++;return JSON.stringify({media:{action:'draw',intent,fit:1,positive:'a wooden clock'},caption:'刚修好的钟。'});}};
  const send=character=>media.chat(provider,character,history,signal,()=>{});
  assert.ok((await send(a)).asset);assert.equal(await send(b),null);assert.equal(calls,1);
  media.configure({individual:false});assert.equal(await send(a),null);
  intent='requested';assert.ok((await send(a)).asset);
  media.configure({frequency:'never'});assert.equal(await send(a),null);
  media.configure({individual:true,overrides:{a:null}});assert.deepEqual(media.choices('',a.id).actions,['none']);
});

test('搜图可放弃不合适的候选，只下载模型选定的图片，失败时文字仍可发送',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  let pick=0,downloads=0;
  const provider={complete:async()=>JSON.stringify({index:pick})};
  t.mock.method(globalThis,'fetch',async value=>{
    if(String(value).includes('w/api.php'))return Response.json({query:{pages:{1:{index:1,title:'File:Train.jpg',pageid:1,imageinfo:[{mime:'image/jpeg',size:200,url:'https://upload.wikimedia.org/a.jpg'}]},2:{index:2,title:'File:Lotus.gif',pageid:2,imageinfo:[{mime:'image/gif',size:50,url:'https://upload.wikimedia.org/b.gif'}]}}}});
    assert.equal(String(value),'https://upload.wikimedia.org/b.gif');downloads++;return new Response(gif);
  });
  const signal=new AbortController().signal,plan={action:'search',query:'lotus flower'};
  assert.equal(await webImage(plan,signal,{provider,request:'想看荷花'}),null);assert.equal(downloads,0);
  pick=2;assert.match((await webImage(plan,signal,{provider,request:'想看荷花'})).source,/curid=2/);assert.equal(downloads,1);
  const media=createMedia(store,{search:async()=>{throw new Error('网络暂不可用');}});media.configure({web:true});
  assert.equal(await media.resolve(plan,media.choices(),signal),null);
});

test('导入 API 工作流，按实际节点填写提示词并保留画风和用户参数',()=>{
  assert.deepEqual(workflowGraph({prompt:graph}),graph);
  assert.throws(()=>workflowGraph({nodes:[],links:[]}),/导出/);
  const guess=workflowFields(graph);assert.equal(guess.positive.node,'theme:1');assert.equal(guess.negative.node,'theme:2');assert.equal(guess.output,'picture');
  const filled=fillWorkflow(validateWorkflow(workflow),'sunset','blur');
  assert.equal(filled['theme:1'].inputs.text,'pencil sketch, sunset');
  assert.equal(filled['theme:2'].inputs.text,'blur');assert.deepEqual(filled.sampler,graph.sampler);
  assert.equal(graph['theme:1'].inputs.text,'pencil sketch, {{positive}}');
  assert.throws(()=>validateWorkflow({...workflow,negative:workflow.positive}),/不同/);
  assert.equal(fillWorkflow(validateWorkflow({...workflow,negative:null}),'test','blur')['theme:2'].inputs.text,'original negative');
});

test('旧配置必须显式导入，工作流可以重新打开、替换和移除',t=>{
  const store=createStore();t.after(()=>store.db.close());
  const settings=store.settings();settings.media={drawing:true};store.saveSettings(settings);
  const media=createMedia(store);assert.equal(media.config().drawing,false);
  assert.ok(!media.choices().actions.includes('draw'));assert.throws(()=>media.configure({drawing:true}),/导入/);
  media.configure({drawing:true,workflow});
  const reopened=createMedia(store);assert.deepEqual(reopened.workflow(),workflow);
  assert.throws(()=>media.configure({workflow:{...workflow,output:'missing'}}),/输出/);
  assert.deepEqual(media.workflow(),workflow);
  media.configure({workflow:{...workflow,name:'第二份.json',negative:null}});
  assert.equal(reopened.config().workflowName,'第二份.json');
  media.configure({workflow:null,drawing:false});assert.equal(reopened.workflow(),null);
});

test('AI 扩写独立查找已有角色头像，保存时带上例句，启用绘图后仍由玩家决定是否生成',async t=>{
  const store=createStore(),s=store.settings();
  Object.assign(s.api,{provider:'openai',apiKey:'fixture',model:'fixture'});store.saveSettings(s);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMGgAAAEUAMFfg0CEAAAAAElFTkSuQmCC','base64');
  const speechExamples=['我：又熬夜修钟？\nTA：听，它快赶上早班车了。','我：能修好吗？\nTA：把灯往左挪一点。','我：完工了？\nTA：嘘，听它走两圈。'];
  const text=['【姓名】阿钟','【一句话介绍】修钟人','【人物设定】开一间修钟铺。','【开场白】进来坐。',
    '【说话示例】',speechExamples.join('\n\n'),'【角色类型】已有','【所属作品】桥头钟楼'].join('\n');
  const calls=[],lookups=[],identities=[];
  const app=createApp({store,makeProvider:()=>({complete:async messages=>{
    if(!messages[0].content.includes('为头像检索'))return text;
    identities.push(JSON.parse(messages[1].content));return '{"aliases":["阿钟"]}';
  }}),
    fetchAvatar:async input=>{
      const url=new URL(input);lookups.push(url.href);
      if(url.pathname==='/v0/search/characters')return Response.json({data:[{id:81,name:'阿钟',images:{medium:'https://lain.bgm.tv/clock.png'}}]});
      if(url.pathname==='/v0/characters/81/subjects')return Response.json([{name_cn:'桥头钟楼'}]);
      if(url.href==='https://lain.bgm.tv/clock.png')return new Response(png);
      return new Response(null,{status:404});
    },mediaOptions:{
    draw:async(base,positive,negative,signal,recipe)=>{calls.push({base,positive,recipe});return {bytes:png};}
  }});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.close();store.db.close();});
  const call=async(path,body,method='POST')=>{
    const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/'+path,{method,headers:{'Content-Type':'application/json','X-Companion':'1'},body:JSON.stringify(body)});
    const result=await response.json();assert.ok(response.ok,result.error);return result;
  };
  await call('media/settings',{workflow,drawing:true},'PUT');
  const brief={mode:'idea',idea:'桥头钟楼的阿钟',useWeb:false};
  const off=await call('character-draft',{...brief,autoAvatar:false});
  assert.equal(off.character.avatar,'');assert.equal(calls.length,0);assert.equal(lookups.length,0);
  const retried=await call('character-avatar/search',{name:off.character.name,work:off.character.origin,hint:off.portraitHint});
  assert.equal(retried.avatar,'data:image/png;base64,'+png.toString('base64'));
  assert.deepEqual(Object.keys(retried).sort(),['avatar','avatarSource','notice']);
  assert.deepEqual(Object.keys(identities[0]).sort(),['aliases','name','servantClass','work']);
  assert.equal(identities.length,1);assert.equal(store.characters().length,0);
  const draft=await call('character-draft',brief);
  assert.equal(calls.length,0);
  assert.equal(draft.character.origin,'桥头钟楼');
  assert.equal(draft.character.avatar,'data:image/png;base64,'+png.toString('base64'));
  assert.equal(store.characters().length,0);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM media_assets').get().n,0);
  const saved=await call('characters',draft.character);
  assert.equal(store.character(saved.id).avatar,draft.character.avatar);
  assert.equal(store.character(saved.id).origin,'桥头钟楼');
  assert.deepEqual(store.character(saved.id).speechExamples,speechExamples);
});

test('按导入的输出节点读取 ComfyUI 历史结果，支持预览临时图片',async t=>{
  let queued,view;
  const service=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/prompt'){let raw='';for await(const chunk of req)raw+=chunk;queued=JSON.parse(raw).prompt;res.end('{"prompt_id":"job"}');}
    else if(url.pathname==='/history/job')res.end(JSON.stringify({job:{outputs:{picture:{images:[{filename:'picture.gif',type:'temp',subfolder:'batch'}]}}}}));
    else {view=url.searchParams;res.end(gif);}
  });
  service.listen(0,'127.0.0.1');await once(service,'listening');t.after(()=>service.close());
  const image=await generateWorkflow('http://127.0.0.1:'+service.address().port,'a cat','blur',new AbortController().signal,workflow);
  assert.deepEqual(queued,fillWorkflow(workflow,'a cat','blur'));assert.equal(view.get('type'),'temp');assert.equal(view.get('filename'),'picture.gif');assert.deepEqual(image.bytes,gif);
});

test('图片按内容去重，移出收藏后历史仍可查看，关闭联网禁止执行在途选择',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  let fetched=0;
  const media=createMedia(store,{search:async()=>{fetched++;return {bytes:gif,kind:'sticker'};}});
  const saved=media.put({bytes:gif,kind:'sticker',label:'开心'},true);
  assert.equal(media.put({bytes:gif,label:'另一名称'},true).id,saved.id);
  assert.equal(media.list().length,1);
  media.configure({web:true});
  const options=media.choices('开心');
  media.configure({web:false});media.favorite(saved.id,false);
  const signal=new AbortController().signal;
  assert.equal(await media.resolve({action:'emoji',emoji:'😂'},options,signal),null);
  assert.equal(await media.resolve({action:'library',index:1},options,signal),null);
  assert.equal(fetched,0);assert.deepEqual(Buffer.from(media.file(saved.id).bytes),gif);
});

test('玩家和每个角色独立收藏，联网找到的表情归发起角色，移除保留历史文件',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  for(const id of ['alice','bob'])store.saveCharacter({id,name:id,persona:'路人'});
  const media=createMedia(store,{search:async()=>({bytes:gif,kind:'sticker'})});
  media.configure({web:true});
  const choose=id=>media.choices('开心',id),signal=new AbortController().signal;
  assert.ok(!choose('alice').actions.includes('emoji'));
  const asset=await media.resolve({action:'search',query:'happy cat meme',label:'开心猫咪'},choose('alice'),signal);
  assert.deepEqual(media.list('alice').map(a=>a.id),[asset.id]);assert.deepEqual(media.list('bob'),[]);assert.deepEqual(media.list(),[]);
  assert.ok(!choose('bob').actions.includes('library'));assert.throws(()=>media.saved(asset.id));
  const picked=choose('alice');media.favorite(asset.id,true);media.favorite(asset.id,true,'bob');
  media.favorite(asset.id,false,'alice');assert.equal(await media.resolve({action:'library',index:1},picked,signal),null);
  assert.equal(media.saved(asset.id).id,asset.id);assert.equal(media.list('bob')[0].id,asset.id);
  store.db.prepare('DELETE FROM characters WHERE id=?').run('bob');assert.deepEqual(media.list('bob'),[]);
  assert.deepEqual(Buffer.from(media.file(asset.id).bytes),gif);
});

test('聊天里承诺给图后，实际附上可读取的图片；失败和主动拒绝按真实结果回复',async t=>{
  const store=createStore();
  const settings=store.settings();
  Object.assign(settings.api,{apiKey:'fixture',model:'fixture',naturalChat:false,autoMemory:false,trackProgress:false,relationshipUpdates:false});
  store.saveSettings(settings);
  let draft='',decision='search',found=true,searches=0,draws=0,reviews=0;
  const app=createApp({store,mediaOptions:{
    search:async()=>{searches++;return found?{bytes:gif,kind:'image'}:null;},
    draw:async()=>{draws++;throw Error('offline fixture');}
  },makeProvider:()=>({
    async complete(input){
      const review=JSON.parse(input[1].content).unsentReply;
      if(!review)return '{"media":{"action":"none"}}';
      assert.equal(review,draft);reviews++;
      return JSON.stringify({media:{action:decision,intent:'requested',positive:'a coat',query:'coat',label:'衣装参照'},caption:'这张就是刚才说的款式。[图片：角色配图]'});
    },
    async stream(_messages,delta){
      for(const chunk of draft)delta(chunk);
      return {content:draft,finishReason:'stop',metadata:{}};
    }
  })});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.close();store.db.close();});
  const base='http://127.0.0.1:'+app.server.address().port;
  const cfg=await fetch(base+'/api/media/settings',{method:'PUT',headers:{'X-Companion':'1'},body:JSON.stringify({web:true,drawing:true,workflow})});assert.ok(cfg.ok);
  async function turn(id,user,reply){
    draft=reply;store.saveCharacter({id,name:'阿钟',persona:'修钟师'});
    const r=await fetch(base+'/api/characters/'+id+'/chat',{method:'POST',headers:{'X-Companion':'1'},body:JSON.stringify({content:user})});
    assert.ok(r.ok);const events=(await r.text()).trim().split('\n').map(JSON.parse);
    assert.equal(events.at(-1).type,'done',JSON.stringify(events));
    const streamed=events.filter(e=>e.type==='delta').map(e=>e.text).join('');
    const message=store.messages(id).findLast(m=>m.role==='assistant');
    assert.equal(message.content,streamed);assert.doesNotMatch(JSON.stringify(message),/\[图片：|<send_image>/);
    return message;
  }
  const success=await turn('first','先核对一下款式，然后给我看看','调整好了，给你看。[图片：角色配图]');
  assert.equal(success.content,'这张就是刚才说的款式。');
  const file=await fetch(base+'/api/media/'+success.metadata.media.id+'/file');assert.ok(file.ok);assert.deepEqual(Buffer.from(await file.arrayBuffer()),gif);
  found=false;
  const missing=await turn('second','再看看之前那张照片','调整好了，给你看。');
  assert.match(missing.content,/没找到/);assert.equal(missing.metadata.media,undefined);
  decision='draw';
  const failed=await turn('third','相片怎么样了？','<send_image>给你看。');
  assert.match(failed.content,/没画出来/);assert.equal(failed.metadata.media,undefined);
  const refusal='这张照片我今天不想发，先聊点别的吧。';
  assert.equal((await turn('fourth','照片呢？',refusal)).content,refusal);
  assert.deepEqual([searches,draws,reviews],[2,1,3]);
});

test('角色翻相册给玩家看时，绘制角色拍下的第三人并遵守发图开关',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  const character={id:'shonagon',name:'清少纳言',origin:'Fate/Grand Order',persona:'喜欢随手记录有趣的事。',avatar:'data:image/png;base64,unused'};
  store.saveCharacter(character);
  let drawings=0,calls=0;
  const media=createMedia(store,{draw:async(_base,positive)=>{
    drawings++;assert.match(positive,/EMIYA carrying a tray/);return {bytes:gif};
  }});
  media.configure({drawing:true,workflow,frequency:'occasionally'});
  const history=[{role:'user',content:'真有意思，你有拍照吗？'},{role:'assistant',content:'亲御你也想看？来来来，我这还有别的存货。'},{role:'user',content:'给我看看你的照片'}];
  const provider={async complete(messages){
    calls++;
    assert.equal(typeof messages[1].content,'string','摄影者未入镜时不会拿她的头像作画');
    const context=JSON.parse(messages[1].content);
    assert.equal(context.recent.at(-1).text,'给我看看你的照片');
    if(!context.unsentReply)return '{"media":{"action":"none"}}';
    assert.match(context.unsentReply,/食堂的卫宫/);
    if(calls===2)return '{"media":{"action":"none"}}';
    return JSON.stringify({media:{action:'draw',intent:'requested',fit:1,senderInFrame:false,positive:'EMIYA carrying a tray in the cafeteria',label:'食堂抓拍'},caption:'食堂那一张！你看他端着盘子回头的表情。'});
  }};
  const signal=new AbortController().signal;
  const take=draft=>media.chat(provider,character,history,signal,()=>{},store.settings().api,draft);
  assert.equal(await take(),null);
  const draft='好嘞，让我翻翻。你看这张，食堂的卫宫端着盘子回头那一下，正好被我抓住。还有这张，模拟装置里的晚霞。';
  const picture=await take(draft);
  assert.ok(picture.asset);assert.deepEqual(Buffer.from(media.file(picture.asset.id).bytes),gif);
  assert.equal(drawings,1);assert.equal(calls,3);
  media.configure({frequency:'never'});assert.equal(await take(draft),null);assert.equal(calls,3);
});

test('玩家发送收藏表情、角色即时出图、收藏后发动态，定时动态也可现场配图',async t=>{
  const store=createStore();store.saveCharacter({id:'a',name:'秋',persona:'书店老板'});
  const settings=store.settings();Object.assign(settings.api,{apiKey:'fixture',model:'fixture',naturalChat:false,autoMemory:false,trackProgress:false,relationshipUpdates:false});store.saveSettings(settings);
  const plan={action:'draw',positive:'anime bookshop selfie',negative:'blurry',label:'书店自拍'};
  const image=Buffer.concat([gif,Buffer.from([0])]);
  let draws=0,time=new Date(2026,11,1,10).getTime();
  const app=createApp({store,mediaOptions:{draw:async(_base,pos,neg,_signal,recipe)=>{assert.deepEqual(recipe,workflow);assert.equal(pos,plan.positive);assert.equal(neg,plan.negative);draws++;return {bytes:image};}},
    socialOptions:{now:()=>time,random:()=>0},
    makeProvider:()=>({complete:async messages=>JSON.stringify(messages[0].content.includes('【角色公开评论】')?
      {like:true,content:''}:{media:plan,caption:'在书架旁。',content:'今天开店啦。'})})});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.close();store.db.close();});
  const base='http://127.0.0.1:'+app.server.address().port;
  async function request(path,method='GET',body){
    const res=await fetch(base+path,{method,headers:{'X-Companion':'1'},body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    assert.ok(res.ok,'HTTP '+res.status+' '+path);return res;
  }
  const sticker=await (await request('/api/media/library?label=hello&kind=sticker','POST',gif)).json();
  await request('/api/media/settings','PUT',{drawing:true,workflow});
  const events=(await (await request('/api/characters/a/chat','POST',{content:'给我发张自拍',mediaId:sticker.id})).text()).trim().split('\n').map(JSON.parse);
  assert.equal(events.find(e=>e.type==='user').message.metadata.media.id,sticker.id);
  const reply=events.find(e=>e.type==='reply').message,asset=reply.metadata.media;
  assert.equal(asset.saved,0);assert.equal(reply.content,'在书架旁。');assert.equal(draws,1);
  assert.deepEqual(Buffer.from(await (await request('/api/media/'+asset.id+'/file')).arrayBuffer()),image);
  await request('/api/media/'+asset.id+'/favorite','PUT',{saved:true});
  await request('/api/social/posts','POST',{content:'',mediaId:asset.id});
  assert.equal(app.social.feed().posts[0].media.id,asset.id);
  time+=app.social.nextDelay();await app.social.tick();
  assert.deepEqual(app.social.feed().posts[0].likes,['a']);
  time+=app.social.nextDelay();await app.social.tick();assert.equal(draws,2);
  assert.equal(app.social.feed({characterId:'a'}).posts[0].media.id,asset.id);
  const backups=backupService(store,trackingStore(store));
  const archive=backups.exportData({history:true,attachments:true});
  const restored=backups.importData(archive).created[0];
  assert.deepEqual(store.messages(restored).map(m=>m.metadata.media?.id),[sticker.id,asset.id]);
});
