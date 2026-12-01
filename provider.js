import {hasWebTools, responseSources} from './capabilities.js';
import {structuredError} from './structured.js';
export function completionUrl(baseUrl) {
  const url=new URL(baseUrl);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请填写不含账号、查询参数的 HTTP(S) API 地址。');
  const path=url.pathname.replace(/\/+$/,'');
  url.pathname=path.endsWith('/chat/completions')?path:`${path}/chat/completions`;
  return url.toString();
}

export async function* readSSE(body) {
  const decoder=new TextDecoder();
  let buffer='', data=[];
  const line = value => {
    if(value==='') { const result=data.join('\n'); data=[]; return result; }
    if(value.startsWith('data:')) data.push(value.slice(5).trimStart());
    return null;
  };
  for await (const chunk of body) {
    buffer+=decoder.decode(chunk,{stream:true});
    let index;
    while((index=buffer.indexOf('\n'))!==-1) {
      const event=line(buffer.slice(0,index).replace(/\r$/,'')); buffer=buffer.slice(index+1);
      if(event) yield event;
    }
  }
  buffer+=decoder.decode();
  if(buffer) line(buffer.replace(/\r$/,''));
  const tail=line(''); if(tail) yield tail;
}

function estimatedInputTokens(messages){
  let imageTokens=0;
  const text=JSON.stringify(messages,(_key,value)=>{
    if(value?.type!=='image_url')return value;
    imageTokens+=value._estimatedTokens??1024;
    return {type:'image_url'};
  });
  return Math.ceil(text.length/2)+imageTokens;
}

function rejectsImageInput(detail){
  const patterns=[
    /(?:image(?:_url| inputs?| content| modality|s)?|vision|multimodal)(?:\s+(?:is|are|input|content|type|currently|modality))*\s+(?:not supported|unsupported|not enabled|not allowed|not available)/i,
    /(?:does not|doesn't|cannot|can't)\s+(?:support|accept|process)(?: any)?\s+(?:image|vision|multimodal)/i,
    /(?:unsupported (?:input )?modality|unsupported content (?:part )?type)[^.\n]{0,30}image|image_url[^.\n]{0,40}only supported by/i,
    /only (?:supports?|accepts?) text|content[^.\n]{0,70}(?:must be (?:a )?string|expected (?:a )?string)/i,
    /no endpoints found that support image input|不支持(?:图像|图片|视觉|多模态)|仅支持(?:纯)?文本/i,
  ];
  return patterns.some(pattern=>pattern.test(detail));
}

// Read a bounded diagnostic and omit the request metadata that some gateways attach.
async function validationDetail(response,apiKey){
  const limit=16*1024;
  const reader=response.body?.getReader();
  if(!reader)return '';
  const chunks=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit){await reader.cancel();return '';}
      chunks.push(value);
    }
  }catch(error){
    if(error?.name==='AbortError')throw error;
    return '';
  }finally{reader.releaseLock();}
  let text=Buffer.concat(chunks).toString('utf8').trim();
  if(!text||text.startsWith('<'))return '';
  if(text.startsWith('{')||text.startsWith('[')){
    let body;
    try{body=JSON.parse(text);}catch{return '';}
    const error=body?.error??body;
    const detail=error?.detail??body?.detail;
    const reason=typeof error==='string'?error:error?.message??(Array.isArray(detail)?detail[0]?.msg:detail)??error?.code;
    if(typeof reason!=='string')return '';
    const param=error?.param;
    text=typeof param==='string'&&/^[\w.\[\]-]{1,80}$/.test(param)&&!reason.includes(param)?param+' — '+reason:reason;
  }
  text=text.replaceAll(apiKey,'[已隐藏]')
    .replace(/\b(?:Bearer\s+[\w.+/=_-]+|sk-[\w-]+)\b/gi,'[已隐藏]')
    .replace(/\b(api[_-]?key|access[_-]?token|authorization|signature)\s*[=:]\s*["']?[^\s"',&}]+/gi,'$1=[已隐藏]')
    .replace(/data:[^\s,]+;base64,[A-Za-z0-9+/=]+/gi,'[图片]')
    .split(/(?:[,;]\s*|\n)\s*(?:input_value|input|request body|payload|messages)\s*[:=]/i,1)[0]
    .replace(/[\u0000-\u0020\u007f]+/g,' ').trim();
  return text;
}

export function modelsUrl(baseUrl) {
  const url=new URL(completionUrl(baseUrl));
  url.pathname=url.pathname.replace(/\/chat\/completions$/,'/models');
  return url.toString();
}
export async function listModels(api) {
  if(!api.apiKey)throw new Error('请填写 API Key。');
  const response=await fetch(modelsUrl(api.baseUrl),{redirect:'error',headers:{Authorization:`Bearer ${api.apiKey}`},signal:AbortSignal.timeout(30000)});
  if(!response.ok){await response.body?.cancel();throw new Error(`连接失败（${response.status}）：${response.status===401?'API Key 无效或已过期':response.status===404?'服务商未提供模型列表接口，可手动填写模型 ID':'请检查 API 地址、权限或网络'}。`);}
  const body=await response.json();
  if(!Array.isArray(body.data))throw new Error('服务商未返回有效模型列表，可手动填写模型 ID。');
  const positive=v=>Number.isSafeInteger(v)&&v>0?v:null;
  const models=body.data.filter(m=>typeof m.id==='string'&&m.id.length<=120).map(m=>({id:m.id,name:typeof m.name==='string'?m.name.slice(0,160):m.id,contextTokens:positive(m.context_window)||positive(m.context_length),maxOutputTokens:positive(m.max_output_tokens)}));
  if(!models.length)throw new Error('连接成功，但没有可用模型。');
  return [...new Map(models.map(m=>[m.id,m])).values()];
}

export function provider(api, signal, {onUsage=()=>{}}={}) {
  async function request(messages, {stream=false,maxTokens=api.outputTokens,json=false,formatFallback=false}={}) {
    if(!api.apiKey || !api.model) throw new Error('请先在 API 设置中填写密钥和模型名称。');
    const model=api.models?.find(m=>m.id===api.model);
    if(maxTokens == null && api.provider==='deepseek')maxTokens=model?.maxOutputTokens || 393216;
    const wire=messages.map(({_provider,...m})=>{
      const content=Array.isArray(m.content)?m.content.map(({_estimatedTokens,...part})=>part):m.content;
      const compatible=stream && api.provider==='deepseek' && _provider?.model===api.model && _provider?.baseUrl===api.baseUrl;
      return {...m,content,...(stream&&api.provider==='deepseek'&&m.role==='assistant'?{reasoning_content:compatible?_provider.reasoning_content||'':''}:{}),...(compatible&&_provider.server_tool_calls?.length?{server_tool_calls:_provider.server_tool_calls}:{})};
    });
    if(api.provider==='deepseek'){
      const firstTurn=wire.findIndex(message=>message.role!=='system'&&message.role!=='developer');
      // DeepSeek needs a user turn before any assistant history. A record boundary keeps
      // greetings and history left after compaction in their original role, including tool metadata.
      if(wire[firstTurn]?.role==='assistant'){
        wire.splice(firstTurn,0,{role:'user',content:'【历史对话开始，以下是角色先前的发言。】'});
      }
    }
    const payload={model:api.model,messages:wire,stream};
    if(json)payload.response_format={type:'json_object'};
    if(maxTokens != null)payload.max_tokens=maxTokens;
    // Background extraction/summary tasks should not consume their small budget on hidden reasoning.
    if(api.provider==='deepseek' && !stream)payload.thinking={type:'disabled'};
    if(api.provider==='deepseek' && stream) {
      payload.thinking={type:api.thinking===false?'disabled':'enabled'};
      if(api.thinking!==false)payload.reasoning_effort=api.thinkingEffort||'high';
      if(hasWebTools(api)) {
        const tools=[];
        if(api.webSearch)tools.push({type:'deepseek_web_search'});
        if(api.readUrl)tools.push({type:'deepseek_read_url'});
        if(tools.length)payload.tools=tools;
      }
    }
    const encoded=JSON.stringify(payload);
    if(Buffer.byteLength(encoded)>48*1024*1024)throw new Error('请求中的图片过大，请减少图片或使用 DeepSeek 官方文件上传。');
    const response=await fetch(completionUrl(api.baseUrl), {
      method:'POST', redirect:'error', signal:AbortSignal.any([signal || new AbortController().signal,AbortSignal.timeout(600000)]),
      headers:{'Content-Type':'application/json','Authorization':`Bearer ${api.apiKey}`},
      body:encoded,
    });
    if(!response.ok) {
      const hasImage=wire.some(m=>Array.isArray(m.content)&&m.content.some(part=>part.type==='image_url'));
      const checkFormat=json&&!formatFallback&&[400,422].includes(response.status);
      const checkImages=hasImage&&[400,404,415,422].includes(response.status);
      const validation=[400,422].includes(response.status);
      let detail='';
      if(validation||checkImages){
        detail=await validationDetail(response,api.apiKey);
        if(checkImages&&rejectsImageInput(detail))throw Object.assign(new Error('当前模型不支持图片输入。'),{code:'MODEL_IMAGE_UNSUPPORTED'});
        if(checkFormat&&/response_format|json_object/i.test(detail)&&/unsupported|not support|not permitted|unrecognized|unknown|不支持/i.test(detail))return request(messages,{stream,maxTokens,json:false,formatFallback:true});
      }else await response.body?.cancel();
      if(validation){
        const brief=detail.length>320?detail.slice(0,319)+'…':detail;
        throw new Error(`模型服务返回 ${response.status}：${brief||'服务商未说明拒绝请求的具体原因。'}`);
      }
      const hints={402:'API 余额不足，请到服务商平台检查并充值',401:'密钥无效或已过期',403:'没有访问该模型的权限',404:'API 地址、模型名称或远端附件不正确',429:'请求过于频繁或额度不足'};
      throw new Error(`模型服务返回 ${response.status}：${hints[response.status] || '服务暂时不可用，请稍后重试'}。`);
    }
    return response;
  }
  return {
    async complete(messages, options={}) {
      let reported=false;try {
      const response=await request(messages,options);
      const body=await response.json();
      const content=body.choices?.[0]?.message?.content;
      reported=true;onUsage({success:true,purpose:options.purpose,usage:body.usage||{prompt_tokens:estimatedInputTokens(messages),completion_tokens:Math.ceil((content||'').length/2)},estimated:!body.usage});
      if(options.json&&(body.choices?.[0]?.finish_reason==='length'||typeof content!=='string'||!content.trim()))throw structuredError();
      if(typeof content!=='string' || !content.trim()) throw new Error('模型没有返回正文，请检查模型是否支持文本 Chat Completions。');
      return content;
      } finally {if(!reported)onUsage({success:false,purpose:options.purpose,estimated:true,usage:{}});}
    },
    async stream(messages,onDelta,onEvent=()=>{},{maxTokens,json=false,purpose='chat'}={}) {
      let reported=false;let content='', reasoning='', finalReasoning='', finished=false, finishReason='', server_tool_calls=[], annotations=[], usage;
      // DeepSeek rejects response_format together with its server-side web tools.
      const webTools=hasWebTools(api)&&(api.webSearch||api.readUrl);
      try {const response=await request(messages,{stream:true,maxTokens,json:json&&!webTools});
      const consume=choice=>{
        const delta=choice?.delta || choice?.message || {};
        if(typeof delta.reasoning_content==='string') {reasoning+=delta.reasoning_content;finalReasoning+=delta.reasoning_content;onEvent({type:'reasoning',text:delta.reasoning_content});}
        if(typeof delta.content==='string'){content+=delta.content;onDelta(delta.content);}
        if(Array.isArray(delta.server_tool_calls))server_tool_calls=delta.server_tool_calls;
        if(Array.isArray(delta.annotations))annotations=delta.annotations;
        const e=choice?.server_tool_event;
        if(e?.type==='step_reasoning_done')finalReasoning='';
        if(e?.type==='call_started')onEvent({type:'status',message:e.call?.action?.type==='search'?'正在搜索网页…':'正在阅读网页…'});
        if(e?.type==='call_completed' && e.call?.status==='failed')onEvent({type:'warning',message:'一项网页搜索或阅读未成功，回复可能缺少相关资料。'});
        if(choice?.finish_reason){finished=true;finishReason=choice.finish_reason;}
      };
      if(!response.headers.get('content-type')?.includes('text/event-stream')) {
        const body=await response.json();if(body.error)throw new Error('模型生成失败，请重试。');consume(body.choices?.[0]);usage=body.usage;
      } else {
        for await (const event of readSSE(response.body)) {
          if(event==='[DONE]') {finished=true; break;}
          const body=JSON.parse(event);
          if(body.error) throw new Error('模型在生成过程中返回错误，请重试。');
          consume(body.choices?.[0]);if(body.usage)usage=body.usage;
        }
        if(!finished) throw new Error('模型连接中断，回复未完成，请重试。');
      }
      if(finishReason==='content_filter')throw new Error('服务商未返回这条回复，请修改内容后重试。');
      if(json&&(finishReason==='length'||!content.trim()))throw structuredError();
      if(!content.trim()) throw new Error('模型没有返回可显示的回复，请增加回复长度或更换模型。');
      reported=true;onUsage({success:true,purpose,usage:usage||{prompt_tokens:estimatedInputTokens(messages),completion_tokens:Math.ceil((content+reasoning).length/2)},estimated:!usage});
      const providerResponse={model:api.model,baseUrl:api.baseUrl,reasoning_content:finalReasoning,server_tool_calls,annotations};
      return {content, finishReason,metadata:{providerResponse,reasoning,...responseSources(providerResponse),usage}};
      } finally {if(!reported)onUsage({success:false,purpose,usage:usage||{prompt_tokens:0,completion_tokens:Math.ceil((content+reasoning).length/2)},estimated:!usage});}
    },
  };
}
