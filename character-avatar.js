import {imageMime} from './attachments.js';
import {publicImageRequest,supportsPublicImageHosts,validImageHost} from './public-image-request.js';

const inlineLimit=1000000,downloadLimit=4*1024*1024;
const maxEncoded=4*Math.ceil(inlineLimit/3);
const imageHosts=['upload.wikimedia.org','lain.bgm.tv','cdn.myanimelist.net','s4.anilist.co','static.wikia.nocookie.net','media.fgo.wiki','static.atlasacademy.io',
  'img.moegirl.org.cn','img.moegirl.tw','i0.hdslb.com','i1.hdslb.com','i2.hdslb.com','upload-bbs.miyoushe.com',
  'act-upload.mihoyo.com','upload-os-bbs.hoyolab.com','act-upload.hoyoverse.com','fastcdn.hoyoverse.com','raw.githubusercontent.com'];
export const isPortraitThumbnailHost=host=>/^(?:tse?[1-4]\.mm\.bing\.net|tse[1-4]-mm\.cn\.bing\.net|p\d\.ssl\.qhimgs1\.com)$/.test(host);
const noImage='没找到可用的角色头像。可以上传图片，或点击「AI 生成头像」。';

function avatarMime(bytes){
  const mime=imageMime(bytes);
  // Reject partial downloads before passing the image to the editor for cropping.
  if(mime==='image/png'&&bytes.length>=45&&bytes.toString('ascii',12,16)==='IHDR'&&
      bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0&&bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND')return mime;
  if(mime==='image/jpeg'&&bytes.length>4&&bytes.at(-2)===255&&bytes.at(-1)===217)return mime;
  if(mime==='image/webp'&&bytes.length>=20&&bytes.readUInt32LE(4)+8===bytes.length)return mime;
  if(mime==='image/gif'&&bytes.length>=14&&bytes.readUInt16LE(6)>0&&bytes.readUInt16LE(8)>0&&bytes.at(-1)===0x3b)return mime;
  return null;
}

export function permittedPortraitUrl(value){
  const url=new URL(value);
  if(url.protocol!=='https:'||url.port||url.username||url.password)return null;
  if(imageHosts.includes(url.hostname)||isPortraitThumbnailHost(url.hostname))return url;
  if(url.hostname==='api.bgm.tv')return /^\/v0\/characters\/[1-9]\d*\/image$/.test(url.pathname)?url:null;
  return supportsPublicImageHosts&&validImageHost(url.hostname)?url:null;
}

async function download(url,signal,request){
  for(let hop=0;hop<=2;hop++){
    const response=await request(url,{signal,redirect:'manual',credentials:'omit',headers:{'User-Agent':'BetweenCompanion (https://github.com/KishinamiHakuno0111/between-companion)'}});
    if(response.status>=300&&response.status<400){
      await response.body?.cancel();
      const location=response.headers.get('location');
      if(!location||hop===2)return null;
      url=permittedPortraitUrl(new URL(location,url));
      if(!url)return null;
      continue;
    }
    if(!response.ok||!response.body||Number(response.headers.get('content-length'))>downloadLimit){
      await response.body?.cancel();
      return null;
    }
    const reader=response.body.getReader(),chunks=[];
    let size=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.length;
        if(size>downloadLimit){await reader.cancel();return null;}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    return Buffer.concat(chunks);
  }
}

export async function readProviderAvatar(value,signal,request=supportsPublicImageHosts?publicImageRequest:fetch){
  signal?.throwIfAborted();
  if(!value)return {data:'',notice:noImage};
  try{
    let bytes,expectedMime,source=null;
    if(value.startsWith('data:')){
      const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
      if(!match||match[2].length>maxEncoded)return {data:'',notice:noImage};
      expectedMime=match[1];
      bytes=Buffer.from(match[2],'base64');
      if(bytes.toString('base64')!==match[2])return {data:'',notice:noImage};
    }else{
      if(value.length>4096)return {data:'',notice:noImage};
      const url=permittedPortraitUrl(value);
      if(!url)return {data:'',notice:noImage};
      const timeout=AbortSignal.timeout(12000);
      bytes=await download(url,signal?AbortSignal.any([signal,timeout]):timeout,request);
      source={url:url.href,title:'角色图片'};
    }
    signal?.throwIfAborted();
    if(!bytes?.length||bytes.length>(expectedMime?inlineLimit:downloadLimit))return {data:'',notice:noImage};
    const mime=avatarMime(bytes);
    if(!mime||(expectedMime&&expectedMime!==mime))return {data:'',notice:noImage};
    return {data:'data:'+mime+';base64,'+bytes.toString('base64'),source,notice:'已找到角色头像。'};
  }catch{signal?.throwIfAborted();return {data:'',notice:noImage};}
}
