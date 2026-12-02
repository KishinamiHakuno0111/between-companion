import {legacyEmoji} from './dialogue.js';
import {mediaFigure} from './media-ui.js';
const frequencyOptions = [
  ['quiet', '偶尔 · 20–36 小时'], ['regular', '适中 · 8–18 小时'], ['lively', '活跃 · 4–9 小时'],
];
const timestamp = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
// The API orders posts by publication time, then by ID when timestamps are equal.
function newestFirst(a, b) {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id;
}

export function createSocialUI({mediaUI,api, esc, avatar, icon, toast, openModal, getPlayer, openSquare, getCharacters, hasModel, openSettings, connectModel}) {
  const page = document.querySelector('#socialPage');
  const title = page.querySelector('#socialTitle');
  const scroll = page.querySelector('#socialScroll');
  const list = page.querySelector('#socialPosts');
  const status = page.querySelector('#socialFeedStatus');
  const refresh = page.querySelector('#socialRefresh');
  const more = page.querySelector('#socialMore');
  let request, nextBefore = null, feed = [], feedError = false, feedSettings;
  let backgroundRequest, timer;
  let authorId = null;
  let mine = false;
  let saving = Promise.resolve();

  function time(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : `<time datetime="${esc(value)}">${esc(timestamp.format(date))}</time>`;
  }

  function postHTML(post, authors) {
    const person=id=>id===null?{...getPlayer(),name:getPlayer()?.name || '我'}:authors.get(id) || {name:'已移除的角色'};
    const author = person(post.characterId);
    const emoji=post.characterId===null?'':legacyEmoji(post.media);
    const body=[post.content,emoji&&!post.content?.includes(emoji)?emoji:''].filter(Boolean).join(' ');
    const unreadPost=post.unread?` data-unread-post="${post.id}"`:'';
    const likedBy=post.likes.map(id=>{
      const name=esc(person(id).name);
      return post.unreadLikes?.includes(id)?`<span data-unread-like="${post.id}:${esc(id)}">${name}</span>`:name;
    });
    const commentById=new Map(post.comments.map(c=>[c.id,c]));
    const comments = (post.comments || []).map(comment => {
      const name = person(comment.characterId).name, parent=commentById.get(comment.replyTo);
      return `<li class="social-comment" ${comment.unread?`data-unread-social="${comment.id}"`: ''}><div><strong>${esc(name)}</strong>${parent?`<span>回复 ${esc(person(parent.characterId).name)}</span>`:''}${time(comment.createdAt)}
        <button type="button" data-reply="${comment.id}" aria-label="回复${esc(name)}">回复</button></div>
        <p>${esc(comment.content)}</p></li>`;
    }).join('');
    return `<article class="social-post" data-post-id="${esc(post.id)}">
      <header>${avatar(author, 'small')}<div><h3>${esc(author.name)}</h3>${time(post.createdAt)}</div></header>
      ${body?`<p class="social-post-body"${unreadPost}>${esc(body)}</p>`:''}${post.media&&!emoji?`<div${post.content?'':unreadPost}>${mediaFigure(post.media,esc,{social:true})}</div>`:''}
      <div class="social-interactions">
        <button type="button" data-like aria-pressed="${post.likes.includes(null)}">${icon('heart')}<span>赞${post.likes.length?' · '+post.likes.length:''}</span></button>
        <button type="button" data-comment>${icon('chat')}评论</button>
      </div>
      ${likedBy.length?`<p class="social-liked-by">${likedBy.join('、')} 点了赞</p>`:''}
      ${comments ? `<section class="social-comments"><h4>${icon('chat')}评论 · ${post.comments.length}</h4><ul>${comments}</ul></section>` : ''}
    </article>`;
  }

  function emptyState() {
    if(mine)return `<div class="social-empty">${icon('edit')}<h3>你还没有发过动态</h3><p>点击「发动态」，记下第一条近况。</p></div>`;
    const characters = getCharacters();
    const character = characters.find(c => c.id === authorId);
    const heading = authorId === null ? '还没有角色动态' : (character?.name || '该角色') + '还没有发布动态';
    let note, action;
    if (authorId !== null && !character) {
      note = '当前角色列表中找不到这个人，可以回到广场查看其他动态。';
    } else if (!characters.length) {
      note = '可以先发一条自己的动态。创建角色后，也可以看到他们分享的近况。';
    } else if (feedSettings?.global.postingEnabled === false) {
      note = '所有角色的发帖已暂停。重新开启后，角色会陆续分享近况。';
      action = 'settings';
    } else if (!hasModel()) {
      note = '连接 AI 模型后，角色就可以开始写动态。';
      action = 'model';
    } else if (!feedSettings) {
      note = '暂未读到当前发帖设置，可以刷新重试。';
    } else if (character && feedSettings.characters[authorId]?.postingEnabled === false) {
      note = character.name + '的发帖已暂停。开启后，可以在这里收到近况。';
      action = 'settings';
    } else if (!character && characters.every(c => feedSettings.characters[c.id]?.postingEnabled === false)) {
      note = '当前每个角色都关闭了发帖。开启任一角色，就能收到动态。';
      action = 'settings';
    } else {
      note = '角色在 08:00–22:30 活动，首次发帖通常错开约 2–8 分钟。玩家的新动态会优先安排几位角色阅读，点赞和评论会陆续出现。';
    }
    return `<div class="social-empty">${icon('social')}<h3>${esc(heading)}</h3><p>${esc(note)}</p>
      ${action ? `<button type="button" class="button secondary" data-social-action="${action}">${action === 'model' ? '连接模型' : '调整动态设置'}</button>` : ''}</div>`;
  }

  function refreshEmpty() {
    if (page.hidden) return;
    title.textContent = mine ? '我的动态' : authorId === null ? '动态广场' : (getCharacters().find(c => c.id === authorId)?.name || '该角色') + '的动态';
    if (list.querySelector('.social-empty')) list.innerHTML = emptyState();
  }

  function fetchPage(limit, before, signal) {
    const query = new URLSearchParams({limit:String(limit)});
    if (authorId !== null) query.set('characterId', authorId);
    if (mine) query.set('scope','mine');
    if (before !== null) query.set('before', String(before));
    return api('/api/social/feed?' + query, {signal});
  }

  function renderFeed(posts, append = false) {
    const authors = new Map(getCharacters().map(character => [character.id, character]));
    const html = posts.map(post => postHTML(post, authors)).join('');
    if (append) list.insertAdjacentHTML('beforeend', html);
    else list.innerHTML = html || emptyState();
  }

  async function loadFeed(append = false) {
    if (page.hidden || (append && (request || nextBefore === null))) return;
    backgroundRequest?.abort();
    backgroundRequest = null;
    request?.abort();
    const current = new AbortController();
    request = current;
    const before = append ? nextBefore : null;
    feedError = false;
    refresh.disabled = true;
    more.disabled = true;
    list.setAttribute('aria-busy', 'true');
    status.textContent = append ? '正在读取更早的动态…' : '正在更新动态…';
    try {
      const result = await fetchPage(20, before, current.signal);
      if (request !== current) return;
      if (append) {
        const seen = new Set(feed.map(post => post.id));
        const older = result.posts.filter(post => !seen.has(post.id));
        feed.push(...older);
        renderFeed(older, true);
      } else {
        feed = result.posts;
        if (!feed.length && !mine) {
          await saving;
          if (request !== current) return;
          let latest;
          try { latest = await api('/api/social/settings', {signal:current.signal}); } catch { /* Settings can be retried independently. */ }
          if (request !== current) return;
          feedSettings = latest;
        }
        renderFeed(feed);
        scroll.scrollTop = 0;
      }
      nextBefore = result.nextBefore ?? null;
      more.hidden = nextBefore === null;
      status.textContent = append && nextBefore === null ? '已看到最早的动态' : '';
    } catch (error) {
      if (request !== current) return;
      feedError = true;
      status.textContent = error.message || '动态读取失败，请重试。';
    } finally {
      if (request === current) {
        request = null;
        list.removeAttribute('aria-busy');
        refresh.disabled = false;
        more.disabled = false;
      }
    }
  }

  function canCheck() {
    return !page.hidden && !document.hidden && !request && scroll.scrollTop <= 4 && !document.querySelector('dialog[open]');
  }

  async function checkLatest() {
    // Continue the conversation in place when the player is reading an older post.
    if (scroll.scrollTop>4 && !page.hidden && !document.hidden && !request &&
        !backgroundRequest && !document.querySelector('dialog[open]')) {
      const viewport=scroll.getBoundingClientRect();
      const visible=[...list.querySelectorAll('[data-post-id]')].filter(article=>{
        const rect=article.getBoundingClientRect();
        return rect.bottom>viewport.top && rect.top<viewport.bottom;
      });
      const current=new AbortController();
      backgroundRequest=current;
      try {
        const posts=await Promise.all(visible.map(article=>api('/api/social/posts/'+article.dataset.postId,{signal:current.signal})));
        if(backgroundRequest===current)for(const post of posts){
          if(JSON.stringify(post)!==JSON.stringify(feed.find(p=>p.id===post.id)))replacePost(post,false);
        }
      }catch { /* Retry on the next visible check. */ }
      finally {if(backgroundRequest===current)backgroundRequest=null;}
      return;
    }
    if (!canCheck() || backgroundRequest) return;
    const current = new AbortController();
    backgroundRequest = current;
    try {
      let result = await fetchPage(20, null, current.signal);
      const latest = [...result.posts];
      // Bridge a long absence before joining the new page to the history already on screen.
      while (feed.length && result.nextBefore !== null && latest.length && newestFirst(latest.at(-1), feed[0]) < 0) {
        if (!canCheck() || current !== backgroundRequest) return;
        result = await fetchPage(50, result.nextBefore, current.signal);
        latest.push(...result.posts);
      }
      if (!canCheck() || current !== backgroundRequest) return;
      const oldestFetched = latest.at(-1);
      const earlier = result.nextBefore === null || !oldestFetched ? [] : feed.filter(post => newestFirst(post, oldestFetched) > 0);
      const previous = new Map(feed.map(post => [post.id, post]));
      const combined = [...latest, ...earlier];
      nextBefore = earlier.length ? nextBefore : result.nextBefore;
      more.hidden = nextBefore === null;
      const updated = latest.filter(post => JSON.stringify(previous.get(post.id)) !== JSON.stringify(post));
      const retained = new Set(combined.map(post => post.id));
      const removed = feed.filter(post => !retained.has(post.id));
      feed = combined;
      if (feedError) {
        feedError = false;
        status.textContent = '';
      }
      if (!feed.length && !list.querySelector('.social-empty')) {
        renderFeed([]);
        return;
      }
      if (!updated.length && !removed.length) return;
      const top = scroll.scrollTop;
      const nodes = new Map(Array.from(list.querySelectorAll('.social-post'), node => [Number(node.dataset.postId), node]));
      const authors = new Map(getCharacters().map(character => [character.id, character]));
      list.querySelector('.social-empty')?.remove();
      for (const post of removed) nodes.get(post.id)?.remove();
      const changed = new Set(updated.map(post => post.id));
      let next = nodes.get(earlier[0]?.id) || null;
      for (let i = latest.length - 1; i >= 0; i--) {
        const post = latest[i];
        let node = nodes.get(post.id);
        if (changed.has(post.id)) {
          const template = document.createElement('template');
          template.innerHTML = postHTML(post, authors);
          const replacement = template.content.firstElementChild;
          if (node) node.replaceWith(replacement);
          else list.insertBefore(replacement, next);
          node = replacement;
        }
        next = node;
      }
      scroll.scrollTop = top;
    } catch {
      // Manual refresh reports errors. Quiet checks leave previously loaded content usable.
    } finally {
      if (backgroundRequest === current) backgroundRequest = null;
    }
  }

  function scheduleChecks() {
    clearInterval(timer);
    if (!page.hidden && !document.hidden) timer = setInterval(checkLatest, 15000);
  }
  document.addEventListener('visibilitychange', () => { scheduleChecks(); checkLatest(); });
  window.addEventListener('focus', checkLatest);

  page.querySelector('#socialSettings').onclick = openSettings;
  function compose(title,label,max,submit,quote='') {
    const preview=quote?`<blockquote class="social-quote">${esc(quote)}</blockquote>`:'';
    openModal(title,preview+`<label class="field"><span>${esc(label)}</span><textarea name="content" rows="5" maxlength="${max}" required autofocus></textarea></label>`,async form=>{
      const content=form.get('content').trim();
      if (!content) throw new Error('请写点内容再发布。');
      await submit(content);
    },{label:'发布'});
  }
  page.querySelector('#socialCompose').onclick=()=>{
    let picked;
    openModal('发动态','<label class="field"><span>分享你的近况</span><textarea name="content" rows="4" maxlength="2000" autofocus></textarea></label><details class="social-add-media"><summary>添加表情或配图</summary>'+mediaUI.markup+'</details>',async form=>{
      const content=form.get('content').trim(),asset=picked();
      if(!content&&!asset)throw new Error('请写点内容或选择一张图片。');
      await api('/api/social/posts',{method:'POST',body:{content,mediaId:asset?.id}});
      if(authorId!==null)openSquare();else await loadFeed();
      toast('动态已发布');
    },{label:'发布'});
    picked=mediaUI.bind(document.querySelector('#modalContent'));
  };
  function replacePost(post,cancelCheck=true) {
    const index=feed.findIndex(p=>p.id===post.id);
    if (index<0 || page.hidden) return;
    if(cancelCheck){backgroundRequest?.abort();backgroundRequest=null;}
    feed[index]=post;
    const node=list.querySelector(`[data-post-id="${post.id}"]`);
    if (node) node.outerHTML=postHTML(post,new Map(getCharacters().map(c=>[c.id,c])));
  }
  list.onclick = async event => {
    const button=event.target.closest('button'), article=button?.closest('[data-post-id]');
    if (article) {
      const id=Number(article.dataset.postId), post=feed.find(p=>p.id===id);
      if (!post) return;
      const path='/api/social/posts/'+id;
      if (button.hasAttribute('data-like')) {
        button.disabled=true;
        try {
          replacePost(await api(path+'/like',{method:'PUT',body:{liked:!post.likes.includes(null)}}));
          list.querySelector(`[data-post-id="${id}"] [data-like]`)?.focus({preventScroll:true});
        } catch(error){ toast(error.message); } finally { button.disabled=false; }
      } else {
        const replyTo=button.dataset.reply?Number(button.dataset.reply):null;
        const target=post.comments.find(c=>c.id===replyTo);
        const targetName=target?.characterId?getCharacters().find(c=>c.id===target.characterId)?.name:'我';
        compose(replyTo?'回复'+(targetName||'评论'):'写评论',replyTo?'你的回复':'你的评论',600,async content=>{
          replacePost(await api(path+'/comments',{method:'POST',body:{content,replyTo}}));
          toast('评论已发布');
        },replyTo?target.content:post.content);
      }
      return;
    }
    const action = event.target.closest('[data-social-action]')?.dataset.socialAction;
    if (action === 'settings') openSettings();
    if (action === 'model') connectModel();
  };
  refresh.onclick = () => loadFeed();
  more.onclick = () => loadFeed(true);
  scroll.addEventListener('scroll', () => {
    if (!feedError && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 96) loadFeed(true);
  }, {passive:true});

  function showFeed(characterId = null, own = false) {
    const entering = page.hidden;
    if (!entering && characterId === authorId && own === mine) return;
    request?.abort();
    request = null;
    backgroundRequest?.abort();
    backgroundRequest = null;
    authorId = characterId;
    mine = own;
    feed = [];
    feedError = false;
    nextBefore = null;
    list.replaceChildren();
    more.hidden = true;
    status.textContent = '';
    scroll.scrollTop = 0;
    page.hidden = false;
    refreshEmpty();
    if (entering) title.focus({preventScroll:true});
    scheduleChecks();
    loadFeed();
  }

  function hideFeed() {
    page.hidden = true;
    request?.abort();
    request = null;
    backgroundRequest?.abort();
    backgroundRequest = null;
    scheduleChecks();
  }

  function controls(scope, values) {
    const global = scope === 'Global';
    const base = 'social' + scope;
    const switches = [
      ['Posting', 'postingEnabled', global ? '允许角色发布动态' : '发布自己的动态'],
      ['Commenting', 'commentingEnabled', global ? '允许角色点赞、评论和回复' : '点赞、评论和回复'],
    ].map(([suffix, key, text]) => `<label class="setting-toggle" for="${base + suffix}">
      <span>${text}</span><input id="${base + suffix}" type="checkbox" role="switch" data-social-key="${key}" ${values[key] ? 'checked' : ''}></label>`).join('');
    const options = global ? frequencyOptions : [['inherit','跟随全局'], ...frequencyOptions];
    return switches + `<label class="social-frequency" for="${base}Frequency"><span>活跃频率</span>
      <select id="${base}Frequency" data-social-key="frequency">${options.map(([id, text]) =>
        `<option value="${id}" ${id === values.frequency ? 'selected' : ''}>${text}</option>`).join('')}</select></label>`;
  }

  function openPanel(panel) {
    if (panel.dataset.bound) return;
    panel.dataset.bound = 'true';
    panel.innerHTML = `<h3>角色动态</h3><p class="settings-note">更改会立即保存。发帖和评论会使用已连接的模型。</p>
      <p id="socialSettingStatus" class="social-setting-status" role="status">正在读取设置…</p>
      <div class="social-controls"></div><button type="button" class="button secondary" data-social-retry hidden>重新读取</button>`;
    const box = panel.querySelector('.social-controls');
    const note = panel.querySelector('#socialSettingStatus');
    const retry = panel.querySelector('[data-social-retry]');
    let snapshot, selectedId = page.hidden ? '' : authorId || '';

    function drawCharacter() {
      const target = box.querySelector('[data-social-character]');
      if (!target) return;
      const selected = snapshot.characters[selectedId] || {postingEnabled:true, commentingEnabled:true, frequency:'inherit'};
      target.innerHTML = controls('Character', selected);
    }

    function draw() {
      const characters = getCharacters();
      if (!characters.some(character => character.id === selectedId)) selectedId = characters[0]?.id || '';
      const paused = !snapshot.global.postingEnabled && !snapshot.global.commentingEnabled;
      box.innerHTML = `<fieldset class="social-setting-group"><legend>全局设置</legend>
        <p class="settings-note">关闭任一开关，会暂停所有角色的对应活动。频率为大致发帖间隔。</p>
        ${controls('Global', snapshot.global)}
        <button type="button" class="button secondary social-pause" id="socialPauseAll" ${paused ? 'disabled' : ''}>全部暂停</button></fieldset>
        <fieldset class="social-setting-group"><legend>单个角色</legend>
        ${characters.length ? `<label class="social-frequency" for="socialCharacterSelect"><span>选择角色</span>
        <select id="socialCharacterSelect">${characters.map(character => `<option value="${esc(character.id)}"
        ${character.id === selectedId ? 'selected' : ''}>${esc(character.name)}</option>`).join('')}</select></label>
        <div data-social-character></div>` : '<p class="settings-note">创建角色后，可以在这里单独调整。</p>'}</fieldset>`;
      drawCharacter();
    }

    async function load() {
      retry.hidden = true;
      note.textContent = '正在读取设置…';
      try {
        await saving;
        snapshot = await api('/api/social/settings');
        feedSettings = snapshot;
        refreshEmpty();
        if (!panel.isConnected) return;
        draw();
        note.textContent = '';
      } catch (error) {
        note.textContent = error.message;
        retry.hidden = false;
      }
    }

    async function save(input, body) {
      const path = input.closest('[data-social-character]') ? '/api/characters/' + encodeURIComponent(selectedId) + '/social' : '/api/social/settings';
      const focusId = input.id;
      for (const el of box.querySelectorAll('input, select, button')) el.disabled = true;
      note.textContent = '正在保存…';
      const write = api(path, {method:'PUT', body});
      saving = write.catch(() => {});
      try {
        snapshot = await write;
        feedSettings = snapshot;
        refreshEmpty();
        note.textContent = '动态设置已保存';
      } catch (error) {
        note.textContent = '保存失败，已恢复原设置。' + error.message;
        if (!panel.isConnected || panel.hidden || !panel.closest('dialog')?.open) toast(note.textContent);
      } finally {
        if (panel.isConnected) {
          const resumeFocus = panel.closest('dialog')?.open && !panel.hidden &&
            (document.activeElement === input || document.activeElement === document.body || document.activeElement === panel.closest('dialog'));
          draw();
          if (resumeFocus) {
            const control = panel.querySelector('#' + focusId);
            (control.disabled ? panel.querySelector('#socialGlobalPosting') : control).focus({preventScroll:true});
          }
        }
      }
    }
    box.addEventListener('change', event => {
      const input = event.target;
      if (input.id === 'socialCharacterSelect') {
        selectedId = input.value;
        drawCharacter();
        return;
      }
      const key = input.dataset.socialKey;
      if (key) save(input, {[key]:input.type === 'checkbox' ? input.checked : input.value});
    });
    box.addEventListener('click', event => {
      const button = event.target.closest('#socialPauseAll');
      if (button && !button.disabled) save(button, {postingEnabled:false, commentingEnabled:false});
    });
    retry.onclick = load;
    load();
  }

  return {showFeed, hideFeed, openPanel, refreshEmpty, get characterId() { return authorId; }, get mine() { return mine; }};
}
