import {readPortraitText} from './portrait-web.js';

// Mooncell's Chinese profile fields transcribe the in-game unlockable profile for one Saint Graph.
export async function servantProfile(name,aliases,work,idea,classHint,signal){
  if(!/fgo|fate\s*[/／]\s*grand\s*order|命运[－-]?冠位指定/i.test(work+' '+idea))return null;
  const classes='Saber Archer Lancer Rider Caster Assassin Berserker Ruler Avenger AlterEgo MoonCancer Foreigner Pretender Shielder Beast'.split(' ');
  const requested=classes.find(label=>idea.toLowerCase().includes(label.toLowerCase()))||classes.find(label=>label.toLowerCase()===classHint?.trim().toLowerCase());
  const names=[name,...aliases].map(s=>s.normalize('NFKC').trim()).filter(s=>s&&s.length<=80&&!/[|#<>\n]/.test(s)).slice(0,6);
  if(!names.length)return null;
  const titles=[...new Set(names.flatMap(s=>requested?[s,s.split('(')[0].trim()+'('+requested+')',s.split('(')[0].trim()]:[s]))];
  const query=new URLSearchParams({action:'query',format:'json',formatversion:'2',prop:'revisions',rvprop:'content',rvslots:'main',redirects:'1',titles:titles.join('|')});
  try{
    const timeout=AbortSignal.timeout(9000);
    const response=await fetch('https://fgo.wiki/api.php?'+query,{signal:signal?AbortSignal.any([signal,timeout]):timeout,redirect:'error'});
    const {query:result}=JSON.parse(await readPortraitText(response,1_500_000));
    const titlesByAlias=new Map([...(result?.normalized||[]),...(result?.redirects||[])].map(r=>[r.from,r.to]));
    for(const title of titles){
      const normalized=titlesByAlias.get(title)||title;
      const page=result?.pages?.find(p=>p.title===(titlesByAlias.get(normalized)||normalized));
      const raw=page?.revisions?.[0]?.slots?.main?.content||'';
      const role=raw.match(/^\|职阶=([^\r\n]+)/m)?.[1]?.trim();
      if(!role||(requested&&role.toLowerCase()!==requested.toLowerCase()))continue;
      const section=raw.split(/^==资料==[ \t]*\r?$/m)[1]?.split(/^==[^=]/m)[0]||'';
      const lore=section.split(/^\|/m).flatMap(field=>{
        const match=/^(详情|资料\d+)=([\s\S]*)/.exec(field);
        return match?[match[1]+'：'+match[2].split(/^\}\}/m)[0].trim()]:[];
      }).join('\n\n');
      if(lore.length<150)continue;
      return {lore:lore.slice(0,7500),source:{title:'Mooncell · '+page.title+'（'+role+'）游戏资料',url:'https://fgo.wiki/w/'+encodeURIComponent(page.title)}};
    }
  }catch{signal?.throwIfAborted();}
  return null;
}
