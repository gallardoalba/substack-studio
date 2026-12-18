const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  convertMarkdown,
  parseInline,
  slugify,
  isValidSlug,
  findLocalImageReferences
} = require('../electron/markdown.cjs');

test('slugify genera slugs válidos y sin acentos', () => {
  assert.equal(slugify('Cómo publicar en WriteFreely desde Linux'), 'como-publicar-en-writefreely-desde-linux');
  assert.equal(slugify('  ¡Hola, mundo!!  '), 'hola-mundo');
  assert.equal(isValidSlug('hola-mundo'), true);
  assert.equal(isValidSlug('Hola mundo'), false);
  assert.equal(isValidSlug('hola--mundo'), false);
});

test('findLocalImageReferences detecta imágenes locales y conserva URLs públicas', () => {
  const markdown = [
    '![local](assets/foto.png)',
    '![relativa](./foto.png)',
    '![remota](https://cdn.example/foto.png)',
    '![protocolo](//cdn.example/foto.png)',
    '![referencia][foto]',
    '<img src="./html.png" alt="html">',
    '`<img src="assets/html-code.png">`',
    '',
    '[foto]: ../foto.png',
    '`![codigo](assets/codigo.png)`',
    '```',
    '![bloque](assets/bloque.png)',
    '```'
  ].join('\n');
  assert.deepEqual(findLocalImageReferences(markdown), [
    'assets/foto.png',
    './foto.png',
    '../foto.png',
    './html.png'
  ]);
});

test('parseInline anida marcas y enlaces', () => {
  const nodes = parseInline('Hola **mundo [enlace](https://example.com)** y `código`');
  const boldLink = nodes.find((node) => node.marks?.some((mark) => mark.type === 'bold'));
  assert.ok(boldLink);
  const link = nodes.find((node) => node.marks?.some((mark) => mark.type === 'link'));
  assert.equal(link.marks.find((mark) => mark.type === 'link').attrs.href, 'https://example.com');
  const code = nodes.find((node) => node.marks?.some((mark) => mark.type === 'code'));
  assert.equal(code.text, 'código');
});

test('parseInline respeta guiones bajos dentro de palabras', () => {
  const nodes = parseInline('snake_case_names y _cursiva_');
  assert.equal(nodes[0].text, 'snake_case_names y ');
  assert.equal(nodes[1].text, 'cursiva');
  assert.deepEqual(nodes[1].marks, [{ type: 'italic' }]);
});

test('convertMarkdown construye el documento ProseMirror', async () => {
  const markdown = [
    '# Título',
    '',
    'Párrafo con **negrita**, *cursiva* y `código`.',
    '',
    '## Subtítulo',
    '',
    '- uno',
    '- dos',
    '',
    '1. primero',
    '2. segundo',
    '',
    '> una cita',
    '',
    '```js',
    'const x = 1',
    '```',
    '',
    '---'
  ].join('\n');

  const { doc, warnings } = await convertMarkdown(markdown);
  assert.equal(doc.type, 'doc');
  assert.equal(warnings.length, 0);

  const heading = doc.content[0];
  assert.equal(heading.type, 'heading');
  assert.equal(heading.attrs.level, 1);

  const paragraph = doc.content[1];
  assert.equal(paragraph.type, 'paragraph');
  assert.ok(paragraph.content.some((node) => node.marks?.some((mark) => mark.type === 'bold')));
  assert.ok(paragraph.content.some((node) => node.marks?.some((mark) => mark.type === 'italic')));
  assert.ok(paragraph.content.some((node) => node.marks?.some((mark) => mark.type === 'code')));

  const h4 = await convertMarkdown('#### Muy profundo');
  assert.equal(h4.doc.content[0].attrs.level, 3);

  const bullet = doc.content.find((node) => node.type === 'bullet_list');
  assert.equal(bullet.content.length, 2);
  const ordered = doc.content.find((node) => node.type === 'ordered_list');
  assert.equal(ordered.content.length, 2);
  const quote = doc.content.find((node) => node.type === 'blockquote');
  assert.equal(quote.content[0].content[0].text, 'una cita');
  const code = doc.content.find((node) => node.type === 'code_block');
  assert.equal(code.attrs.language, 'js');
  assert.equal(code.content[0].text, 'const x = 1');
  assert.ok(doc.content.some((node) => node.type === 'horizontal_rule'));
});

test('convertMarkdown sube imágenes locales y conserva la leyenda', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-md-'));
  fs.writeFileSync(path.join(dir, 'foto.png'), Buffer.from([137, 80, 78, 71]));
  const uploaded = [];
  const upload = async (filePath) => {
    uploaded.push(filePath);
    return 'https://cdn.example/image/foto.png';
  };

  const { doc, warnings } = await convertMarkdown('Antes\n\n![Una foto](foto.png)\n\nDespués', {
    baseDir: dir,
    upload
  });

  assert.equal(warnings.length, 0);
  assert.equal(uploaded.length, 1);
  const image = doc.content.find((node) => node.type === 'captionedImage');
  assert.equal(image.content[0].type, 'image2');
  assert.equal(image.content[0].attrs.src, 'https://cdn.example/image/foto.png');
  assert.equal(image.content[1].type, 'caption');
  assert.equal(image.content[1].content[0].text, 'Una foto');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('convertMarkdown avisa de imágenes ausentes y HTML omitido', async () => {
  const { doc, warnings } = await convertMarkdown('![No existe](no-existe.png)\n\n<div>hola</div>\n\nTexto final');
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'paragraph');
  assert.ok(warnings.some((warning) => warning.includes('imagen')));
  assert.ok(warnings.some((warning) => warning.includes('HTML')));
});

test('convertMarkdown convierte tablas en bloque de código y avisa', async () => {
  const { doc, warnings } = await convertMarkdown('| A | B |\n| - | - |\n| 1 | 2 |');
  assert.equal(doc.content[0].type, 'code_block');
  assert.ok(warnings.some((warning) => warning.includes('tabla')));
});

test('convertMarkdown reconoce imágenes en línea y un único paywall', async () => {
  const { doc, warnings } = await convertMarkdown(
    'Texto antes ![Alt](https://cdn.test/a.png) texto después\n\n<!-- paywall -->\n\nMás texto\n\n<!-- paywall -->'
  );
  assert.equal(doc.content[0].type, 'paragraph');
  assert.equal(doc.content[1].type, 'captionedImage');
  assert.equal(doc.content[2].type, 'paragraph');
  assert.equal(doc.content.filter((node) => node.type === 'paywall').length, 1);
  assert.ok(warnings.some((warning) => warning.includes('paywall')));
});

test('las imágenes sin leyenda real no generan caption', async () => {
  for (const alt of ['', 'imagen', 'foto', 'captura', 'Image']) {
    const { doc } = await convertMarkdown(`![${alt}](https://cdn.test/a.png)`);
    const image = doc.content[0];
    assert.equal(image.type, 'captionedImage');
    assert.equal(image.content.length, 1, `alt="${alt}" no debería crear caption`);
  }
  const { doc } = await convertMarkdown('![Una foto](https://cdn.test/a.png)');
  assert.equal(doc.content[0].content.length, 2);
  assert.equal(doc.content[0].content[1].content[0].text, 'Una foto');
});

test('los enlaces con paréntesis en la URL se conservan completos', async () => {
  const { doc } = await convertMarkdown('[Wiki](https://es.wikipedia.org/wiki/Foo_(bar)) y [otro](https://x.com/a)');
  const nodes = doc.content[0].content;
  const links = nodes.filter((node) => node.marks?.some((mark) => mark.type === 'link'));
  assert.equal(links.length, 2);
  assert.equal(links[0].marks[0].attrs.href, 'https://es.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(links[1].marks[0].attrs.href, 'https://x.com/a');
  assert.ok(nodes.some((node) => !node.marks && node.text.includes(' y ')));
});

test('resuelve enlaces de referencia y no publica las definiciones', async () => {
  const markdown = '[texto][ref] y [**otro**][ref]\n\n[ref]: https://example.com/a';
  const { doc } = await convertMarkdown(markdown);
  assert.equal(doc.content.length, 1);
  const nodes = doc.content[0].content;
  const links = nodes.filter((node) => node.marks?.some((mark) => mark.type === 'link'));
  assert.equal(links.length, 2);
  assert.equal(links[0].marks.find((mark) => mark.type === 'link').attrs.href, 'https://example.com/a');
  assert.equal(links[1].text, 'otro');
  assert.ok(links[1].marks.some((mark) => mark.type === 'bold'));

  const unresolved = await convertMarkdown('[texto][falta]');
  const literal = unresolved.doc.content[0].content[0];
  assert.equal(literal.text, '[texto][falta]');
  assert.equal(literal.marks, undefined);
});

test('resuelve imágenes de referencia en bloque y en línea', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-md-ref-'));
  fs.writeFileSync(path.join(dir, 'foto.png'), Buffer.from([137, 80, 78, 71]));
  const upload = async () => 'https://cdn.example/image/foto-ref.png';

  const block = await convertMarkdown('![Leyenda][foto]\n\n[foto]: foto.png', { baseDir: dir, upload });
  assert.equal(block.doc.content.length, 1);
  const image = block.doc.content[0];
  assert.equal(image.type, 'captionedImage');
  assert.equal(image.content[0].attrs.src, 'https://cdn.example/image/foto-ref.png');
  assert.equal(image.content[1].content[0].text, 'Leyenda');

  const inline = await convertMarkdown('Texto ![foto][img] final\n\n[img]: https://cdn.test/a.png');
  assert.equal(inline.doc.content.length, 3);
  assert.equal(inline.doc.content[0].type, 'paragraph');
  assert.equal(inline.doc.content[1].type, 'captionedImage');
  assert.equal(inline.doc.content[1].content[0].attrs.src, 'https://cdn.test/a.png');
  assert.equal(inline.doc.content[2].type, 'paragraph');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('soporta código en línea con varias comillas invertidas', async () => {
  const { doc } = await convertMarkdown('Usa ``código ` interno`` y `[no](enlace)` aquí');
  const codeNodes = doc.content[0].content.filter((node) => node.marks?.some((mark) => mark.type === 'code'));
  assert.equal(codeNodes.length, 2);
  assert.equal(codeNodes[0].text, 'código ` interno');
  assert.equal(codeNodes[1].text, '[no](enlace)');
  assert.equal(doc.content[0].content.some((node) => node.marks?.some((mark) => mark.type === 'link')), false);
});

test('soporta vallas de código con tildes y backticks múltiples', async () => {
  const tilde = await convertMarkdown('~~~js\nconst x = 1;\n~~~');
  assert.equal(tilde.doc.content[0].type, 'code_block');
  assert.equal(tilde.doc.content[0].attrs.language, 'js');
  assert.equal(tilde.doc.content[0].content[0].text, 'const x = 1;');

  const four = await convertMarkdown('````md\n``` interna\n````');
  assert.equal(four.doc.content[0].type, 'code_block');
  assert.equal(four.doc.content[0].content[0].text, '``` interna');
});


test('resuelve enlaces de referencia abreviados', async () => {
  const markdown = 'Mira [texto] y [otro][ref]\n\n[texto]: https://a.example\n[ref]: https://b.example';
  const { doc } = await convertMarkdown(markdown);
  assert.equal(doc.content.length, 1);
  const links = doc.content[0].content.filter((node) => node.marks?.some((mark) => mark.type === 'link'));
  assert.equal(links.length, 2);
  assert.equal(links[0].marks.find((mark) => mark.type === 'link').attrs.href, 'https://a.example');
  assert.equal(links[1].marks.find((mark) => mark.type === 'link').attrs.href, 'https://b.example');

  const literal = await convertMarkdown('[sin-definicion]');
  assert.equal(literal.doc.content[0].content[0].text, '[sin-definicion]');
});

test('convierte imágenes en encabezados, listas y citas en bloques de imagen', async () => {
  const markdown = [
    '# Título ![Foto](https://cdn.test/h.png)',
    '',
    '- Elemento ![Lista](https://cdn.test/l.png)',
    '',
    '> Cita ![Cita](https://cdn.test/q.png)'
  ].join('\n');
  const { doc, warnings } = await convertMarkdown(markdown);
  assert.equal(warnings.length, 0);
  assert.equal(doc.content[0].type, 'heading');
  assert.ok(!JSON.stringify(doc.content[0]).includes('!['));
  assert.equal(doc.content[1].type, 'captionedImage');
  assert.equal(doc.content[1].content[0].attrs.src, 'https://cdn.test/h.png');
  const list = doc.content[2];
  assert.equal(list.type, 'bullet_list');
  assert.equal(list.content[0].content[1].type, 'captionedImage');
  const quote = doc.content[3];
  assert.equal(quote.type, 'blockquote');
  assert.ok(!JSON.stringify(quote).includes('!['));
  assert.equal(doc.content[4].type, 'captionedImage');
  assert.equal(doc.content[4].content[0].attrs.src, 'https://cdn.test/q.png');
});

test('convierte imágenes de referencia en encabezados', async () => {
  const { doc } = await convertMarkdown('# Título ![Foto][img]\n\n[img]: https://cdn.test/ref.png');
  assert.equal(doc.content[0].type, 'heading');
  assert.equal(doc.content[1].type, 'captionedImage');
  assert.equal(doc.content[1].content[0].attrs.src, 'https://cdn.test/ref.png');
});

test('no convierte en imagen la sintaxis dentro de código en línea', async () => {
  const uploaded = [];
  const upload = async (filePath) => {
    uploaded.push(filePath);
    return 'https://cdn.test/no-deberia.png';
  };
  const { doc, warnings } = await convertMarkdown(
    'Uso `![no](https://cdn.test/a.png)` y ``![](foto.png)`` aquí',
    { upload }
  );
  assert.equal(uploaded.length, 0);
  assert.equal(warnings.length, 0);
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'paragraph');
  assert.equal(doc.content[0].content.some((node) => node.type === 'image2'), false);
  const codeNodes = doc.content[0].content.filter(
    (node) => node.marks?.some((mark) => mark.type === 'code')
  );
  assert.equal(codeNodes.length, 2);
  assert.equal(codeNodes[0].text, '![no](https://cdn.test/a.png)');
  assert.equal(codeNodes[1].text, '![](foto.png)');
});

test('rechaza imágenes locales fuera de allowedRoot y symlinks externos', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-md-root-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'writefreely-md-outside-'));
  const assets = path.join(root, 'assets');
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(outside, 'secreto.png'), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(path.join(assets, 'valida.png'), Buffer.from([137, 80, 78, 71]));
  fs.symlinkSync(path.join(outside, 'secreto.png'), path.join(assets, 'enlace.png'));
  const uploaded = [];
  const upload = async (filePath) => {
    uploaded.push(path.basename(filePath));
    return `https://cdn.test/${path.basename(filePath)}`;
  };

  const { doc, warnings } = await convertMarkdown(
    [
      '![externa](../outside/secreto.png)',
      '',
      '![enlace](assets/enlace.png)',
      '',
      '![valida](assets/valida.png)'
    ].join('\n'),
    { baseDir: root, allowedRoot: assets, upload }
  );

  assert.deepEqual(uploaded, ['valida.png']);
  const images = doc.content.filter((node) => node.type === 'captionedImage');
  assert.equal(images.length, 1);
  assert.equal(images[0].content[0].attrs.src, 'https://cdn.test/valida.png');
  assert.equal(images[0].content[1].content[0].text, 'valida');
  assert.ok(warnings.some((warning) => warning.includes('2 imagen(es)')));
  assert.ok(warnings.some((warning) => warning.includes('../outside/secreto.png')));

  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});
