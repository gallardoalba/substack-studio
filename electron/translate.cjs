const { PLACEHOLDER_ALT } = require('./markdown.cjs');

const MAX_UNIT_XML_BYTES = 45000;

const INLINE_TRANSLATE_RE =
  /(?<code>(?<!`)(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`))|(?<refimg>!\[[^\]]*\]\[[^\]]+\])|(?<reflink>\[[^\]]*\]\[[^\]]+\])|(?<img>!\[[^\]]*\]\((?:[^()]|\([^()]*\))+\))|(?<link>\[[^\]]*\]\((?:[^()\s]|\([^()\s]*\))+\))|(?<shortcut>\[[^\]]+\])|(?<footnote>\[\^[^\]]+\])|(?<task>\[[ xX]\])|(?<escape>\\(?:[\\`*_{}\[\]()#+\-.!~>|]))|(?<html><[^>]+>)|(?<bold>\*\*.+?\*\*)|(?<boldu>(?<!\w)__[^\n]+?__(?!\w))|(?<italic>\*[^*]+\*)|(?<italicu>(?<!\w)_[^_\n]+_(?!\w))|(?<strike>~~[^~]+~~)|(?<pipe>\|)/g;

const LINK_RE = /^\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;
const REFLINK_RE = /^\[([^\]]*)\]\[([^\]]+)\]$/;
const REFIMG_RE = /^!\[([^\]]*)\]\[([^\]]+)\]$/;
const IMAGE_RE = /^!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))+)\)$/;
const IMAGE_LINE_RE = /^(\s*!\[)([^\]]*)(\]\(((?:[^()]|\([^()]*\))+)\)\s*)$/;
const URL_SPLIT_RE =
  /(https?:\/\/(?:[^\s<>()]|\([^()\s]*\))+|www\.(?:[^\s<>()]|\([^()\s]*\))+|[\w.+-]+@[\w-]+\.[\w.-]+)/g;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0'
};

const bytesOf = (value) => Buffer.byteLength(String(value), 'utf8');

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text) {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1].toLowerCase() === 'x';
      const code = hex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      if (Number.isFinite(code)) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity) ? NAMED_ENTITIES[entity] : match;
  });
}

function hasLetterOrNumber(text) {
  return /[\p{L}\p{N}]/u.test(String(text || ''));
}

function isPlaceholderAlt(alt) {
  return PLACEHOLDER_ALT.has(String(alt || '').trim().toLowerCase());
}

function buildInlineXml(text) {
  const tokens = [];
  const counts = { b: 0, i: 0, s: 0, a: 0, code: 0 };
  let xml = '';
  let hasText = false;

  const addToken = (raw) => {
    tokens.push(raw);
    return `<x id="${tokens.length - 1}"/>`;
  };

  const appendPlain = (value) => {
    if (!value) return;
    URL_SPLIT_RE.lastIndex = 0;
    let last = 0;
    let match;
    while ((match = URL_SPLIT_RE.exec(value)) !== null) {
      if (match.index > last) {
        const part = value.slice(last, match.index);
        if (hasLetterOrNumber(part)) hasText = true;
        xml += escapeXml(part);
      }
      xml += addToken(match[0]);
      last = match.index + match[0].length;
    }
    if (last < value.length) {
      const part = value.slice(last);
      if (hasLetterOrNumber(part)) hasText = true;
      xml += escapeXml(part);
    }
  };

  const walk = (source) => {
    const input = String(source ?? '');
    let position = 0;
    for (const match of input.matchAll(INLINE_TRANSLATE_RE)) {
      if (match.index > position) appendPlain(input.slice(position, match.index));
      const groups = match.groups || {};
      if (groups.code) {
        counts.code += 1;
        xml += `<code>${escapeXml(match[0])}</code>`;
      } else if (groups.refimg) {
        const parts = REFIMG_RE.exec(match[0]);
        const alt = parts ? parts[1] : '';
        const ref = parts ? parts[2] : '';
        if (parts && alt.trim() && !isPlaceholderAlt(alt)) {
          xml += addToken('![');
          walk(alt);
          xml += addToken(`][${ref}]`);
        } else {
          xml += addToken(match[0]);
        }
      } else if (groups.reflink) {
        const parts = REFLINK_RE.exec(match[0]);
        const label = parts ? parts[1] : '';
        const ref = parts ? parts[2] : '';
        if (parts && label) {
          xml += addToken('[');
          walk(label);
          xml += addToken(`][${ref}]`);
        } else {
          xml += addToken(match[0]);
        }
      } else if (groups.img) {
        const parts = IMAGE_RE.exec(match[0]);
        const alt = parts ? parts[1] : '';
        const src = parts ? parts[2] : '';
        if (parts && alt.trim() && !isPlaceholderAlt(alt)) {
          xml += addToken('![');
          walk(alt);
          xml += addToken(`](${src})`);
        } else {
          xml += addToken(match[0]);
        }
      } else if (groups.link) {
        const parts = LINK_RE.exec(groups.link);
        if (parts) {
          counts.a += 1;
          xml += `<a href="${escapeXml(parts[2].trim())}">`;
          walk(parts[1]);
          xml += '</a>';
        } else {
          xml += addToken(groups.link);
        }
      } else if (groups.bold) {
        counts.b += 1;
        xml += '<b>';
        walk(groups.bold.slice(2, -2));
        xml += '</b>';
      } else if (groups.boldu) {
        counts.b += 1;
        xml += '<b>';
        walk(groups.boldu.slice(2, -2));
        xml += '</b>';
      } else if (groups.italic) {
        counts.i += 1;
        xml += '<i>';
        walk(groups.italic.slice(1, -1));
        xml += '</i>';
      } else if (groups.italicu) {
        counts.i += 1;
        xml += '<i>';
        walk(groups.italicu.slice(1, -1));
        xml += '</i>';
      } else if (groups.strike) {
        counts.s += 1;
        xml += '<s>';
        walk(groups.strike.slice(2, -2));
        xml += '</s>';
      } else if (
        groups.shortcut ||
        groups.footnote ||
        groups.task ||
        groups.escape ||
        groups.html ||
        groups.pipe
      ) {
        xml += addToken(match[0]);
      }
      position = match.index + match[0].length;
    }
    if (position < input.length) appendPlain(input.slice(position));
  };

  walk(String(text ?? ''));
  return { xml, tokens, hasText, xCount: tokens.length, counts };
}

function formatError(detail) {
  const error = new Error(
    `DeepL alteró el formato Markdown de la traducción (${detail}). No se aplicó ningún cambio; vuelve a intentarlo.`
  );
  error.code = 'DEEPL_FORMAT';
  return error;
}

function parseTranslatedXml(xml, unit) {
  let inner = String(xml ?? '');
  const rootMatch = /^\s*<root>([\s\S]*)<\/root>\s*$/.exec(inner);
  if (rootMatch) inner = rootMatch[1];

  const tokens = unit.tokens || [];
  let output = '';
  let last = 0;
  const openLinks = [];
  const opened = { b: 0, i: 0, s: 0, a: 0, code: 0, x: 0 };
  const closed = { b: 0, i: 0, s: 0, a: 0, code: 0, x: 0 };
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let match;

  while ((match = tagRe.exec(inner)) !== null) {
    output += unescapeXml(inner.slice(last, match.index));
    last = tagRe.lastIndex;
    const isClosing = match[1] === '/';
    const name = match[2].toLowerCase();
    const attrs = match[3] || '';
    const selfClosing = match[4] === '/';

    if (name === 'root') continue;

    if (name === 'code') {
      if (isClosing) closed.code += 1;
      else if (!selfClosing) opened.code += 1;
      continue;
    }

    if (name === 'x') {
      if (isClosing) {
        closed.x += 1;
        continue;
      }
      opened.x += 1;
      const idMatch = /id\s*=\s*["'](\d+)["']/.exec(attrs);
      if (idMatch) output += tokens[Number(idMatch[1])] ?? '';
      continue;
    }

    if (name === 'b' || name === 'i' || name === 's') {
      if (isClosing) {
        closed[name] += 1;
        output += name === 'b' ? '**' : name === 'i' ? '*' : '~~';
        continue;
      }
      if (selfClosing) continue;
      opened[name] += 1;
      output += name === 'b' ? '**' : name === 'i' ? '*' : '~~';
      continue;
    }

    if (name === 'a') {
      if (isClosing) {
        closed.a += 1;
        const href = openLinks.pop();
        if (href === undefined) throw formatError('cierre de enlace sin apertura');
        output += `](${href})`;
        continue;
      }
      if (selfClosing) continue;
      opened.a += 1;
      const hrefMatch = /href\s*=\s*"([^"]*)"/.exec(attrs) || /href\s*=\s*'([^']*)'/.exec(attrs);
      if (!hrefMatch) throw formatError('enlace sin URL');
      openLinks.push(unescapeXml(hrefMatch[1]));
      output += '[';
      continue;
    }

    if (name === 'br') {
      output += '\n';
      continue;
    }
  }

  output += unescapeXml(inner.slice(last));

  const expected = unit.expected || null;
  for (const name of ['b', 'i', 's', 'a', 'code']) {
    if (opened[name] !== closed[name]) {
      throw formatError(`etiquetas <${name}> desbalanceadas`);
    }
    if (expected && opened[name] !== (expected[name] || 0)) {
      throw formatError(`se perdieron etiquetas <${name}>`);
    }
  }
  if (openLinks.length) throw formatError('enlaces sin cerrar');
  if (opened.x !== unit.xCount) throw formatError('marcadores protegidos perdidos');

  return output;
}

function renderUnit(unit, translatedXml) {
  let result;
  if (unit.kind === 'plain') {
    let inner = String(translatedXml ?? '');
    const rootMatch = /^\s*<root>([\s\S]*)<\/root>\s*$/.exec(inner);
    if (rootMatch) inner = rootMatch[1];
    result = unescapeXml(inner);
  } else {
    result = parseTranslatedXml(translatedXml, unit);
  }
  return result.trim() ? result : unit.original;
}

const XML_TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>/g;

function isClosingTag(tag) {
  return /^<\s*\//.test(tag);
}

function isSelfClosingTag(tag) {
  return /\/\s*>$/.test(tag) || /^<[!?]/.test(tag);
}

function tagNameOf(tag) {
  const match = /^<\s*\/?\s*([a-zA-Z][a-zA-Z0-9-]*)/.exec(tag);
  return match ? match[1].toLowerCase() : null;
}

function closingTagFor(openTag) {
  const name = tagNameOf(openTag);
  return name ? `</${name}>` : '';
}

function analyzeXmlFragment(body) {
  const expected = { b: 0, i: 0, s: 0, a: 0, code: 0 };
  let xCount = 0;
  XML_TAG_RE.lastIndex = 0;
  let match;
  while ((match = XML_TAG_RE.exec(body)) !== null) {
    const raw = match[0];
    const name = match[2].toLowerCase();
    if (isClosingTag(raw)) continue;
    if (name === 'x') {
      xCount += 1;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(expected, name)) expected[name] += 1;
  }
  return { expected, xCount };
}

function toXmlAtoms(text) {
  const atoms = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === '&') {
      const entity = /^&[a-zA-Z#0-9]+;/.exec(text.slice(index));
      if (entity) {
        atoms.push(entity[0]);
        index += entity[0].length;
        continue;
      }
    }
    const codePoint = text.codePointAt(index);
    const ch = String.fromCodePoint(codePoint);
    atoms.push(ch);
    index += ch.length;
  }
  return atoms;
}

function splitXmlBody(body, maxBytes) {
  const items = [];
  let current = '';
  let currentBytes = 0;
  let hasText = false;
  const stack = [];
  let pendingWhitespace = '';

  const closeAll = () => stack.slice().reverse().map(closingTagFor).join('');

  const appendRaw = (value) => {
    current += value;
    currentBytes += bytesOf(value);
  };

  const flush = (separator = '') => {
    if (!current) {
      if (separator) items.push({ kind: 'literal', value: separator });
      return;
    }
    items.push({ kind: 'unit', body: current + closeAll() });
    if (separator) items.push({ kind: 'literal', value: separator });
    current = stack.join('');
    currentBytes = bytesOf(current);
    hasText = false;
  };

  const appendWord = (originalWord) => {
    let rest = originalWord;
    while (rest) {
      const pending = pendingWhitespace;
      const pendingBytes = bytesOf(pending);
      const closingBytes = bytesOf(closeAll());
      const total = currentBytes + pendingBytes + bytesOf(rest) + closingBytes;
      if (total <= maxBytes) {
        if (pending) {
          appendRaw(pending);
          pendingWhitespace = '';
        }
        appendRaw(rest);
        hasText = true;
        return;
      }
      if (pending && hasText) {
        flush('');
        items.push({ kind: 'literal', value: pending });
        pendingWhitespace = '';
        continue;
      }
      if (pending) {
        appendRaw(pending);
        pendingWhitespace = '';
      }
      const closingBytes2 = bytesOf(closeAll());
      const capacity = Math.max(1, maxBytes - currentBytes - closingBytes2);
      const atoms = toXmlAtoms(rest);
      let chunk = '';
      let chunkBytes = 0;
      for (const atom of atoms) {
        const atomBytes = bytesOf(atom);
        if (chunk && chunkBytes + atomBytes > capacity) break;
        chunk += atom;
        chunkBytes += atomBytes;
      }
      if (!chunk) chunk = atoms[0] || '';
      appendRaw(chunk);
      hasText = true;
      rest = rest.slice(chunk.length);
      if (rest) flush('');
    }
  };

  const tokens = String(body).match(/<[^>]+>|[^<]+/g) || [];
  for (const token of tokens) {
    if (token.startsWith('<') && token.endsWith('>')) {
      if (pendingWhitespace) {
        appendRaw(pendingWhitespace);
        pendingWhitespace = '';
      }
      if (isClosingTag(token)) {
        const name = tagNameOf(token);
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          if (tagNameOf(stack[index]) === name) {
            stack.splice(index, 1);
            break;
          }
        }
        appendRaw(token);
      } else if (isSelfClosingTag(token)) {
        appendRaw(token);
      } else {
        stack.push(token);
        appendRaw(token);
      }
      continue;
    }
    const parts = token.match(/\s+|\S+/g) || [];
    for (const part of parts) {
      if (/^\s+$/.test(part)) {
        pendingWhitespace += part;
      } else {
        appendWord(part);
      }
    }
  }

  if (pendingWhitespace) {
    appendRaw(pendingWhitespace);
    pendingWhitespace = '';
  }
  if (current) flush('');
  return items;
}

function buildArticlePlan(article, { translateMeta = true } = {}) {
  const pieces = [];
  const units = [];
  let titlePieces = null;
  let subtitlePieces = null;

  const addPlainUnitFromBody = (body) => {
    const index = units.length;
    units.push({
      kind: 'plain',
      xml: `<root>${body}</root>`,
      tokens: [],
      xCount: 0,
      expected: { b: 0, i: 0, s: 0, a: 0, code: 0 },
      original: unescapeXml(body.replace(/<[^>]*>/g, ''))
    });
    return index;
  };

  const addPlainPieces = (text) => {
    const items = splitXmlBody(escapeXml(text), MAX_UNIT_XML_BYTES);
    return items.map((item) => (item.kind === 'literal' ? item.value : addPlainUnitFromBody(item.body)));
  };

  const addMarkdownPieces = (text) => {
    const built = buildInlineXml(text);
    if (!built.hasText) return null;
    const items = splitXmlBody(built.xml, MAX_UNIT_XML_BYTES);
    return items.map((item) => {
      if (item.kind === 'literal') return item.value;
      const analysis = analyzeXmlFragment(item.body);
      const index = units.length;
      units.push({
        kind: 'markdown',
        xml: `<root>${item.body}</root>`,
        tokens: built.tokens,
        xCount: analysis.xCount,
        expected: analysis.expected,
        original: unescapeXml(item.body.replace(/<[^>]*>/g, ''))
      });
      return index;
    });
  };

  function affixed(prefix, content, suffix = '') {
    if (!content.trim()) return [prefix + content + suffix];
    const lead = /^\s*/.exec(content)[0];
    const trail = /\s*$/.exec(content)[0];
    const core = content.slice(lead.length, content.length - trail.length);
    if (!core) return [prefix + content + suffix];
    const unitPieces = addMarkdownPieces(core);
    if (!unitPieces) return [prefix + content + suffix];
    return [prefix, lead, ...unitPieces, trail, suffix];
  }

  function lineKind(line) {
    const trimmed = line.trim();
    if (!trimmed) return 'other';
    if (trimmed.startsWith('<!--') || /^<[a-zA-Z!/?]/.test(trimmed)) return 'other';
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) return 'other';
    if (/^\[[^\]]+\]:\s/.test(trimmed) || /^\[\^/.test(trimmed)) return 'other';
    if (trimmed.startsWith('|') && trimmed.includes('-') && /^\|?[\s:|-]+\|?$/.test(trimmed)) return 'other';
    if (IMAGE_LINE_RE.test(line)) return 'other';
    if (/^\s*#{1,6}\s+/.test(line)) return 'other';
    if (/^\s*(?:>\s?)+/.test(line)) return 'other';
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) return 'other';
    return 'paragraph';
  }

  function planLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return [line];

    if (trimmed.startsWith('<!--') || /^<[a-zA-Z!/?]/.test(trimmed)) return [line];
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) return [line];
    if (/^\[[^\]]+\]:\s/.test(trimmed) || /^\[\^/.test(trimmed)) return [line];
    if (trimmed.startsWith('|') && trimmed.includes('-') && /^\|?[\s:|-]+\|?$/.test(trimmed)) return [line];

    const imageLine = IMAGE_LINE_RE.exec(line);
    if (imageLine) {
      const alt = imageLine[2].trim();
      if (alt && !isPlaceholderAlt(alt)) {
        return [imageLine[1], ...addPlainPieces(alt), imageLine[3]];
      }
      return [line];
    }

    const heading = /^(\s*#{1,6}\s+)([\s\S]*)$/.exec(line);
    if (heading) {
      let content = heading[2];
      let suffix = '';
      const trailing = /^([\s\S]*?)(\s+#+\s*)$/.exec(content);
      if (trailing) {
        content = trailing[1];
        suffix = trailing[2];
      }
      return affixed(heading[1], content, suffix);
    }

    const quote = /^(\s*(?:>\s?)+)([\s\S]*)$/.exec(line);
    if (quote) return affixed(quote[1], quote[2]);

    const list = /^(\s*(?:[-*+]|\d+\.)\s+)([\s\S]*)$/.exec(line);
    if (list) return affixed(list[1], list[2]);

    const lead = /^\s*/.exec(line)[0];
    const trail = /\s*$/.exec(line)[0];
    const core = line.slice(lead.length, line.length - trail.length);
    if (!core) return [line];
    const unitPieces = addMarkdownPieces(core);
    if (!unitPieces) return [line];
    return [lead, ...unitPieces, trail];
  }

  if (translateMeta) {
    const title = String(article.title || '');
    if (title.trim()) titlePieces = addPlainPieces(title);
    const subtitle = String(article.subtitle || '');
    if (subtitle.trim()) subtitlePieces = addPlainPieces(subtitle);
  }

  const lines = String(article.markdown || '').split('\n');
  let fence = null;
  let index = 0;
  while (index < lines.length) {
    if (index > 0) pieces.push('\n');
    const line = lines[index];
    const trimmed = line.trim();

    if (fence) {
      pieces.push(line);
      const closeRe = new RegExp(`^${fence.char}{${fence.length},}\\s*$`);
      if (closeRe.test(trimmed)) fence = null;
      index += 1;
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      pieces.push(line);
      index += 1;
      continue;
    }

    if (lineKind(line) !== 'paragraph') {
      pieces.push(...planLine(line));
      index += 1;
      continue;
    }

    const group = [line];
    const hardBreak = (value) => / {2,}$/.test(value) || /\\$/.test(value);
    let next = index + 1;
    while (
      next < lines.length &&
      !hardBreak(group[group.length - 1]) &&
      lineKind(lines[next]) === 'paragraph'
    ) {
      group.push(lines[next]);
      next += 1;
    }

    if (group.length === 1) {
      pieces.push(...planLine(group[0]));
    } else {
      const firstLead = /^\s*/.exec(group[0])[0];
      const lastTrail = /\s*$/.exec(group[group.length - 1])[0];
      const joined = group.map((item) => item.trim()).join('\n');
      pieces.push(...affixed(firstLead, joined, lastTrail));
    }
    index = next;
  }

  return { pieces, units, titlePieces, subtitlePieces, translateMeta };
}

function renderPieces(pieces, rendered) {
  let output = '';
  for (const piece of pieces) {
    output += typeof piece === 'string' ? piece : rendered[piece];
  }
  return output;
}

function renderPlan(plan, translatedXml) {
  if (!Array.isArray(translatedXml) || translatedXml.length !== plan.units.length) {
    const error = new Error('DeepL devolvió un número inesperado de traducciones.');
    error.code = 'DEEPL_UNEXPECTED';
    throw error;
  }
  const rendered = plan.units.map((unit, index) => renderUnit(unit, translatedXml[index]));
  const markdown = renderPieces(plan.pieces, rendered);
  return {
    title: plan.titlePieces
      ? renderPieces(plan.titlePieces, rendered)
      : String(plan.metaTitle ?? ''),
    subtitle: plan.subtitlePieces
      ? renderPieces(plan.subtitlePieces, rendered)
      : String(plan.metaSubtitle ?? ''),
    markdown
  };
}

function estimateGraphemeLength(value) {
  const source = String(value || '');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let count = 0;
    for (const _ of segmenter.segment(source)) count += 1;
    return count;
  }
  return Array.from(source).length;
}

function estimatePlanCharacters(plan) {
  let count = 0;
  for (const unit of plan.units) {
    if (unit.kind === 'plain') {
      count += estimateGraphemeLength(unescapeXml(unit.xml.replace(/^<root>|<\/root>$/g, '')));
    } else {
      const text = unit.xml
        .replace(/^<root>|<\/root>$/g, '')
        .replace(/<code>[\s\S]*?<\/code>/g, '')
        .replace(/<[^>]+>/g, '');
      count += estimateGraphemeLength(unescapeXml(text));
    }
  }
  return count;
}

function estimateArticleCharacters(article, options = {}) {
  const plan = buildArticlePlan(article, { translateMeta: options.translateMeta !== false });
  return estimatePlanCharacters(plan);
}

async function translateArticleWith(article, translateBatch, options = {}) {
  const translateMeta = options.translateMeta !== false;
  const plan = buildArticlePlan(article, { translateMeta });
  plan.metaTitle = String(article.title || '');
  plan.metaSubtitle = String(article.subtitle || '');
  if (!plan.units.length) {
    return {
      title: plan.metaTitle,
      subtitle: plan.metaSubtitle,
      markdown: String(article.markdown || '')
    };
  }
  const translated = await translateBatch(
    plan.units.map((unit) => unit.xml),
    {
      targetLang: options.targetLang,
      sourceLang: options.sourceLang,
      context: options.context,
      formality: options.formality,
      signal: options.signal
    }
  );
  return renderPlan(plan, translated);
}

async function translateMarkdownWith(markdown, translateBatch, options = {}) {
  const result = await translateArticleWith(
    { title: '', subtitle: '', markdown },
    translateBatch,
    { ...options, translateMeta: false }
  );
  return result.markdown;
}

module.exports = {
  escapeXml,
  unescapeXml,
  buildInlineXml,
  parseTranslatedXml,
  buildArticlePlan,
  renderPlan,
  estimatePlanCharacters,
  estimateArticleCharacters,
  translateArticleWith,
  translateMarkdownWith,
  MAX_UNIT_XML_BYTES
};
