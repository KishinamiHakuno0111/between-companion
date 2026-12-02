import test from 'node:test';
import assert from 'node:assert/strict';
import {findDraftPortrait} from '../portrait-search.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMGgAAAEUAMFfg0CEAAAAAElFTkSuQmCC','base64');
const json=value=>Response.json(value);
const missing=()=>new Response(null,{status:404});
function character(id){
  return {id,name:'キキ',images:{medium:'https://lain.bgm.tv/'+id+'.png'},infobox:[{key:'简体中文名',value:'琪琪'}]};
}

test('FGO 头像按职阶匹配，未确定版本时不取同名列表的第一张',async()=>{
  const seen=[];
  const request=async input=>{
    const url=new URL(input);
    if(url.hostname==='api.atlasacademy.io')return json(['rider','caster'].map((className,i)=>({
      name:'紫式部',type:'normal',className,collectionNo:[291,237][i],face:'https://static.atlasacademy.io/CN/Faces/'+className+'.png'
    })));
    if(url.hostname==='static.atlasacademy.io'){seen.push(url.pathname);return new Response(png);}
    return missing();
  };
  const subject={name:'紫式部',work:'Fate/Grand Order'};
  assert.equal(await findDraftPortrait(subject,undefined,request),null);
  const result=await findDraftPortrait({...subject,servantClass:'Caster'},undefined,request);
  assert.equal(result.source.url,'https://apps.atlasacademy.io/db/CN/servant/237');
  assert.deepEqual(seen,['/CN/Faces/caster.png']);
});

test('按中文别名检索并核对作品，不采用排在第一位的同名人物',async()=>{
  const images=[];
  const result=await findDraftPortrait({name:'琪琪',work:'魔女宅急便'},undefined,async(url,opts)=>{
    if(url.pathname.endsWith('/search/characters')){
      assert.equal(opts.method,'POST');
      assert.deepEqual(JSON.parse(opts.body),{keyword:'琪琪'});
      return json({data:[character(1),character(2)]});
    }
    if(url.pathname.endsWith('/subjects'))return json([{name_cn:url.pathname.includes('/2/')?'魔女宅急便':'同名别作'}]);
    images.push(url.href);
    return new Response(png);
  });
  assert.equal(result.source.url,'https://bgm.tv/character/2');
  assert.deepEqual(images,['https://lain.bgm.tv/2.png']);
  assert.match(result.data,/^data:image\/png;base64,/);
});

test('多条同名记录且没有作品时，需有能查证的角色资料链接',async()=>{
  const subject={name:'琪琪'};
  const request=async url=>{
    url=new URL(url);
    if(url.pathname.endsWith('/search/characters'))return json({data:[character(1),character(2)]});
    if(url.hostname==='lain.bgm.tv')return new Response(png);
    return missing();
  };
  assert.equal(await findDraftPortrait(subject,undefined,request),null);
  const result=await findDraftPortrait({...subject,sources:[{url:'https://bangumi.tv/character/2'}]},undefined,request);
  assert.equal(result.source.url,'https://bgm.tv/character/2');
});

test('普通图片搜索无结果时用角色社区图库中的肖像，避开截图、图集和标识',async()=>{
  const images=[];
  const request=async url=>{
    url=new URL(url);
    if(url.hostname==='api.github.com'&&url.pathname==='/search/repositories')return json({items:[
      {full_name:'owner/unrelated',description:'另一只松鼠的同人头像',default_branch:'main'},
      {full_name:'owner/moon',description:'小满 月兔 主题二创桌宠',default_branch:'main'}
    ]});
    if(url.pathname==='/repos/owner/moon/git/trees/main')return json({tree:[
      'logo.png','screenshots/portrait.png','assets/avatars/spritesheet.png','assets/avatars/微笑.png'
    ].map(path=>({path,size:1024,type:'blob'}))});
    if(url.hostname==='raw.githubusercontent.com'){images.push(url.href);return new Response(png);}
    return missing();
  };
  const result=await findDraftPortrait({name:'月兔',query:'小满 月兔',work:'小满'},undefined,request);
  assert.ok(result);
  assert.deepEqual(images,['https://raw.githubusercontent.com/owner/moon/main/assets/avatars/'+encodeURIComponent('微笑')+'.png']);
  assert.equal(result.source.url,images[0].replace('raw.githubusercontent.com/owner/moon/main','github.com/owner/moon/blob/main'));
});

test('玩家取消后停止后续头像来源请求',async()=>{
  const ctrl=new AbortController();
  let calls=0;
  await assert.rejects(findDraftPortrait({name:'琪琪'},ctrl.signal,async()=>{
    calls++;
    ctrl.abort();
    ctrl.signal.throwIfAborted();
  }),{name:'AbortError'});
  assert.equal(calls,1);
});

test('弱别名不能将同名动物、游戏角色或同名图库当成所指的拟人角色',async()=>{
  const requested=[];
  const name='月兔（Luna娘 / 月兔娘）';
  const result=await findDraftPortrait({name,query:'月兔',aliases:['月兔','月兔娘']},undefined,async url=>{
    url=new URL(url);
    if(url.pathname.endsWith('/search/characters'))return json({data:[{id:1,name:'月兔',images:{medium:'https://lain.bgm.tv/other.png'}}]});
    if(url.pathname==='/search/repositories'){
      assert.match(url.searchParams.get('q'),/luna/i);
      return json({items:[{full_name:'sample/rabbit',description:'月兔 游戏头像',default_branch:'main'}]});
    }
    if(url.hostname==='lain.bgm.tv'||url.pathname.startsWith('/repos/'))requested.push(url.href);
    return missing();
  });
  assert.equal(result,null);
  assert.deepEqual(requested,[]);
});

test('主搜图来源尚未返回时，独立社区来源已能取得位图',async t=>{
  let finishWeb;
  const webGate=new Promise(resolve=>{finishWeb=resolve;});
  let webFinished=false,downloadedDuringSearch=false;
  const timer=setTimeout(finishWeb,400);
  t.after(()=>clearTimeout(timer));
  const result=await findDraftPortrait({name:'小满月兔'},undefined,async url=>{
    url=new URL(url);
    if(url.pathname.endsWith('/search/characters'))return json({data:[]});
    if(url.pathname==='/search/repositories')return json({items:[{full_name:'sample/moon',description:'小满月兔 二创桌宠',default_branch:'main'}]});
    if(url.pathname==='/repos/sample/moon/git/trees/main')return json({tree:[{path:'头像.png',type:'blob',size:15000}]});
    if(url.hostname==='raw.githubusercontent.com'){
      downloadedDuringSearch=!webFinished;finishWeb();
      return new Response(png);
    }
    await webGate;webFinished=true;return missing();
  });
  assert.ok(result?.data);
  assert.equal(downloadedDuringSearch,true);
});

test('模型的作品说明很长或括号截断时，角色专属头像优先于其他已可下载的搜索图片',async()=>{
  const listing={t:'Luna 月兔娘可爱表情包头像',murl:'https://gallery.art/cover.png',purl:'https://gallery.art/character'};
  const profile={name:'月兔（也可叫“Luna娘”或“月兔娘”，但别当面这么喊',query:'月兔',
    work:'不是某一部特定作品里的角色。中文互联网爱好者共同创作的社群形象。'};
  const result=await findDraftPortrait(profile,undefined,async url=>{
    url=new URL(url);
    if(url.pathname.endsWith('/search/characters'))return json({data:[]});
    if(url.hostname==='cn.bing.com')return new Response('<a m="'+JSON.stringify(listing).replaceAll('"','&quot;')+'"></a>');
    if(url.hostname==='gallery.art')return new Response(png);
    if(url.pathname==='/search/repositories')return json({items:[{full_name:'art/rabbit',description:'Luna 月兔 同人头像',default_branch:'main'}]});
    if(url.pathname==='/repos/art/rabbit/git/trees/main')return json({tree:['assets/avatars/cover.png','public/avatar.png'].map(path=>({path,size:10000,type:'blob'}))});
    if(url.hostname==='raw.githubusercontent.com')return new Response(png);
    return missing();
  });
  assert.equal(result.source.url,'https://github.com/art/rabbit/blob/main/public/avatar.png');
});
