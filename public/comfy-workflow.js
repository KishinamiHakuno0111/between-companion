const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

export function workflowGraph(json){
  if(Array.isArray(json?.nodes))throw new Error('这是画布 JSON。请在 ComfyUI 中打开它，选择「导出（API）」或「Save (API Format)」，再导入导出的文件。');
  const graph=record(json?.prompt)&&!json.prompt.class_type?json.prompt:json;
  const nodes=record(graph)?Object.entries(graph):[];
  if(!nodes.length||nodes.some(([id,node])=>!id||typeof node?.class_type!=='string'||!record(node.inputs)))
    throw new Error('文件中没有可执行的 ComfyUI API 工作流。');
  return graph;
}

export function workflowFields(graph){
  const text=[],outputs=[],direct={positive:new Set(),negative:new Set()};
  for(const [id,node] of Object.entries(graph)){
    const title=node._meta?.title||node.class_type;
    outputs.push({id,label:id+' · '+title,type:node.class_type});
    for(const [key,value] of Object.entries(node.inputs)){
      if(typeof value==='string')text.push({node:id,input:key,label:id+' · '+title+' / '+key});
      if(Object.hasOwn(direct,key)&&Array.isArray(value))direct[key].add(String(value[0]));
    }
  }
  function suggested(key){
    const candidates=text.filter(f=>direct[key].has(f.node)&&/^(text|prompt|string)$/i.test(f.input));
    return candidates.length===1?candidates[0]:null;
  }
  const saves=outputs.filter(o=>o.type==='SaveImage');
  const common=saves.length?saves:outputs.filter(o=>o.type==='PreviewImage');
  return {text,outputs,positive:suggested('positive'),negative:suggested('negative'),output:common.length===1?common[0].id:''};
}

export function validateWorkflow(value){
  const graph=workflowGraph(value?.graph);
  const name=typeof value.name==='string'?value.name.trim():'';
  if(!name||name.length>255)throw new Error('工作流文件名无效。');
  function binding(field,optional){
    const ref=value[field];
    if(optional&&ref==null)return null;
    if(typeof ref?.node!=='string'||typeof ref.input!=='string'||!Object.hasOwn(graph,ref.node)
        ||!Object.hasOwn(graph[ref.node].inputs,ref.input)||typeof graph[ref.node].inputs[ref.input]!=='string')
      throw new Error('请选择工作流中的'+(optional?'负向':'正向')+'提示词文本字段。');
    return {node:ref.node,input:ref.input};
  }
  const positive=binding('positive',false),negative=binding('negative',true);
  if(negative&&positive.node===negative.node&&positive.input===negative.input)throw new Error('正向和负向提示词需要使用不同字段。');
  if(typeof value.output!=='string'||!Object.hasOwn(graph,value.output))throw new Error('请选择生成结果的图片输出节点。');
  return {name,graph,positive,negative,output:value.output};
}

export function fillWorkflow(workflow,positive,negative){
  const graph=structuredClone(workflow.graph);
  for(const [key,prompt] of [['positive',positive],['negative',negative]]){
    const ref=workflow[key];if(!ref)continue;
    const inputs=graph[ref.node].inputs,marker='{{'+key+'}}';
    inputs[ref.input]=inputs[ref.input].includes(marker)?inputs[ref.input].split(marker).join(prompt):prompt;
  }
  return graph;
}
