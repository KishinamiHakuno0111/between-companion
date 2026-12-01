import test from 'node:test';
import assert from 'node:assert/strict';
import {readPortraitText,webPortraitCandidates} from '../portrait-web.js';

const mascot={name:'DeepSeek 大肥鱼',query:'DeepSeek 大肥鱼'};
const archive={url:'https://fisharchive.cc/',title:'鲸鱼娘档案馆'};
function bingRow(title,image,thumb='',page='https://gallery.art/character?id=2'){
  const data={t:title,murl:image,purl:page,turl:thumb};
  return '<a m="'+JSON.stringify(data).replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></a>';
}
const noResults=url=>new Response(url.hostname==='image.so.com'?'{"list":[]}':'');

test('角色名可直接搜图，无需模型提供头像链接或资料页；动图优先预览并保留原图兜底',async()=>{
  const gif='https://gallery.art/cute.gif',thumb='https://ts3.mm.bing.net/th?id=abc&pid=15.1';
  const candidates=await webPortraitCandidates(mascot,undefined,async(url,options)=>{
    assert.equal(options.redirect,'manual');
    assert.equal(url.searchParams.get('q'),'DeepSeek 大肥鱼 头像');
    if(url.hostname==='image.so.com')return new Response('服务暂不可用');
    return new Response(bingRow('可爱的蓝色大肥鱼 DeepSeek 娘表情包',gif,thumb)+
      bingRow('某企业二维码','https://gallery.art/unrelated.png')+
      bingRow('DeepSeek 大肥鱼进阶玩法','https://gallery.art/plugin.png')+
      bingRow('可爱的蓝色大肥鱼 DeepSeek 娘表情包',gif,thumb));
  });
  assert.deepEqual(candidates.map(row=>row.url),[thumb,gif]);
  assert.equal(candidates[0].source.url,'https://gallery.art/character?id=2');
});

test('从资料页优先取得有角色名的原始立绘，拒绝分享卡、站标、无关图片和内网地址',async()=>{
  const visited=[];
  const candidates=await webPortraitCandidates({...mascot,sources:[archive,{url:'https://127.0.0.1/'},{url:'https://server.local/'}]},undefined,async url=>{
    visited.push(url.href);
    if(url.href!==archive.url)return noResults(url);
    return new Response(`<title>蓝色大肥鱼档案馆 · DeepSeek</title>
      <meta property="og:image" content="/assets/og-card.png" />
      <img src="/brand.png" alt="DeepSeek 蓝鲸 Logo" width="40">
      <img alt="鲸鱼娘 DeepSeek 原始立绘" src="assets/deepseek_whale.png" width="422" height="750">
      <img alt="隔壁店长头像" src="/staff.png">
      <img src="https://127.0.0.1/host" alt="大肥鱼 DeepSeek 头像">
      <script>const teaser='<img src="/ignore.png" alt="大肥鱼 DeepSeek 立绘">'</script>`);
  });
  assert.equal(visited.length,3);
  assert.deepEqual(candidates.map(row=>row.url),['https://fisharchive.cc/assets/deepseek_whale.png']);
  assert.equal(candidates[0].source.url,archive.url);
});

test('短的同名角色用作品消歧，同时保留另一条短词检索',async()=>{
  const queries={};
  const candidates=await webPortraitCandidates({name:'小樱',query:'小樱',work:'火影忍者'},undefined,async url=>{
    queries[url.hostname]=url.searchParams.get('q');
    if(url.hostname==='cn.bing.com')return new Response('没有可用的搜索结果');
    return Response.json({list:[
      {title:'百变小樱头像',img:'https://gallery.art/sakura.png',link:'https://gallery.art/ccs'},
      {title:'火影忍者 春野樱 小樱 头像',img:'https://gallery.art/haruno.png',link:'http://gallery.art/naruto'},
    ]});
  });
  assert.equal(queries['cn.bing.com'],'小樱 火影忍者 头像');
  assert.equal(queries['image.so.com'],'小樱 头像');
  assert.deepEqual(candidates.map(row=>row.url),['https://gallery.art/haruno.png']);
  assert.equal(candidates[0].source.url,'https://gallery.art/naruto');
});

test('命名的角色页可以提取 og:image，英文姓名不能误中更长的单词',async()=>{
  const candidates=await webPortraitCandidates({name:'Ann',sources:[archive]},undefined,async url=>{
    if(url.href===archive.url)return new Response('<meta content="Ann · Character Archive" property="og:title"><meta content="/head.jpeg" property="og:image"><article><p>Ann is the town archivist.</p></article>');
    return url.hostname==='cn.bing.com'?new Response(bingRow('Joanne portrait','https://gallery.art/joanne.png')):noResults(url);
  });
  assert.deepEqual(candidates.map(row=>row.url),['https://fisharchive.cc/head.jpeg']);
});

test('混合语种的角色即使含有日常别名，也不能命中动物报道或企业的网页头像',async()=>{
  const subject={name:'大肥鱼（DeepSeek娘 / 鲸鱼娘）',query:'大肥鱼',aliases:['蓝色大肥鱼','大肥鱼','鲸鱼娘','DeepSeek']};
  const titles=['济南动物园的大肥鱼 趵突泉里面的海豹好像没有了,这是','DeepSeek 企业新头像',
    '蓝色大肥鱼沙丁鱼高清头像','DeepSeeker 拟人头像','DeepSeek娘','蓝色大肥鱼 DeepSeek 头像','鲸鱼娘角色立绘'];
  const found=await webPortraitCandidates(subject,undefined,async url=>{
    assert.match(url.searchParams.get('q'),/DeepSeek.*大肥鱼/);
    if(url.hostname==='image.so.com')return noResults(url);
    return new Response(titles.map((title,i)=>bingRow(title,'https://gallery.art/'+i+'.png','',i===4?'https://www.pixiv.net/artworks/12':undefined)).join(''));
  });
  assert.deepEqual(new Set(found.map(item=>item.source.title)),new Set(titles.slice(4)));
});

test('报道提及角色也可能配主播和游戏封面：搜索、正文和分享卡均需要角色作品证据',async()=>{
  const headline='能自己刷B站的DeepSeek大肥鱼，意外引发了一场“智障危机”？_手机网易网';
  const news='https://m.163.com/dy/article/report.html',ordinary='https://magazine.art/post/weekly';
  const subject={...mascot,sources:[{url:news},{url:ordinary},archive]};
  const found=await webPortraitCandidates(subject,undefined,async url=>{
    if(url.href===news)return new Response('<title>'+headline+'</title><meta property="og:image" content="/tv.jpg">'+
      '<p>DeepSeek大肥鱼和同人插画走红。</p><img src="/tv.jpg" alt="'+headline+'">');
    if(url.href===ordinary)return new Response('<title>采访 DeepSeek 大肥鱼的开发者</title><meta property="og:image" content="/producer.png">'+
      '<p>DeepSeek大肥鱼加入团队。</p><img src="/producer.png" alt="DeepSeek大肥鱼">');
    if(url.href===archive.url)return new Response('<title>DeepSeek大肥鱼角色档案</title><p>DeepSeek大肥鱼的资料</p>'+
      '<img src="/portrait.jpg" alt="DeepSeek大肥鱼角色立绘">');
    if(url.hostname==='image.so.com')return noResults(url);
    return new Response(bingRow(headline,'https://gallery.art/headline.jpg','',news)+
      bingRow('DeepSeek娘“蓝色肥鱼版”走红 网友表情包二创','https://gallery.art/news.jpg')+
      bingRow('DeepSeek大肥鱼','https://gallery.art/podcast.png','',ordinary)+
      bingRow('DeepSeek大肥鱼微信表情包合集','https://gallery.art/sticker.png'));
  });
  assert.deepEqual(found.map(row=>row.url),['https://fisharchive.cc/portrait.jpg','https://gallery.art/sticker.png']);
  assert.equal(found[0].quality,'portrait');
});

test('作品名过窄只命中裸拟人标题的聊天截图时，再用短名找标明用途的角色图',async()=>{
  const queries=[];
  const found=await webPortraitCandidates({...mascot,work:'某社区 AI 拟人形象'},undefined,async url=>{
    const query=url.searchParams.get('q');
    if(url.hostname==='image.so.com')return noResults(url);
    queries.push(query);
    if(query.includes('某社区'))return new Response(bingRow('《DeepSeek拟人》','https://gallery.art/chat.jpg'));
    return new Response(bingRow('蓝色大肥鱼 DeepSeek 头像','https://gallery.art/portrait.jpg'));
  });
  assert.equal(queries.length,2);
  assert.deepEqual(found.map(row=>row.url),['https://gallery.art/portrait.jpg']);
});

test('只有分享卡标题提到角色但页面实际是另一主题时不导入；资料页双重转义链接可还原',async()=>{
  const subject={...mascot,sources:[{url:'https://guide.art/story?id=1&amp;amp;lang=zh'}]};
  const found=await webPortraitCandidates(subject,undefined,async url=>{
    if(url.hostname==='guide.art'){
      assert.equal(url.href,'https://guide.art/story?id=1&lang=zh');
      return new Response('<head><title>DeepSeek大肥鱼</title><meta property="og:image" content="/sea.jpg"></head>'+
        '<body><p>济南动物园的大肥鱼 趵突泉里面的海豹好像没有了</p><img src="/sea.jpg" alt="济南大肥鱼"></body>');
    }
    return noResults(url);
  });
  assert.deepEqual(found,[]);
});

test('资料页跳转后按最终页解析相对路径，每次跳转仍需符合公网地址条件',async()=>{
  const addresses=[];
  const candidates=await webPortraitCandidates({name:'Ann',sources:[archive,{url:'https://guide.art/ann'}]},undefined,async url=>{
    addresses.push(url.href);
    if(url.href===archive.url)return new Response(null,{status:301,headers:{location:'https://artworks.art/characters/ann/'}});
    if(url.hostname==='guide.art')return new Response(null,{status:302,headers:{location:'https://127.0.0.1/probe'}});
    if(url.hostname==='artworks.art')return new Response('<title>Ann</title><img src="../portraits/ann.jpg" alt="Ann portrait">');
    return noResults(url);
  });
  assert.deepEqual(candidates.map(row=>row.url),['https://artworks.art/characters/portraits/ann.jpg']);
  assert.equal(candidates[0].source.url,'https://artworks.art/characters/ann/');
  assert.equal(addresses.length,5);
});

test('忽略过大或失败的搜索响应；用户取消时中止整个查找',async()=>{
  assert.equal(await readPortraitText(new Response('photos'),5),'');
  assert.equal(await readPortraitText(new Response('photo',{headers:{'Content-Length':'50000'}}),5),'');
  assert.equal(await readPortraitText(new Response('短词'),7),'短词');
  const ctrl=new AbortController();
  await assert.rejects(webPortraitCandidates(mascot,ctrl.signal,async(_url,options)=>{
    ctrl.abort();
    options.signal.throwIfAborted();
  }),{name:'AbortError'});
});
