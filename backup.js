import {personaLimit} from './public/character-profile.js';
import {createMedia} from './media.js';
import {exampleFields} from './natural.js';
import {relationshipStore} from './relationship.js';
import {randomUUID} from 'node:crypto';
import {attachmentType,attachmentInfo,imageMime} from './attachments.js';
const bad=()=>{throw new Error('备份文件格式不完整或内容超出限制，请选择此间导出的 JSON 备份。');};
const string=(v,n,required=false)=>{if(typeof v!=='string'||v.length>n||(required&&!v.trim()))bad();return v;};
const array=(v,n)=>{if(!Array.isArray(v)||v.length>n)bad();return v;};
const date=v=>{if(typeof v!=='string'||!Number.isFinite(Date.parse(v)))bad();return v;};
const avatar=v=>{if(!v)return '';if(typeof v!=='string'||v.length>1400000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v))bad();return v;};
const sources=v=>array(v||[],1000).map(c=>{const url=string(c.url,4000);let parsed;try{parsed=new URL(url);}catch{bad();}if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)bad();return {url,title:string(c.title||'',1000)};});
const person=v=>v?{name:string(v.name,40,true),persona:string(v.persona||'',3000),avatar:avatar(v.avatar)}:null;
export function backupService(store,tracking,media=createMedia(store)){
  const relationships=relationshipStore(store);
  function exportData(options={}){
    const selected=options.characterIds||store.characters().map(c=>c.id);
    if(!Array.isArray(selected)||selected.length>200||selected.some(id=>!store.character(id)))bad();
    const result={format:'between-backup',version:1,createdAt:new Date().toISOString(),options:{history:options.history===true,memories:options.memories===true,relationship:options.relationship===true,tracking:options.tracking===true,attachments:options.history===true&&options.attachments===true},characters:[]};
    let attachmentBytes=0;for(const id of selected){
      if(result.options.attachments){attachmentBytes+=Number(store.db.prepare('SELECT SUM(length(bytes)) AS size FROM attachments WHERE character_id=? AND message_id IS NOT NULL').get(id).size)||0;if(attachmentBytes>90*1024*1024)throw new Error('所选附件超过 90 MB，请分角色导出，或取消附件勾选。');}
      const c=store.character(id),entry={character:{name:c.name,origin:c.origin||'',appearance:c.appearance||'',characterTag:c.characterTag||'',tagline:c.tagline,persona:c.persona,greeting:c.greeting,avatar:c.avatar,color:c.color,...exampleFields(c),sources:c.sources||[],playerOverride:null},messages:[],memories:[],tracking:[],attachments:[],plans:[]};
      if(result.options.history){
        entry.character.playerOverride=c.playerOverride||store.settings().player;
        entry.messages=store.messages(id).filter(m=>['user','assistant'].includes(m.role)).map(m=>({id:m.id,role:m.role,content:m.content,created_at:m.created_at,metadata:{greeting:m.metadata.greeting,turnId:m.metadata.turnId,proactive:m.metadata.proactive,reasoning:m.metadata.reasoning,citations:m.metadata.citations,consulted:m.metadata.consulted,attachments:result.options.attachments?(m.metadata.attachments||[]):[]}}));
        if(result.options.attachments){
          entry.media=[];
          const images=new Map();
          for(const message of store.messages(id)){
            const asset=message.metadata?.media;
            if(!asset)continue;
            const existing=images.get(asset.id);
            if(existing){existing.messages.push(message.id);continue;}
            const file=media.file(asset.id);
            if(!file)throw new Error('历史图片缺失，请检查本地数据库。');
            attachmentBytes+=file.bytes.length;
            if(attachmentBytes>90*1024*1024)throw new Error('所选图片和附件超过 90 MB，请分角色导出。');
            const item={label:asset.label,kind:asset.kind,credit:asset.credit||'',source:asset.source||'',data:Buffer.from(file.bytes).toString('base64'),messages:[message.id]};
            images.set(asset.id,item);entry.media.push(item);
          }
        }
        if(result.options.attachments)entry.attachments=store.db.prepare('SELECT * FROM attachments WHERE character_id=? AND message_id IS NOT NULL').all(id).map(a=>({id:a.id,messageId:a.message_id,...attachmentInfo(JSON.parse(a.value)),data:Buffer.from(a.bytes).toString('base64')}));
      }
      if(result.options.relationship)entry.relationship=relationships.get(id);
      if(result.options.memories)entry.memories=store.memories(id).map(({key,title,content,category,source,evidence,updated_at})=>({key,title,content,category,source,evidence,updated_at}));
      if(result.options.tracking){entry.tracking=tracking.list(id,true);entry.plans=store.db.prepare("SELECT event_key,title,due_at,event_at,evidence,status FROM proactive_events WHERE character_id=? AND status='pending'").all(id);}
      result.characters.push(entry);
    }
    if(Buffer.byteLength(JSON.stringify(result))>128*1024*1024)throw new Error('备份超过 128 MB，请减少所选角色或取消附件勾选。');
    return result;
  }
  function validate(data){
    if(data?.format!=='between-backup'||data.version!==1)bad();
    let totalMessages=0,totalBytes=0;
    return array(data.characters,200).map(entry=>{
      const c=entry.character;if(!c)bad();
      const character={id:randomUUID(),name:string(c.name,40,true),origin:string(c.origin||'',150),appearance:string(c.appearance||'',2200),characterTag:string(c.characterTag||'',128),tagline:string(c.tagline||'',100),persona:string(c.persona,personaLimit,true),greeting:string(c.greeting||'',1500),...exampleFields(c),avatar:avatar(c.avatar),color:['plum','sage','rose','blue'].includes(c.color)?c.color:'plum',playerOverride:person(c.playerOverride),sources:sources(c.sources),proactiveEnabled:false};
      const ids=new Set(),messages=array(entry.messages||[],100000).map(m=>{if(!['user','assistant'].includes(m.role)||ids.has(m.id))bad();ids.add(string(m.id,100,true));totalMessages++;return {id:m.id,role:m.role,content:string(m.content,2000000),created_at:date(m.created_at),metadata:{greeting:m.metadata?.greeting===true,turnId:typeof m.metadata?.turnId==='string'?m.metadata.turnId.slice(0,100):undefined,reasoning:string(m.metadata?.reasoning||'',2000000),citations:sources(m.metadata?.citations),consulted:sources(m.metadata?.consulted),proactive:['idle','event','continuation'].includes(m.metadata?.proactive)?m.metadata.proactive:undefined}};});
      if(totalMessages>100000)bad();
      const attachmentIds=new Set(),attachments=array(entry.attachments||[],10000).map(a=>{if(!ids.has(a.messageId)||attachmentIds.has(a.id))bad();attachmentIds.add(string(a.id,100,true));const name=string(a.name,200,true);if(/[\\/\x00-\x1f]/.test(name)||typeof a.data!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(a.data))bad();const type=attachmentType(name),bytes=Buffer.from(a.data,'base64');totalBytes+=bytes.length;if(process.platform==='android'&&bytes.length>20*1024*1024)throw new Error('手机版单个附件上限 20 MB，请在电脑端取消附件后重新导出。');if(bytes.length>type.limit||totalBytes>90*1024*1024)bad();return {id:a.id,messageId:a.messageId,name,kind:type.kind,purpose:type.purpose,mime:type.kind==='image'?imageMime(bytes):type.kind==='text'?'text/plain; charset=utf-8':'application/octet-stream',size:bytes.length,bytes};});
      const mediaMessages=new Set();
      const pictures=array(entry.media||[],10000).map(a=>{
        if(typeof a.data!=='string'||a.data.length>16*1024*1024||!['sticker','image'].includes(a.kind))bad();
        const bytes=Buffer.from(a.data,'base64');imageMime(bytes);totalBytes+=bytes.length;if(totalBytes>90*1024*1024)bad();
        const messages=array(a.messages,100000);if(!messages.length)bad();
        for(const id of messages){if(!ids.has(id)||mediaMessages.has(id))bad();mediaMessages.add(id);}
        const source=string(a.source||'',1000);
        if(source&&!/^https:\/\/(commons\.wikimedia\.org|openmoji\.org)\//.test(source))bad();
        return {bytes,label:string(a.label,72,true),kind:a.kind,credit:string(a.credit||'',500),source,messages};
      });
      const memories=array(entry.memories||[],10000).map(m=>({key:string(m.key,80,true),title:string(m.title,50,true),content:string(m.content,500,true),category:string(m.category,20,true),source:'import',evidence:string(m.evidence||'',12000),updated_at:date(m.updated_at)}));
      const tracks=array(entry.tracking||[],10000).map(t=>({key:string(t.item_key,80,true),title:string(t.title,160,true),progress:string(t.progress,800,true),status:['active','completed','cancelled'].includes(t.status)?t.status:bad(),evidence:string(t.evidence||'',12000)}));
      const plans=array(entry.plans||[],10000).map(e=>{if(!Number.isFinite(e.event_at)||!Number.isFinite(e.due_at)||e.due_at>e.event_at)bad();return {key:string(e.event_key,80,true),title:string(e.title,160,true),at:e.event_at,due:e.due_at,evidence:string(e.evidence||'',12000)};});
      const relationship=entry.relationship?relationships.validate(entry.relationship):null;
      return {character,messages,memories,tracks,plans,attachments,pictures,relationship};
    });
  }
  function preview(data){const entries=validate(data);return {characters:entries.map(e=>({name:e.character.name,messages:e.messages.length,memories:e.memories.length,tracking:e.tracks.filter(t=>t.status==='active').length,attachments:e.attachments.length+e.pictures.length,relationship:Boolean(e.relationship)})),mode:'新增角色，不覆盖现有记录；主动联系保持关闭。'};}
  function importData(data){
    const entries=validate(data),created=[];store.db.exec('BEGIN');
    try{for(const e of entries){
      const c=e.character;store.saveCharacter(c);created.push(c.id);const ids=new Map();
      for(const m of e.messages){const saved=store.addMessage(c.id,m.role,m.content,m.metadata,{historical:true});ids.set(m.id,saved.id);store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(m.created_at,saved.id);}
      if(!e.messages.length&&c.greeting)store.addMessage(c.id,'assistant',c.greeting,{greeting:true});
      for(const a of e.attachments){const id=randomUUID(),{bytes,messageId,...meta}=a;meta.id=id;store.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(id,c.id,ids.get(messageId),JSON.stringify(meta),bytes);const m=store.db.prepare('SELECT metadata FROM messages WHERE id=?').get(ids.get(messageId));const md=JSON.parse(m.metadata);md.attachments??=[];md.attachments.push(attachmentInfo(meta));store.db.prepare('UPDATE messages SET metadata=? WHERE id=?').run(JSON.stringify(md),ids.get(messageId));}
      for(const picture of e.pictures){
        const asset=media.put(picture,false);
        for(const oldId of picture.messages){
          const id=ids.get(oldId),row=store.db.prepare('SELECT metadata FROM messages WHERE id=?').get(id);
          store.db.prepare('UPDATE messages SET metadata=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.metadata),media:asset}),id);
        }
      }
      if(e.relationship)relationships.save(c.id,e.relationship);
      for(const t of e.tracks)tracking.put(c.id,t,null,{manual:true});
      // An import without memory selection must not create completed-track memories.
      store.db.prepare('DELETE FROM memories WHERE character_id=?').run(c.id);
      for(const m of e.memories){store.saveMemory(c.id,m);store.db.prepare('UPDATE memories SET updated_at=? WHERE character_id=? AND key=?').run(m.updated_at,c.id,m.key);}
      for(const p of e.plans)store.db.prepare('INSERT OR IGNORE INTO proactive_events VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),c.id,p.key,p.title,p.due,p.at,p.evidence,0,'pending');
    }store.db.exec('COMMIT');return {created};}catch(error){store.db.exec('ROLLBACK');throw error;}
  }
  return {exportData,preview,importData};
}
