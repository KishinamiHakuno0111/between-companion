import {supportsPublicImageHosts,validImageHost} from './public-image-request.js';
import {isPortraitThumbnailHost,permittedPortraitUrl} from './character-avatar.js';

const mobileReferenceHosts=new Set(['fgo.wiki','bgm.tv','bangumi.tv','chii.in','zh.moegirl.org.cn','moegirl.uk','zh.wikipedia.org','ja.wikipedia.org','en.wikipedia.org','anilist.co','myanimelist.net']);
const readableReference=url=>supportsPublicImageHosts||mobileReferenceHosts.has(url.hostname);

export async function readPortraitText(response,maxBytes=600_000){
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    return '';
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let length=0,text='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)return text+decoder.decode();
      length+=value.byteLength;
      if(length>maxBytes){await reader.cancel();return '';}
      text+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
}

const entities={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '};
function decode(value=''){
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi,(original,key)=>{
    if(key[0]!=='#')return entities[key.toLowerCase()];
    const code=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return code>0&&code<=0x10ffff?String.fromCodePoint(code):original;
  });
}
function attrs(tag){
  const values=Object.create(null);
  for(const m of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)){
    values[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]);
  }
  return values;
}
function publicUrl(value,base){
  if(typeof value!=='string'||!value.trim()||value.length>4000)return null;
  try{
    // Result metadata may itself contain an HTML-escaped URL inside an HTML-escaped JSON attribute.
    const url=new URL(value.replace(/&(?:amp;)+(?=[\w.%-]+=)/gi,'&'),base);
    if(url.username||url.password||url.port||!validImageHost(url.hostname))return null;
    if(url.protocol==='http:')url.protocol='https:';
    return url.protocol==='https:'?url:null;
  }catch{return null;}
}
const cleaned=value=>decode(String(value||'').replace(/<[^>]{0,200}>/g,'')).trim().slice(0,300);
const normalized=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
const portraitWords=/头像|立绘|人设图|肖像|角色图|表情包|二创|拟人|同人|portrait|character art|fanart/i;
const characterArt=/立绘|人设图|角色图|二创|拟人|同人|原画|character art|fan[ -]?art|character design|mascot/i;
const profilePage=/人物档案|角色档案|人物图鉴|角色图鉴|人物资料|角色资料|character (?:archive|profile)|character wiki/i;
const editorial=/引发|危机|走红|冲上热搜|爆火|热议|刷屏|近日|独家报道|新闻|资讯|科技稿|玩法|插件|评测|实测|盘点|游戏实况|主播|newscast|went viral|news report/i;
function newsPage(page,title){
  return editorial.test(title)||/(?:^|\.)(?:news\.163\.com|m\.163\.com|news\.qq\.com|news\.sina\.com\.cn|news\.sohu\.com)$/.test(page.hostname)||
    (/(?:^|\.)163\.com$/.test(page.hostname)&&/\/(?:dy|news)\//.test(page.pathname))||/\/newspage\//.test(page.pathname);
}
function artworkPage(page){
  return /(?:^|\.)pixiv\.net$/.test(page.hostname)&&/\/artworks\/\d+/.test(page.pathname)||
    /(?:^|\.)artstation\.com$/.test(page.hostname)&&/\/artwork\//.test(page.pathname)||
    /(?:^|\.)deviantart\.com$/.test(page.hostname)&&/\/art\//.test(page.pathname);
}
function artScore(label){
  if(/头像|立绘|肖像|设定图|人设图|正面像|headshot|portrait|character (?:sheet|design)/i.test(label))return 16;
  if(/插画|插图|原画|手绘|角色图|同人图|fan[ -]?art|illustration/i.test(label))return 13;
  if(/表情包|图集|画集|画廊|贴纸|sticker|artwork|art gallery/i.test(label))return 9;
  return 0;
}
const irrelevant=/二维码|扫码|安装包|软件下载|进阶玩法|插件推荐|排行榜|壁纸合集下载|software download|tier list/i;
const decoration=/(?:^|[^a-z])(?:logo|favicon|avatar[-_]default|default[-_]avatar|placeholder|qrcode|qr-code|og-card|og-default|share-card|wordmark|banner)(?:[^a-z]|$)|二维码|站标|网站标志/i;
const mixedName=s=>/[a-z]/i.test(s)&&/\p{Script=Han}/u.test(s);
function identityMatcher({name,aliases=[],query}){
  const names=[query,name,...(Array.isArray(aliases)?aliases:[])].filter(s=>typeof s==='string'&&s.length<=112&&s.trim());
  const variants=[...new Set(names.flatMap(s=>[s,...s.split(/[()（）／/、，,|]+/)]).map(s=>s.trim()).filter(Boolean))];
  const full=variants.map(s=>{
    const key=normalized(s);
    const words=s.normalize('NFKC').toLowerCase().match(/[a-z\d]+/g);
    const latin=/^[a-z\d]+$/.test(key)&&words?new RegExp('(?:^|[^a-z0-9])'+words.join('[^a-z0-9]*')+'(?:$|[^a-z0-9])','i'):null;
    return {key,latin,mixed:mixedName(s)};
  });
  const mixed=names.filter(mixedName);
  const latinParts=[...new Set(mixed.flatMap(s=>s.match(/[a-z][a-z\d]+/gi)||[]))].map(word=>new RegExp('(?:^|[^a-z0-9])'+word+'(?:$|[^a-z0-9])','i'));
  const hanParts=[...new Set(variants.flatMap(s=>s.match(/[\p{Script=Han}]{2,}/gu)||[]))].map(normalized);
  return (label,context='')=>{
    const text=normalized(label);
    if(!text)return 0;
    const exact=full.filter(({key,latin})=>key&&text.includes(key)&&(!latin||latin.test(label.normalize('NFKC'))));
    if(!mixed.length)return exact.length?12:0;
    if(exact.some(hit=>hit.mixed))return 16;
    const latinHit=latinParts.some(word=>word.test(label));
    const hanHit=hanParts.some(key=>text.includes(key));
    if(latinHit&&hanHit)return 15;
    if(!latinHit&&!hanHit&&!exact.length)return 0;
    // A plain-language nickname can also describe an animal, a product or a real person.
    // A match on only one part needs independent evidence of the character.
    if(latinHit&&hanParts.some(key=>normalized(context).includes(key))||
      hanHit&&latinParts.some(word=>word.test(context)))return 12;
    if(characterArt.test(label)||(exact.some(hit=>/[娘姬酱]$/.test(hit.key))&&portraitWords.test(label)))return 8;
    return 0;
  };
}
function candidate(raw,source,score,base,quality){
  const image=publicUrl(raw,base);
  return image&&source&&{url:image.href,source,score,quality};
}
function pageCandidates(html,url,match,work,shortName){
  const tags=html.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi,'');
  const meta=new Map();
  for(const m of tags.matchAll(/<meta\b[^>]{1,8192}>/gi)){
    const a=attrs(m[0]);
    if(a.content)meta.set(a.property||a.name,a.content);
  }
  const title=cleaned(meta.get('og:title')||tags.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1]);
  if(!title||irrelevant.test(title))return [];
  const inWork=work&&normalized([title,meta.get('og:site_name'),meta.get('description'),meta.get('og:description')].join(' ')).includes(normalized(work));
  if(shortName&&work&&!inWork)return [];
  const pageMatch=match(title),source={title,url:url.href},results=[];
  const body=(tags.split(/<body\b[^>]*>/i)[1]||tags).replace(/<(head|title|nav|header|footer)\b[^>]*>[^]*?<\/\1\s*>/gi,'');
  const bodyMatch=pageMatch&&body.replace(/<[^>]+>/g,'\n').split('\n').some(line=>match(cleaned(line)));
  const news=newsPage(url,title),gallery=artworkPage(url);
  const portraitPage=bodyMatch&&!news&&(gallery||profilePage.test(title)||artScore(title)>0);
  for(const m of tags.matchAll(/<img\b[^>]{1,8192}>/gi)){
    const a=attrs(m[0]),label=cleaned(a.alt||a.title),score=match(label,bodyMatch?title:'');
    const raw=a['data-src']||a['data-original']||a.src;
    if(!score||!raw||decoration.test([a.class,a.id,label,raw].join(' '))||irrelevant.test(label))continue;
    if([a.width,a.height].some(n=>Number(n)>0&&Number(n)<84))continue;
    const art=artScore(label);
    // Syndicated articles repeat the headline as every image's alt text, including video covers.
    if(editorial.test(label)||(!art&&!portraitPage)||(news&&(!art||title.includes(label)||label.includes(title))))continue;
    results.push(candidate(raw,source,score+40+art+(inWork?5:0),url,'portrait'));
  }
  if(portraitPage){
    const raw=meta.get('og:image:secure_url')||meta.get('og:image')||meta.get('twitter:image');
    const label=meta.get('og:image:alt')||meta.get('twitter:image:alt')||'';
    if(raw&&!decoration.test(raw+' '+label)&&!editorial.test(label)){
      results.push(candidate(raw,source,pageMatch+6+(match(label)?4:0),url,gallery?'portrait':undefined));
    }
  }
  return results.filter(Boolean);
}

function searchCandidates(records,match,work,shortName){
  const results=[];
  for(const row of records){
    if(!row||typeof row!=='object')continue;
    const title=cleaned(row.t||row.title),page=publicUrl(row.purl||row.link);
    const identity=match(title),raw=row.murl||row.img,thumb=row.turl||row.thumb;
    if(!identity||!page||irrelevant.test(title)||decoration.test(title+' '+raw))continue;
    const art=artScore(title),gallery=artworkPage(page);
    if(newsPage(page,title)||(!art&&!gallery))continue;
    const source={title,url:page.href};
    const inWork=work&&normalized(title).includes(normalized(work));
    if(shortName&&work&&!inWork)continue;
    let score=identity+art+(inWork?10:0)+(gallery?10:0);
    if(row.width>0&&row.height>0){
      const ratio=row.width/row.height;
      if(Math.min(row.width,row.height)<84||ratio<0.3||ratio>2.3)continue;
      if(ratio>=0.7&&ratio<=1.2)score+=2;
    }
    // The search engine's own static preview can survive hotlink blocking and animated originals.
    // Keep it next to the original so an unrelated lower-ranked result cannot win on download failure.
    const animated=/\.gif(?:$|[?#])/i.test(raw);
    const quality=gallery?'portrait':undefined;
    if(raw&&!animated&&!/\.svg(?:$|[?#])/i.test(raw))results.push(candidate(raw,source,score,undefined,quality));
    const preview=publicUrl(thumb);
    if(preview&&isPortraitThumbnailHost(preview.hostname)){
      results.push(candidate(preview.href,source,score-0.1,undefined,quality));
    }
    if(animated)results.push(candidate(raw,source,score-0.2,undefined,quality));
  }
  return results.filter(Boolean);
}
function bingRecords(html){
  const rows=[];
  for(const hit of html.matchAll(/\sm\s*=\s*(?:"([^"]{1,16000})"|'([^']{1,16000})')/gi)){
    try{rows.push(JSON.parse(decode(hit[1]??hit[2])));}catch{/* result without image metadata */}
    if(rows.length>=32)break;
  }
  return rows;
}

export async function webPortraitCandidates(identity,signal,request){
  signal?.throwIfAborted();
  const {name,query,work,sources=[]}=identity,match=identityMatcher(identity);
  let terms=(query||name||'').trim().slice(0,112);
  if(!terms)return [];
  if(!/[a-z]/i.test(terms)&&mixedName(name||'')&&normalized(name).includes(normalized(terms))){
    const qualifier=name.match(/[a-z][a-z\d]+/i)?.[0];
    if(qualifier)terms=qualifier+' '+terms;
  }
  const qualifier=String(work||'').trim();
  const specific=qualifier.length<=60&&!/^(?:网络|互联网|社区|网梗|网络文化|网络梗|原创|现实世界|二创|网络拟人|同人)(?:角色)?$/.test(qualifier)?qualifier:'';
  const shortName=normalized(terms).length<=2;
  const search=terms+' 头像';
  const bing=new URL('https://cn.bing.com/images/search');
  // Keep an unqualified search on the second index for nicknames and fan characters.
  const qualified=specific&&!normalized(terms).includes(normalized(specific))?terms+' '+specific+' 头像':search;
  bing.search=new URLSearchParams({q:qualified,first:'1'});
  const so=new URL('https://image.so.com/j');
  so.search=new URLSearchParams({q:search,sn:'0',pn:'12'});
  async function load(url,parse,sourcePage=false){
    const timeout=AbortSignal.timeout(5000);
    const bounded=signal?AbortSignal.any([timeout,signal]):timeout;
    try{
      for(let hop=0;hop<=2;hop++){
        const response=await request(url,{signal:bounded,redirect:'manual',credentials:'omit',
          headers:{'User-Agent':'BetweenCompanion (https://github.com/KishinamiHakuno0111/between-companion)','Accept-Language':'zh-CN,zh;q=0.8,en;q=0.5'}});
        if(sourcePage&&response.status>=300&&response.status<400){
          await response.body?.cancel();
          url=publicUrl(response.headers.get('location'),url);
          if(!url||!readableReference(url))break;
          continue;
        }
        const text=await readPortraitText(response);
        return text?parse(text,url):[];
      }
      return [];
    }catch{signal?.throwIfAborted();return [];}
  }
  const tasks=[load(bing,text=>searchCandidates(bingRecords(text),match,specific,shortName)),
    load(so,text=>searchCandidates(JSON.parse(text).list||[],match,specific,shortName))];
  const pages=new Map();
  for(const item of sources){
    const url=publicUrl(item?.url);
    if(url&&readableReference(url)&&!pages.has(url.href))pages.set(url.href,{url,score:match(cleaned(item.title))});
  }
  for(const {url} of [...pages.values()].sort((a,b)=>b.score-a.score).slice(0,3)){
    tasks.push(load(url,(text,page)=>pageCandidates(text,page,match,specific,shortName),true));
  }
  const found=(await Promise.all(tasks)).flat();
  if(!found.some(item=>permittedPortraitUrl(item.url))&&qualified!==search){
    // A generated work name can be much narrower than the name used by artists.
    const broad=new URL(bing);
    broad.searchParams.set('q',search);
    found.push(...await load(broad,text=>searchCandidates(bingRecords(text),match,specific,shortName)));
  }
  signal?.throwIfAborted();
  found.sort((a,b)=>b.score-a.score);
  const seen=new Set();
  return found.filter(item=>permittedPortraitUrl(item.url)&&!seen.has(item.url)&&seen.add(item.url)).slice(0,24).map(({url,source,quality})=>({url,source,quality}));
}
