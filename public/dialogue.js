export const MESSAGE_BREAK = '<|message_break|>';

// Older automatic emoji were stored as downloaded stickers. Keep the asset for the library.
export function legacyEmoji(asset) {
  const match=/^https:\/\/openmoji\.org\/library\/emoji-([0-9a-f]{1,6}(?:-[0-9a-f]{1,6}){0,12})\/?$/i.exec(asset?.source||'');
  if(!match)return '';
  const points=match[1].split('-').map(hex=>parseInt(hex,16));
  if(points.some(n=>n>0x10ffff))return '';
  const value=String.fromCodePoint(...points);
  return /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\uFE0F\u200D])+$/u.test(value)?value:'';
}

const quotes = new Map([['“','”'], ['「','」'], ['『','』'], ['"','"']]);

function closingQuote(text) {
  const open = text[0], close = quotes.get(open);
  let depth = 1;
  for (let i = 1; i < text.length; i++) {
    if (text[i] === close && --depth === 0) return i;
    if (open !== close && text[i] === open) depth++;
  }
  return -1;
}

// Keep inline quotations and titles intact. Only a pair enclosing the whole utterance is dialogue punctuation.
function unwrap(text) {
  const value = text.trim();
  return quotes.has(value[0]) && closingQuote(value) === value.length - 1
    ? value.slice(1,-1).trim() : value;
}

export function messageSplitter(onText, onBoundary, enabled = true) {
  let pending = '', paragraph = '', streamed = false, held = [], completed = 0, separator = '', atBoundary = false;
  function startPart() {
    if (completed && !atBoundary) {
      if (enabled && completed < 6) onBoundary();
      else onText(separator || '\n\n');
    }
    atBoundary = false;
    separator = '';
  }
  function append(text) {
    if (!text) return;
    paragraph += text;
    if (streamed) onText(text);
    else if (!held.length && paragraph.trimStart() && !quotes.has(paragraph.trimStart()[0])) {
      startPart();
      onText(paragraph);
      streamed = true;
    }
  }
  function finishPart(final = false) {
    if (streamed) completed++;
    else if (paragraph.trim() || held.length) {
      if (paragraph.trim()) held.push(paragraph.trim());
      const whole = held.join('\n\n');
      if (whole && (final || closingQuote(whole) >= 0)) {
        for (const part of unwrap(whole).split('\n\n')) {
          if (!part.trim()) continue;
          startPart();
          onText(part.trim());
          completed++;
        }
        held = [];
      }
    }
    paragraph = '';
    streamed = false;
  }
  function scan(final) {
    // Delay a partial marker or newline until the next chunk identifies the boundary.
    let keep = final ? 0 : (pending.match(/(?:\r?\n[ \t]*)+\r?$|\r$/)?.[0].length || 0);
    for (let n = 1; n < MESSAGE_BREAK.length; n++) {
      if (pending.endsWith(MESSAGE_BREAK.slice(0,n))) keep = Math.max(keep,n);
    }
    const input = pending.slice(0,pending.length-keep);
    pending = pending.slice(input.length);
    const boundary = /<\|message_break\|>|\r?\n[ \t]*\r?\n|\r?\n(?=[“「『"])/g;
    let start = 0;
    for (const hit of input.matchAll(boundary)) {
      append(input.slice(start,hit.index));
      const explicit = hit[0] === MESSAGE_BREAK;
      const single = !explicit && hit[0].trim() === '' && !/\n[^\n]*\n/.test(hit[0]);
      // Blank lines inside fenced code and ordinary single line breaks belong to this message.
      const fences = paragraph.match(/^\s*(?:```|~~~)/gm) || [];
      if (!explicit && (fences.length % 2 || (single && !/[”」』"]$/.test(paragraph.trimEnd())))) append(hit[0]);
      else {
        const before = completed;
        finishPart();
        if (enabled && completed > before && completed < 6) {
          onBoundary();
          atBoundary = true;
        }
        separator = explicit ? '\n' : '\n\n';
      }
      start = hit.index + hit[0].length;
    }
    append(input.slice(start));
  }
  return {
    push(text) { pending += text; scan(false); },
    end() { scan(true); finishPart(true); pending = ''; },
  };
}

export function naturalParts(content, enabled = true) {
  const parts = [''];
  const parser = messageSplitter(text => { parts[parts.length-1] += text; }, () => parts.push(''), enabled);
  parser.push(content);
  parser.end();
  return parts.map(text=>text.trim()).filter(Boolean);
}
