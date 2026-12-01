import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarImagePart,isAvatarVisionUnsupported} from '../avatar-vision.js';
import {provider} from '../provider.js';

const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ1sAAAAASUVORK5CYII=';
const settings={provider:'openai',model:'vision-model',apiKey:'test',baseUrl:'https://model.invalid'};
const userInput=part=>[{role:'user',content:[{type:'text',text:'按这个角色的设定和头像画一张窗边自拍。'},part]}];

test('自定义角色头像按同一条用户消息中的真实图片传给 Flash 和兼容接口',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    requests.push(JSON.parse(options.body));
    return Response.json({choices:[{message:{content:'ok'}}]});
  });
  for(const api of [settings,{...settings,provider:'deepseek',model:'deepseek-flash'}]){
    const avatarPart=avatarImagePart(api,avatar);
    await provider(api).complete(userInput(avatarPart));
    assert.deepEqual(requests.at(-1).messages[0].content[1],{type:'image_url',image_url:{url:avatar}});
  }
  assert.equal(requests.length,2);
});

test('旧占位头像、文字模型、无效本地图片及取消请求分别处理',()=>{
  for(const empty of [null,'','lin','https://example.com/avatar.png'])assert.equal(avatarImagePart(settings,empty),null);
  assert.throws(()=>avatarImagePart({...settings,provider:'deepseek',model:'deepseek-v4-pro'},avatar),isAvatarVisionUnsupported);
  assert.throws(()=>avatarImagePart(settings,avatar.replace('image/png','image/jpeg')),e=>!isAvatarVisionUnsupported(e));
  assert.throws(()=>avatarImagePart(settings,avatar,AbortSignal.abort()),{name:'AbortError'});
});

test('仅明确拒绝图像输入的服务错误标记为能力不足；未上报用量时不计编码文本',async t=>{
  let failure,usage;
  t.mock.method(globalThis,'fetch',async()=>failure?Response.json({error:{message:failure.message}},{status:failure.status}):Response.json({choices:[{message:{content:'ok'}}]}));
  const model=provider(settings,undefined,{onUsage:event=>{usage=event;}});
  const part=avatarImagePart(settings,avatar);
  failure={status:400,message:'This model does not support image input.'};
  await assert.rejects(model.complete(userInput(part),{json:true}),isAvatarVisionUnsupported);
  for(const reason of [{status:401,message:'unauthorized'},{status:400,message:'maximum context exceeded'},{status:422,message:'invalid image format'}]){
    failure=reason;
    await assert.rejects(model.complete(userInput(part),{json:true}),e=>!isAvatarVisionUnsupported(e));
  }
  failure=null;
  await model.complete(userInput(part));
  const estimate=usage.usage.prompt_tokens;
  assert.ok(usage.estimated&&estimate>=1024&&estimate<1200);
  await model.complete(userInput({...part,image_url:{url:avatar+'A'.repeat(250000)}}));
  assert.equal(usage.usage.prompt_tokens,estimate);
});
