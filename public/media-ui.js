import {workflowGraph,workflowFields,validateWorkflow} from './comfy-workflow.js';

export const workflowForm=`<div class="field" id="comfyWorkflow">
  <label for="workflowFile">绘图工作流</label>
  <small>在 ComfyUI 中导出 API 格式的 JSON，然后选择该文件。</small>
  <input id="workflowFile" type="file" accept=".json,application/json">
  <span id="workflowStatus" role="status"></span>
  <div><button type="button" class="text-button" data-workflow-edit>调整节点</button>
  <button type="button" class="text-button" data-workflow-remove>移除工作流</button></div>
  <div id="workflowBindings" hidden>
    <label class="field"><span>正向提示词</span><select data-binding="positive"></select></label>
    <label class="field"><span>负向提示词（可选）</span><select data-binding="negative"></select></label>
    <label class="field"><span>图片输出节点</span><select data-binding="output"></select></label>
    <small>此间会替换所选文本字段。要保留固定画风，可在原工作流的文字中用 {{positive}} 或 {{negative}} 标记填入位置。</small>
  </div></div>`;

export function bindWorkflow(panel,name,api,changed){
  const file=panel.querySelector('#workflowFile'),status=panel.querySelector('#workflowStatus'),bindings=panel.querySelector('#workflowBindings');
  const edit=panel.querySelector('[data-workflow-edit]'),remove=panel.querySelector('[data-workflow-remove]'),toggle=panel.querySelector('[name=mediaDrawing]');
  const controls=Object.fromEntries([...bindings.querySelectorAll('select')].map(el=>[el.dataset.binding,el]));
  let draft,loading=false,version=0;
  function display(){
    const title=draft===undefined?name:draft?.name;
    status.textContent=title?'当前工作流 · '+title:'尚未导入工作流';
    edit.hidden=!name||draft!==undefined;remove.hidden=!title;bindings.hidden=!draft;toggle.disabled=!title;
  }
  function show(value,imported){
    const fields=workflowFields(value.graph);
    if(!fields.text.length)throw new Error('该工作流中找不到可填写提示词的文本字段。');
    draft=value;
    for(const key of ['positive','negative']){
      const select=controls[key],ref=imported?fields[key]:draft[key];
      select.replaceChildren(new Option(key==='negative'?'不使用负向提示词':'请选择文本字段',''));
      for(const item of fields.text)select.add(new Option(item.label,JSON.stringify([item.node,item.input])));
      select.value=ref?JSON.stringify([ref.node,ref.input]):'';
    }
    controls.output.replaceChildren(new Option('请选择图片输出节点',''));
    for(const item of fields.outputs)controls.output.add(new Option(item.label,item.id));
    controls.output.value=imported?fields.output:draft.output;
    display();
  }
  async function load(read,imported){
    const request=++version;loading=true;status.textContent='正在读取工作流…';
    try{const value=await read();if(request!==version)return;show(value,imported);changed();}
    catch(error){if(request===version){display();status.textContent+=' · '+error.message;}}
    finally{if(request===version){loading=false;file.value='';}}
  }
  file.onchange=()=>{
    const selected=file.files[0];if(!selected)return;
    load(async()=>{
      if(selected.size>4*1024*1024)throw new Error('请选择 4 MB 以内的 API 工作流 JSON。');
      let json;try{json=JSON.parse((await selected.text()).replace(/^\uFEFF/,''));}catch{throw new Error('无法解析 JSON 文件。');}
      return {name:selected.name,graph:workflowGraph(json)};
    },true);
  };
  edit.onclick=()=>load(async()=>{const value=await api('/api/media/workflow');if(!value)throw new Error('工作流已移除，请重新导入。');return value;},false);
  remove.onclick=()=>{version++;loading=false;draft=null;file.value='';toggle.checked=false;changed();display();};
  display();
  return ()=>{
    if(loading)throw new Error('正在读取工作流，请稍候。');
    if(!draft)return draft;
    const ref=key=>{if(!controls[key].value)return null;const [node,input]=JSON.parse(controls[key].value);return {node,input};};
    return validateWorkflow({...draft,positive:ref('positive'),negative:ref('negative'),output:controls.output.value});
  };
}

const mediaURL=id=>'/api/media/'+encodeURIComponent(id)+'/file';

export function mediaFigure(asset,esc,{social=false}={}){
  if(!asset)return '';
  const credit=asset.source&&/^https:\/\/(?:commons\.wikimedia\.org|openmoji\.org)\//.test(asset.source)
    ? '<a target="_blank" rel="noopener noreferrer" href="'+esc(asset.source)+'">'+esc(asset.credit||'图片来源')+'</a>':'';
  const collect=social?'<button type="button" data-collect-media="'+esc(asset.id)+'">存为表情</button>':'';
  return '<figure class="shared-media '+(asset.kind==='sticker'?'sticker':'photo')+'"><img data-sticker-id="'+esc(asset.id)+'" tabindex="0" src="'+mediaURL(asset.id)+'" alt="'+esc(asset.label)+'" loading="lazy">'+(credit||collect?'<figcaption>'+collect+credit+'</figcaption>':'')+'</figure>';
}

export function createMediaUI({api,esc,toast,character}){
  const markup='<section class="sticker-shelf"><div class="sticker-heading"><strong>我的表情</strong><button type="button" class="text-button" data-manage>管理</button></div><div class="sticker-grid"></div><input hidden type="file" accept="image/gif,image/png,image/jpeg,image/webp"><p class="sticker-status" role="status"></p></section>';
  let floating=null,anchor=null,reposition=null;
  function close(focus=false){
    if(!floating)return;
    floating.remove();floating=null;reposition=null;
    if(anchor?.tagName==='BUTTON')anchor.setAttribute('aria-expanded','false');
    if(focus&&anchor?.isConnected)anchor.focus({preventScroll:true});
    anchor=null;
  }
  function position(x,y){floating.style.left=Math.max(6,Math.min(x,innerWidth-floating.offsetWidth-6))+'px';floating.style.top=Math.max(6,Math.min(y,innerHeight-floating.offsetHeight-6))+'px';}
  function createPopup(button,cls,label){
    close();anchor=button;floating=document.createElement('div');floating.className=cls;
    floating.setAttribute('role','dialog');floating.setAttribute('aria-label',label);document.body.append(floating);
    if(button.tagName==='BUTTON')button.setAttribute('aria-expanded','true');
    return floating;
  }
  document.addEventListener('pointerdown',e=>{if(floating&&!floating.contains(e.target)&&!anchor?.contains(e.target))close();},true);
  document.addEventListener('focusin',e=>{if(floating&&!floating.contains(e.target)&&e.target!==anchor)close();});
  document.addEventListener('keydown',e=>{if(floating&&e.key==='Escape'){e.preventDefault();close(true);}});
  window.addEventListener('resize',()=>reposition?.());
  document.addEventListener('scroll',e=>{if(floating&&!floating.contains(e.target))reposition?.();},true);

  const scope=owner=>owner?'?characterId='+encodeURIComponent(owner):'';
  function bind(container,{owner=null,title='我的表情',onPick,manager=false}={}){
    const shelf=container.querySelector('.sticker-shelf'),grid=shelf.querySelector('.sticker-grid'),file=shelf.querySelector('input');
    const status=shelf.querySelector('.sticker-status'),manage=shelf.querySelector('[data-manage]');
    shelf.querySelector('strong').textContent=title;
    let items=[],selected=null,editing=manager,busy=false,loaded=false,revision=0;
    function render(){
      manage.textContent=editing?'完成':'管理';manage.hidden=manager;
      grid.innerHTML='<button type="button" class="sticker-add" aria-label="'+(onPick&&!editing?'从本地发送表情包':'从本地添加表情包')+'" title="从本地选择">＋</button>'+
        items.map(a=>'<button type="button" class="sticker-tile" data-id="'+esc(a.id)+'" aria-label="'+(editing?'移除':'')+esc(a.label)+'" title="'+esc(a.label)+'" '+(selected?.id===a.id?'aria-pressed="true"':'')+'><img src="'+mediaURL(a.id)+'" loading="lazy" alt="">'+(editing?'<span aria-hidden="true">×</span>':'')+'</button>').join('');
      status.textContent=busy?'正在保存…':!loaded?'正在读取…':editing&&items.length?'点 × 可从这个表情库移除':selected?'已选 · '+selected.label:items.length?'':'点 ＋ 添加第一个表情';
      reposition?.();
    }
    async function reload(){const version=++revision,result=await api('/api/media/library'+scope(owner));if(version===revision){items=result;loaded=true;render();}}
    render();reload().catch(e=>status.textContent=e.message);
    manage.onclick=()=>{editing=!editing;render();};
    async function choose(asset){
      if(!shelf.isConnected)return;
      if(onPick){close();await onPick(asset);}
      else{selected=selected?.id===asset.id?null:asset;render();}
    }
    grid.onclick=async e=>{
      const button=e.target.closest('button');if(!button||busy)return;
      if(button.classList.contains('sticker-add')){file.click();return;}
      const asset=items.find(a=>a.id===button.dataset.id);if(!asset)return;
      if(!editing){await choose(asset);return;}
      busy=true;
      try{
        await api('/api/media/'+asset.id+'/favorite'+scope(owner),{method:'PUT',body:{saved:false}});
        if(selected?.id===asset.id)selected=null;await reload();
      }catch(error){toast(error.message);}finally{busy=false;render();}
    };
    file.onchange=async()=>{
      const image=file.files[0];if(!image||busy)return;
      busy=true;render();
      try{
        if(image.size>12*1024*1024)throw new Error('请选择 12 MB 以内的表情包。');
        const query=new URLSearchParams({label:image.name.replace(/\.[^.]+$/,'')});if(owner)query.set('characterId',owner);
        const res=await fetch('/api/media/library?'+query,{method:'POST',headers:{'X-Companion':'1'},body:image});
        const asset=await res.json();if(!res.ok)throw new Error(asset.error||'添加失败');
        if(onPick&&!editing){await choose(asset);}
        else{if(!editing)selected=asset;await reload();}
      }catch(error){toast(error.message);}finally{busy=false;file.value='';render();}
    };
    return ()=>{if(busy)throw new Error('表情正在保存，请稍候。');return selected;};
  }
  function open(button,options){
    if(floating&&anchor===button){close(true);return;}
    const popup=createPopup(button,'sticker-popover',options.title);
    popup.innerHTML=markup;
    reposition=()=>{
      if(!button.isConnected||!button.getClientRects().length){close();return;}
      const rect=button.getBoundingClientRect(),above=rect.top-popup.offsetHeight-10;
      position(rect.left-12,above>=6?above:rect.bottom+10);
    };
    bind(popup,options);reposition?.();popup.querySelector('.sticker-add').focus({preventScroll:true});
  }
  function contextMenu(img,x,y){
    const role=character(),id=img.dataset.stickerId,attachment=img.closest('.image-attachment')?.getAttribute('href');
    if(!id&&!attachment)return;
    const menu=createPopup(img,'sticker-context','保存表情');
    menu.innerHTML='<button type="button">存入我的表情</button>'+(role?'<button type="button" data-role>存入'+esc(role.name)+'的表情</button>':'');
    position(x,y);menu.querySelector('button').focus({preventScroll:true});
    menu.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      const suffix=scope(b.hasAttribute('data-role')?role.id:null);close(true);
      try{
        if(id)await api('/api/media/'+id+'/favorite'+suffix,{method:'PUT',body:{saved:true}});
        else await api(attachment+suffix,{method:'POST'});
        toast('表情已保存');
      }catch(error){toast(error.message);}
    };
  }
  const chatImage=target=>target.closest('#messages img[data-sticker-id],#messages .image-attachment img');
  document.addEventListener('contextmenu',e=>{const img=chatImage(e.target);if(img){e.preventDefault();contextMenu(img,e.clientX,e.clientY);}});
  document.addEventListener('keydown',e=>{
    if(e.key!=='ContextMenu'&&!(e.shiftKey&&e.key==='F10'))return;
    const img=chatImage(e.target)||e.target.closest('#messages .image-attachment')?.querySelector('img');
    if(img){e.preventDefault();const r=img.getBoundingClientRect();contextMenu(img,r.left+12,r.top+12);}
  });
  document.addEventListener('click',async e=>{
    const b=e.target.closest('[data-collect-media]');if(!b)return;
    try{await api('/api/media/'+b.dataset.collectMedia+'/favorite',{method:'PUT',body:{saved:true}});toast('已存入我的表情');}catch(error){toast(error.message);}
  });
  function mentionMenu(button,people,pick){
    if(!people.length)return;
    const menu=createPopup(button,'sticker-context mention-menu','提及群成员');
    menu.innerHTML=people.map(c=>`<button type="button" data-person="${esc(c.id)}">@ ${esc(c.name)}</button>`).join('');
    reposition=()=>{
      if(!button.isConnected||!button.getClientRects().length){close();return;}
      const rect=button.getBoundingClientRect();
      position(rect.left,rect.bottom+4+menu.offsetHeight>innerHeight?rect.top-menu.offsetHeight-4:rect.bottom+4);
    };
    reposition();menu.firstElementChild.focus({preventScroll:true});
    menu.onclick=e=>{const option=e.target.closest('[data-person]');if(option){close();pick(option.dataset.person);}};
  }
  return {markup,bind,open,close,mentionMenu};
}
