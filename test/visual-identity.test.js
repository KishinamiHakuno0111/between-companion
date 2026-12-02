import assert from 'node:assert/strict';
import test from 'node:test';
import {anchorDrawingPrompt,findCharacterTag,researchedTag,visualReference} from '../visual-identity.js';
import {createStore} from '../core.js';
import {createMedia} from '../media.js';
import {chatReply} from '../chat-images.js';

test('只谈到照片且没有承诺发送时，沿用原来的单次发图判定',async()=>{
  let plans=0;
  const text='那天我拍了几张，最喜欢的是河边的落日。';
  const result=await chatReply({history:[{role:'user',content:'你有拍照吗？'}],messages:[],
    chooseImage:async()=>{plans++;return null;},provider:{stream:async(_messages,delta)=>{delta(text);return {content:text};}},onText:()=>{}});
  assert.equal(plans,1);assert.equal(result.content,text);
});

test('同名人物按作品和形态匹配绘图标签，不借用别人的标签',async()=>{
  assert.equal(findCharacterTag('紫式部','真人历史'),'');
  assert.equal(findCharacterTag('紫式部','FGO',{candidate:'raiden_shogun_(genshin_impact)'}),'murasaki_shikibu_(fate)');
  assert.equal(findCharacterTag('紫式部','Fate/Grand Order',{form:'Rider'}),'murasaki_shikibu_(swimsuit_rider)_(fate)');
  assert.equal(findCharacterTag('清少纳言','FGO',{form:'泳装，第三灵基'}),'sei_shounagon_(swimsuit_berserker)_(third_ascension)_(fate)');
  assert.equal(findCharacterTag('山鲁佐德','Fate/Grand Order'),'scheherazade_(fate)');
  assert.match(visualReference('minamoto_no_raikou_(fate)').looks,/parted bangs/);
  assert.equal(findCharacterTag('胡桃','原神'),'hu_tao_(genshin_impact)');
  assert.equal(await researchedTag('无名','原创作品',{aliases:[],candidate:'invented_(fate)'},[],false),'');
  assert.equal(anchorDrawingPrompt('raiden shogun (genshin impact), murasaki shikibu (fate), raincoat','murasaki_shikibu_(fate)'),'murasaki shikibu \\(fate\\), raincoat');
});

test('给第三人拍照使用镜头主体的绘图资料，能给无头像的角色换装',async t=>{
  const store=createStore();t.after(()=>store.db.close());
  const sender={id:'reporter',name:'清少纳言',origin:'FGO',appearance:'拍摄者的外貌',persona:'拍摄者的私聊人设'};
  store.saveCharacter(sender);
  store.saveCharacter({id:'subject',name:'紫式部',origin:'FGO',appearance:'乌黑长发，紫色眼睛',persona:'私人备注'});
  let written,positive;
  const media=createMedia(store,{draw:async(_base,p)=>{positive=p;return {bytes:Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==','base64')};}});
  const graph={p:{class_type:'CLIPTextEncode',inputs:{text:''}},n:{class_type:'CLIPTextEncode',inputs:{text:''}},out:{class_type:'SaveImage',inputs:{}}};
  media.configure({drawing:true,workflow:{name:'test',graph,positive:{node:'p',input:'text'},negative:{node:'n',input:'text'},output:'out'}});
  const provider={complete:async input=>{written=JSON.parse(input[1].content);return JSON.stringify({positive:'long black hair, purple eyes, blue raincoat',negative:'blurry'});}};
  const scene={provider,api:store.settings().api,character:sender,request:'紫式部穿蓝雨衣走过走廊',requestedAllowed:true};
  const choice=media.choices('走廊抓拍',sender.id);
  const photo=await media.deliver({action:'draw',subjectName:'紫式部',senderInFrame:false,intent:'requested',prompt:'in a blue raincoat'},choice,new AbortController().signal,()=>{},scene);
  assert.ok(photo.asset);assert.equal(written.appearance,'乌黑长发，紫色眼睛');
  assert.doesNotMatch(JSON.stringify(written),/拍摄者|私人备注/);assert.match(positive,/^murasaki shikibu.*blue raincoat/);
  const landscape=await media.deliver({action:'draw',intent:'requested',senderInFrame:false,prompt:'sunset at the pier'},choice,new AbortController().signal,()=>{},scene);
  assert.ok(landscape.asset);assert.equal(positive,'sunset at the pier');
});
