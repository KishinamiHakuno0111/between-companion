import {checkCapability,imageMime} from './attachments.js';

export function isAvatarVisionUnsupported(error){
  return error?.code==='MODEL_IMAGE_UNSUPPORTED';
}

// Only uploaded character portraits are reference images. The app also stores legacy
// preset names and empty strings for initial-letter avatars.
export function avatarImagePart(api,avatar,signal){
  signal?.throwIfAborted();
  if(typeof avatar!=='string'||!avatar.startsWith('data:'))return null;
  const header=/^data:image\/(png|jpeg|webp);base64,/.exec(avatar);
  if(!header||avatar.length>=1400000)throw new Error('角色头像格式无效，请重新选择头像。');
  const bytes=Buffer.from(avatar.slice(header[0].length),'base64');
  if(imageMime(bytes)!=='image/'+header[1])throw new Error('角色头像格式与图片内容不一致，请重新选择头像。');
  try{checkCapability(api,'image');}
  catch(error){throw Object.assign(error,{code:'MODEL_IMAGE_UNSUPPORTED'});}
  return {type:'image_url',image_url:{url:avatar},_estimatedTokens:1024};
}
