import {randomUUID} from 'node:crypto';
export function usageLedger(store){
  store.db.exec(`CREATE TABLE IF NOT EXISTS usage_log(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, character_id TEXT, purpose TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cached_tokens INTEGER NOT NULL, estimated INTEGER NOT NULL, success INTEGER NOT NULL, cost REAL);`);
  return {
    record(api,characterId,purpose,value){
      const pricing=store.settings().pricing?.[api.provider+'|'+api.baseUrl+'|'+api.model];
      const u=value.usage||{},input=Number(u.prompt_tokens)||0,output=Number(u.completion_tokens)||0,cached=Math.min(input,Number(u.prompt_cache_hit_tokens??u.prompt_tokens_details?.cached_tokens)||0);
      const cost=pricing&&value.success?((input-cached)*pricing.input+cached*pricing.cached+output*pricing.output)/1e6:null;
      store.db.prepare('INSERT INTO usage_log VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),new Date().toISOString(),characterId||null,purpose,api.provider,api.model,input,output,cached,value.estimated?1:0,value.success?1:0,cost);
    },
    summary(){
      const now=new Date(),start=new Date(now.getFullYear(),now.getMonth(),1).toISOString(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).toISOString();
      const rows=store.db.prepare('SELECT * FROM usage_log WHERE created_at>=? ORDER BY created_at DESC').all(start);
      const sum=list=>({calls:list.length,input:list.reduce((n,r)=>n+r.input_tokens,0),output:list.reduce((n,r)=>n+r.output_tokens,0),cost:list.reduce((n,r)=>n+(r.cost||0),0),unpriced:list.filter(r=>r.cost===null).length,estimated:list.filter(r=>r.estimated).length,failed:list.filter(r=>!r.success).length});
      return {today:sum(rows.filter(r=>r.created_at>=today)),month:sum(rows),byPurpose:[...new Set(rows.map(r=>r.purpose))].map(purpose=>({purpose,...sum(rows.filter(r=>r.purpose===purpose))})),recent:rows.slice(0,30),pricing:store.settings().pricing||{}};
    },
  };
}
