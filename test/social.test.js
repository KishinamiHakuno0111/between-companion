import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createStore, estimateTokens} from '../core.js';
import {createSocial} from '../social.js';

const minute = 60_000;
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime();

test('玩家新帖越过普通冷却，后来角色发帖不抢走目标；错开读者，免打扰和互动开关有效', async t=>{
  const {store,social,clock,calls}=fixture(t);
  store.db.prepare('UPDATE social_settings SET next_allowed=?').run(clock.time+60*minute);
  const id=social.playerPost('来看看这张照片');
  store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)').run('b','晚一点发出的动态',clock.time+1);
  let delay=social.nextDelay();
  assert.ok(delay>=10000&&delay<=25000);
  clock.time+=delay;await Promise.all([social.tick(),social.tick(true)]);
  assert.equal(social.post(id).comments.length,1);
  assert.equal(calls.length,1);
  delay=social.nextDelay();assert.ok(delay>=minute&&delay<2*minute);
  clock.time+=delay;await social.tick();
  assert.equal(calls.length,2);
  assert.ok(calls.every(c=>JSON.parse(c.messages[1].content).正在阅读的动态.正文==='来看看这张照片'));
  clock.time=at(1,23);social.playerPost('晚安');await social.tick();
  assert.ok(social.nextDelay()>8*60*minute);
  social.updateConfig({commentingEnabled:false});
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM social_player_reads').get().n,0);
});

function enableAPI(store) {
  const s = store.settings();
  s.api.apiKey = 'test-only';
  s.api.model = 'offline-test';
  s.player = {name: 'PRIVATE-PLAYER', persona: 'PRIVATE-PROFILE'};
  store.saveSettings(s);
}
function fixture(t) {
  const store = createStore(), clock = {time: at(1, 10)}, calls = [];
  enableAPI(store);
  store.saveCharacter({id: 'a', name: '云岚', persona: '钟表修复师，话少。', playerOverride: {name: 'PRIVATE-OVERRIDE'}});
  store.saveCharacter({id: 'b', name: '秋浦', persona: '古籍修复师，喜欢看钟表。'});
  const social = createSocial({store, now: () => clock.time, random: () => 0,
    makeProvider(api, signal, purpose, id) {
      return {async complete(messages, opts) {
        calls.push({api, signal, purpose, id, messages, opts});
        return JSON.stringify({content: purpose === 'socialPost' ? '拆开旧钟，发条还亮着。' : '听上去是个很讲究的老物件。',like:false});
      }};
    }});
  t.after(() => {social.stop(); store.db.close();});
  return {store, clock, social, calls};
}

test('玩家和角色互赞、评论，角色间一次回复即止，玩家可连续追问', async t=>{
  const store=createStore();
  enableAPI(store);
  for (const id of ['a','b']) store.saveCharacter({id,name:id,persona:'书店店员'});
  let time=at(1,10);
  const answers=[];
  const social=createSocial({store,now:()=>time,random:()=>0,makeProvider:()=>({async complete(messages){
    const question=JSON.parse(messages[1].content).待回复评论?.正文;
    if (question) answers.push(question);
    return JSON.stringify({content:question?'回应 '+question:'装帧很好看。',like:true});
  }})});
  t.after(()=>{social.stop();store.db.close();});
  social.updateConfig({postingEnabled:false});
  const next=async()=>{const delay=social.nextDelay();assert.ok(delay>0);time+=delay;await social.tick();};
  const postId=Number(store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)').run('a','今天的新书',time).lastInsertRowid);
  await next(); // b reacts to a's post
  await next(); // a responds to b once
  assert.equal(social.nextDelay(),0);
  let post=social.feed().posts[0];
  assert.deepEqual(post.likes,['b']);
  assert.deepEqual(post.comments.map(c=>[c.characterId,c.replyTo]),[['b',null],['a',post.comments[0].id]]);
  assert.deepEqual(post.comments.map(c=>c.unread),[0,0]);
  social.playerInteraction(postId,'like',{liked:true});
  social.playerInteraction(postId,'like',{liked:true});
  assert.equal(social.feed().posts[0].likes.length,2);
  social.playerInteraction(postId,'like',{liked:false});
  for (const question of ['哪一版？','那版封面是什么颜色？']){
    const parent=post.comments.at(-1);
    social.playerInteraction(postId,'comments',{content:question,replyTo:parent.id});
    await next();
    post=social.feed().posts[0];
    assert.equal(post.comments.at(-1).characterId,'a');
    assert.equal(post.comments.at(-1).replyTo,post.comments.at(-2).id);
    assert.equal(post.comments.at(-1).unread,1);
    assert.equal(post.comments.at(-2).unread,0);
    assert.equal(answers.at(-1),question);
    assert.equal(social.nextDelay(),0);
  }
  const own=social.playerPost('玩家分享一本书');
  assert.throws(()=>social.playerInteraction(own,'comments',{content:'串帖',replyTo:post.comments[0].id}));
  await next();
  const playerPost=social.feed().posts.find(p=>p.id===own);
  assert.equal(playerPost.characterId,null);
  assert.equal(playerPost.likes.length,1);
  assert.deepEqual(playerPost.unreadLikes,playerPost.likes);
  assert.equal(playerPost.comments.length,1);
  assert.equal(playerPost.comments[0].unread,1);
});

test('模型漏填点赞时重新判断，既可单独点赞也可评论后不点赞',async t=>{
  const store=createStore();enableAPI(store);
  for(const id of ['author','reader'])store.saveCharacter({id,name:id,persona:'普通读者'});
  let time=at(1,10),calls=0,decideLike=true;
  const social=createSocial({store,now:()=>time,random:()=>0,makeProvider:()=>({async complete(messages){
    calls++;assert.match(messages[0].content,/点赞和留言分别决定/);
    if(calls===1)return '{"content":"欣赏这张图。"}';
    return JSON.stringify({like:decideLike,content:decideLike?'':'这个地方在哪？'});
  }})});
  t.after(()=>{social.stop();store.db.close();});
  social.updateConfig({postingEnabled:false});
  social.updateCharacter('author',{commentingEnabled:false});
  const insert=store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  const first=Number(insert.run('author','刚画好的小猫',time).lastInsertRowid);
  time+=social.nextDelay();await social.tick();
  assert.equal(calls,2);assert.deepEqual(social.post(first).likes,['reader']);assert.equal(social.post(first).comments.length,0);
  decideLike=false;
  const second=Number(insert.run('author','从林间走过',time).lastInsertRowid);
  time+=social.nextDelay();await social.tick();
  assert.deepEqual(social.post(second).likes,[]);assert.equal(social.post(second).comments[0].content,'这个地方在哪？');
  assert.equal(social.nextDelay(),0);
});

test('角色可以给评论已满的动态只点赞，不产生回复任务',async t=>{
  const store=createStore();enableAPI(store);
  for(const id of ['author','1','2','3','reader'])store.saveCharacter({id,name:id,persona:'普通读者'});
  let time=at(1,10);
  const social=createSocial({store,now:()=>time,random:()=>0,makeProvider:()=>({complete:async messages=>{
    assert.match(messages[0].content,/只决定是否点赞/);
    return '{"like":true,"content":""}';
  }})});
  t.after(()=>{social.stop();store.db.close();});
  social.updateConfig({postingEnabled:false});
  for(const id of ['author','1','2','3'])social.updateCharacter(id,{commentingEnabled:false});
  const add=store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  for(const author of ['author',null]){
    const id=Number(add.run(author,'新动态',time).lastInsertRowid);
    for(const c of ['1','2','3'])store.db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at) VALUES(?,?,?,?)').run(id,c,'已评论',time);
    time+=social.nextDelay();await social.tick();
    const post=social.post(id);
    assert.deepEqual(post.likes,['reader']);assert.equal(post.comments.length,3);
    assert.deepEqual(post.unreadLikes||[],author?[]:['reader']);
    assert.equal(social.nextDelay(),0);
  }
});

test('公开发帖单独检查全角和半角动作，保留有意义的括注和玩家原文',async t=>{
  const store=createStore();enableAPI(store);
  store.saveCharacter({id:'a',name:'赖光',persona:'武士',examples:'（理了理袖口）请坐。'});
  let time=at(1,10);
  const draft='留了一块金锷烧（京都买的）。\n\n（把碟子搁在托盘上，理了理袖口）御主若还没睡，正好。(微笑)';
  const social=createSocial({store,now:()=>time,random:()=>0,makeProvider:()=>({complete:async messages=>{
    if(messages[0].content.includes('审读')){
      assert.equal(JSON.parse(messages[1].content).括号片段.length,3);
      return '{"remove":[1,2]}';
    }
    assert.match(messages[0].content,/不要用全角或半角括号/);
    assert.doesNotMatch(messages[0].content,/括号动作只在/);
    return JSON.stringify({content:draft});
  }})});
  t.after(()=>{social.stop();store.db.close();});
  time+=social.nextDelay();await social.tick();
  assert.equal(social.feed().posts[0].content,'留了一块金锷烧（京都买的）。\n\n御主若还没睡，正好。');
  assert.equal(social.post(social.playerPost(draft)).content,draft);
});

test('旧动态迁移保留作者、评论、游标和删除级联',t=>{
  const store=createStore(), db=store.db;
  store.saveCharacter({id:'a',name:'A',persona:'A'});
  db.exec(`CREATE TABLE social_posts(id INTEGER PRIMARY KEY AUTOINCREMENT,character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,content TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE social_comments(id INTEGER PRIMARY KEY AUTOINCREMENT,post_id INTEGER NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,content TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(post_id,character_id));
    INSERT INTO social_posts VALUES(5,'a','旧帖',100),(10,'a','已删',200);
    INSERT INTO social_comments VALUES(3,5,'a','旧评',150);
    DELETE FROM social_posts WHERE id=10`);
  const social=createSocial({store});
  t.after(()=>{social.stop();db.close();});
  assert.equal(social.feed().posts[0].comments[0].id,3);
  assert.equal(social.playerPost('新帖'),11);
  social.playerInteraction(5,'comments',{replyTo:3,content:'新评'});
  db.prepare('DELETE FROM characters WHERE id=?').run('a');
  assert.deepEqual(social.feed().posts.map(p=>p.id),[11]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('独立发帖/评论开关、初次排期、公开人设上下文与消重', async t => {
  const {store, clock, social, calls} = fixture(t);
  social.updateCharacter('a', {commentingEnabled: false});
  social.updateCharacter('b', {postingEnabled: false});
  store.addMessage('a', 'user', 'PRIVATE-CHAT');
  store.saveMemory('b', {key:'test', title:'private', content:'PRIVATE-MEMORY', category:'长期事实', source:'test', evidence:'private'});
  assert.equal(social.nextDelay(), 2 * minute);
  await social.tick();
  assert.equal(calls.length, 0);
  clock.time += 2 * minute;
  await social.tick();
  assert.equal(social.feed().posts.length, 1);
  assert.equal(social.nextDelay(), 12 * minute);
  clock.time += 12 * minute;
  await social.tick();
  assert.deepEqual(calls.map(c => [c.purpose, c.id]), [['socialPost','a'],['socialComment','b']]);
  assert.match(calls[0].messages[1].content, /钟表修复师/);
  assert.match(calls[1].messages[1].content, /古籍修复师/);
  assert.match(calls[1].messages[1].content, /拆开旧钟/);
  assert.doesNotMatch(calls[1].messages[1].content, /钟表修复师/);
  for (const c of calls) {
    assert.doesNotMatch(JSON.stringify(c.messages), /PRIVATE-|test-only/);
    assert.equal(c.opts.purpose, c.purpose);
    assert.equal(c.opts.json, true);
    assert.equal(c.api.webSearch, false);
  }
  const [post] = social.feed().posts;
  assert.equal(post.characterId, 'a');
  assert.equal(post.comments[0].characterId, 'b');
  assert.ok(Date.parse(post.createdAt) < Date.parse(post.comments[0].createdAt));
  await social.tick();
  assert.equal(calls.length, 2);
  // The model repeats the previous post verbatim at the next scheduled opportunity.
  clock.time += social.nextDelay();
  await social.tick();
  assert.equal(social.feed().posts.length, 1);
  assert.equal(social.feed().posts[0].comments.length, 1);
});

test('免打扰、过期机会、无模型以及全局开关均不触发补发', async t => {
  const {store, clock, social, calls} = fixture(t);
  clock.time = at(1, 22, 28);
  social.updateCharacter('a', {frequency:'lively'});
  social.updateCharacter('b', {postingEnabled:false, commentingEnabled:false});
  assert.equal(social.nextDelay(), at(2, 8, 2) - clock.time);
  clock.time = at(2, 2);
  await social.tick();
  assert.equal(calls.length, 0);
  clock.time = at(5, 12);
  await social.tick();
  assert.equal(calls.length, 0);
  assert.equal(social.nextDelay(), 2 * minute);
  social.updateConfig({postingEnabled: false, frequency: 'quiet'});
  assert.equal(social.nextDelay(), 0);
  assert.equal(social.characterConfig('a').frequency, 'lively');
  assert.equal(social.characterConfig('b').postingEnabled, false);
  social.updateConfig({postingEnabled: true});
  const settings = store.settings();
  settings.api.apiKey = '';
  store.saveSettings(settings);
  assert.equal(social.nextDelay(), 0);
  clock.time += 5 * minute;
  await social.tick();
  assert.equal(calls.length, 0);
  enableAPI(store);
  assert.equal(social.nextDelay(), 2 * minute);
  assert.throws(() => social.updateConfig({frequency: 'inherit'}), /活跃程度/);
  assert.throws(() => social.updateConfig({frequency: ['regular']}), /活跃程度/);
  assert.throws(() => social.updateCharacter('b', {postingEnabled:1}), /开关/);
  assert.throws(() => social.characterConfig('unknown'), e => e.status === 404);
});

test('分页游标与评论顺序稳定；删除角色按外键清除相关动态及评论', t => {
  const {store, social, clock} = fixture(t);
  const insert = store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  for (const [id, msg] of [['a','一'],['b','二'],['a','三']]) insert.run(id,msg,clock.time);
  store.saveCharacter({id:'c',name:'丙',persona:'作者'});
  const comment = store.db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at) VALUES(1,?,?,?)');
  comment.run('c','较晚评',clock.time+5000);
  comment.run('b','较早评',clock.time+2000);
  const first = social.feed({limit:2});
  assert.deepEqual(first.posts.map(p=>p.id), [3,2]);
  assert.equal(first.nextBefore,2);
  insert.run('b','四',clock.time+6000);
  const rest = social.feed({before:first.nextBefore,limit:2});
  assert.deepEqual(rest.posts.map(p=>p.id),[1]);
  assert.equal(rest.nextBefore,null);
  assert.deepEqual(rest.posts[0].comments.map(c=>c.content),['较早评','较晚评']);
  store.db.prepare('DELETE FROM characters WHERE id=?').run('b');
  assert.deepEqual(social.feed().posts.map(p=>p.id),[3,1]);
  assert.deepEqual(social.feed().posts.at(-1).comments.map(c=>c.characterId),['c']);
  store.db.prepare('DELETE FROM characters WHERE id=?').run('a');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM social_comments').get().n,0);
  assert.throws(()=>social.feed({before:-1}), /游标/);
});

test('广场和作者动态使用实际发帖时间和同毫秒编号分页，保留其他角色的评论', t => {
  const {store, social, clock} = fixture(t);
  const insert = store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  for (const [author, offset] of [['a',200],['b',400],['a',100],['b',200],['a',300],['a',200]]) {
    insert.run(author,'内容',clock.time+offset);
  }
  const comment = store.db.prepare('INSERT INTO social_comments(post_id,character_id,content,created_at) VALUES(?,?,?,?)');
  comment.run(2,'a','在别人的动态留言',clock.time+500);
  comment.run(5,'b','其他角色的评论',clock.time+600);
  assert.deepEqual(social.feed().posts.map(p=>p.id),[2,5,6,4,1,3]);
  const page = social.feed({characterId:'a',limit:2});
  assert.deepEqual(page.posts.map(p=>p.id),[5,6]);
  assert.equal(page.posts[0].comments[0].characterId,'b');
  assert.equal(page.nextBefore,6);
  insert.run('a','中途发布的新动态',clock.time+800);
  const older = social.feed({characterId:'a',before:page.nextBefore,limit:2});
  assert.deepEqual(older.posts.map(p=>p.id),[1,3]);
  assert.equal(older.nextBefore,null);
  assert.deepEqual(social.feed({before:2,limit:2}).posts.map(p=>p.id),[5,6]);
  assert.deepEqual(social.feed({before:6,limit:2}).posts.map(p=>p.id),[4,1]);
  assert.deepEqual(social.feed({characterId:'unknown'}),{posts:[],nextBefore:null});
  assert.throws(()=>social.feed({characterId:'a',before:2}),e=>e.status===400);
  store.db.prepare('DELETE FROM social_posts WHERE id=6').run();
  assert.throws(()=>social.feed({before:6}),e=>e.status===400);
});

test('两实例和重启共享节流与排期，跨实例关闭后又开启仍拒绝在途回复', async t => {
  const folder = mkdtempSync(join(tmpdir(),'between-social-')), path = join(folder,'social.sqlite');
  const a = createStore(path), b = createStore(path);
  let time = at(1,10), count = 0, release;
  const response = new Promise(resolve => {release = resolve;});
  const options = {now:() => time, random:() => 0, makeProvider:() => ({complete:() => {count++; return response;}})};
  const first = createSocial({...options,store:a}), other = createSocial({...options,store:b});
  t.after(()=>{
    first.stop();other.stop();
    if (a.db.isOpen) a.db.close();
    if (b.db.isOpen) b.db.close();
    rmSync(folder,{recursive:true,force:true});
  });
  enableAPI(a);
  for (const id of ['a','b']) a.saveCharacter({id,name:id,persona:'独立人设'});
  assert.equal(first.nextDelay(), 2*minute);
  assert.equal(other.nextDelay(), 2*minute);
  time += 2*minute;
  const underway = first.tick();
  await other.tick();
  assert.equal(count,1);
  other.updateCharacter('a',{postingEnabled:false});
  other.updateCharacter('a',{postingEnabled:true});
  release('{"content":"过时回复"}');
  await underway;
  assert.equal(first.feed().posts.length,0);
  assert.equal(other.nextDelay(),12*minute);
  time += 12*minute;
  await other.tick();
  assert.equal(count,2);
  assert.equal(first.feed().posts.length,1);
  await first.tick();
  assert.equal(count,2);
  first.stop(); other.stop();
  a.db.close(); b.db.close();
  const reopened = createStore(path), restarted = createSocial({...options,store:reopened});
  try {
    assert.equal(restarted.feed().posts.length,1);
    assert.ok(restarted.nextDelay() >= 12*minute);
    await restarted.tick();
    assert.equal(count,2);
  } finally { restarted.stop(); reopened.db.close(); }
});

test('关闭运行环境会取消生成；无其他角色的动态时不发评论', async t => {
  const {store, clock, social} = fixture(t);
  store.db.prepare('DELETE FROM characters WHERE id=?').run('b');
  await social.tick();clock.time += 2 * minute;await social.tick();
  social.updateConfig({postingEnabled:false});
  assert.equal(social.nextDelay(),0);
  let unblock, signal;
  const another = createSocial({store, now:() => clock.time,random:()=>0,
    makeProvider:(_api,s) => {signal=s;return {complete:()=>new Promise(resolve=>{unblock=resolve;})};}});
  another.updateConfig({postingEnabled:true});
  clock.time += another.nextDelay();
  const inFlight = another.tick();
  another.stop();
  assert.equal(signal.aborted,true);
  unblock('{"content":"不应公开的回复"}');
  await inFlight;
  assert.equal(social.feed().posts.length,1);
});

test('4096 上下文裁剪长人设及公开记录，保留角色与原帖内容并为格式修复预留预算', async t => {
  const {store, clock, social, calls} = fixture(t);
  const settings = store.settings();
  settings.api.contextTokens = 4096;
  store.saveSettings(settings);
  for (const id of ['a','b']) {
    const person = store.character(id);
    store.saveCharacter({...person, persona:'角色开头' + '文"\n🪶'.repeat(990) + '人物末尾',examples:id+'独有语气'+'欸，🪶'.repeat(480)});
  }
  const previous = '原帖开头' + '钟🕰'.repeat(190) + '最后一句';
  const insert = store.db.prepare('INSERT INTO social_posts(character_id,content,created_at) VALUES(?,?,?)');
  for (let i=0;i<4;i++) insert.run('a', previous, clock.time - 40 * 60 * minute + i);
  social.updateCharacter('a', {commentingEnabled:false});
  social.updateCharacter('b', {postingEnabled:false});
  clock.time += social.nextDelay();
  await social.tick();
  assert.equal(calls[0].purpose, 'socialPost');
  const own = JSON.parse(calls[0].messages[1].content);
  assert.match(calls[0].messages[0].content,/a独有语气/);assert.doesNotMatch(calls[0].messages[0].content,/b独有语气/);
  assert.match(own.你的角色.人设, /^角色开头.+人物末尾$/s);
  assert.ok(own.你最近公开写过的动态.length >= 1);
  insert.run('a', previous,clock.time);
  clock.time += social.nextDelay();
  await social.tick();
  assert.equal(calls[1].purpose, 'socialComment');
  const reply = JSON.parse(calls[1].messages[1].content);
  assert.match(reply.正在阅读的动态.正文, /^原帖开头.+最后一句$/s);
  assert.match(calls[1].messages[0].content,/b独有语气/);assert.doesNotMatch(calls[1].messages[0].content,/a独有语气/);
  assert.match(reply.你的角色.人设, /^角色开头.+人物末尾$/s);
  for (const call of calls) assert.ok(estimateTokens(call.messages) + call.opts.maxTokens + 256 <= 4096);
});

test('发帖后降为低频会从上次实际发布时间重新计算，不因改设置立即再发', async t => {
  const {social, clock, calls} = fixture(t);
  social.updateCharacter('b', {postingEnabled:false,commentingEnabled:false});
  social.updateConfig({frequency:'lively'});
  clock.time += social.nextDelay();
  await social.tick();
  assert.equal(calls.length,1);
  assert.equal(social.nextDelay(),4*60*minute);
  social.updateConfig({frequency:'quiet'});
  assert.ok(social.nextDelay() >= 20*60*minute);
  clock.time += 5*60*minute;
  await social.tick();
  assert.equal(calls.length,1);
});
