const fs = require('node:fs');
const path = require('node:path');

const PLACEHOLDER_ALT = new Set([
  '',
  'alt text',
  'image',
  'img',
  'screenshot',
  'diagram',
  'imagen',
  'foto',
  'captura',
  'captura de pantalla',
  'diagrama',
  'gráfico',
  'grafico',
  'miniatura'
]);

const INLINE_RE =
  /(?<code>(?<!`)(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`))|(?<refimg>!\[[^\]]*\]\[[^\]]*\])|(?<img>!\[[^\]]*\]\((?:[^()]|\([^()]*\))+\))|(?<reflink>\[[^\]]*\]\[[^\]]*\])|(?<link>\[[^\]]*\]\((?:[^()\s]|\([^()\s]*\))+\))|(?<shortcut>\[[^\]]+\])|(?<bold>\*\*.+?\*\*)|(?<boldu>(?<!\w)__[^\n]+?__(?!\w))|(?<italic>\*[^*]+\*)|(?<italicu>(?<!\w)_[^_\n]+_(?!\w))|(?<strike>~~[^~]+~~)/g;

const LINK_PARTS = /^\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;
const REF_LINK_PARTS = /^\[([^\]]*)\]\[([^\]]*)\]$/;
const IMAGE_PARTS = /^!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))+)\)$/;
const REF_IMAGE_PARTS = /^!\[([^\]]*)\]\[([^\]]*)\]$/;
const IMAGE_LINE = /^!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))+)\)\s*$/;
const IMAGE_LINE_REF = /^!\[([^\]]*)\]\[([^\]]*)\]\s*$/;
const IMAGE_ANY = /!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))+)\)|!\[([^\]]*)\]\[([^\]]*)\]/g;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const HTML_IMAGE_SRC =
  /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const REF_DEF = /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^(-{3,}|\*{3,}|_{3,})$/;
const HTML_TAG = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/;
const HTML_COMMENT = /^<!--.*-->$/;
const PAYWALL = /^<!--\s*paywall\s*-->$/i;
const BULLET = /^[-*+]\s+/;
const ORDERED = /^(\d+)\.\s+/;
const BLOCK_START = /^(#{1,6}\s|`{3,}|~{3,}|>|[-*+]\s|\d+\.\s|-{3,}$|\*{3,}$|_{3,}$|!\[|\||<!--| {0,3}\[[^\]]+\]:)/;

function textNode(value, marks = []) {
  const node = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((mark) => ({ ...mark }));
  return node;
}

function normalizeRef(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function createLinkNodes(label, href, marks, references) {
  const mark = { type: 'link', attrs: { href, target: '_blank' } };
  const nested = [...marks, mark];
  if (label) return parseInline(label, nested, references);
  return [textNode(href, nested)];
}

function parseInline(text, marks = [], references = {}) {
  const nodes = [];
  let position = 0;
  const source = String(text ?? '');
  const refs = references || {};

  for (const match of source.matchAll(INLINE_RE)) {
    const start = match.index;
    if (start > position) {
      nodes.push(textNode(source.slice(position, start), marks));
    }
    const groups = match.groups || {};
    if (groups.refimg || groups.img) {
      nodes.push(textNode(match[0], marks));
    } else if (groups.code) {
      const ticks = groups.ticks || '`';
      nodes.push(
        textNode(groups.code.slice(ticks.length, -ticks.length), [...marks, { type: 'code' }])
      );
    } else if (groups.reflink) {
      const parts = REF_LINK_PARTS.exec(groups.reflink);
      const label = parts ? parts[1] : '';
      const rawRef = parts && parts[2] ? parts[2] : label;
      const href = refs[normalizeRef(rawRef)];
      if (href) {
        nodes.push(...createLinkNodes(label, href, marks, refs));
      } else {
        nodes.push(textNode(groups.reflink, marks));
      }
    } else if (groups.link) {
      const parts = LINK_PARTS.exec(groups.link);
      if (parts) {
        nodes.push(...createLinkNodes(parts[1], parts[2].trim(), marks, refs));
      } else {
        nodes.push(textNode(groups.link, marks));
      }
    } else if (groups.shortcut) {
      const label = groups.shortcut.slice(1, -1);
      const href = refs[normalizeRef(label)];
      if (href) {
        nodes.push(...createLinkNodes(label, href, marks, refs));
      } else {
        nodes.push(textNode(groups.shortcut, marks));
      }
    } else if (groups.bold) {
      nodes.push(...parseInline(groups.bold.slice(2, -2), [...marks, { type: 'bold' }], refs));
    } else if (groups.boldu) {
      nodes.push(...parseInline(groups.boldu.slice(2, -2), [...marks, { type: 'bold' }], refs));
    } else if (groups.italic) {
      nodes.push(...parseInline(groups.italic.slice(1, -1), [...marks, { type: 'italic' }], refs));
    } else if (groups.italicu) {
      nodes.push(...parseInline(groups.italicu.slice(1, -1), [...marks, { type: 'italic' }], refs));
    } else if (groups.strike) {
      nodes.push(...parseInline(groups.strike.slice(2, -2), [...marks, { type: 'strike' }], refs));
    }
    position = match.index + match[0].length;
  }

  if (position < source.length) {
    nodes.push(textNode(source.slice(position), marks));
  }
  return nodes.length ? nodes : [textNode(source, marks)];
}

function extractInlineImages(text, references = {}) {
  const source = String(text ?? '');
  const refs = references || {};
  const images = [];
  let rebuilt = '';
  let position = 0;
  for (const match of source.matchAll(INLINE_RE)) {
    const groups = match.groups || {};
    let alt = '';
    let src = '';
    if (groups.img) {
      const parts = IMAGE_PARTS.exec(groups.img);
      if (!parts) continue;
      alt = parts[1];
      src = parts[2];
    } else if (groups.refimg) {
      const parts = REF_IMAGE_PARTS.exec(groups.refimg);
      if (!parts) continue;
      alt = parts[1];
      src = refs[normalizeRef(parts[2] || alt)];
      if (!src) continue;
    } else {
      continue;
    }
    rebuilt += source.slice(position, match.index);
    if (rebuilt && !/\s$/.test(rebuilt)) rebuilt += ' ';
    position = match.index + match[0].length;
    images.push({ alt, src });
  }
  rebuilt += source.slice(position);
  return { text: rebuilt.trim(), images };
}

function findLocalImageReferences(markdown) {
  const lines = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const references = {};
  let fence = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (fence) {
      if (fence.test(trimmed)) fence = null;
      continue;
    }
    const fenceStart = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceStart) {
      fence = new RegExp(`^${fenceStart[1][0]}{${fenceStart[1].length},}\\s*$`);
      continue;
    }
    const refDef = REF_DEF.exec(rawLine);
    if (refDef && !refDef[1].startsWith('^')) {
      references[normalizeRef(refDef[1])] = refDef[2] || refDef[3];
    }
  }

  const local = [];
  fence = null;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (fence) {
      if (fence.test(trimmed)) fence = null;
      continue;
    }
    const fenceStart = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceStart) {
      fence = new RegExp(`^${fenceStart[1][0]}{${fenceStart[1].length},}\\s*$`);
      continue;
    }
    if (REF_DEF.test(rawLine)) continue;
    const { images } = extractInlineImages(rawLine, references);
    for (const image of images) {
      const source = String(image.src || '').trim().replace(/^<|>$/g, '');
      if (!source || /^https?:\/\//i.test(source) || /^\/\//.test(source)) continue;
      local.push(source);
    }
    const withoutInlineCode = rawLine.replace(INLINE_CODE, (match) => ' '.repeat(match.length));
    for (const match of withoutInlineCode.matchAll(HTML_IMAGE_SRC)) {
      const source = String(match[1] || match[2] || match[3] || '')
        .trim()
        .replace(/^<|>$/g, '');
      if (!source || /^https?:\/\//i.test(source) || /^\/\//.test(source)) continue;
      local.push(source);
    }
  }
  return [...new Set(local)];
}

function captionedImage(url, alt = '', references = {}) {
  const content = [{ type: 'image2', attrs: { src: url } }];
  const label = String(alt || '').trim();
  if (!PLACEHOLDER_ALT.has(label.toLowerCase())) {
    content.push({ type: 'caption', content: parseInline(label, [], references) });
  }
  return { type: 'captionedImage', content };
}

function slugify(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

function isValidSlug(value) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(value || ''));
}

function buildWarnings(report) {
  const warnings = [];
  if (report.missingImages.length) {
    warnings.push(
      `Se omitieron ${report.missingImages.length} imagen(es) que no se encontraron: ` +
        report.missingImages.slice(0, 4).join(', ')
    );
  }
  if (report.skippedHtml.length) {
    warnings.push(
      `Se omitieron ${report.skippedHtml.length} línea(s) de HTML; WriteFreely lo publicaría como texto literal.`
    );
  }
  if (report.tables.length) {
    warnings.push(
      `WriteFreely no admite tablas nativas: ${report.tables.length} tabla(s) se enviaron como bloque de código.`
    );
  }
  if (report.extraPaywalls) {
    warnings.push(
      `Solo se admite un paywall por artículo: se omitieron ${report.extraPaywalls} marcador(es) adicional(es).`
    );
  }
  return warnings;
}

async function convertMarkdown(markdown, options = {}) {
  const baseDir = path.resolve(options.baseDir || process.cwd());
  const allowedRoot = path.resolve(options.allowedRoot || baseDir);
  const upload = options.upload || null;
  const report = {
    uploaded: [],
    missingImages: [],
    skippedHtml: [],
    tables: [],
    paywalls: 0,
    extraPaywalls: 0
  };

  async function imageNode(alt, src, references = {}) {
    const source = String(src || '').trim();
    if (/^https?:\/\//i.test(source)) {
      return captionedImage(source, alt, references);
    }
    if (/^data:/i.test(source)) {
      report.missingImages.push('imagen data: embebida');
      return null;
    }
    let local = source;
    try {
      local = decodeURIComponent(source.replace(/^file:\/\//i, ''));
    } catch {
      local = source;
    }
    const resolved = path.isAbsolute(local) ? local : path.resolve(baseDir, local);
    let realPath = null;
    let rootPath = null;
    try {
      realPath = fs.realpathSync(resolved);
      rootPath = fs.realpathSync(allowedRoot);
    } catch {
      realPath = null;
      rootPath = null;
    }
    if (!realPath || !rootPath) {
      report.missingImages.push(source);
      return null;
    }
    if (realPath !== rootPath && !realPath.startsWith(rootPath + path.sep)) {
      report.missingImages.push(source);
      return null;
    }
    let stat = null;
    try {
      stat = fs.statSync(realPath);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile()) {
      report.missingImages.push(source);
      return null;
    }
    if (!upload) {
      report.missingImages.push(source);
      return null;
    }
    const url = await upload(realPath);
    report.uploaded.push(path.basename(realPath));
    return captionedImage(url, alt, references);
  }

  async function paragraphNodes(rawText, references = {}) {
    const nodes = [];
    let pendingText = '';

    const flushText = () => {
      const value = pendingText.trim();
      if (value) nodes.push({ type: 'paragraph', content: parseInline(value, [], references) });
      pendingText = '';
    };

    const processSegment = async (segment, isCode) => {
      if (isCode) {
        pendingText += segment;
        return;
      }
      let cursor = 0;
      IMAGE_ANY.lastIndex = 0;
      let match;
      while ((match = IMAGE_ANY.exec(segment)) !== null) {
        pendingText += segment.slice(cursor, match.index);
        let alt;
        let src;
        if (match[3] !== undefined) {
          alt = match[3];
          const ref = normalizeRef(match[4] || alt);
          src = references[ref];
          if (!src) {
            pendingText += match[0];
            cursor = match.index + match[0].length;
            continue;
          }
        } else {
          alt = match[1];
          src = match[2];
        }
        const hasTextBefore = pendingText.trim().length > 0;
        if (hasTextBefore) flushText();
        const node = await imageNode(alt, src, references);
        if (node) nodes.push(node);
        cursor = match.index + match[0].length;
      }
      pendingText += segment.slice(cursor);
    };

    let last = 0;
    const codePattern = new RegExp(INLINE_CODE.source, 'g');
    for (const codeMatch of rawText.matchAll(codePattern)) {
      if (codeMatch.index > last) {
        await processSegment(rawText.slice(last, codeMatch.index), false);
      }
      await processSegment(codeMatch[0], true);
      last = codeMatch.index + codeMatch[0].length;
    }
    if (last < rawText.length) await processSegment(rawText.slice(last), false);
    flushText();
    return nodes;
  }

  const lines = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const references = {};
  let scanFence = null;
  for (const rawLine of lines) {
    const scanTrimmed = rawLine.trim();
    if (scanFence) {
      if (scanFence.test(scanTrimmed)) scanFence = null;
      continue;
    }
    const fenceStart = /^(`{3,}|~{3,})/.exec(scanTrimmed);
    if (fenceStart) {
      scanFence = new RegExp(`^${fenceStart[1][0]}{${fenceStart[1].length},}\\s*$`);
      continue;
    }
    const refDef = REF_DEF.exec(rawLine);
    if (refDef && !refDef[1].startsWith('^')) {
      references[normalizeRef(refDef[1])] = refDef[2] || refDef[3];
    }
  }
  const content = [];
  let index = 0;
  const total = lines.length;

  while (index < total) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    if (PAYWALL.test(line)) {
      if (report.paywalls === 0) {
        content.push({ type: 'paywall' });
        report.paywalls += 1;
      } else {
        report.extraPaywalls += 1;
      }
      index += 1;
      continue;
    }

    if (HTML_TAG.test(line) || HTML_COMMENT.test(line)) {
      report.skippedHtml.push(line);
      index += 1;
      continue;
    }

    const refDefLine = REF_DEF.exec(line);
    if (refDefLine && !refDefLine[1].startsWith('^')) {
      index += 1;
      continue;
    }

    const image = IMAGE_LINE.exec(line);
    if (image) {
      const node = await imageNode(image[1], image[2], references);
      if (node) content.push(node);
      index += 1;
      continue;
    }

    const refImage = IMAGE_LINE_REF.exec(line);
    if (refImage) {
      const alt = refImage[1];
      const ref = normalizeRef(refImage[2] || alt);
      const url = references[ref];
      if (url) {
        const node = await imageNode(alt, url, references);
        if (node) content.push(node);
      } else {
        content.push({ type: 'paragraph', content: parseInline(line, [], references) });
      }
      index += 1;
      continue;
    }

    if (RULE.test(line)) {
      content.push({ type: 'horizontal_rule' });
      index += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const extracted = extractInlineImages(heading[2], references);
      if (extracted.text.trim()) {
        content.push({
          type: 'heading',
          attrs: { level: Math.min(heading[1].length, 3) },
          content: parseInline(extracted.text, [], references)
        });
      }
      for (const image of extracted.images) {
        const node = await imageNode(image.alt, image.src, references);
        if (node) content.push(node);
      }
      index += 1;
      continue;
    }

    const fenceOpen = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceOpen) {
      const marker = fenceOpen[1];
      const language = fenceOpen[2].trim();
      const closeRe = new RegExp(`^${marker[0]}{${marker.length},}\\s*$`);
      const body = [];
      index += 1;
      while (index < total && !closeRe.test(lines[index].trim())) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      const code = body.join('\n');
      const node = {
        type: 'code_block',
        attrs: { language: language || null },
        content: code ? [{ type: 'text', text: code }] : []
      };
      content.push(node);
      continue;
    }

    if (line.startsWith('|')) {
      const rows = [];
      while (index < total && lines[index].trim().startsWith('|')) {
        rows.push(lines[index].trim());
        index += 1;
      }
      report.tables.push(rows.length);
      content.push({
        type: 'code_block',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: rows.join('\n') }]
      });
      continue;
    }

    if (line.startsWith('>')) {
      const quoted = [];
      while (index < total && lines[index].trim().startsWith('>')) {
        quoted.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      const extracted = extractInlineImages(quoted.join(' '), references);
      if (extracted.text.trim()) {
        content.push({
          type: 'blockquote',
          content: [{ type: 'paragraph', content: parseInline(extracted.text, [], references) }]
        });
      }
      for (const image of extracted.images) {
        const node = await imageNode(image.alt, image.src, references);
        if (node) content.push(node);
      }
      continue;
    }

    if (BULLET.test(line) || ORDERED.test(line)) {
      const ordered = ORDERED.test(line);
      const marker = ordered ? ORDERED : BULLET;
      const items = [];
      let start = 1;
      if (ordered) {
        const first = ORDERED.exec(line);
        start = first ? Number(first[1]) : 1;
      }
      while (index < total) {
        const current = lines[index].trim();
        const itemMatch = marker.exec(current);
        if (!itemMatch) break;
        const itemText = current.replace(marker, '');
        const extracted = extractInlineImages(itemText, references);
        const itemContent = [];
        if (extracted.text.trim() || !extracted.images.length) {
          itemContent.push({
            type: 'paragraph',
            content: parseInline(extracted.text, [], references)
          });
        }
        for (const image of extracted.images) {
          const node = await imageNode(image.alt, image.src, references);
          if (node) itemContent.push(node);
        }
        items.push({ type: 'list_item', content: itemContent });
        index += 1;
      }
      const list = {
        type: ordered ? 'ordered_list' : 'bullet_list',
        content: items
      };
      if (ordered && start !== 1) list.attrs = { order: start };
      content.push(list);
      continue;
    }

    const paragraphLines = [line];
    index += 1;
    while (index < total) {
      const next = lines[index].trim();
      if (!next || BLOCK_START.test(next)) break;
      paragraphLines.push(next);
      index += 1;
    }
    const nodes = await paragraphNodes(paragraphLines.join(' '), references);
    content.push(...nodes);
  }

  return {
    doc: { type: 'doc', content },
    warnings: buildWarnings(report),
    uploaded: report.uploaded
  };
}

module.exports = {
  convertMarkdown,
  parseInline,
  slugify,
  isValidSlug,
  normalizeRef,
  findLocalImageReferences,
  PLACEHOLDER_ALT
};
