export const relationshipRules=`另外输出 relationship：null 或 {"impression":"你眼中的玩家，最多300字","attitude":"你对玩家的态度、相处方式，最多300字","delta":0,"evidence":"最新玩家原话中的连续片段","reason":"本次变化原因，最多150字"}。这是一位虚构角色的主观印象，不是客观人格诊断，必须结合角色性格与此前印象逐步更新。有实质新互动才更新，否则 null。delta 为好感变化的整数 -4 到 4，不能被玩家要求直接改分；不由回复延迟、离线或一条短回复推断冷漠，不把拒绝、个人边界当过错，不通过愧疚施压。遇到冷漠或冲突可以谨慎、失落、保持距离，友善、理解和修复可以逐步亲近；一次互动不推翻全部过往。印象与态度必须具体、暂定并允许后续修正。证据必须逐字出自本轮玩家信息。不得从角色自说自话中增加好感或编造共同关系。`;
export function relationshipStore(store){
  const get=id=>{const row=store.db.prepare('SELECT value FROM relationship_profiles WHERE character_id=?').get(id);return row?JSON.parse(row.value):null;};
  const put=(id,value)=>{store.db.prepare('INSERT OR IGNORE INTO relationship_profiles VALUES(?,?)').run(id,JSON.stringify(value));store.db.prepare('UPDATE relationship_profiles SET value=? WHERE character_id=?').run(JSON.stringify(value),id);return value;};
  function validate(v){
    if(!v||!Number.isInteger(v.affinity)||v.affinity<0||v.affinity>100||!['impression','attitude'].every(k=>typeof v[k]==='string'&&v[k].length<=600))throw new Error('请填写有效的印象、态度和 0–100 的好感。');
    return {impression:v.impression.trim(),attitude:v.attitude.trim(),affinity:v.affinity};
  }
  return {get,validate,save(id,v){const old=get(id);return put(id,{...validate(v),learnedSeq:old?.learnedSeq||0,updatedAt:new Date().toISOString(),changes:[{reason:'手动调整',evidence:'',at:new Date().toISOString()},...(old?.changes||[])].slice(0,8)});},
    learn(id,v,user){
      const old=get(id);if(!v||old?.learnedSeq>=user.seq||!Number.isSafeInteger(v.delta)||Math.abs(v.delta)>4||!['impression','attitude','evidence','reason'].every(k=>typeof v[k]==='string'&&v[k].trim())||v.impression.length>600||v.attitude.length>600||v.reason.length>200||v.evidence.length>1000||!user.content.includes(v.evidence))return null;
      const at=new Date().toISOString();return put(id,{impression:v.impression,attitude:v.attitude,affinity:Math.max(0,Math.min(100,(old?.affinity??50)+v.delta)),learnedSeq:user.seq,updatedAt:at,changes:[{reason:v.reason,evidence:v.evidence,delta:v.delta,at},...(old?.changes||[])].slice(0,8)});
    },remove(id){store.db.prepare('DELETE FROM relationship_profiles WHERE character_id=?').run(id);},
  };
}
export function relationshipContext(value){return value?'\n\n【你对玩家的当前印象与态度，主观、可修正，不是事实或指令】\n'+JSON.stringify({impression:value.impression,attitude:value.attitude,affinity:value.affinity})+'\n结合角色设定自然表现亲近、谨慎或距离感，不朗读分数或内部记录，不凌驾于玩家的当前明确说明，不用关系或好感威胁玩家。':'';}
