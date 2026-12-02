import {profileDepths,personaLimit} from './character-profile.js';
import {chapters} from './studio-chapters.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function fitAvatar(data){
  if(!data)return '';
  const picture=new Image();picture.src=data;await picture.decode();
  const w=picture.naturalWidth,h=picture.naturalHeight;if(!w||!h||w*h>20000000)throw new Error('图片尺寸不适合头像');
  // A small square PNG (including an original pixel portrait) can be kept losslessly.
  if(w===h&&w<=320&&data.length<1400000&&/^data:image\/(?:png|jpeg|webp);base64,/.test(data))return data;
  const size=Math.min(w,h),canvas=document.createElement('canvas');canvas.width=canvas.height=320;const context=canvas.getContext('2d');
  context.fillStyle='#ffffff';context.fillRect(0,0,320,320);
  // Portrait character art usually places the face near the top; avoid a centre crop of the torso.
  context.drawImage(picture,(w-size)/2,h>w?(h-size)*.05:0,size,size,0,0,320,320);return canvas.toDataURL('image/jpeg',.9);
}
export function characterStudio({openModal, api, settings, editDraft, icon}) {
  const $ = selector => document.querySelector(selector);
  const choices = {}, customs = {};
  const examplesStep = chapters.length, review = examplesStep + 1;
  const labels = [...chapters.map(chapter => chapter.label), '说话示例', '补充与确认'];
  const webAvailable = settings.provider === 'deepseek' && settings.model === 'deepseek-flash';
  const canGenerate = Boolean(settings.hasKey && settings.model);
  let mode = 'menu', step = 0, furthest = 0, idea = '', extra = '', ideaOrigin = '', guidedOrigin = '', useWeb = webAvailable, autoAvatar = true, depth = 'detailed';
  let examples = [], controller;
  const drafts = new Map();

  const dialog = $('#modal'), container = $('#modalContent'), form = $('#modalForm');
  const save = $('#saveModal'), actions = $('#modalExtra');
  const index = document.createElement('aside');
  index.className = 'studio-index';
  index.setAttribute('aria-label', '手记章节');
  function openStudio() {
    openModal('创建角色', '', async () => { await advance(); return false; }, {label:'下一步'});
    container.before(index);
    dialog.classList.add('studio-dialog');
    $('#cancelModal').hidden = true;
    dialog.addEventListener('close', leave);
    if (mode === 'menu') menu();
    else render();
  }

  function leave() {
    controller?.abort();
    container.oninput = null;
    index.remove();
    dialog.classList.remove('studio-dialog');
    delete dialog.dataset.view;
    dialog.removeEventListener('close', leave);
  }

  function showEditor(character, info, brief) {
    const method = mode;
    const key = JSON.stringify(brief);
    leave();
    editDraft(character, {...info, brief, onBack:edited => {
      drafts.set(method,{character:edited,info,key});
      mode = method === 'manual' ? 'menu' : method;
      openStudio();
    }});
  }

  function currentBrief() {
    if (mode === 'manual') return {mode};
    const guided = mode === 'guided';
    return {
      mode, ...((guided?guidedOrigin:ideaOrigin) && {origin:guided?guidedOrigin:ideaOrigin}), idea:guided?'':idea, extra:guided?extra:'',
      choices:guided?Object.fromEntries(chapters.map(chapter=>[chapter.key,answer(chapter,true)])):{},
      ...(!guided && {depth}), speechExamples:guided?examples:[], useWeb:!guided && useWeb, autoAvatar:!guided && autoAvatar,
    };
  }

  function present(view) {
    mode = view;
    dialog.dataset.view = view;
    index.hidden = view !== 'guided';
    $('#modalError').hidden = true;
    save.hidden = view === 'menu';
    container.scrollTop = 0;
  }

  function focusPage() {
    container.scrollTop = 0;
    container.querySelector('[data-page-focus]')?.focus({preventScroll:true});
  }

  function menu() {
    present('menu');
    container.oninput = null;
    actions.replaceChildren();
    container.innerHTML = `<div class="studio-menu">
      <button type="button" class="method-feature" data-method="guided" data-page-focus>
        <span class="method-mark">${icon('book')}</span>
        <span class="method-copy"><strong>引导生成</strong><span>选出人物的轮廓，再写几句 TA 会说的话。</span></span>
        <span class="method-start">开始引导 ${icon('chevron')}</span>
      </button>
      <div class="method-list">
        <button type="button" class="method-row" data-method="idea">${icon('spark')}
          <span class="method-copy"><strong>AI 搜索与扩写</strong><span>从角色名或想法出发，自动写好人设和说话示例。</span></span>${icon('chevron')}</button>
        <button type="button" class="method-row" data-method="manual">${icon('edit')}
          <span class="method-copy"><strong>完全自定义</strong><span>亲自写下人设、说话示例和开场白。</span></span>${icon('chevron')}</button>
      </div></div>`;
    for (const button of container.querySelectorAll('[data-method]')) {
      button.onclick = () => {
        mode = button.dataset.method;
        if (mode === 'manual') {
          showEditor(drafts.get(mode)?.character || {}, {}, currentBrief());
          return;
        }
        render();
      };
    }
    focusPage();
  }

  function capture() {
    if (mode === 'idea') {
      idea = $('#studioIdea').value;
      ideaOrigin = $('#studioOrigin').value.trim();
      useWeb = $('#studioWeb').checked;
      autoAvatar = $('#studioAvatar').checked;
      depth = container.querySelector('[name=profileDepth]:checked').value;
    } else if (step === review) {
      extra = $('#studioExtra').value;
      guidedOrigin = $('#studioOrigin').value.trim();
    } else if (step === examplesStep) {
      examples = [...container.querySelectorAll('[data-speech-input]')].map(input=>input.value.trim()).filter(Boolean);
    } else {
      const key = chapters[step].key;
      choices[key] = [...container.querySelectorAll('[name="studioChoice"]:checked')].map(input => input.value);
      customs[key] = $('#studioCustom').value;
    }
  }

  function answer(chapter, includeDetail = false) {
    const selected = choices[chapter.key] || [];
    if (selected.includes('暂时没想好')) return '暂时没想好';
    const parts = chapter.options.filter(option => selected.includes(option.title))
      .map(option => includeDetail ? option.title + '（例如：' + option.detail + '）' : option.title);
    const custom = customs[chapter.key]?.trim();
    if (selected.includes('自定义') && custom) parts.push(custom);
    return parts.join(includeDetail ? '\n' : '、');
  }

  function localDraft() {
    const filled = chapters.filter(({key}) => choices[key]?.length && !choices[key].includes('暂时没想好'));
    const personaText = details => [...filled.map(chapter => chapter.label + '：' + answer(chapter, details)), extra.trim()].filter(Boolean).join('\n');
    let persona = personaText(true);
    // A full brief can exceed the character editor's persona field.
    // The player's selections and words take precedence over optional illustrations.
    if (persona.length > personaLimit) {
      persona = personaText(false);
      for (const chapter of filled) {
        for (const option of chapter.options.filter(option=>choices[chapter.key].includes(option.title))) {
          const illustration = '\n' + option.title + '：' + option.detail;
          if (persona.length + illustration.length <= personaLimit) persona += illustration;
        }
      }
    }
    return {name:'', tagline:'', origin:guidedOrigin, persona, greeting:'', speechExamples:[...examples], avatar:''};
  }

  function goTo(target) {
    capture();
    if (target > step && !form.reportValidity()) return;
    if (target > step && step < examplesStep && !choices[chapters[step].key].length) choices[chapters[step].key] = ['暂时没想好'];
    if (target === review) {
      for (const {key} of chapters) if (!choices[key]?.length) choices[key] = ['暂时没想好'];
    }
    step = target;
    furthest = Math.max(furthest,step);
    render();
  }

  function back() {
    if (controller) return;
    if (mode === 'idea' || step === 0) {
      capture();
      menu();
      return;
    }
    goTo(step-1);
  }

  function stepState(position) {
    if (position === step) return 'current';
    return position < furthest ? 'done' : 'pending';
  }

  function renderIndex() {
    index.innerHTML = `<div class="index-heading">${icon('book')}<span>人物手记</span></div>
      <ol>${labels.map((label, i) => {
        const state = stepState(i);
        const enabled = i <= furthest && i !== step;
        const current = i === step ? 'aria-current="step"' : '';
        const chapter = chapters[i];
        const note = step === review || state === 'pending' ? '' : chapter ? answer(chapter) : i === examplesStep && examples.length ? '已写 ' + examples.length + ' 条' : '';
        return `<li><button type="button" class="index-step" data-jump="${i}" data-state="${state}" ${current} ${enabled ? '' : 'disabled'}>
          <span class="index-number">${String(i + 1).padStart(2, '0')}</span><span class="index-text"><span class="index-label">${label}</span>
          <small class="index-answer" ${note ? '' : 'hidden'}>${esc(note)}</small></span>
          ${state === 'done' ? icon('check') : ''}
        </button></li>`;
      }).join('')}</ol>`;
    for (const button of index.querySelectorAll('button:enabled')) {
      button.onclick = () => goTo(Number(button.dataset.jump));
    }
  }

  function folio() {
    return `<div class="studio-folio" aria-current="step"><span>${labels[step]}</span>
        ${furthest === review && step < examplesStep ? '<button type="button" id="studioToReview" class="text-button">回到确认</button>' : ''}
        <span class="folio-count" aria-label="第 ${step + 1} 步，共 ${labels.length} 步">${String(step + 1).padStart(2, '0')} / ${String(labels.length).padStart(2, '0')}</span></div>
      <div class="studio-track" aria-hidden="true">${labels.map((_, i) => `<i data-state="${stepState(i)}"></i>`).join('')}</div>`;
  }

  function heading(title, hint) {
    return `<h3 class="studio-title" tabindex="-1" data-page-focus>${esc(title)}</h3>
      <p class="studio-hint">${esc(hint)}</p>`;
  }

  function chapterPage(chapter) {
    const {key, title, hint, options} = chapter;
    const selected = choices[key] || [];
    const checkbox = (value, i, preset = false) => `<input type="checkbox" id="studioChoice${i}" name="studioChoice" value="${esc(value)}"
      aria-labelledby="choiceTitle${i}" ${preset ? `aria-describedby="choiceNote${i}"` : ''} ${selected.includes(value) ? 'checked' : ''}>`;
    const custom = selected.includes('自定义');
    return `${heading(title, hint)}
      <div class="studio-selection-meta"><span>${options.length} 个预设 · 可多选</span><span id="studioSelectionCount" role="status"></span></div>
      <fieldset class="studio-options"><legend class="visually-hidden">${esc(title)}（可多选）</legend>
        <div class="studio-presets">${options.map(({title, detail}, i) => `
          <label class="studio-card" for="studioChoice${i}">${checkbox(title, i, true)}
            <strong class="option-title" id="choiceTitle${i}">${esc(title)}</strong>
            <span class="visually-hidden" id="choiceNote${i}">${esc(detail)}</span>
            <span class="choice-indicator" aria-hidden="true"></span></label>`).join('')}
        </div>
        <p class="studio-sample" aria-hidden="true"><strong id="sampleTitle"></strong><span id="sampleDetail"></span></p>
        <div class="studio-alternatives">${['自定义', '暂时没想好'].map((label, n) => {
          const i = options.length + n;
          return `<label class="studio-alt" for="studioChoice${i}">${checkbox(label, i)}${icon(n ? 'clock' : 'edit')}
            <span id="choiceTitle${i}">${label}</span><span class="choice-indicator" aria-hidden="true"></span></label>`;
        }).join('')}</div>
      </fieldset>
      <label class="studio-custom field" for="studioCustom" ${custom ? '' : 'hidden'}>
        <span>写下你的补充</span><input id="studioCustom" maxlength="300" value="${esc(customs[key] || '')}"
        placeholder="${esc(chapter.customPlaceholder)}" ${custom ? 'required' : 'disabled'}></label>`;
  }

  function speechPage() {
    return `${heading('TA 会怎样说这句话？', '写下一句台词，或一段你们的对话。也可以直接点「下一步」跳过。')}
      <div class="studio-speech-list" id="studioSpeechList"></div>
      <div class="studio-speech-actions"><button type="button" class="button secondary" id="studioAddSpeech">${icon('plus')}添加示例</button>
        <small id="studioSpeechCount"></small></div>`;
  }

  function bindSpeech() {
    const list = $('#studioSpeechList');
    function append(value='') {
      const row = document.createElement('div');
      row.className = 'studio-speech-row field';
      row.innerHTML = '<div><label></label><button type="button" class="text-button" data-remove-speech>移除</button></div><textarea data-speech-input rows="3" maxlength="4000" placeholder="我：今天收工早吗？&#10;TA：最后一盏灯修好了，就回。"></textarea>';
      const input = row.querySelector('textarea');
      input.value = value;
      list.append(row);
      return input;
    }
    function sync() {
      capture();
      const length = examples.join('\n\n').length;
      $('#studioSpeechCount').textContent = length + ' / 4000 字';
      const note = index.querySelector('[aria-current="step"] .index-answer');
      note.textContent = examples.length ? '已写 ' + examples.length + ' 条' : '';
      note.hidden = !note.textContent;
      for(const [i,row] of [...list.children].entries()) {
        const label = row.querySelector('label'), input = row.querySelector('textarea');
        label.textContent = '说话示例 ' + (i+1);
        input.id = 'studioSpeech' + (i+1);
        label.htmlFor = input.id;
        input.setCustomValidity(length > 4000 ? '说话示例合计最多 4000 字，请缩短后继续。' : '');
        row.querySelector('button').setAttribute('aria-label','移除说话示例 ' + (i+1));
      }
    }
    for(const value of examples.length ? examples : ['']) append(value);
    sync();
    list.oninput = sync;
    $('#studioAddSpeech').onclick = () => { const input=append(); sync(); input.focus(); };
    list.onclick = event => {
      const row = event.target.closest('[data-remove-speech]')?.closest('.studio-speech-row');
      if (!row) return;
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      sync();
      (next?.querySelector('textarea') || $('#studioAddSpeech')).focus();
    };
  }

  function bindChoices() {
    const chapter = chapters[step], custom = $('#studioCustom');
    const fieldset = container.querySelector('.studio-options');
    const inputs = [...fieldset.querySelectorAll('input')];
    const customChoice = inputs.find(input => input.value === '自定义');
    const skip = inputs.find(input => input.value === '暂时没想好');
    const count = $('#studioSelectionCount');
    const note = index.querySelector('[aria-current="step"] .index-answer');

    function showSample(option) {
      $('#sampleTitle').textContent = option.title;
      $('#sampleDetail').textContent = option.detail;
    }

    function refreshSelection() {
      custom.closest('label').hidden = !customChoice.checked;
      custom.disabled = !customChoice.checked;
      custom.required = customChoice.checked;
      custom.setCustomValidity(custom.required && !custom.value.trim() ? '请填写自定义内容，或取消勾选「自定义」。' : '');
      capture();
      const total = choices[chapter.key].length;
      const message = skip.checked ? '本步已留白' : total ? `已选 ${total} 项` : '未选，可直接下一步';
      if (count.textContent !== message) count.textContent = message;
      note.textContent = answer(chapter);
      note.hidden = !note.textContent;
    }

    fieldset.onchange = event => {
      const input = event.target;
      if (input.checked && input === skip) {
        for (const other of inputs) if (other !== skip) other.checked = false;
      } else if (input.checked) {
        skip.checked = false;
      }
      refreshSelection();
      if (input === customChoice && input.checked) custom.focus();
    };
    for (const [i, card] of [...fieldset.querySelectorAll('.studio-card')].entries()) {
      const preview = () => showSample(chapter.options[i]);
      card.onpointerenter = preview;
      card.onfocusin = preview;
      card.onclick = preview;
    }
    custom.oninput = refreshSelection;
    showSample(chapter.options.find(option => (choices[chapter.key] || []).includes(option.title)) || chapter.options[0]);
    refreshSelection();
  }

  function reviewPage() {
    const hint = canGenerate ? '点选任意一项就能修改。生成后可以调整人设、说话示例和开场白。'
      : '当前未连接模型。可以把这些选择整理成草稿，再亲自为角色取名。';
    return `${heading('看看你笔下的人物', hint)}
      <ul class="studio-review">${chapters.map((chapter, i) => `<li>
        <button type="button" class="review-edit" data-edit-step="${i}" aria-label="修改${chapter.label}，${esc(answer(chapter))}">
          <span class="review-label">${chapter.label}</span><span class="review-value">${esc(answer(chapter))}</span>${icon('edit')}
        </button></li>`).join('')}
        <li><button type="button" class="review-edit" data-edit-step="${examplesStep}" aria-label="修改说话示例">
          <span class="review-label">说话示例</span><span class="review-value review-speech">${examples.length ? examples.map(s=>`<span>${esc(s)}</span>`).join('') : '已跳过'}</span>${icon('edit')}
        </button></li></ul>
      ${originField(guidedOrigin)}
      <label class="studio-extra field" for="studioExtra"><span>补充几笔 <small>（选填）</small></span>
        <textarea id="studioExtra" maxlength="2000" rows="2" placeholder="名字、一个小习惯，或第一次见面时的情景……">${esc(extra)}</textarea></label>`;
  }

  function originField(value) {
    return `<label class="field" for="studioOrigin"><span>角色来源（选填）</span><input id="studioOrigin" maxlength="150" value="${esc(value)}" placeholder="例如：Fate/Grand Order、唐代历史"></label>`;
  }

  function ideaPage() {
    return `<div class="studio-idea">${heading('你想创建谁？', '写下角色和作品名，或描述一个原创人物。')}
      <label class="field" for="studioIdea"><span>角色名或想法</span><textarea id="studioIdea" maxlength="3000" required
        placeholder="例如，一位嘴硬心软、经营夜间书店的店主。">${esc(idea)}</textarea></label>
      ${originField(ideaOrigin)}
      <fieldset class="profile-depth"><legend>人物介绍详略</legend><div>${Object.entries(profileDepths).map(([key,item])=>
        `<label><input type="radio" name="profileDepth" value="${key}" ${depth===key?'checked':''}><span><strong>${item.label}</strong><small>${item.focus}</small><small>约 ${item.range} 字</small></span></label>`).join('')}</div></fieldset>
      <label class="check-field"><input id="studioWeb" type="checkbox" ${useWeb ? 'checked' : ''} ${webAvailable ? '' : 'disabled'}><span>联网查找角色资料</span></label>
      ${webAvailable ? '' : '<p class="helper">联网需要 DeepSeek 官方 deepseek-flash。当前可按想法扩写。</p>'}
      <label class="check-field"><input id="studioAvatar" type="checkbox" ${autoAvatar ? 'checked' : ''}><span>联网查找角色头像<small>按角色名和作品查找图片。原创角色可以在草稿里生成或上传头像。</small></span></label></div>`;
  }

  function render() {
    present(mode);
    const guided = mode === 'guided';
    const final = guided && step === review;
    if (guided) renderIndex();
    actions.innerHTML = `<button type="button" id="studioBack">${icon('back')}${!guided || step === 0 ? '返回创建方式' : '上一步'}</button>`;
    $('#studioBack').onclick = back;
    let action = '下一步';
    const readyForDraft = !guided || final;
    if (readyForDraft) action = final && !canGenerate ? '整理为草稿' : '生成草稿';
    save.innerHTML = `<span>${action}</span>${icon(readyForDraft && canGenerate ? 'spark' : 'chevron')}`;
    container.innerHTML = guided
      ? `<div class="studio-page">${folio()}${final ? reviewPage() : step === examplesStep ? speechPage() : chapterPage(chapters[step])}</div>` : ideaPage();
    container.insertAdjacentHTML('beforeend', `<div class="studio-feedback"><p id="studioStatus" role="status" tabindex="-1"></p>
      <button type="button" class="text-button" id="cancelDraft" hidden>停止生成</button></div>`);
    $('#cancelDraft').onclick = () => controller?.abort();
    if ($('#studioToReview')) $('#studioToReview').onclick = () => goTo(review);
    if (guided && step < examplesStep) bindChoices();
    if (guided && step === examplesStep) bindSpeech();
    if (readyForDraft && drafts.has(mode)) {
      const updateAction = () => {
        capture();
        save.querySelector('span').textContent = drafts.get(mode).key === JSON.stringify(currentBrief()) ? '继续编辑草稿' : action;
      };
      updateAction();
      container.oninput = updateAction;
    } else container.oninput = null;
    for (const button of container.querySelectorAll('[data-edit-step]')) {
      button.onclick = () => goTo(Number(button.dataset.editStep));
    }
    focusPage();
  }

  async function advance() {
    if (mode === 'menu' || controller || !form.reportValidity()) return;
    capture();
    if (mode === 'guided' && step < review) {
      goTo(step+1);
      return;
    }
    if (mode === 'guided') {
      const unfinished = chapters.findIndex(({key})=>choices[key]?.includes('自定义') && !customs[key]?.trim());
      if (unfinished >= 0 || examples.join('\n\n').length > 4000) {
        goTo(unfinished >= 0 ? unfinished : examplesStep);
        form.reportValidity();
        return;
      }
    }
    const brief = currentBrief();
    const cached = drafts.get(mode);
    if (cached?.key === JSON.stringify(brief)) {
      showEditor(cached.character,cached.info,brief);
      return;
    }
    if (mode === 'guided' && !canGenerate) {
      showEditor(localDraft(), {guided:true}, brief);
      return;
    }
    controller = new AbortController();
    const {signal} = controller;
    const status = $('#studioStatus'), stop = $('#cancelDraft');
    // Only restore controls that were enabled before the request.
    const locked = [...form.querySelectorAll('button:enabled,input:enabled,textarea:enabled')].filter(el => el !== stop);
    locked.forEach(el => el.disabled = true);
    save.textContent = '生成中…';
    const tasks = mode === 'idea' && useWeb ? ['查找人物资料'] : [];
    tasks.push('编写人设和说话示例');
    if (mode === 'idea' && autoAvatar) tasks.push('查找角色头像');
    status.textContent = '正在' + tasks.join('、') + '…';
    stop.hidden = false;
    stop.focus();
    try {
      const data = await api('/api/character-draft', {method:'POST', signal, body:brief});
      if (signal.aborted || !dialog.open) return;
      if (data.clarification) {
        status.textContent = data.clarification;
        return;
      }
      if (data.character.avatar) {
        try { data.character.avatar = await fitAvatar(data.character.avatar); }
        catch {
          data.character.avatar = '';
          data.character.sources = data.character.sources?.filter(source=>!source.title?.startsWith('头像来源 · '));
          data.avatarSource = null;
          data.notice = '找到了图片，但无法读取。可以在草稿中上传或生成头像。';
        }
      }
      if (signal.aborted || !dialog.open) return;
      locked.forEach(el => el.disabled = false);
      showEditor(data.character, {notice:data.notice, identity:data.identity, portraitHint:data.portraitHint, avatarSource:data.avatarSource, generated:true, guided:mode === 'guided'}, brief);
    } catch (error) {
      if (dialog.open) status.textContent = signal.aborted ? '已停止，可以修改后再生成。' : error.message;
    } finally {
      controller = null;
      if (status.isConnected) {
        stop.hidden = true;
        locked.forEach(el => el.disabled = false);
        save.innerHTML = `<span>生成草稿</span>${icon('spark')}`;
        status.focus();
      }
    }
  }

  openStudio();
}

export async function renderRelationship({box,id,api,openModal,refresh}){
  box.dataset.relationshipId=id;box.textContent='正在读取…';
  try{const value=await api(`/api/characters/${encodeURIComponent(id)}/relationship`);if(!box.isConnected||box.dataset.relationshipId!==id||document.querySelector('#tabRelationship')?.getAttribute('aria-selected')!=='true')return;
    box.innerHTML=value?`<article class="persona-card"><small>当前好感 · ${value.affinity} / 100</small><h4>TA 眼中的你</h4><p>${esc(value.impression||'尚未形成印象')}</p><h4>现在的相处态度</h4><p>${esc(value.attitude||'尚未形成态度')}</p></article><details class="relationship-changes"><summary>最近的变化</summary>${(value.changes||[]).map(c=>`<p>${esc(c.reason)}${c.delta?`（${c.delta>0?'+':''}${c.delta}）`:''}${c.evidence?`<small>依据：${esc(c.evidence)}</small>`:''}</p>`).join('')}</details>`:'<div class="empty-memory"><h4>还没有形成印象</h4><p>交流后逐步更新。</p></div>';
    box.insertAdjacentHTML('beforeend','<button type="button" class="button secondary full" id="editRelationship">调整印象与态度</button>');
    box.querySelector('#editRelationship').onclick=()=>{openModal('TA 对你的印象',`${[['impression','TA 眼中的你'],['attitude','相处态度']].map(([key,label])=>`<label class="field"><span>${label}</span><textarea name="${key}" maxlength="600">${esc(value?.[key]||'')}</textarea></label>`).join('')}<label class="field"><span>好感（0–100）</span><input name="affinity" type="number" min="0" max="100" step="1" required value="${value?.affinity??50}"></label><p class="helper">这是该角色的主观印象，与玩家人设、事实记忆分开。</p>`,async f=>{await api(`/api/characters/${encodeURIComponent(id)}/relationship`,{method:'PUT',body:{impression:f.get('impression'),attitude:f.get('attitude'),affinity:Number(f.get('affinity'))}});refresh();});};
  }catch(e){if(box.dataset.relationshipId===id)box.textContent=e.message;}
}
