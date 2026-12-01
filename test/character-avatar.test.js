import test from 'node:test';
import assert from 'node:assert/strict';
import {readProviderAvatar} from '../character-avatar.js';
import {publicImageRequest} from '../public-image-request.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMGgAAAEUAMFfg0CEAAAAAElFTkSuQmCC','base64');
const uri='data:image/png;base64,'+png.toString('base64');

test('读取内联头像，空字段和无效图片均保留空头像',async()=>{
  for(const invalid of ['',null,'data:image/png;base64,hello','data:image/png;base64,iVBORw0KGgo=','data:image/jpeg;base64,'+png.toString('base64'),'data:text/html;base64,aGVsbG8=']){
    const result=await readProviderAvatar(invalid);assert.equal(result.data,'');assert.match(result.notice,/没找到/);
  }
  const result=await readProviderAvatar(uri);assert.equal(result.data,uri);assert.equal(result.source,null);
});

test('读取候选图片时核对每次跳转，记录最初的图片链接',async()=>{
  const first='https://api.bgm.tv/v0/characters/10/image?type=medium',cdn='https://lain.bgm.tv/pic/crt/test.jpg';
  const urls=[];
  const found=await readProviderAvatar(first,undefined,async(url,options)=>{
    urls.push(url.href);assert.equal(options.redirect,'manual');
    return urls.length===1?new Response(null,{status:302,headers:{location:cdn}}):new Response(png);
  });
  assert.deepEqual(urls,[first,cdn]);assert.equal(found.data,uri);assert.equal(found.source.url,first);

  for(const address of ['http://127.0.0.1/a','https://upload.wikimedia.org@127.0.0.1/a','https://lain.bgm.tv:1234/t','https://lain.bgm.tv.evil.example/a','https://api.bgm.tv/v0/me']){
    assert.equal((await readProviderAvatar(address,undefined,()=>assert.fail('不能请求未受支持的域'))).data,'');
  }
  let called=0;
  const invalid=await readProviderAvatar(cdn,undefined,async()=>{
    called++;return new Response(null,{status:302,headers:{location:'http://127.0.0.1/inside'}});
  });
  assert.equal(called,1);assert.equal(invalid.data,'');
});

test('候选图片超限或网络失败时可继续编辑，玩家取消时停止检索',async()=>{
  const url='https://upload.wikimedia.org/a.png';
  for(const response of [new Response(null,{status:404}),new Response(png,{headers:{'Content-Length':'4194305'}}),new Response(Buffer.alloc(4194305)),new Response('<html>error</html>')]){
    const result=await readProviderAvatar(url,undefined,async()=>response);assert.equal(result.data,'');
  }
  const cancel=new AbortController();
  await assert.rejects(readProviderAvatar(url,cancel.signal,async()=>{cancel.abort();throw cancel.signal.reason;}),{name:'AbortError'});
});

test('动图可以作头像，响应为网页或动图残缺时继续尝试其他图片',async()=>{
  const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const image='https://i0.hdslb.com/portrait.gif';
  assert.equal((await readProviderAvatar(image,undefined,async()=>new Response(gif))).data,'data:image/gif;base64,'+gif.toString('base64'));
  assert.equal((await readProviderAvatar(image,undefined,async()=>new Response(gif.subarray(0,-1)))).data,'');
});

test('目录检索发送固定地址的 POST 请求，保留内容类型和查询正文',async t=>{
  const {EventEmitter}=process.getBuiltinModule('node:events'),{Readable}=process.getBuiltinModule('node:stream');
  const query=JSON.stringify({keyword:'测试'});
  t.mock.method(process.getBuiltinModule('node:https'),'request',(url,opts,receive)=>{
    assert.equal(opts.method,'POST');
    const req=new EventEmitter();
    req.end=body=>{
      assert.equal(body,query);
      const reply=Readable.from([Buffer.from('{"data":[]}')]);
      reply.headers={'content-type':'application/json'};reply.statusCode=200;
      receive(reply);
    };
    return req;
  });
  const response=await publicImageRequest('https://api.bgm.tv/v0/search/characters?limit=8',{method:'POST',body:query});
  assert.equal(response.headers.get('content-type'),'application/json');
  assert.deepEqual(await response.json(),{data:[]});
  assert.throws(()=>publicImageRequest('https://example.org/wrong',{method:'POST',body:query}));
});

test('桌面版读取普通官网图片时使用已核实的 DNS 地址，每次跳转重新核验',async t=>{
  const {Readable}=process.getBuiltinModule('node:stream'),{EventEmitter}=process.getBuiltinModule('node:events');
  const publicHost='art.studio-world.com',secondHost='images.studio-world.com',attempted=[],resolved=[];
  let address='93.184.215.14',mixed=false;
  t.mock.method(process.getBuiltinModule('node:os'),'networkInterfaces',()=>({ethernet:[{address:'93.184.215.15'}]}));
  t.mock.method(process.getBuiltinModule('node:dns'),'lookup',(host,opts,reply)=>{
    assert.equal(opts.family,4);assert.ok(opts.all);resolved.push(host);
    const records=[{address, family:4}];if(mixed)records.push({address:'10.3.2.1',family:4});reply(null,records);
  });
  t.mock.method(process.getBuiltinModule('node:https'),'request',(url,opts,receive)=>{
    const socket=new EventEmitter();
    assert.equal(opts.agent,false);assert.equal(opts.rejectUnauthorized,true);
    socket.end=()=>queueMicrotask(()=>opts.lookup(url.hostname,{all:false},(error,ip,family)=>{
      if(error){socket.emit('error',error);return;}
      assert.equal(ip,address);assert.equal(family,4);attempted.push(url.hostname);
      const redirect=url.hostname===publicHost;
      const message=Readable.from(redirect?[]:[png]);
      message.headers=redirect?{location:'https://'+secondHost+'/head.png'}:{'content-length':String(png.length)};
      message.statusCode=redirect?302:200;receive(message);
    }));
    return socket;
  });
  const start='https://'+publicHost+'/portrait.png';
  assert.equal((await readProviderAvatar(start)).data,uri);
  assert.deepEqual(attempted,[publicHost,secondHost]);assert.deepEqual(resolved,[publicHost+'.',secondHost+'.']);
  attempted.length=0;
  for(address of ['127.0.0.1','10.12.0.1','192.168.0.9','169.254.169.254','100.100.100.200','0.0.0.0','224.0.0.3','198.18.0.1','168.63.129.16','93.184.215.15']){
    assert.equal((await readProviderAvatar(start)).data,'');
  }
  address='93.184.215.14';mixed=true;assert.equal((await readProviderAvatar(start)).data,'');
  assert.deepEqual(attempted,[]);
});
