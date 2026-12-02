import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {generateCharacterDraft,draftBrief} from '../character-draft.js';
import {createStore,prepareContext} from '../core.js';
import {createApp} from '../server.js';
import {provider} from '../provider.js';

const persona='岑木在桥头开木工铺，跟常客谈价时总多报两天交期，好等河边的木料晾透。门口那架凳子一直缺着一根横撑，他舍不得换掉垫在下面的旧刨子。遇上着急拿货的人，他会让对方摸一摸板材潮湿的背面，再算一遍下场雨之前能做完什么。新客进门时他习惯先递条干毛巾，很少追问来意。熟悉之后，他愿意翻出没上漆的小玩具，让客人挑一件带走。和人意见不合时，他会先用废料做个样子，再说自己的理由。\n\n'+
  '铺子快交不起房租，有人开价买他的旧样板，他答应得爽快，天黑时却又把每张图仔细描了一份。有件事他总办不好：怕别人欠人情，又常把修理费算得太便宜。要是客人提起这茬，他会把账本合上，指着门框说先看看那里是不是漏风。等到关门，才对愿意留下来帮他清点库存的人解释缘由。\n\n'+
  '每天收工之前他会把细木屑筛出来，装进纸袋留给对街做熏香的邻居。河上船多，他听桨声就知道哪家回来得晚，却从来不问船上载了谁。碰见陌生人打听邻居的私事，他会停下刨子，直截了当地请人自己去问。';
const samples=['我：要多久？\nTA：等雨停。木头潮。','我：这张凳子能修吗？\nTA：搁这儿。我找块榆木。','我：该收工了。\nTA：刨子递我。差这最后一下。'];
const draftText=(examples=samples)=>['【姓名】岑木','【一句话介绍】在桥头开木工铺','【外貌特征】短黑发，鬓角灰白，右手戴着旧皮护腕。','【人物设定】',persona,'【开场白】坐。','【说话示例】',examples.join('\n\n'),'【角色类型】已有','【所属作品】夜航'].join('\n');
const idea={mode:'idea',idea:'岑木',useWeb:true,autoAvatar:false};

test('DeepSeek 在同一次普通文本请求里联网核实资料并撰写详细人设，无需响应格式能力',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const body=JSON.parse(options.body);requests.push(body);
    return Response.json({choices:[{message:{content:draftText()},finish_reason:'stop'}]});
  });
  const config={provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',apiKey:'fixture'};
  const output=await generateCharacterDraft({config,body:idea,makeProvider:provider});
  assert.equal(output.character.persona,persona);assert.equal(requests.length,1);
  assert.match(output.character.appearance,/皮护腕/);
  assert.deepEqual(requests[0].tools.map(tool=>tool.type),['deepseek_web_search','deepseek_read_url']);
  assert.equal(requests[0].response_format,undefined);assert.equal(requests[0].stream,true);
  assert.match(requests[0].messages[0].content,/800～1500/);
  assert.equal(JSON.parse(requests[0].messages[1].content).brief.idea,idea.idea);
});

test('详略选项控制研究和成稿，详细 FGO 角色按职阶读取游戏栏目并保留长篇正文',async t=>{
  const lore='这是对应灵基的游戏资料，讲述她记录故事及与同伴相处的方式。'.repeat(12);
  const raw=role=>'|职阶='+role+'\n==资料==\n{{个人资料\n|详情=\n'+lore+'\n|详情日文=忽略日文字段\n}}\n==牵绊点数==';
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(new URL(url).hostname,'fgo.wiki');
    return Response.json({query:{pages:[
      {title:'岑木',revisions:[{slots:{main:{content:raw('Rider')}}}]},
      {title:'岑木(Caster)',revisions:[{slots:{main:{content:raw('Caster')}}}]}
    ]}});
  });
  const calls=[];
  const config={provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash'};
  const makeProvider=()=>({
    stream:async messages=>{calls.push(messages);return {content:draftText(),metadata:{}};},
    complete:async messages=>{
      calls.push(messages);
      assert.ok(messages[1].content.includes(lore));assert.doesNotMatch(messages[1].content,/忽略日文字段/);
      return '章节正文。'.repeat(300);
    }
  });
  const run=depth=>generateCharacterDraft({config,body:{...idea,idea:'FGO 岑木（Caster）',depth},makeProvider});
  await assert.rejects(run('unknown'),/详略/);
  await run('brief');assert.equal(calls.length,1);assert.match(calls[0][0].content,/300～500/);
  calls.length=0;
  const detailed=await run('detailed');assert.equal(calls.length,5);assert.match(calls[0][0].content,/4200～5500/);
  assert.ok(detailed.character.persona.length>5500);
  assert.equal(detailed.character.sources[0].title,'Mooncell · 岑木(Caster)（Caster）游戏资料');
});

test('分节草稿保留来源和多行例句，保存后可进入聊天上下文',async t=>{
  const store=createStore(),settings=store.settings();
  settings.api={...settings.api,provider:'deepseek',model:'deepseek-flash',apiKey:'test'};store.saveSettings(settings);
  const makeProvider=()=>({stream:async()=>({content:draftText(),metadata:{consulted:[{url:'https://example.org/cen',title:'角色介绍'}]}})});
  const app=createApp({store,makeProvider});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(()=>{app.close();store.db.close();});
  const post=async(path,body,expected)=>{
    const res=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Companion':'1'},body:JSON.stringify(body)});
    const result=await res.json();assert.equal(res.status,expected,result.error);return result;
  };
  const draft=await post('character-draft',idea,200);
  assert.deepEqual(draft.character.speechExamples,samples);assert.equal(draft.character.avatar,'');assert.equal(draft.notice,'');
  assert.equal(draft.character.sources[0].url,'https://example.org/cen');assert.equal(draft.identity.work,'夜航');
  const saved=await post('characters',draft.character,201);assert.deepEqual(store.character(saved.id).speechExamples,samples);
  const chat=await prepareContext(store,store.character(saved.id),settings,async()=>'');assert.ok(chat.messages[0].content.includes(samples.join('\n\n')));
});

test('引导会保留手写原句并合并模型例句，兼容旧版单句及总字数上限',async()=>{
  const hints=['剩下这块，给你。','雨停了没有？'],body={mode:'guided',speechExamples:hints,extra:'旧木头',choices:{style:'惜字如金'}};
  const inputs=[];
  const makeProvider=()=>({complete:async(messages,{json})=>{
    assert.equal(json,undefined);inputs.push(JSON.parse(messages[1].content).brief);
    return draftText([samples[0],hints[0],samples[1]]);
  }});
  const run=body=>generateCharacterDraft({config:{},body,makeProvider});
  const draft=await run(body);
  assert.deepEqual(inputs[0].speechExamples,hints);assert.equal(inputs[0].extra,'旧木头');assert.equal(inputs[0].choices.style,'惜字如金');
  assert.deepEqual(draft.character.speechExamples,[...hints,samples[0],samples[1]]);
  assert.deepEqual(draftBrief({mode:'guided',speechHint:hints[0]}).speechExamples,[hints[0]]);
  const full='字'.repeat(4000);assert.deepEqual((await run({...body,speechExamples:[full]})).character.speechExamples,[full]);
  await assert.rejects(run({...body,speechExamples:['长'.repeat(4001)]}),/4000/);
});

test('缺段只补写一次，保留原有人设，并接受 Markdown 或直接使用连续文字',async()=>{
  const body={...idea,useWeb:false};
  for(const first of ['## 3. **人物小传**\n'+persona,persona]){
    let calls=0;
    const makeProvider=()=>({complete:async messages=>{
      if(++calls===1)return first;
      assert.doesNotMatch(messages.at(-1).content,/【人物设定】/);
      return '**角色名：**岑木\n对话示例：\n'+samples.join('\n')+'\n人物设定：原设定被错误覆盖。';
    }});
    const {character}=await generateCharacterDraft({config:{},body,makeProvider});
    assert.equal(calls,2);assert.equal(character.name,'岑木');assert.equal(character.persona,persona);
    assert.deepEqual(character.speechExamples,samples);assert.equal(character.greeting,'');
  }
  let calls=0;
  const makeProvider=()=>({complete:async()=>{if(++calls===1)return '姓名：岑木\n人物设定：喂鸽子的老木匠。';throw new Error('稍后重试');}});
  const {character}=await generateCharacterDraft({config:{},body,makeProvider});
  assert.equal(calls,2);assert.equal(character.persona,'喂鸽子的老木匠。');assert.deepEqual(character.speechExamples,[]);
});

test('头像检索保留公开别称和出处，不会发送玩家私设；原创和关闭头像时跳过',async()=>{
  const text=draftText().replace('岑木','小鲸鱼').replace('夜航','DeepSeek')+'\n【检索别名】DeepSeek 大肥鱼、深度求索鲸鱼';
  const body={mode:'idea',idea:'帮我做个 DeepSeek大肥鱼，住址设成我的秘密基地',useWeb:false,autoAvatar:true},lookups=[];
  const run=(content,input)=>generateCharacterDraft({config:{},body:input,makeProvider:()=>({complete:async()=>content}),findPortrait:async terms=>{lookups.push(terms);return null;}});
  const draft=await run(text,body);
  assert.deepEqual(lookups,[{name:'小鲸鱼',work:'DeepSeek',aliases:['DeepSeek 大肥鱼','深度求索鲸鱼'],query:'DeepSeek 大肥鱼',sources:[]}]);
  assert.equal(draft.character.avatar,'');assert.match(draft.notice,/没找到/);
  await run(text.replace('【角色类型】已有','【角色类型】原创'),body);
  await run(text,{...body,autoAvatar:false});assert.equal(lookups.length,1);
});

test('同一网页既是人物资料也是肖像出处时，草稿保留一个可查阅的资料链接',async()=>{
  const source={url:'https://example.org/role',title:'夜航 · 岑木'};
  const makeProvider=()=>({stream:async()=>({content:draftText(),metadata:{citations:[source],consulted:[source]}})});
  const draft=await generateCharacterDraft({config:{provider:'deepseek',model:'deepseek-flash'},body:{...idea,autoAvatar:true},
    makeProvider,findPortrait:async()=>({data:'fixture-image',source})});
  assert.deepEqual(draft.character.sources,[source]);
  assert.deepEqual(draft.avatarSource,source);
});

test('用户指名的品牌与简称作为完整检索词，带括号的模型姓名不会让检索退化为通称',async()=>{
  const queries=[];
  const run=(name,idea,work='')=>generateCharacterDraft({config:{},body:{mode:'idea',idea,autoAvatar:true},
    makeProvider:()=>({complete:async()=>draftText().replace('岑木',name).replace('夜航',work)+'\n【检索别名】大肥鱼'}),
    findPortrait:async subject=>{queries.push(subject.query);return null;}});
  const canonical='大肥鱼（DeepSeek娘 / 鲸鱼娘）';
  await run(canonical,'DeepSeek大肥鱼','深度求索网络衍生形象');
  await run(canonical,'深度求索大肥鱼','深度求索网络衍生形象');
  await run('大肥鱼','DeepSeek 大肥鱼');
  await run(canonical,'帮我创建 DeepSeek大肥鱼，设定她住在我家楼下。');
  await run('大肥鱼','大肥鱼住在我家');
  assert.deepEqual(queries,['DeepSeek大肥鱼','深度求索大肥鱼','DeepSeek 大肥鱼','DeepSeek 大肥鱼','大肥鱼']);
});

test('草稿和头像查询都使用主名，昵称解释不被截成姓名，玩家指定的正式变体完整保留',async()=>{
  const subjects=[];
  const run=(label,idea,aliases)=>generateCharacterDraft({config:{},body:{mode:'idea',idea,autoAvatar:true},
    makeProvider:()=>({complete:async()=>draftText().replace('岑木',label)+'\n【检索别名】'+aliases}),
    findPortrait:async subject=>{subjects.push(subject);return null;}});
  const label='大肥鱼（也可叫“鲸鱼娘”或“DeepSeek娘”，但别当面喊“大肥鱼”，她会炸毛，转身就不理你了）';
  const whale=await run(label,'DeepSeek大肥鱼','鲸鱼娘、DeepSeek娘');
  assert.equal(whale.character.name,'大肥鱼');
  assert.equal(subjects[0].name,'大肥鱼');assert.equal(subjects[0].query,'DeepSeek大肥鱼');
  assert.deepEqual(subjects[0].aliases,['鲸鱼娘','DeepSeek娘']);
  const short=await run('大肥鱼（DeepSeek娘 / 鲸鱼娘）','DeepSeek大肥鱼','');
  assert.equal(short.character.name,'大肥鱼');assert.deepEqual(subjects[1].aliases,['DeepSeek娘','鲸鱼娘']);
  for(const formal of ['阿尔托莉雅〔Alter〕','阿尔托莉雅（Alter）']){
    const draft=await run(formal,formal,'Alter');
    assert.equal(draft.character.name,formal);assert.equal(subjects.at(-1).name,formal);
  }
});
