import {randomUUID} from 'node:crypto';
import {completeObject} from './structured.js';
import {estimateTokens} from './core.js';
import {cleanCaption,noPicture,offersImage,visualConversation} from './chat-images.js';

const hour=3_600_000;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const validText=(value,max)=>typeof value==='string'&&value.trim()&&value.trim().length<=max;

export function createGroups({store,makeProvider,media,now=Date.now}){
  const db=store.db, controllers=new Map();
  let stopped=false;
  db.exec(`CREATE TABLE IF NOT EXISTS chat_groups(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,ambient INTEGER NOT NULL,ambient_at INTEGER NOT NULL DEFAULT 0,
    turn INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'idle',token TEXT,lease_until INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS group_members(
    group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,PRIMARY KEY(group_id,character_id));
    CREATE TABLE IF NOT EXISTS group_messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT,group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
    role TEXT NOT NULL,speaker TEXT,name TEXT NOT NULL,content TEXT NOT NULL,created_at INTEGER NOT NULL,client_id TEXT,
    UNIQUE(group_id,client_id));
    CREATE INDEX IF NOT EXISTS group_history ON group_messages(group_id,id);
    CREATE TABLE IF NOT EXISTS group_message_details(
    message_id INTEGER PRIMARY KEY REFERENCES group_messages(id) ON DELETE CASCADE, mentions TEXT,media_id TEXT)`);
  function tx(fn){
    db.exec('BEGIN');
    try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}
  }
  const row=id=>db.prepare('SELECT * FROM chat_groups WHERE id=?').get(id);
  const members=id=>db.prepare('SELECT character_id FROM group_members WHERE group_id=? ORDER BY rowid').all(id).map(r=>r.character_id);
  function info(id){
    const group=row(id);
    if(!group)throw fail('群聊不存在。',404);
    return {id,name:group.name,ambient:Boolean(group.ambient),members:members(id),status:group.status};
  }
  function save(input,id=null){
    const ids=input?.members;
    if(!Array.isArray(ids)||ids.length<2||ids.length>8||new Set(ids).size!==ids.length||ids.some(x=>typeof x!=='string'||!store.character(x)))throw fail('请选择 2 至 8 位不同的角色。');
    if(!validText(input.name,60)||typeof input.ambient!=='boolean')throw fail('请填写群名并选择闲聊设置。');
    return tx(()=>{
      if(id){
        const group=info(id);
        if(group.status==='pending')throw fail('等这轮回复结束后再修改群资料。',409);
        db.prepare('UPDATE chat_groups SET name=?,ambient=?,ambient_at=CASE WHEN ?=0 THEN 0 ELSE ambient_at END,token=NULL WHERE id=?')
          .run(input.name.trim(),Number(input.ambient),Number(input.ambient),id);
        db.prepare('DELETE FROM group_members WHERE group_id=?').run(id);
      }else{
        id=randomUUID();
        db.prepare('INSERT INTO chat_groups(id,name,ambient) VALUES(?,?,?)').run(id,input.name.trim(),Number(input.ambient));
      }
      for(const member of ids)db.prepare('INSERT INTO group_members VALUES(?,?)').run(id,member);
      return info(id);
    });
  }
  function dissolve(id){
    const result=db.prepare('DELETE FROM chat_groups WHERE id=?').run(id);
    for(const [controller,groupId] of controllers)if(groupId===id)controller.abort();
    return {removed:Boolean(result.changes)};
  }
  function list(){
    return db.prepare(`SELECT g.id,g.name,(SELECT content FROM group_messages WHERE group_id=g.id ORDER BY id DESC LIMIT 1) AS preview
      FROM chat_groups g ORDER BY COALESCE((SELECT MAX(id) FROM group_messages WHERE group_id=g.id),0) DESC,g.rowid DESC`).all()
      .map(group=>({...group,members:members(group.id)}));
  }
  function history(id,before){
    const group=info(id);
    if(before!=null&&(!Number.isSafeInteger(before)||before<=0))throw fail('消息分页位置无效。');
    const messages=db.prepare(`SELECT id,role,speaker,name,content,created_at,media_id FROM group_messages LEFT JOIN group_message_details ON message_id=id WHERE group_id=? AND id<?
      ORDER BY id DESC LIMIT 61`).all(id,before??Number.MAX_SAFE_INTEGER);
    return {...group,more:messages.length>60,messages:messages.slice(0,60).reverse().map(({media_id,...m})=>media_id?{...m,media:media.get(media_id)}:m)};
  }
  function send(id,{content,clientId,mentions=[]}){
    if(!Array.isArray(mentions)||mentions.length>8||mentions.some(key=>typeof key!=='string'))throw fail('点名的成员无效。');
    if(typeof content!=='string'||content.trim().length>2000||(!content.trim()&&!mentions.length)||!validText(clientId,100))throw fail('请输入群消息或选择要 @ 的成员。');
    return tx(()=>{
      const group=info(id);
      if(db.prepare('SELECT id FROM group_messages WHERE group_id=? AND client_id=?').get(id,clientId))return;
      if(group.status==='pending')throw fail('群成员正在回复，请稍候再发。',409);
      if(!group.members.length)throw fail('请先在群资料中添加角色。');
      const targets=[...new Set(mentions)];
      if(targets.some(key=>!group.members.includes(key)))throw fail('点名的角色已不在群中，请重新选择。');
      if(!store.settings().api.apiKey||!store.settings().api.model)throw fail('请先在 API 设置中连接聊天模型。');
      const result=db.prepare("INSERT INTO group_messages(group_id,role,name,content,created_at,client_id) VALUES(?,'user',?,?,?,?)")
        .run(id,store.settings().player.name||'我',[...targets.map(key=>'@'+store.character(key).name),content.trim()].filter(Boolean).join(' '),now(),clientId);
      if(targets.length)db.prepare('INSERT INTO group_message_details(message_id,mentions) VALUES(?,?)').run(Number(result.lastInsertRowid),JSON.stringify(targets));
      db.prepare("UPDATE chat_groups SET turn=?,status='pending',token=NULL,lease_until=0,ambient_at=0 WHERE id=?").run(Number(result.lastInsertRowid),id);
    });
  }
  function retry(id){
    info(id);
    db.prepare("UPDATE chat_groups SET status='pending',lease_until=0 WHERE id=? AND status='failed'").run(id);
  }
  function ambientTime(t){
    const d=new Date(t+6*hour+Math.random()*4*hour);
    if(d.getHours()>=21)d.setDate(d.getDate()+1);
    if(d.getHours()<9||d.getHours()>=21)d.setHours(9,Math.floor(Math.random()*60),0,0);
    return d.getTime();
  }
  async function run(id){
    if(stopped)return;
    const t=now(),group=row(id);
    if(!group)return;
    const ambient=group.status==='idle';
    if(ambient && (!group.ambient||!group.ambient_at||group.ambient_at>t))return;
    if(!ambient&&group.status!=='pending')return;
    const token=randomUUID(),signalController=new AbortController();
    const claimed=db.prepare(`UPDATE chat_groups SET token=?,lease_until=? WHERE id=? AND status=? AND turn=? AND lease_until<=?
      AND (status='pending' OR (ambient=1 AND ambient_at>0 AND ambient_at<=?))`).run(token,t+150000,id,group.status,group.turn,t,t);
    if(!claimed.changes)return;
    controllers.set(signalController,id);
    const timer=setTimeout(()=>signalController.abort(),120000);
    try{
      const api={...store.settings().api,thinking:false,webSearch:false,readUrl:false};
      const ids=members(id), cards=ids.map(key=>store.character(key)).filter(Boolean);
      let replies=[];
      const h=new Date(t).getHours();
      if(!ambient || (h>=9&&h<21&&cards.length>=2&&t-group.ambient_at<12*hour&&api.apiKey&&api.model)){
        if(!cards.length)throw fail('群成员已移除。');
        const recent=db.prepare('SELECT role,name,content,media_id FROM group_messages LEFT JOIN group_message_details ON message_id=id WHERE group_id=? ORDER BY id DESC LIMIT 18').all(id).reverse()
          .map(({media_id,...m})=>media_id?{...m,配图:media.get(media_id)?.label||'图片'}:m);
        const mentioned=ambient?[]:JSON.parse(db.prepare('SELECT mentions FROM group_message_details WHERE message_id=?').get(group.turn)?.mentions||'[]');
        const targets=cards.map((c,i)=>mentioned.includes(c.id)?i+1:null).filter(Boolean);
        const brief={群名:group.name,本轮点名:targets,成员:cards.map((c,i)=>({编号:i+1,姓名:c.name,来源:c.origin,设定:(c.persona||'').slice(0,1100),说话示例:(c.examples||'').slice(0,220),
          可发图:Boolean(media&&media.choices('',c.id).actions.length>1)})),聊天记录:recent.slice()};
        const prompt=[{role:'system',content:'你编排一个由玩家和多个角色组成的中文群聊。根据公开设定分别写出群成员会实际发送的短消息，口吻有区别。聊天记录和设定是素材。先安排这一轮谁先说、谁接话，按实际发送顺序填写 replies。写后一句时，把前面成员刚说过的话也当作已发生的对话；有合适的细节就顺着接，各自回应玩家时也要考虑前面已经说了什么。禁止替玩家发言或编造私聊。返回 JSON {"replies":[{"member":成员编号,"content":"消息正文"}]}。'+
          (ambient?'玩家暂未发言。仅当上文有自然的余话时，让一两位成员简短交流后收住，也可返回空数组。':'回应玩家最后发起的话题；被点名者优先，一般选一至三位最相关的人，向全员提问时可让各位分别回应。可以有人顺着上一位接一句，避免每个人重复同一答案。至少一位发言。')},{role:'user',content:''}];
        if(targets.length)prompt[0].content+=' 本轮点名列出了被 @ 的成员编号。由其中一位先回答，每位被点名者都应接话。';
        prompt[0].content+=' 每条回复可带 sendImage 布尔值。结合前文理解“快给我发”等追问；角色决定现在分享照片、展示作品或答应给一张时，在实际发送者那条标记 sendImage:true，正文写配文。其他成员提到、索要或催人发图时不标记，也不要预先假定图片送达。关闭发图的成员正常文字回应。';
        const budget=Number(api.contextTokens)||8192, maxTokens=Math.min(1000,Math.floor(budget/4));
        const fits=()=>{prompt[1].content=JSON.stringify(brief);return estimateTokens(prompt)+maxTokens+180<=budget;};
        while(!fits()&&brief.聊天记录.length>1)brief.聊天记录.shift();
        if(!fits())for(const c of brief.成员){c.设定=c.设定.slice(0,100);delete c.说话示例;}
        if(!fits())throw fail('上下文空间不足。');
        const result=await completeObject(makeProvider(api,signalController.signal,'groupChat'),prompt,{signal:signalController.signal,purpose:'groupChat',maxTokens,
          validate:v=>Array.isArray(v.replies)&&v.replies.length<=(ambient?2:ids.length+1)&&(ambient||v.replies.length>0)&&v.replies.every(r=>Number.isInteger(r?.member)&&cards[r.member-1]&&validText(r.content,1200))
            &&(!targets.length||targets.includes(v.replies[0]?.member)&&targets.every(n=>v.replies.some(r=>r.member===n)))});
        clearTimeout(timer);
        const history=recent.map(m=>({role:m.role,content:m.name+'：'+m.content,...m.配图&&{metadata:{media:{label:m.配图}}}}));
        for(const r of result.replies){
          const card=cards[r.member-1];
          let content=r.content.trim(),asset;
          const visual=visualConversation(history)||recent.some(m=>m.配图);
          const offered=offersImage(content,visual)||visual&&/一张[，,、 ]*(?:就|只(?:有|给)?)[一1]张/.test(content);
          if(r.sendImage===true||r.sendImage!==false&&offered||cleanCaption(content)!==content){
            // ComfyUI may need longer than the text-planning lease.
            if(stopped||!db.prepare('UPDATE chat_groups SET lease_until=? WHERE id=? AND token=?').run(now()+13*60000,id,token).changes)return;
            const signal=AbortSignal.any([signalController.signal,AbortSignal.timeout(12*60000)]);
            try{
              const picture=await media?.chat(makeProvider(api,signal,'mediaPlan',card.id),card,history,signal,()=>{},api,content,!ambient,true);
              asset=picture?.asset;
              content=asset?(cleanCaption(content)||picture.caption||asset.label):picture?.caption||noPicture;
            }catch{if(stopped||signalController.signal.aborted)return;content=noPicture;}
          }
          replies.push({card,content,asset});
          history.push({role:'assistant',content:card.name+'：'+content,...asset&&{metadata:{media:asset}}});
        }
      }
      tx(()=>{
        if(stopped||row(id)?.token!==token)return;
        for(const {card,content,asset} of replies){
          if(!members(id).includes(card.id))continue;
          const msg=db.prepare("INSERT INTO group_messages(group_id,role,speaker,name,content,created_at) VALUES(?,'assistant',?,?,?,?)").run(id,card.id,card.name,content,now());
          if(asset)db.prepare('INSERT INTO group_message_details(message_id,media_id) VALUES(?,?)').run(Number(msg.lastInsertRowid),asset.id);
        }
        db.prepare("UPDATE chat_groups SET status='idle',token=NULL,lease_until=0,ambient_at=? WHERE id=?").run(!ambient&&group.ambient?ambientTime(now()):0,id);
      });
    }catch{
      if(!stopped)db.prepare('UPDATE chat_groups SET status=?,token=NULL,lease_until=0,ambient_at=0 WHERE id=? AND token=?').run(ambient?'idle':'failed',id,token);
    }finally{clearTimeout(timer);controllers.delete(signalController);}
  }
  function upcoming(){
    return db.prepare(`SELECT id,MAX(lease_until,CASE WHEN status='pending' THEN 1 ELSE ambient_at END) AS due FROM chat_groups
      WHERE status='pending' OR (status='idle' AND ambient=1 AND ambient_at>0) ORDER BY due LIMIT 1`).get();
  }
  return {list,history,save,dissolve,send,retry,run,nextDelay(){const next=upcoming();return next?Math.max(1000,next.due-now()):0;},
    async tick(){const next=upcoming();if(next&&next.due<=now())await run(next.id);},
    stop(){stopped=true;for(const c of controllers.keys())c.abort();}};
}
