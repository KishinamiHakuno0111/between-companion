import {randomUUID} from 'node:crypto';
import {imageMime} from './attachments.js';

import {fillWorkflow} from './public/comfy-workflow.js';

export async function imageBytes(response){
  if(!response.ok)throw new Error('图片下载失败（'+response.status+'）。');
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      size+=value.length;
      if(size>12*1024*1024){await reader.cancel();throw new Error('图片超过 12 MB。');}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=Buffer.concat(chunks);
  return {mime:imageMime(bytes),bytes};
}
export async function generateWorkflow(base,positive,negative,signal,workflow){
  const stop=AbortSignal.any([signal,AbortSignal.timeout(600000)]);
  const options={signal:stop,redirect:'error'};
  let result;
  try {
    result=await fetch(base+'/prompt',{...options,method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prompt:fillWorkflow(workflow,positive,negative),client_id:randomUUID()})});
  } catch(e){if(stop.aborted)throw e;throw new Error('连接不上 ComfyUI，请启动服务并检查生图设置里的地址。');}
  if(!result.ok){
    const info=await result.json().catch(()=>null);
    const detail=Object.values(info?.node_errors||{})[0]?.errors?.[0]?.message||info?.error?.message;
    throw new Error('ComfyUI 未接受工作流（'+result.status+'）。'+(typeof detail==='string'?detail.slice(0,260):'请检查服务端安装的模型与节点。'));
  }
  const {prompt_id:id}=await result.json();
  if(!id)throw new Error('ComfyUI 未返回任务编号。');
  for(;;){
    stop.throwIfAborted();
    const response=await fetch(base+'/history/'+encodeURIComponent(id),options);
    if(!response.ok)throw new Error('无法读取 ComfyUI 生成进度。');
    const entry=(await response.json())[id];
    if(entry?.status?.status_str==='error')throw new Error('ComfyUI 生成失败，请查看其运行窗口。');
    const file=entry?.outputs?.[workflow.output]?.images?.[0];
    if(file)return imageBytes(await fetch(base+'/view?'+new URLSearchParams({filename:file.filename,subfolder:file.subfolder||'',type:file.type||'output'}),options));
    if(entry?.status?.completed)throw new Error('所选节点没有返回图片，请检查工作流的输出节点。');
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
}
