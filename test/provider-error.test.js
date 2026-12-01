import test from 'node:test';
import assert from 'node:assert/strict';
import {provider} from '../provider.js';

const settings={provider:'deepseek',baseUrl:'https://model.invalid',apiKey:'local-secret-token',model:'deepseek-flash'};
const input=[{role:'user',content:'你好'}];

test('纯文本聊天的 400 保留拒绝原因和字段，隐藏密钥并限制显示长度',async t=>{
  const reason='Invalid parameter for model. Bearer upstream-secret; token='+settings.apiKey+' '+'.'.repeat(500);
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:reason,param:'reasoning_effort',input:'原始请求正文'}},{status:400}));
  await assert.rejects(provider(settings).stream(input,()=>{}),error=>{
    assert.match(error.message,/400.*reasoning_effort.*Invalid parameter/);
    assert.doesNotMatch(error.message,/upstream-secret|local-secret-token|原始请求正文|拆分大文档/);
    return error.message.length<350;
  });
});

test('兼容接口只呈现验证信息，未提供原因或返回 HTML 时使用通用提示',async t=>{
  let response;
  t.mock.method(globalThis,'fetch',async()=>response);
  const model=provider(settings);
  response=Response.json({detail:[{msg:'Unsupported input role',input:'一段私聊正文'}]},{status:422});
  await assert.rejects(model.complete(input),error=>error.message.includes('Unsupported input role')&&!error.message.includes('私聊'));
  for(const body of ['<html>反向代理故障</html>','{"request":{"messages":[]}}','x'.repeat(17000)]){
    response=new Response(body,{status:400});
    await assert.rejects(model.complete(input),/400.*未说明/);
  }
});
