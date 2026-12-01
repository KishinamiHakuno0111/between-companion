export function structuredError() {
  return Object.assign(new Error('模型未按主动联系所需的格式返回内容，系统会稍后重试。无需修改文件。'),{code:'MODEL_JSON_FORMAT'});
}

export function parseObject(raw,validate=()=>true,{strict=false}={}) {
  let value;
  const input=String(raw).trim();
  try {value=JSON.parse(strict?input:input.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
  catch {throw structuredError();}
  if(!value||typeof value!=='object'||Array.isArray(value)||!validate(value))throw structuredError();
  return value;
}

// A format error gets one bounded repair attempt; authentication/network errors are not retried here.
export async function completeObject(p,messages,{maxTokens,validate,signal,purpose,strict=false}={}) {
  for(let attempt=0;attempt<2;attempt++) {
    if(signal?.aborted)throw signal.reason||new Error('已停止');
    const input=attempt?messages.map((m,i)=>i===0?{...m,content:m.content+'\n上次输出格式无效。本次必须按照本轮要求的字段结构，只返回一个完整 JSON 对象。不输出对象以外的说明、角色台词、括号动作或 Markdown。'}:m):messages;
    try{return parseObject(await p.complete(input,{maxTokens,json:true,purpose}),validate,{strict});}
    catch(error){if(error.code!=='MODEL_JSON_FORMAT'||attempt===1||signal?.aborted)throw error;}
  }
}
