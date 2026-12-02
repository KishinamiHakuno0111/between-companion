// These tokens can request delivery, but are never evidence that an image exists.
const marker = /<send_image\s*\/?>|[[【［]\s*(?:图片|照片|配图|表情包?|image|photo)(?:\s*[:：][^\n\]】］]*)?\s*[\]】］]|!\[[^\]\n]*\]\([^\n)]*\)/gi;
const imageTopic = /照片|相片|图片|配图|自拍|拍照|相册|抓拍|拍(?:了|好)?(?:一|几)?张|发图|重画|生图|出图|画一张|灵衣样式|photo|picture|selfie/i;
const attachmentSyntax = /<send_image\b|[[【［]\s*(?:图片|照片|配图|表情包?|image|photo)\s*[:：\]】］]|!\[/i;
const supplied = /(?:图(?:片)?|照片|自拍)[^。！？\n]{0,12}(?:发给你了|发你了|发过去了|给你看|收好|在这[里儿]?|如下)|(?:给你发|发你|发了|附上|给你看|给你传)[了张这那一几]*[^。！？\n]{0,8}(?:照片|自拍|图片|这张图)|(?:here(?:'s| is)|i(?:'ve| have) (?:sent|attached)) (?:the |a |my )?(?:photo|picture|image)/i;
const showing = /给你看|给你发过去|发给你了|发过去了|你看这张|还有这张|这张拍的是|看完了记得|看看这张|收图|请查收/;
const deferred = /(?:下次|改天|明天|以后|回头|等会儿|稍后|不想|不打算|不能|不会|不方便|没法|不|没)(?:.{0,8})(?:给你看|给你发|发给你|发过去)|(?:你|您)(?:能不能|可以|能|要不要)?给我/;
const declined = /(?:不想|不愿意?|不打算|不方便|没打算|不准备)(?:给你|现在)?(?:拍|发|分享|给你看)|(?:照片|这张图|今天|这次)(?:我|就|先)?不发/;

export const noPicture = '这次没能把图发给你。';
export const cleanCaption = text => text.replace(marker,'').trim();

export function offersImage(text,visual){
  if(attachmentSyntax.test(text))return true;
  return text.split(/[。！？!?\n]/).some(sentence=>!deferred.test(sentence)&&
    (supplied.test(sentence)||(visual||imageTopic.test(sentence)||/调整好了|拍好了|画好了/.test(sentence))&&showing.test(sentence)));
}

export function visualConversation(history){
  return history.slice(-3).some(m=>m.metadata?.media||imageTopic.test(m.content));
}

// Release ordinary sentences as they arrive. Hold a possible handoff until the
// media store has actual bytes; a later paragraph may contain just the marker.
export async function chatReply({provider,messages,history,chooseImage,onText,onEvent}){
  const deliver=(picture,prefix='')=>{
    const caption=picture?.caption||noPicture;
    onText(caption);
    return {content:prefix+caption,metadata:picture?.asset?{media:picture.asset}:{},finishReason:'stop'};
  };
  const planned=await chooseImage();
  if(planned)return deliver(planned);

  const visual=visualConversation(history);
  let held=visual,pending='',sent=0;
  const result=await provider.stream(messages,chunk=>{
    if(held)return;
    pending+=chunk;
    if(!/[。！？.!?\n>]/.test(chunk))return;
    const boundary=/<\|message_break\|>|[。！？.!?\n]/g;
    let start=0;
    for(const end of pending.matchAll(boundary)){
      const next=end.index+end[0].length,sentence=pending.slice(start,next);
      if(imageTopic.test(sentence)||showing.test(sentence)||offersImage(sentence,false)){held=true;break;}
      onText(sentence);sent+=sentence.length;start=next;
    }
    pending=pending.slice(start);
  },onEvent);
  const rest=result.content.slice(sent);
  if(declined.test(rest)&&!attachmentSyntax.test(rest)){
    if(rest)onText(rest);
    return result;
  }
  const offered=offersImage(rest,visual||imageTopic.test(rest));
  if(offered){
    const picture=await chooseImage(result.content);
    return deliver(picture,result.content.slice(0,sent));
  }
  if(rest)onText(rest);
  return result;
}

export function proactiveCaption(text,picture,history){
  if(picture?.asset)return cleanCaption(text)||picture.asset.label;
  if(picture?.caption)return picture.caption;
  return offersImage(text,visualConversation(history))?noPicture:text;
}
