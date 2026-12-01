import {randomUUID} from 'node:crypto';
export function trackingStore(store){
  store.db.exec(`CREATE TABLE IF NOT EXISTS tracked_items(id TEXT PRIMARY KEY,character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,item_key TEXT NOT NULL,title TEXT NOT NULL,progress TEXT NOT NULL,status TEXT NOT NULL,evidence TEXT NOT NULL,source_seq INTEGER NOT NULL,updated_at TEXT NOT NULL,UNIQUE(character_id,item_key));`);
  const list=(id,all=false)=>store.db.prepare(`SELECT * FROM tracked_items WHERE character_id=? ${all?'':"AND status='active'"} ORDER BY updated_at DESC`).all(id);
  function put(id,item,user,{manual=false}={}){
    if(!item||!['key','title','progress'].every(k=>typeof item[k]==='string'&&item[k].trim())||item.key.length>80||item.title.length>160||item.progress.length>800||!['active','completed','cancelled'].includes(item.status))return null;
    if(!manual&&(!item.evidence?.trim()||!user?.content.includes(item.evidence)))return null;
    // Time passing or an assistant's guess can never complete an ongoing matter.
    if(!manual&&item.status!=='active'&&!/(完成|结束|取消|不用了|不去了|不做了|已经|已[经完取通结]|拿到|收到|通过|没过|失败|成功|录用|解决|办好了|done|finished|cancelled|canceled)/i.test(item.evidence))return null;
    const old=store.db.prepare('SELECT * FROM tracked_items WHERE character_id=? AND item_key=?').get(id,item.key);
    const value={id:old?.id||randomUUID(),character_id:id,item_key:item.key,title:item.title,progress:item.progress,status:item.status,evidence:item.evidence||'',source_seq:user?.seq||old?.source_seq||0,updated_at:new Date().toISOString()};
    store.db.prepare('INSERT OR IGNORE INTO tracked_items VALUES(?,?,?,?,?,?,?,?,?)').run(...Object.values(value));
    store.db.prepare('UPDATE tracked_items SET title=?,progress=?,status=?,evidence=?,source_seq=?,updated_at=? WHERE id=?').run(value.title,value.progress,value.status,value.evidence,value.source_seq,value.updated_at,value.id);
    if(value.status!=='active'){
      if(store.db.prepare("SELECT name FROM sqlite_master WHERE name='proactive_events'").get())store.db.prepare("UPDATE proactive_events SET status='cancelled' WHERE character_id=? AND event_key=? AND status='pending'").run(id,item.key);
      if(value.status==='completed')store.saveMemory(id,{key:'completed_'+item.key,title:item.title.slice(0,50),content:item.progress.slice(0,500),category:'近期事实',source:manual?'manual':'auto',evidence:value.evidence});
    }
    return value;
  }
  return {list,put};
}
