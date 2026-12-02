import catalogue from './catalog/booru-characters.json' with {type:'json'};
import appearanceIndex from './catalog/booru-appearance.json' with {type:'json'};

export function visualReference(tag){
  const record=Object.hasOwn(appearanceIndex.traits,tag)&&appearanceIndex.traits[tag];
  return record?{looks:record[0],outfit:record[1]}:null;
}

const key=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const workKey=value=>key(value).replace(/命运冠位指定|命運冠位指定|fgo/g,'fategrandorder');
export const sameWork=(a,b)=>Boolean(a&&b&&workKey(a)===workKey(b));
const meaningfulMatch=(a,b)=>Boolean(a&&b&&(a===b||(b.length>=3&&a.includes(b))));

export function drawingTag(value){
  const tag=String(value??'').trim().toLowerCase().replace(/\\([()])/g,'$1').replace(/[\s_]+/g,'_');
  return tag.length<=128&&/^[a-z0-9][a-z0-9()_.'!+/-]*$/.test(tag)?tag:'';
}

// These public wiki names also cover common localized aliases absent from the gallery.
const additional=[
  ['山鲁佐德（Fate）','scheherazade (fate)'],['不夜城的Caster（Fate）','scheherazade (fate)'],
  ['卫宫（Fate）','archer (fate)'],['EMIYA（Fate）','archer (fate)'],
  ...['first','second','third'].map((word,i)=>['清少纳言（泳装狂阶）（第'+'一二三'[i]+'灵基）（Fate）','sei shounagon (swimsuit berserker) ('+word+' ascension) (fate)'])
];
const entries=[...catalogue.characters,...additional].map(([display,value])=>{
  const name=display.normalize('NFKC'),work=name.match(/\(([^()]+)\)$/)?.[1]||'';
  const local=work?name.slice(0,name.lastIndexOf('(')):name;
  const tag=drawingTag(value),latin=value.split(' (')[0];
  return {local:key(local),base:key(local.split('(')[0]),english:key(latin),tag,work:workKey(work),
    qualifier:workKey(value.match(/\(([^()]+)\)$/)?.[1])};
}).filter(row=>row.tag);

// Detect costume/ascension independently of spelling and punctuation in the public name.
const forms=[
  [/泳装|泳裝|水着|swimsuit/i,'swimsuit'],[/第一灵基|灵基一|一破|first ascension/i,'first_ascension'],
  [/第二灵基|灵基二|二破|second ascension/i,'second_ascension'],[/第三灵基|灵基三|三破|third ascension/i,'third_ascension'],
  [/alter|黑化/i,'alter']
];
const classForms=/\b(archer|lancer|rider|caster|assassin|berserker|ruler|avenger|saber)\b/i;
export function findCharacterTag(name,origin,{aliases=[],candidate='',form=''}={}){
  const work=workKey(origin);
  if(!work||!key(name))return '';
  const names=[name,...aliases].filter(Boolean);
  const publicNames=names.map(key),bareNames=names.map(s=>key(s.normalize('NFKC').split('(')[0].replace(/泳装|水着|一破|二破|三破/g,''))).filter(Boolean);
  const compatible=entries.filter(row=>meaningfulMatch(work,row.work)||meaningfulMatch(work,row.qualifier));
  const family=compatible.filter(row=>bareNames.includes(row.base)||bareNames.includes(row.english)||publicNames.includes(row.local)||publicNames.includes(key(row.tag)));
  if(!family.length)return '';
  // A model-supplied alias cannot replace a directly recognized main character.
  const direct=family.filter(row=>row.base===bareNames[0]||row.local===publicNames[0]||row.english===bareNames[0]);
  const roots=new Set(direct.map(row=>row.english));
  const pool=roots.size?compatible.filter(row=>roots.has(row.english)):family;
  const requested=forms.filter(([pattern])=>pattern.test(name+' '+form)).map(([,token])=>token);
  const role=(name+' '+form).match(classForms)?.[1].toLowerCase();
  if(role&&pool.some(row=>row.tag.split('_(').slice(1,-1).some(part=>part.replace(')','').split('_').includes(role))))requested.push(role);
  const matching=pool.filter(row=>requested.every(token=>row.tag.includes(token)));
  const hint=drawingTag(candidate);
  const found=matching.find(row=>row.tag===hint);
  if(found&&(requested.length||found.local===publicNames[0]||!forms.some(([,t])=>found.tag.includes(t))))return found.tag;
  if(requested.length){
    const available=[...new Set(matching.map(row=>row.tag))].sort((a,b)=>a.length-b.length);
    // Never arbitrarily choose one of several ascensions.
    if(available.length===1)return available[0];
    return available.find(t=>!t.includes('ascension'))||available.find(t=>t.includes('first_ascension'))||'';
  }
  const exact=pool.filter(row=>publicNames.includes(row.local)||publicNames.includes(key(row.tag))||publicNames.includes(row.english)&&row.tag.split('_(').length<=2);
  const options=[...new Set(exact.map(row=>row.tag))];
  return options.length===1?options[0]:'';
}

export async function researchedTag(name,origin,options,sources,useWeb=false,signal){
  const local=findCharacterTag(name,origin,options);
  const tag=drawingTag(options.candidate);
  if(!useWeb||!tag||!origin||local===tag)return local;
  const base=key(tag.split('_(')[0]),names=[name,...options.aliases].map(key);
  if(!names.includes(base)||local&&local.split('_(')[0]!==tag.split('_(')[0])return local;
  const specified=forms.filter(([pattern])=>pattern.test(name+' '+options.form));
  if(specified.some(([,token])=>!tag.includes(token)))return local;
  // Accept an out-of-catalogue spelling only when the search actually returned its exact wiki page.
  const cited=sources.some(item=>{
    try{const u=new URL(item.url);return ['danbooru.donmai.us','safebooru.donmai.us'].includes(u.hostname)
      &&decodeURIComponent(u.pathname).toLowerCase()==='/wiki_pages/'+tag;}
    catch{return false;}
  });
  const qualifier=tag.match(/_\(([^()]+)\)$/)?.[1];
  const sameWork=qualifier&&meaningfulMatch(workKey(origin),workKey(qualifier));
  if(cited&&sameWork)return tag;
  if(local)return local;
  try{
    // Only request public tag metadata; the biography and private creation brief stay out of the URL.
    const timeout=AbortSignal.timeout(3000),stop=signal?AbortSignal.any([signal,timeout]):timeout;
    const params=new URLSearchParams({'search[name]':tag,only:'name,category,post_count,is_deprecated',limit:'1'});
    const index=await fetch('https://safebooru.donmai.us/tags.json?'+params,{signal:stop,redirect:'error'});
    if(!index.ok)return '';
    const rows=await index.json(),hit=rows.find(r=>r.name===tag&&r.category===4&&r.post_count>0&&!r.is_deprecated);
    if(!hit)return '';
    if(sameWork)return tag;
    const page=await fetch('https://safebooru.donmai.us/wiki_pages/'+encodeURIComponent(tag)+'.json?only=body',{signal:stop,redirect:'error'});
    if(page.ok&&workKey((await page.json()).body).includes(workKey(origin)))return tag;
  }catch{signal?.throwIfAborted();}
  return '';
}

const knownTags=new Set(entries.map(row=>row.tag));
export function anchorDrawingPrompt(positive,...tags){
  const cast=[...new Set(tags.filter(Boolean))];
  if(!cast.length)return positive;
  const tokens=cast.map(tag=>tag.replaceAll('_',' ').replace(/[()]/g,'\\$&'));
  const rest=positive.split(',').map(s=>s.trim()).filter(s=>{
    const tag=drawingTag(s);
    const named=tag.split('_(')[0];
    const otherIdentity=tag.includes('_(')&&(knownTags.has(tag)||knownTags.has(named));
    return s&&!cast.includes(tag)&&!otherIdentity;
  });
  return [...tokens,...rest].join(', ');
}
