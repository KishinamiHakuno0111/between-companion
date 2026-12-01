// Desktop pins each connection to a public DNS result. On Android, lookup providers
// use fixed catalog/search endpoints and character-avatar.js checks each image host.
const net=process.getBuiltinModule?.('node:net');
export const supportsPublicImageHosts=Boolean(net);
const blocked=net?new net.BlockList():null;
if(blocked){
  for(const [address,prefix] of [
    ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],
    ['192.0.0.0',24],['192.0.2.0',24],['192.31.196.0',24],['192.52.193.0',24],['192.88.99.0',24],['192.168.0.0',16],
    ['192.175.48.0',24],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
  ])blocked.addSubnet(address,prefix);
  blocked.addAddress('168.63.129.16'); // Azure VM-local platform address.
}

function lookupPublicIPv4(host,options,callback){
  // Absolute DNS names avoid the machine's internal search suffixes.
  process.getBuiltinModule('node:dns').lookup(host+'.',{all:true,family:4},(error,records)=>{
    if(error)return callback(error);
    let interfaces;
    try{interfaces=Object.values(process.getBuiltinModule('node:os').networkInterfaces()).flat();}
    catch(error){callback(error);return;}
    const local=new Set(interfaces.filter(Boolean).map(iface=>iface.address));
    if(!records.length||records.some(({address})=>!net.isIPv4(address)||blocked.check(address)||local.has(address))){
      callback(new Error('头像地址未解析到公网 IPv4。'));return;
    }
    if(options.all)callback(null,records);
    else callback(null,records[0].address,4);
  });
}

export function publicImageRequest(input,{headers,signal,method='GET',body}={}){
  const url=new URL(input);
  // Only accept DNS names. Node skips the lookup callback for IP literals.
  if(url.protocol!=='https:'||url.username||url.password||url.port||!validImageHost(url.hostname))throw new Error('需要公开的 HTTPS 图片地址。');
  const catalogSearch=method==='POST'&&url.hostname==='api.bgm.tv'&&url.pathname==='/v0/search/characters';
  if(method!=='GET'&&!catalogSearch)throw new Error('不支持的头像检索请求。');
  const https=process.getBuiltinModule('node:https'),{Readable}=process.getBuiltinModule('node:stream');
  return new Promise((resolve,reject)=>{
    const request=https.request(url,{headers,method,signal,lookup:lookupPublicIPv4,family:4,agent:false,autoSelectFamily:false,rejectUnauthorized:true},incoming=>{
      try{
        const headers=new Headers();
        for(const key of ['location','content-length','content-type'])if(incoming.headers[key])headers.set(key,incoming.headers[key]);
        const status=incoming.statusCode;
        const body=[204,205,304].includes(status)?null:Readable.toWeb(incoming);
        if(!body)incoming.resume();
        resolve(new Response(body,{status,headers}));
      }catch(error){incoming.destroy();reject(error);}
    });
    request.once('error',reject);
    request.end(catalogSearch?body:undefined);
  });
}

export function validImageHost(host){
  return host.includes('.')&&/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(host)&&
    !/\.(?:localhost|local|internal|lan|corp|home|test|invalid|example|onion|arpa)$/i.test(host);
}
