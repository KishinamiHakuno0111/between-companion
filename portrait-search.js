import {readProviderAvatar} from './character-avatar.js';
import {publicImageRequest,supportsPublicImageHosts} from './public-image-request.js';
import {readPortraitText,webPortraitCandidates} from './portrait-web.js';

const agent='BetweenCompanion (https://github.com/KishinamiHakuno0111/between-companion)';
const identityKey=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

function identityNames(subject){
  return [...new Set([subject.query,subject.name,...(subject.aliases||[])]
    .filter(value=>typeof value==='string'&&value.trim()&&value.length<=100).map(name=>name.trim()))];
}

// A display name may include a disambiguating identity, e.g. “琪琪（Kiki）”.
// Keep that evidence when a provider chooses only the common nickname as its query.
function displayIdentity(subject){
  const full=subject.name.normalize('NFKC');
  const main=identityKey(full.split('(')[0]);
  const qualifiers=[...full.matchAll(/\(([^)]*)(?:\)|$)/g)].flatMap(match=>{
    const quoted=[...match[1].matchAll(/[“「『"]([^”」』"]+)[”」』"]/g)].map(part=>part[1]);
    return quoted.length?quoted:match[1].split(/[/／、，,|]/);
  }).flatMap(label=>[
    identityKey(label),...(label.match(/[A-Za-z][A-Za-z0-9-]{2,}/g)||[]).map(identityKey)
  ]).filter(key=>key.length>=2&&key!==main);
  return {main,qualifiers:[...new Set(qualifiers)]};
}

function queryWords(text){
  return text.normalize('NFKC').replace(/[A-Za-z0-9]+/g,' $& ').match(/[\p{L}\p{N}]+/gu)||[];
}

async function within(signal,milliseconds,operation){
  const limit=AbortSignal.timeout(milliseconds);
  const bounded=signal?AbortSignal.any([signal,limit]):limit;
  try{
    bounded.throwIfAborted();
    const result=await operation(bounded);
    bounded.throwIfAborted();
    return result;
  }catch{
    signal?.throwIfAborted();
    return null;
  }
}

async function catalogJson(request,url,signal,body){
  const options={signal,redirect:'manual',credentials:'omit',headers:{'User-Agent':agent,Accept:'application/json'}};
  if(body){
    options.method='POST';
    options.headers['Content-Type']='application/json';
    options.body=JSON.stringify(body);
  }
  const response=await request(new URL(url),options);
  if(!response.ok){await response.body?.cancel();return null;}
  const text=await readPortraitText(response,1_000_000);
  return text?JSON.parse(text):null;
}

function characterNames(row){
  const names=[row.name];
  for(const field of row.infobox||[]){
    if(!/^(?:简体中文名|繁体中文名|别名)$/.test(field.key))continue;
    const entries=Array.isArray(field.value)?field.value.map(item=>item.v):[field.value];
    for(const entry of entries)if(typeof entry==='string')names.push(...entry.split(/[／/、]/));
  }
  return names.map(identityKey).filter(Boolean);
}

async function servantCandidates(subject,signal,request){
  const name=subject.name.normalize('NFKC').split('(')[0].trim();
  const terms=[...new Set([name,...(subject.aliases||[])].filter(Boolean))].slice(0,3);
  const keys=new Set(terms.map(identityKey));
  const role=identityKey(subject.servantClass);
  for(const term of terms){
    const region=/^[\x20-\x7e]+$/.test(term)?'NA':'CN';
    const url=new URL('https://api.atlasacademy.io/basic/'+region+'/servant/search');
    url.searchParams.set('name',term);
    const rows=await catalogJson(request,url,signal);
    if(!Array.isArray(rows))continue;
    const matches=rows.filter(row=>row.type==='normal'&&Number.isSafeInteger(row.collectionNo)&&
      [row.name,row.originalName].some(n=>keys.has(identityKey(n)))&&(!role||identityKey(row.className)===role));
    if(matches.length!==1)continue;
    const row=matches[0];
    if(!row.face?.startsWith('https://static.atlasacademy.io/'))continue;
    return [{url:row.face,source:{url:'https://apps.atlasacademy.io/db/'+region+'/servant/'+row.collectionNo,title:row.name+' · '+row.className+' · Atlas Academy'}}];
  }
  return [];
}

function citedCharacterIds(sources){
  const ids=new Set();
  for(const source of sources||[]){
    try{
      const url=new URL(source.url);
      if(!['bgm.tv','bangumi.tv','chii.in'].includes(url.hostname))continue;
      const id=/^\/character\/(\d+)\/?$/.exec(url.pathname)?.[1];
      if(id)ids.add(id);
    }catch{}
  }
  return ids;
}

async function bangumiCandidates(subject,signal,request){
  const names=identityNames(subject);
  const keys=new Set(names.map(identityKey));
  const work=identityKey(subject.work);
  const titles=[...(subject.work||'').matchAll(/《([^》]+)》/g)].map(match=>identityKey(match[1]));
  const cited=citedCharacterIds(subject.sources);
  const {main,qualifiers}=displayIdentity(subject);
  const terms=queryWords(names[0]).map(identityKey);
  for(const keyword of names.slice(0,2)){
    const result=await catalogJson(request,'https://api.bgm.tv/v0/search/characters?limit=8',signal,{keyword});
    const matches=(result?.data||[]).filter(row=>Number.isSafeInteger(row.id)&&row.images?.medium&&
      characterNames(row).some(key=>keys.has(key)));
    if(!matches.length)continue;
    const candidates=await Promise.all(matches.slice(0,4).map(async row=>{
      let title=row.name;
      if(work){
        const subjects=await catalogJson(request,'https://api.bgm.tv/v0/characters/'+row.id+'/subjects',signal);
        const related=Array.isArray(subjects)&&subjects.find(item=>[item.name,item.name_cn].some(value=>{
          const key=identityKey(value);
          return key===work||titles.includes(key)||(work.length>=5&&key.startsWith(work))||
            (key.length>=5&&work.startsWith(key));
        }));
        if(!related)return null;
        title+=' · '+(related.name_cn||related.name);
      }else if(!cited.has(String(row.id))){
        const labels=characterNames(row);
        const evidence=labels.join(' ');
        const namedDirectly=labels.includes(main)||labels.includes(identityKey(subject.name));
        if(matches.length!==1||main.length<2||!namedDirectly||!terms.every(term=>evidence.includes(term))||
            (qualifiers.length&&!qualifiers.some(term=>evidence.includes(term))))return null;
      }
      return {url:row.images.medium,source:{url:'https://bgm.tv/character/'+row.id,title},cited:cited.has(String(row.id))};
    }));
    const confirmed=candidates.filter(Boolean);
    // Two different characters can share both a localized name and a franchise.
    if(confirmed.length>1)return confirmed.filter(item=>item.cited);
    if(confirmed.length)return confirmed;
  }
  return [];
}

function portraitPathScore(path){
  const name=path.split('/').at(-1);
  if(!/\.(png|jpe?g|webp)$/i.test(name)||/(?:favicon|logo|sprite.?sheet|atlas|截图|合照|封面|预览|screenshots?|banners?|previews?|covers?|placeholders?|badges?|qrcode|(?:^|\/)(?:admin|node_modules)\/)/i.test(path))return 0;
  if(/^(?:avatar|portrait|headshot|角色头像|头像|立绘)(?:[-_]\d+)?\./i.test(name))return 4;
  if(/(?:^|\/)(?:avatars?|portraits?|头像|立绘)\//i.test(path))return 3;
  return 0;
}

async function communityCandidates(subject,signal,request){
  const name=identityNames(subject)[0];
  if(!name||name.length<2)return [];
  // GitHub's search syntax treats punctuation as operators. Only submit identity terms.
  const terms=queryWords(name);
  if(!terms.length)return [];
  const work=identityKey(subject.work);
  const {main,qualifiers}=displayIdentity(subject);
  const mixedAlias=(subject.aliases||[]).find(alias=>/\p{Script=Han}/u.test(alias)&&/[a-z][\da-z]{2,}/i.test(alias));
  const qualifier=qualifiers.find(key=>/^[a-z][a-z0-9]{2,}$/.test(key))||mixedAlias?.match(/[a-z][\da-z]{2,}/i)?.[0];
  if(terms.length===1&&qualifier&&!identityKey(name).includes(qualifier))terms.push(qualifier);
  const url=new URL('https://api.github.com/search/repositories');
  url.searchParams.set('q',terms.join(' ')+' in:name,description,topics');
  url.searchParams.set('per_page','8');
  const result=await catalogJson(request,url,signal);
  const repos=(result?.items||[]).filter(repo=>{
    const text=[repo.full_name?.split('/')[1],repo.description,...(repo.topics||[])].join(' ');
    const key=identityKey(text);
    const mixedName=/[a-z]/i.test(main)&&/\p{Script=Han}/u.test(main)&&queryWords(main).every(term=>key.includes(identityKey(term)));
    const namedInRepo=key.includes(main)||mixedName;
    const qualifierInSearch=terms.length>1&&terms.some(term=>identityKey(term).length>=3&&!main.includes(identityKey(term)));
    const workInSearch=terms.length>1&&terms.some(term=>identityKey(term).length>=3&&work.includes(identityKey(term))&&
      (!main.includes(identityKey(term))||mixedName));
    const descriptiveWork=work.length>32||/社区|同人|二创|互联网|网络梗|无独立作品|非传统作品/u.test(subject.work||'');
    const independentlyQualified=descriptiveWork&&namedInRepo&&(qualifierInSearch||mixedName);
    // A repository about a homonymous nickname alone is insufficient evidence.
    const named=namedInRepo||Boolean(work&&(key.includes(work)||workInSearch));
    const qualified=!qualifiers.length||qualifiers.some(term=>key.includes(term));
    return /^[\w.-]+\/[\w.-]+$/.test(repo.full_name)&&!repo.fork&&named&&qualified&&
      terms.every(term=>key.includes(identityKey(term)))&&(!work||key.includes(work)||workInSearch||independentlyQualified)&&
      /桌宠|二创|形象|拟人|吉祥物|表情|插画|立绘|头像|fan.?art|mascot|stickers?|portraits?|desktop.?pet/i.test(text);
  }).slice(0,3);
  const trees=await Promise.allSettled(repos.map(async repo=>{
    const branch=repo.default_branch;
    if(!branch||!/^[-\w./]+$/.test(branch))return [];
    const tree=await catalogJson(request,'https://api.github.com/repos/'+repo.full_name+'/git/trees/'+encodeURIComponent(branch)+'?recursive=1',signal);
    return (tree?.tree||[]).filter(file=>file.type==='blob'&&file.size>0&&file.size<=4*1024*1024&&portraitPathScore(file.path))
      .map(file=>{
        const path=file.path.split('/').map(encodeURIComponent).join('/');
        const ref=branch.split('/').map(encodeURIComponent).join('/')+'/'+path;
        return {url:'https://raw.githubusercontent.com/'+repo.full_name+'/'+ref,score:portraitPathScore(file.path),
          source:{url:'https://github.com/'+repo.full_name+'/blob/'+ref,title:name+' · '+repo.full_name}};
      }).sort((a,b)=>b.score-a.score).slice(0,2);
  }));
  return trees.flatMap(result=>result.status==='fulfilled'?result.value:[]).sort((a,b)=>b.score-a.score);
}

async function firstUsable(candidates,signal,request){
  const seen=new Set();
  const fresh=[];
  for(const item of candidates||[]){
    if(!item?.source?.url||!item.url||seen.has(item.url))continue;
    seen.add(item.url);
    fresh.push(item);
    if(fresh.length===8)break;
  }
  for(let i=0;i<fresh.length;i+=2){
    const pair=fresh.slice(i,i+2);
    const imported=await Promise.all(pair.map(({url})=>within(signal,4500,bounded=>readProviderAvatar(url,bounded,request))));
    const index=imported.findIndex(image=>image?.data);
    if(index>=0)return {data:imported[index].data,source:pair[index].source,notice:'已找到并填入角色头像。'};
  }
  return null;
}

export async function findDraftPortrait(subject,signal,request=supportsPublicImageHosts?publicImageRequest:fetch){
  signal?.throwIfAborted();
  if(!subject?.name||!identityNames(subject).length)return null;
  return within(signal,30000,async overall=>{
    async function find(search,searchMs,downloadMs,parent){
      const candidates=await within(parent,searchMs,bounded=>search(subject,bounded,request));
      if(!candidates?.length)return null;
      return within(parent,downloadMs,bounded=>firstUsable(candidates,bounded,request));
    }
    if(/\bfgo\b|fate\s*[/／]\s*grand\s*order|命运[－-]?冠位指定/i.test(subject.work||'')){
      const servant=await find(servantCandidates,6500,5500,overall);
      if(servant)return servant;
    }
    const catalog=await find(bangumiCandidates,6500,4500,overall);
    if(catalog)return catalog;
    // A project dedicated to this character with an explicitly labelled portrait
    // is stronger evidence than a search thumbnail (which can be a news cover).
    const stop=new AbortController();
    const alternatives=AbortSignal.any([overall,stop.signal]);
    const web=find(webPortraitCandidates,8500,7500,alternatives).catch(()=>null);
    try{
      return await find(communityCandidates,8000,7500,alternatives)||await web;
    }finally{
      stop.abort();
    }
  });
}
