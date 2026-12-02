import {relationshipStore,relationshipRules} from './relationship.js';
import {personaLimit} from './public/character-profile.js';
import {drawingTag} from './visual-identity.js';
import {generateCharacterDraft,characterSources,draftBrief,retryDraftPortrait} from './character-draft.js';
import http from 'node:http';
import {trackingStore} from './tracking.js';
import {usageLedger} from './usage.js';
import {backupService} from './backup.js';
import {messageSplitter, naturalParts, exampleFields} from './natural.js';
import {completeObject} from './structured.js';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createStore, defaults, prepareContext, extractionInput, parseExtracted } from './core.js';
import { provider, completionUrl, listModels } from './provider.js';
import { attachmentStore } from './attachments.js';
import {currentEnvironment} from './capabilities.js';
import {transcribe,synthesize,requireSpeech} from './audio.js';
import {createProactive,validateProactive} from './proactive.js';
import {createMedia} from './media.js';
import {chatReply} from './chat-images.js';
import {createSocial} from './social.js';
import {createGroups} from './groups.js';
import {windowsNotifier} from './desktop/notifications.js';

const root=dirname(fileURLToPath(import.meta.url));
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const text=(v,max,required=false)=>{ if(typeof v!=='string' || v.length>max || (required&&!v.trim())) throw fail(`请填写有效内容（最多 ${max} 字）。`); return v.trim(); };
function avatar(v) { if(['lin','xia','shen','moon',''].includes(v)) return ''; if(typeof v==='string' && v.length<1400000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v; throw fail('头像需为小于 1 MB 的 PNG、JPG 或 WebP 图片。'); }
function player(v) {return {name:text(v.name,40,true),persona:text(v.persona,3000),avatar:avatar(v.avatar || '')};}
function characterDrawingTag(value){
  const input=text(value??'',128),tag=drawingTag(input);
  if(input&&!tag)throw fail('请只填一个英文角色标签，例如 murasaki_shikibu_(fate)。');
  return tag;
}
function portraitRequest(body){
  const c=body.character||{};
  const character={name:text(c.name??'',40),origin:text(c.origin??'',150),appearance:text(c.appearance??'',2200),characterTag:characterDrawingTag(c.characterTag),tagline:text(c.tagline??'',100),persona:text(c.persona??'',personaLimit),greeting:text(c.greeting??'',1500),
    speechExamples:exampleFields({speechExamples:c.speechExamples??[]}).speechExamples,avatar:avatar(c.avatar??'')};
  const brief=draftBrief({mode:'manual',...body.brief}),extra=text(body.extra??'',2000);
  const descriptions=[character.name,character.tagline,character.appearance,character.characterTag,character.persona,character.greeting,...character.speechExamples,extra,
    brief.idea,brief.extra,...brief.speechExamples,...Object.values(brief.choices)];
  if(!character.avatar&&!descriptions.some(value=>value&&value!=='暂时没想好'))throw fail('请先填写一点人物设定或头像描述。');
  return {character,brief,extra};
}
async function readBody(req,limit=2000000) {
  const chunks=[]; let total=0;
  for await (const chunk of req) {total+=chunk.length;if(total>limit)throw fail('提交内容过大。',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString() || '{}');}catch{throw fail('请求格式错误。');}
}
function connection(a,current) {
  if(!['openai','deepseek'].includes(a.provider))throw fail('不支持的服务类型。');
  const baseUrl=text(a.baseUrl,500,true);completionUrl(baseUrl);
  if(a.provider==='deepseek'&&new URL(baseUrl).origin!=='https://api.deepseek.com')throw fail('DeepSeek 官方模式请使用 https://api.deepseek.com。');
  const same=current.provider===a.provider&&completionUrl(current.baseUrl)===completionUrl(baseUrl);
  return {provider:a.provider,baseUrl,apiKey:a.clearKey?'':a.apiKey?text(a.apiKey,1000):same?current.apiKey:''};
}

export function createApp({store=createStore(), allowTestHost=false, loadAsset=file=>readFile(resolve(root,'public',file)), runtimeInfo,notify=()=>{},schedule,makeProvider=provider,fetchAvatar,socialOptions,mediaOptions}={}) {
  const files=attachmentStore(store.db),media=createMedia(store,mediaOptions);
  store.db.exec('CREATE TABLE IF NOT EXISTS conversation_state(character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,learned_seq INTEGER NOT NULL)');
  const busy=new Set(),runs=new Map();
  const relationships=relationshipStore(store);
  const activeCreationRequests=new Set();
  const tracking=trackingStore(store),ledger=usageLedger(store),backups=backupService(store,tracking,media);
  const metered=(config,signal,purpose='chat',characterId=null)=>makeProvider(config,signal,{onUsage:value=>{
    const usagePurpose=purpose==='chat'||value.purpose==='drawingPrompt'?value.purpose||purpose:purpose;
    ledger.record(config,characterId,usagePurpose,value);
  }});
  const controllers=new Set();
  let backgroundTimer, backgroundRun, closed=false;
  const social=createSocial({...socialOptions, store, media, makeProvider:metered});
  const groups=createGroups({store,makeProvider:metered,media});
  const proactive=createProactive({store,tracking,media,makeProvider:(a,s)=>metered(a,s,'proactive'),isBusy:id=>busy.has(id),onMessage:async(c,m,p,presence)=>{
    if(p.notifications&&!(presence.characterId===c.id&&presence.visible&&Date.now()-presence.at<45000))await notify(c,m);
  },onSchedule:reschedule});
  function nextBackgroundDelay() {
    const delays=[proactive.nextDelay(),social.nextDelay(),groups.nextDelay()].filter(delay=>delay>0);
    return delays.length?Math.min(...delays):0;
  }
  function reschedule() {
    if (!closed && !backgroundRun) schedule?.(nextBackgroundDelay());
  }
  function tickBackground() {
    if (closed) return Promise.resolve();
    if (!backgroundRun) {
      backgroundRun=Promise.resolve().then(()=>Promise.allSettled([proactive.tick(),social.tick(),groups.tick()]))
        .then(([contact, feed])=>{
          if (closed) return;
          if (contact.status==='rejected') console.warn('本轮主动联系执行失败，稍后将按排期再试。');
          if (feed.status==='rejected') console.warn('本轮角色动态执行失败，稍后将按排期再试。');
        })
        .finally(()=>{backgroundRun=null;reschedule();});
    }
    return backgroundRun;
  }
  function startProactive() {
    if (backgroundTimer || closed) return;
    backgroundTimer=setInterval(()=>{
      if(backgroundRun)void social.tick(true).catch(()=>console.warn('玩家动态互动暂未完成，将按排期重试。'));
      else tickBackground();
    },15000);
    backgroundTimer.unref?.();
    tickBackground();
  }
  function socialSettings() {
    const ids=store.db.prepare('SELECT id FROM characters').all();
    return {global:social.config(),characters:Object.fromEntries(ids.map(({id})=>[id,social.characterConfig(id)]))};
  }
  function unreadSummary(){
    const authors=store.db.prepare(`SELECT character_id AS characterId, count(*) AS count, sum(reply) AS replies FROM (
      SELECT character_id,0 AS reply FROM social_posts WHERE unread=1
      UNION ALL SELECT p.character_id,1 FROM social_comments c JOIN social_posts p ON p.id=c.post_id WHERE c.unread=1
      UNION ALL SELECT p.character_id,0 FROM social_likes l JOIN social_posts p ON p.id=l.post_id WHERE l.unread=1
    ) GROUP BY character_id`).all();
    return {chats:store.db.prepare('SELECT character_id AS characterId,count(*) AS count,max(seq) AS latest FROM messages WHERE unread=1 GROUP BY character_id').all(),
      social:authors.reduce((sum,r)=>sum+r.count,0),replies:authors.reduce((sum,r)=>sum+r.replies,0),socialAuthors:authors};
  }
  const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  const snapshot=()=>{
    const settings=store.settings();
    const characters=store.characters().map(c=>{
      const last=store.messages(c.id).findLast(m=>m.role!=='notice');
      const preview=last?.role==='assistant'&&!last.metadata?.dialogueFormatted?naturalParts(last.content,settings.api.naturalChat).at(-1):last?.content;
      const lastMessage=preview||(last?.metadata?.media?'['+last.metadata.media.label+']':'');
      return {...c,lastMessage,memoryCount:store.memories(c.id).length};
    });
    return {settings:{...settings,media:media.config(),proactive:proactive.config(),api:{...settings.api,apiKey:undefined,hasKey:Boolean(settings.api.apiKey)}},characters,groups:groups.list()};
  };
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host=req.headers.host || '';
      if(!allowTestHost && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))throw fail('仅允许本机访问。',403);
      const url=new URL(req.url,`http://${host}`), path=url.pathname;
      if(req.headers.origin && req.headers.origin!==`http://${host}`)throw fail('不允许跨站请求。',403);
      if(path.startsWith('/api/') && req.method!=='GET' && req.headers['x-companion']!=='1')throw fail('请求来源无效。',403);
      if(path==='/api/groups'&&req.method==='GET')return json(res,groups.list());
      if(path==='/api/groups'&&req.method==='POST')return json(res,groups.save(await readBody(req)),201);
      const groupRoute=path.match(/^\/api\/groups\/([\w-]+)(?:\/(messages|retry))?$/);
      if(groupRoute){
        const [,id,action]=groupRoute;
        if(!action&&req.method==='GET')return json(res,groups.history(id,url.searchParams.has('before')?Number(url.searchParams.get('before')):null));
        if(!action&&req.method==='PUT')return json(res,groups.save(await readBody(req),id));
        if(!action&&req.method==='DELETE'){
          const result=groups.dissolve(id);
          reschedule();
          return json(res,result);
        }
        if(action&&req.method==='POST'){
          if(action==='messages')groups.send(id,await readBody(req));else groups.retry(id);
          void groups.run(id).then(reschedule).catch(()=>{});
          return json(res,groups.history(id),202);
        }
      }
      if(path==='/api/media/workflow'&&req.method==='GET')return json(res,media.workflow());
      if(path==='/api/media/settings'&&req.method==='PUT')return json(res,media.configure(await readBody(req,8*1024*1024)));
      function stickerOwner(){
        const owner=url.searchParams.get('characterId');
        if(owner!==null&&!store.character(owner))throw fail('找不到这个角色。',404);
        return owner;
      }
      if(path==='/api/media/library'){
        if(req.method==='GET')return json(res,media.list(stickerOwner()));
        if(req.method==='POST')return json(res,await media.upload(req,url.searchParams.get('label'),url.searchParams.get('kind')||'sticker',stickerOwner()),201);
      }
      const assetRoute=path.match(/^\/api\/media\/([a-f0-9]{64})\/(file|favorite)$/);
      if(assetRoute?.[2]==='file'&&req.method==='GET'){
        const asset=media.file(assetRoute[1]);if(!asset)throw fail('找不到图片。',404);
        res.writeHead(200,{'Content-Type':asset.mime,'Content-Length':asset.bytes.length});return res.end(Buffer.from(asset.bytes));
      }
      if(assetRoute?.[2]==='favorite'&&req.method==='PUT'){
        const {saved}=await readBody(req);if(typeof saved!=='boolean')throw fail('收藏状态无效。');
        return json(res,media.favorite(assetRoute[1],saved,stickerOwner()));
      }
      if(path==='/api/desktop-instance' && req.method==='GET' && runtimeInfo)return json(res,runtimeInfo);
      if(path==='/api/usage'&&req.method==='GET')return json(res,ledger.summary());
      if(path==='/api/usage/pricing'&&req.method==='PUT'){
        const b=await readBody(req),settings=store.settings();
        for(const k of ['input','output','cached'])if(!Number.isFinite(b[k])||b[k]<0||b[k]>100000)throw fail('请输入有效的每百万 token 单价。');
        settings.pricing??={};const a=settings.api;settings.pricing[a.provider+'|'+a.baseUrl+'|'+a.model]={input:b.input,output:b.output,cached:b.cached};store.saveSettings(settings);return json(res,ledger.summary());
      }
      if(path==='/api/backup/export'&&req.method==='POST')return json(res,backups.exportData(await readBody(req)));
      if(path==='/api/backup/preview'&&req.method==='POST')return json(res,backups.preview(await readBody(req,128*1024*1024)));
      if(path==='/api/backup/import'&&req.method==='POST'){
        const data=await readBody(req,128*1024*1024);if(busy.size)throw fail('请等待当前对话结束后再导入。',409);
        const result=backups.importData(data);reschedule();return json(res,result);
      }
      if(path==='/api/state' && req.method==='GET')return json(res,snapshot());
      if(path==='/api/unread' && req.method==='GET')return json(res,unreadSummary());
      if(path==='/api/unread/replies' && req.method==='GET'){
        const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
        if(!Number.isSafeInteger(before)||before<1)throw fail('分页参数无效。');
        return json(res,store.db.prepare(`SELECT c.id,c.character_id AS characterId,c.post_id AS postId,c.content,
          substr(coalesce(parent.content,p.content),1,160) AS original,c.created_at AS createdAt
          FROM social_comments c JOIN social_posts p ON p.id=c.post_id LEFT JOIN social_comments parent ON parent.id=c.reply_to
          WHERE c.unread=1 AND c.id<? ORDER BY c.id DESC LIMIT 51`).all(before));
      }
      if(path==='/api/unread/read' && req.method==='POST'){
        const {chat=[],social:comments=[],post=[],like=[]}=await readBody(req);
        const receipts=[
          ['messages','id',chat,id=>typeof id==='string'&&id.length<=100],
          ['social_comments','id',comments,Number.isSafeInteger],
          ['social_posts','id',post,Number.isSafeInteger],
          ['social_likes',"(post_id||':'||character_id)",like,id=>typeof id==='string'&&id.length<=160]
        ];
        for(const [, ,ids,valid] of receipts){
          if(!Array.isArray(ids)||ids.length>200||ids.some(id=>!valid(id)||(typeof id==='number'&&id<1)))throw fail('已读标记无效。');
        }
        for(const [table,key,ids] of receipts){
          if(ids.length)store.db.prepare('UPDATE '+table+' SET unread=0 WHERE unread=1 AND '+key+' IN ('+ids.map(()=>'?').join(',')+')').run(...ids);
        }
        return json(res,unreadSummary());
      }
      if(path==='/api/social/posts' && req.method==='POST'){
        const body=await readBody(req);
        const id=social.playerPost(body?.content,body?.mediaId);reschedule();return json(res,{id},201);
      }
      const socialPost=path.match(/^\/api\/social\/posts\/(\d+)$/);
      if(socialPost && req.method==='GET')return json(res,social.post(Number(socialPost[1])));
      const interaction=path.match(/^\/api\/social\/posts\/(\d+)\/(comments|like)$/);
      if(interaction && req.method===(interaction[2]==='like'?'PUT':'POST')){
        const post=social.playerInteraction(Number(interaction[1]),interaction[2],await readBody(req));
        reschedule();return json(res,post);
      }
      if(path==='/api/social/feed' && req.method==='GET'){
        const numberParam=(key,fallback)=>{
          if(!url.searchParams.has(key))return fallback;
          const value=Number(url.searchParams.get(key));
          if(!Number.isSafeInteger(value)||value<1)throw fail('动态列表分页参数无效。');
          return value;
        };
        const scope=url.searchParams.get('scope')??'all';
        if(!['all','mine'].includes(scope))throw fail('请选择有效的动态范围。');
        return json(res,social.feed({characterId:url.searchParams.get('characterId'),mine:scope==='mine',
          before:numberParam('before',undefined),limit:numberParam('limit',20)}));
      }
      if(path==='/api/social/settings' && req.method==='GET')return json(res,socialSettings());
      if(path==='/api/social/settings' && req.method==='PUT'){
        social.updateConfig(await readBody(req));reschedule();return json(res,socialSettings());
      }
      if(path==='/api/proactive/test-notification'&&req.method==='POST') {
        const c=store.characters()[0];if(!c)throw fail('先创建一个角色，再测试通知。');await notify(c,{id:randomUUID(),content:'通知已开启，点这里进入聊天。'});return json(res,{ok:true});
      }
      if(path==='/api/proactive/settings'&&req.method==='PUT') {
        const value=validateProactive(await readBody(req)),s=store.settings(),previous=proactive.config();s.proactive=value;store.saveSettings(s);
        if(previous.idleMinHours!==value.idleMinHours||previous.idleMaxHours!==value.idleMaxHours)proactive.reconfigure();else reschedule();return json(res,snapshot());
      }
      if(path==='/api/proactive/presence'&&req.method==='POST') {
        const b=await readBody(req);proactive.touch({characterId:typeof b.characterId==='string'?b.characterId:'',visible:b.visible===true,typing:b.typing===true});return json(res,{ok:true});
      }
      if(path==='/api/proactive/updates'&&req.method==='GET') {
        const after=Math.max(0,Number(url.searchParams.get('after'))||0);
        const rows=store.db.prepare("SELECT seq,character_id,metadata FROM messages WHERE seq>? AND role='assistant' ORDER BY seq").all(after);
        return json(res,{cursor:store.db.prepare('SELECT MAX(seq) AS seq FROM messages').get().seq||0,characters:[...new Set(rows.filter(r=>JSON.parse(r.metadata).proactive).map(r=>r.character_id))]});
      }
      if(path==='/api/preferences' && req.method==='PUT') {
        const b=await readBody(req),s=store.settings();
        for(const k of ['webSearch','readUrl','thinking','showReasoning','showConsulted','autoMemory','naturalChat','trackProgress','relationshipUpdates'])if(k in b){if(typeof b[k]!=='boolean')throw fail('开关格式错误。');s.api[k]=b[k];}
        if('sendKey' in b){if(!['enter','modifier'].includes(b.sendKey))throw fail('发送快捷键无效。');s.api.sendKey=b.sendKey;}
        if('messageSize' in b){if(!['standard','large'].includes(b.messageSize))throw fail('聊天字号无效。');s.api.messageSize=b.messageSize;}
        if('thinkingEffort' in b){if(!['low','high','max'].includes(b.thinkingEffort))throw fail('思考强度无效。');s.api.thinkingEffort=b.thinkingEffort;}
        if('voice' in b){if(!['stella','tide'].includes(b.voice))throw fail('音色无效。');s.api.voice=b.voice;}
        store.saveSettings(s);return json(res,snapshot());
      }
      if(path==='/api/transcribe' && req.method==='POST') {
        const config=store.settings().api;requireSpeech(config);
        const controller=new AbortController();controllers.add(controller);res.on('close',()=>{if(!res.writableEnded)controller.abort();});
        try {const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>8*1024*1024)throw fail('录音不能超过 8 MB。',413);chunks.push(chunk);}return json(res,await transcribe(config,Buffer.concat(chunks),controller.signal));}
        finally {controllers.delete(controller);}
      }
      if(path==='/api/models' && req.method==='POST') {
        const body=await readBody(req);
        const api=connection(body,store.settings().api);
        // Connection checks never persist the supplied credential or modify saved settings.
        return json(res,{models:await listModels(api)});
      }
      if(path==='/api/settings' && req.method==='PUT') {
        const body=await readBody(req), current=store.settings();
        if(body.player)current.player=player(body.player);
        if(body.api) {
          const a=body.api;
          const credentials=connection(a,current.api);
          const contextTokens=Number(a.contextTokens), outputTokens=a.outputTokens==null||a.outputTokens===''?null:Number(a.outputTokens);
          if(!Number.isSafeInteger(contextTokens)||contextTokens<4096||contextTokens>10000000||outputTokens!==null&&(!Number.isSafeInteger(outputTokens)||outputTokens<1||outputTokens>=contextTokens-256))throw fail('上下文至少 4096；回复长度留空为自动，手动设置时必须小于上下文上限。');
          const models=Array.isArray(a.models)?a.models.slice(0,1000).filter(m=>typeof m.id==='string'&&m.id.length<=120).map(m=>({id:m.id,name:typeof m.name==='string'?m.name.slice(0,160):m.id,contextTokens:Number.isSafeInteger(m.contextTokens)&&m.contextTokens>0?m.contextTokens:null,maxOutputTokens:Number.isSafeInteger(m.maxOutputTokens)&&m.maxOutputTokens>0?m.maxOutputTokens:null})):[];
          const model=text(a.model,120,true), selected=models.find(m=>m.id===model);
          if(selected?.maxOutputTokens&&outputTokens>selected.maxOutputTokens)throw fail('回复长度超过所选模型的输出上限。');
          current.api={...current.api,...credentials,model,contextTokens,outputTokens,models,autoMemory:Boolean(a.autoMemory)};
        }
        store.saveSettings(current);reschedule();return json(res,snapshot());
      }
      if(path==='/api/test' && req.method==='POST') {
        const p=metered(store.settings().api,undefined,'test');
        await p.complete([{role:'user',content:'Reply with OK.'}],{maxTokens:128});return json(res,{ok:true});
      }
      if(['/api/character-draft','/api/character-avatar','/api/character-avatar/search'].includes(path)&&req.method==='POST'){
        const body=await readBody(req),config=store.settings().api;
        const search=path==='/api/character-avatar/search';
        if(!search&&(!config.apiKey||!config.model))throw fail('请先连接 API 并选择模型。');
        const portrait=path==='/api/character-avatar';
        if(activeCreationRequests.has(path))throw fail(search?'正在查找头像，请稍候。':portrait?'头像正在生成，请稍候。':'角色草稿正在生成，请稍候。',409);
        const controller=new AbortController(),{signal}=controller;
        activeCreationRequests.add(path);controllers.add(controller);
        res.on('close',()=>{if(!res.writableEnded)controller.abort();});
        try{
          if(search){
            const p=config.apiKey&&config.model?metered({...config,thinking:false,webSearch:false,readUrl:false},signal,'character'):null;
            return json(res,await retryDraftPortrait(body,p,signal,fetchAvatar));
          }
          if(portrait){
            const p=metered({...config,thinking:false,webSearch:false,readUrl:false},signal,'drawingPrompt');
            return json(res,{avatar:await media.drawAvatar(portraitRequest(body),p,config,signal)});
          }
          return json(res,await generateCharacterDraft({config,body,makeProvider:a=>metered(a,signal,'character'),signal,fetchAvatar}));
        }finally{activeCreationRequests.delete(path);controllers.delete(controller);}
      }
      if(path==='/api/characters' && req.method==='POST') {
        const body=await readBody(req);
        const c={id:randomUUID(),name:text(body.name,40,true),origin:text(body.origin??'',150),appearance:text(body.appearance??'',2200),characterTag:characterDrawingTag(body.characterTag),tagline:text(body.tagline || '',100),persona:text(body.persona,personaLimit,true),...exampleFields(body),greeting:text(body.greeting || '',1500),avatar:avatar(body.avatar || ''),color:['sage','rose','blue','plum'].includes(body.color)?body.color:'plum',playerOverride:null,sources:characterSources(body.sources),proactiveEnabled:body.proactiveEnabled===true};
        const greetings=naturalParts(c.greeting,store.settings().api.naturalChat);
        store.db.exec('BEGIN');
        try {
          store.saveCharacter(c);
          for(const line of greetings)store.addMessage(c.id,'assistant',line,{greeting:true,dialogueFormatted:true});
          store.db.exec('COMMIT');
        } catch(error) {store.db.exec('ROLLBACK');throw error;}
        reschedule();return json(res,c,201);
      }
      const match=path.match(/^\/api\/characters\/([^/]+)(?:\/(messages|memories|chat|context|attachments|speech|proactive|tracking|relationship|social)(?:\/([^/]+))?)?$/);
      if(match) {
        const [,id,resource,item]=match, c=store.character(id);
        if(!c)throw fail('角色不存在。',404);
        if(resource==='social' && !item && req.method==='PUT'){
          social.updateCharacter(id,await readBody(req));reschedule();return json(res,socialSettings());
        }
        if(resource==='relationship'&&req.method==='GET')return json(res,relationships.get(id));
        if(resource==='relationship'&&['PUT','DELETE'].includes(req.method)){
          if(busy.has(id))throw fail('请等待本轮对话结束。',409);
          if(req.method==='DELETE'){relationships.remove(id);proactive.cancel(id);return json(res,{ok:true});}
          const value=relationships.save(id,await readBody(req));proactive.cancel(id);return json(res,value);
        }
        if(resource==='tracking'&&req.method==='GET')return json(res,tracking.list(id));
        if(resource==='tracking'&&req.method==='PUT'&&item){
          if(busy.has(id))throw fail('请等待当前对话结束。',409);
          const old=tracking.list(id,true).find(t=>t.id===item);if(!old)throw fail('事项不存在。',404);
          const b=await readBody(req);if(!['active','completed','cancelled'].includes(b.status))throw fail('事项状态无效。');
          const result=tracking.put(id,{key:old.item_key,title:old.title,progress:text(b.progress||old.progress,500,true),status:b.status,evidence:'用户手动更新'},null,{manual:true});proactive.cancel(id);return json(res,result);
        }
        if(resource==='proactive'&&req.method==='GET')return json(res,{events:proactive.events(id),error:proactive.state(id).lastError||''});
        if(resource==='proactive'&&req.method==='DELETE'&&item){proactive.cancelEvent(id,item);return json(res,{ok:true});}
        if(resource==='speech'&&req.method==='POST'&&item) {
          const m=store.messages(id).find(m=>m.id===item&&m.role==='assistant');if(!m)throw fail('回复不存在。',404);
          const b=await readBody(req),controller=new AbortController();controllers.add(controller);res.on('close',()=>{if(!res.writableEnded)controller.abort();});
          try {
            const api=store.settings().api;
            const parts=m.metadata?.dialogueFormatted?[m.content]:naturalParts(m.content,api.naturalChat);
            if(b.part!==undefined&&(!Number.isInteger(b.part)||!parts[b.part]))throw fail('这段回复不存在。',400);
            const audio=await synthesize(api,b.part===undefined?parts.join('\n\n'):parts[b.part],b.index??0,controller.signal);res.writeHead(200,{'Content-Type':'audio/wav','X-Audio-Chunks':String(audio.total)});return res.end(audio.bytes);}
          finally {controllers.delete(controller);}
        }
        if(resource==='attachments'&&req.method==='POST'&&item){
          const a=files.get(id,item);if(a?.kind!=='image'||!a.messageId)throw fail('找不到已发送的图片。',404);
          return json(res,media.put({bytes:a.bytes,label:a.name.replace(/\.[^.]+$/,''),kind:'sticker'},true,stickerOwner()),201);
        }
        if(req.method!=='GET' && resource!=='chat' && busy.has(id))throw fail('这个角色正在回复或整理记忆，请稍后再试。',409);
        if(resource==='attachments') {
          if(req.method==='POST'&&!item)return json(res,await files.upload(id,req,url.searchParams.get('name'),store.settings().api),201);
          if(req.method==='GET'&&!item)return json(res,files.drafts(id));
          if(req.method==='GET'&&item){
            const a=files.get(id,item);if(!a)throw fail('附件不存在。',404);
            res.writeHead(200,{'Content-Type':a.mime,'Content-Length':a.size,'Content-Disposition':`${a.kind==='image'?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(a.name)}`});return res.end(a.bytes);
          }
          if(req.method==='DELETE'&&item){files.remove(id,item);return json(res,{ok:true});}
        }
        if(!resource && req.method==='PUT') {
          const b=await readBody(req);
          const updated={...c};
          for(const [key,max] of Object.entries({name:40,origin:150,appearance:2200,tagline:100,persona:personaLimit,greeting:1500}))if(key in b)updated[key]=text(b[key],max,['name','persona'].includes(key));
          if('characterTag' in b)updated.characterTag=characterDrawingTag(b.characterTag);
          if((updated.name!==c.name||updated.origin!==c.origin)&&updated.characterTag===c.characterTag)updated.characterTag='';
          if('examples' in b||'speechExamples' in b){
            delete updated.speechExamples;
            Object.assign(updated,exampleFields(b));
          }
          if('avatar' in b)updated.avatar=avatar(b.avatar);
          if('sources' in b)updated.sources=characterSources(b.sources);
          if('playerOverride' in b)updated.playerOverride=b.playerOverride===null?null:player(b.playerOverride);
          if('proactiveEnabled' in b){if(typeof b.proactiveEnabled!=='boolean')throw fail('主动联系开关格式错误。');updated.proactiveEnabled=b.proactiveEnabled;}
          store.saveCharacter(updated);if(c.proactiveEnabled&&!updated.proactiveEnabled)proactive.reset(id);reschedule();return json(res,updated);
        }
        if(!resource && req.method==='DELETE'){proactive.cancel(id);store.db.prepare('DELETE FROM characters WHERE id=?').run(id);reschedule();return json(res,{ok:true});}
        if(resource==='messages' && req.method==='GET')return json(res,store.messages(id));
        if(resource==='messages' && item && req.method==='DELETE'){
          const last=store.messages(id).filter(m=>m.role!=='notice').at(-1);
          if(last?.role!=='user'||last.id!==item)throw fail('只能编辑最后一条尚未完成的消息。',409);
          if(files.drafts(id).length)throw fail('请先移除输入框中尚未发送的附件，再编辑上一条消息。',409);
          store.db.exec('BEGIN');
          try{
            store.db.prepare('UPDATE attachments SET message_id=NULL WHERE character_id=? AND message_id=?').run(id,item);
            store.db.prepare('DELETE FROM messages WHERE character_id=? AND id=?').run(id,item);
            store.db.exec('COMMIT');
          }catch(error){store.db.exec('ROLLBACK');throw error;}
          return json(res,{content:last.content,attachments:files.drafts(id),media:last.metadata?.media});
        }
        if(resource==='context' && req.method==='GET')return json(res,{summary:store.summary(id),messageCount:store.messages(id).filter(m=>m.role!=='notice').length});
        if(resource==='memories' && req.method==='GET')return json(res,store.memories(id));
        if(resource==='memories' && req.method==='POST') {
          const b=await readBody(req);const value=store.saveMemory(id,{key:`manual_${randomUUID()}`,title:text(b.title,50,true),content:text(b.content,500,true),category:text(b.category || '其他',20),source:'manual',evidence:''});return json(res,value,201);
        }
        if(resource==='memories' && item) {
          const memory=store.db.prepare('SELECT * FROM memories WHERE id=? AND character_id=?').get(item,id);
          if(!memory)throw fail('记忆不存在。',404);
          if(req.method==='DELETE'){store.db.prepare('DELETE FROM memories WHERE id=? AND character_id=?').run(item,id);return json(res,{ok:true});}
          if(req.method==='PUT'){const b=await readBody(req);const value=store.saveMemory(id,{key:memory.key,title:text(b.title,50,true),content:text(b.content,500,true),category:text(b.category || '其他',20),source:'manual',evidence:memory.evidence});return json(res,value || memory);}
        }
        if(resource==='chat' && req.method==='POST') {
          const b=await readBody(req), settings=store.settings();
          if(!settings.api.apiKey || !settings.api.model)throw fail('先连接你的模型，再开始聊天。',422);
          // Acquire after reading request body as parallel submissions can finish at different times.
          if(busy.has(id)){if(!settings.api.naturalChat)throw fail('这个角色正在回复，请稍后再试。',409);const old=runs.get(id);old?.controller.abort();await old?.done;if(busy.has(id))throw fail('正在接收补充，请稍后再发。',409);}
          busy.add(id);
          proactive.userArrived(id);
          const controller=new AbortController();controllers.add(controller);
          let release;const done=new Promise(resolve=>release=resolve);runs.set(id,{controller,done});
          res.on('close',()=>{if(!res.writableEnded)controller.abort();});
          let userMessage;
          try {
            const history=store.messages(id).filter(m=>m.role!=='notice');
            store.db.prepare('INSERT OR IGNORE INTO conversation_state VALUES(?,?)').run(id,history.at(-1)?.seq||0);
            if(b.retryId) {userMessage=history.at(-1);if(userMessage?.role!=='user'||userMessage.id!==b.retryId)throw fail('只能重试最后一条尚未完成的对话。');}
            else {
              if(!settings.api.naturalChat&&history.at(-1)?.role==='user')throw fail('上一条消息尚未完成，请先重试。',409);
              const batch=Array.isArray(b.messages)?b.messages:[b];
              if(!batch.length||batch.length>20||(!settings.api.naturalChat&&batch.length>1))throw fail('本轮消息数量无效。');
              const prepared=batch.map(row=>{const attachments=files.validate(id,row.attachmentIds||[],settings.api);const asset=row.mediaId?{...media.saved(row.mediaId),kind:'sticker'}:null;return {content:text(row.content||'',12000,!attachments.length&&!asset),attachments,asset};});
              const attachmentIds=prepared.flatMap(row=>row.attachments.map(a=>a.id));if(new Set(attachmentIds).size!==attachmentIds.length)throw fail('同一附件不能重复发送。');
              store.db.exec('BEGIN');try{for(const row of prepared){userMessage=store.addMessage(id,'user',row.content,{attachments:row.attachments,...row.asset&&{media:row.asset}});files.bind(id,row.attachments.map(a=>a.id),userMessage.id);}store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}

            }
            res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'});
            const emit=(type,data)=>{if(!res.destroyed)res.write(JSON.stringify({type,...data})+'\n');};
            const newUsers=store.messages(id).filter(m=>m.role==='user'&&m.seq>(history.at(-1)?.seq||0));
            for(const message of newUsers.length?newUsers:[userMessage])emit('user',{message});
            if(settings.api.naturalChat){
              emit('status',{message:'等你说完…'});
              await new Promise((resolve,reject)=>{const stop=()=>{clearTimeout(timer);reject(new DOMException('已收到补充','AbortError'));};const timer=setTimeout(()=>{controller.signal.removeEventListener('abort',stop);resolve();},1200);controller.signal.addEventListener('abort',stop,{once:true});if(controller.signal.aborted)stop();});
            }
            const p=metered(settings.api,controller.signal,'chat',id);
            const through=store.summary(id)?.through_seq||0;
            const liveHistory=await files.hydrate(id,store.messages(id).filter(m=>m.seq>through&&m.role!=='notice'),settings.api,controller.signal,message=>emit('status',{message}));
            const environment=currentEnvironment(b.timeZone,b.timezoneOffset);
            const context=await prepareContext(store,c,settings,(messages,options)=>p.complete(messages,{...options,purpose:options?.purpose||'summary'}),data=>emit('compact',data),liveHistory,environment,tracking.list(id).filter(t=>{const q=userMessage.content;return /那|之前|结果|进展|后来/.test(q)||[...t.title].some((_,i)=>q.includes(t.title.slice(i,i+2))&&t.title.slice(i,i+2).length===2);}).slice(0,4),media.choices('',id).actions.length>1);
            emit('context',context.stats);
            const turnId=randomUUID(),parts=[];let current='';
            const commitPart=(metadata={})=>{if(controller.signal.aborted||!current.trim())return;const saved=store.addMessage(id,'assistant',current.trim(),{dialogueFormatted:true,turnId,turnIndex:parts.length,...metadata});parts.push(saved);emit('reply',{message:saved});current='';};
            const splitter=messageSplitter(text=>{if(controller.signal.aborted)return;if(!current&&text)emit('part',{});current+=text;emit('delta',{text});},()=>commitPart(),settings.api.naturalChat);
            const planner=metered({...settings.api,thinking:false,webSearch:false,readUrl:false},controller.signal,'mediaPlan',id);
            const result=await chatReply({provider:p,messages:context.messages,history:liveHistory,
              chooseImage:offered=>media.chat(planner,c,liveHistory,controller.signal,message=>emit('status',{message}),settings.api,offered),
              onText:text=>splitter.push(text),onEvent:event=>emit(event.type,event)});
            if(controller.signal.aborted)throw new DOMException('已停止','AbortError');
            splitter.end();
            // Provider annotation offsets refer to the entire output. Preserve source links without false inline positions for multi-bubble turns.
            const meta={...result.metadata,finishReason:result.finishReason,turnParts:parts.length+(current.trim()?1:0),providerContent:result.content};if((parts.length||current.trim()!==result.content)&&meta.citations)meta.citations=meta.citations.map(({start,end,...source})=>source);
            if(current.trim())commitPart(meta);
            else if(parts.length){const last=parts.at(-1);last.metadata={...last.metadata,...meta};store.db.prepare('UPDATE messages SET metadata=? WHERE id=?').run(JSON.stringify(last.metadata),last.id);emit('reply-update',{message:last});}
            const assistant=parts.at(-1);if(!assistant)throw new Error('模型没有返回正文。');
            if(result.finishReason==='length')emit('warning',{message:'本条回复已达到输出上限。'});
            const learned=store.db.prepare('SELECT learned_seq FROM conversation_state WHERE character_id=?').get(id)?.learned_seq||0;
            const userBatch=store.messages(id).filter(m=>m.role==='user'&&m.seq>learned&&m.seq<=userMessage.seq);
            const combinedUser={...userMessage,content:userBatch.slice(-20).map(m=>m.content).join('\n').slice(-16000)};
            if((settings.api.autoMemory||settings.api.trackProgress||settings.api.relationshipUpdates)&&combinedUser.content.trim()&&!controller.signal.aborted){
              try{
                const existing=store.memories(id).slice(0,30),dialogue=store.messages(id).filter(m=>['user','assistant'].includes(m.role)).slice(-10).map(m=>({role:m.role,content:m.content.slice(0,2500)}));
                const input=extractionInput(combinedUser.content,existing,dialogue,tracking.list(id).slice(0,30).map(t=>({key:t.item_key,title:t.title,progress:t.progress})));
                if(settings.api.relationshipUpdates){input[0].content+='\n'+relationshipRules;const context=JSON.parse(input[1].content);context.character={name:c.name,persona:c.persona.slice(0,3500)};context.previousRelationship=relationships.get(id);input[1].content=JSON.stringify(context);}
                const {estimateTokens}=await import('./core.js');if(estimateTokens(input)+2500>settings.api.contextTokens)throw new Error('本轮整理内容超出预算，可在记忆库中手动添加。');
                const parsed=await completeObject(p,input,{maxTokens:2300,signal:controller.signal,purpose:'memory',validate:v=>Array.isArray(v.memories)&&(v.tracking===undefined||Array.isArray(v.tracking))});
                if(controller.signal.aborted)throw new DOMException('已停止','AbortError');
                if(settings.api.autoMemory)for(const m of parseExtracted(JSON.stringify(parsed),combinedUser.content)){
                  const saved=store.saveMemory(id,m);if(saved){const note=store.addMessage(id,'notice',`${c.name}记住了：${m.title}`,{memoryId:saved.id});emit('memory',{memory:saved,message:note});}
                }
                if(settings.api.trackProgress)for(const item of (Array.isArray(parsed.tracking)?parsed.tracking:[]).slice(0,5))tracking.put(id,item,combinedUser);
                if(settings.api.relationshipUpdates)relationships.learn(id,parsed.relationship,combinedUser);
                store.db.prepare('UPDATE conversation_state SET learned_seq=? WHERE character_id=?').run(userMessage.seq,id);
              }catch(error){if(!controller.signal.aborted)emit('warning',{message:'回复已保存，本轮记忆、事项与印象暂未整理成功。可在资料中查看并手动补充。'});}
            }
            if(c.proactiveEnabled&&!controller.signal.aborted)await proactive.plan(c,combinedUser,{...assistant,content:parts.map(m=>m.content).join('\n')},controller.signal);
            emit('done',{});res.end();
          } catch(error) {
            if(res.headersSent) {if(!res.destroyed)res.end(JSON.stringify({type:'error',message:controller.signal.aborted?'已停止生成，消息已保留，可重试。':error.message})+'\n');}
            else throw error;
          } finally {busy.delete(id);controllers.delete(controller);proactive.userFinished(id);runs.delete(id);release();}
          return;
        }
      }
      if(path.startsWith('/api/'))throw fail('接口不存在。',404);
      if(req.method!=='GET')throw fail('不支持此请求。',405);
      const staticFiles={'/':'index.html','/app.js':'app.js','/dialogue.js':'dialogue.js','/media-ui.js':'media-ui.js','/comfy-workflow.js':'comfy-workflow.js','/chat-features.js':'chat-features.js','/proactive-ui.js':'proactive-ui.js','/companion-ui.js':'companion-ui.js','/character-studio.js':'character-studio.js','/studio-chapters.js':'studio-chapters.js','/character-profile.js':'character-profile.js','/unread-ui.js':'unread-ui.js','/group-ui.js':'group-ui.js','/social-ui.js':'social-ui.js','/style.css':'style.css','/studio.css':'studio.css','/social.css':'social.css','/avatars.svg':'avatars.svg'};
      const file=staticFiles[path];if(!file)throw fail('页面不存在。',404);
      const bytes=await loadAsset(file);
      res.writeHead(200,{'Content-Type':{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[extname(file)]});res.end(bytes);
    }catch(error){if(!res.headersSent)json(res,{error:error.message || '操作失败，请重试。'},error.status || 400);else res.end();}
  });
  return {server,store,proactive,social,startProactive,tickBackground,close:()=>{closed=true;clearInterval(backgroundTimer);proactive.stop();social.stop();groups.stop();for(const c of controllers)c.abort();server.close();}};
}

async function startLocal() {
  const port=Number(process.env.PORT || 3210);
  if(!Number.isInteger(port) || port<0 || port>65535)throw new Error('PORT 需要是 0 到 65535 之间的整数。');
  const data=resolve(root,process.env.BETWEEN_DATA_DIR || 'data');await mkdir(data,{recursive:true});
  const app=createApp({store:createStore(resolve(data,'between.sqlite')),notify:windowsNotifier(()=>`http://127.0.0.1:${app.server.address().port}`)});
  function failedToListen(error){
    app.store.db.close();
    console.error(error.code==='EADDRINUSE'?`端口 ${port} 已被占用。请关闭占用该端口的旧版此间或其他服务，再重新启动。`:error.message);
    process.exitCode=1;
  }
  app.server.once('error',failedToListen);
  app.server.listen(port,'127.0.0.1',()=>{
    app.server.off('error',failedToListen);
    app.startProactive();
    const url=`http://127.0.0.1:${app.server.address().port}`;
    console.log(`此间 Between 已启动：${url}\n数据保存在 ${data}\n按 Ctrl+C 停止。`);
    if(process.argv.includes('--open')){
      const [command,args]=process.platform==='win32'?['rundll32.exe',['url.dll,FileProtocolHandler',url]]:process.platform==='darwin'?['open',[url]]:['xdg-open',[url]];
      execFile(command,args,{windowsHide:true},error=>{if(error)console.error(`无法自动打开浏览器，请访问：${url}`);});
    }
  });
  process.on('SIGINT',()=>{app.close();process.exit(0);});
}
if(!globalThis.BETWEEN_EMBEDDED && process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))startLocal().catch(error=>{console.error(error.message);process.exitCode=1;});
