const test = require('node:test');
const assert = require('node:assert/strict');

const {
  escapeXml,
  unescapeXml,
  buildInlineXml,
  parseTranslatedXml,
  buildArticlePlan,
  renderPlan,
  estimateArticleCharacters,
  translateMarkdownWith,
  translateArticleWith,
  MAX_UNIT_XML_BYTES
} = require('../electron/translate.cjs');

function upperOutsideEntities(value) {
  return value.replace(/(&[a-zA-Z#0-9]+;)|([\p{L}]+)/gu, (match, entity, letters) =>
    entity ? entity : letters.toUpperCase()
  );
}

function fakeTranslator(xmlTexts) {
  return Promise.resolve(
    xmlTexts.map((xml) =>
      String(xml).replace(/<code>[\s\S]*?<\/code>|(<[^>]+>)|([^<]+)/g, (match, tag, text) => {
        if (match.startsWith('<code>')) return match;
        if (tag) return tag;
        return upperOutsideEntities(text);
      })
    )
  );
}

test('escapeXml y unescapeXml son inversas', () => {
  const source = 'Tom & Jerry < 3 "citas" \'simples\'';
  const escaped = escapeXml(source);
  assert.equal(escaped.includes('<'), false);
  assert.equal(unescapeXml(escaped), source);
});

test('traduce texto con formato, enlaces, código y URLs protegidas', async () => {
  const markdown =
    'Hola **mundo** y *cursiva* con [enlace](https://example.com/a_(b)) y `código` y https://x.com/a.';
  const result = await translateMarkdownWith(markdown, fakeTranslator);
  assert.equal(
    result,
    'HOLA **MUNDO** Y *CURSIVA* CON [ENLACE](https://example.com/a_(b)) Y `código` Y https://x.com/a.'
  );
});

test('traduce artículo completo, título y subtítulo, respetando escapado XML', async () => {
  const article = {
    title: 'Hola & mundo',
    subtitle: 'Un subtítulo',
    markdown: 'Texto con **negrita**.\n\nOtra línea.'
  };
  const translated = await translateArticleWith(article, fakeTranslator);
  assert.equal(translated.title, 'HOLA & MUNDO');
  assert.equal(translated.subtitle, 'UN SUBTÍTULO');
  assert.equal(translated.markdown, 'TEXTO CON **NEGRITA**.\n\nOTRA LÍNEA.');

  const onlyBody = await translateArticleWith(article, fakeTranslator, { translateMeta: false });
  assert.equal(onlyBody.title, 'Hola & mundo');
  assert.equal(onlyBody.subtitle, 'Un subtítulo');
  assert.equal(onlyBody.markdown, 'TEXTO CON **NEGRITA**.\n\nOTRA LÍNEA.');
});

test('respeta bloques protegidos y traduce celdas de tabla', async () => {
  const markdown = [
    '# Título',
    '',
    '> Una cita',
    '',
    '- elemento',
    '',
    '1. primero',
    '',
    '```js',
    'const saludo = "hola mundo";',
    '```',
    '',
    '| Columna | Otra |',
    '| --- | --- |',
    '| Valor | Dato |',
    '',
    '<!-- paywall -->',
    '',
    '---',
    '',
    '![Leyenda de foto](assets/foto.png)',
    '',
    '![imagen](assets/otra.png)',
    '',
    'Usa `código` aquí.'
  ].join('\n');

  const result = await translateMarkdownWith(markdown, fakeTranslator);
  const lines = result.split('\n');
  assert.equal(lines[0], '# TÍTULO');
  assert.equal(lines[2], '> UNA CITA');
  assert.equal(lines[4], '- ELEMENTO');
  assert.equal(lines[6], '1. PRIMERO');
  assert.equal(lines[8], '```js');
  assert.equal(lines[9], 'const saludo = "hola mundo";');
  assert.equal(lines[10], '```');
  assert.equal(lines[12], '| COLUMNA | OTRA |');
  assert.equal(lines[13], '| --- | --- |');
  assert.equal(lines[14], '| VALOR | DATO |');
  assert.equal(lines[16], '<!-- paywall -->');
  assert.equal(lines[18], '---');
  assert.equal(lines[20], '![LEYENDA DE FOTO](assets/foto.png)');
  assert.equal(lines[22], '![imagen](assets/otra.png)');
  assert.equal(lines[24], 'USA `código` AQUÍ.');
});

test('conserva espacios finales, listas ordenadas y formato anidado', async () => {
  const result = await translateMarkdownWith(
    'Línea uno  \nLínea dos\n\n[**texto**](https://x.com/a) y ~~viejo~~',
    fakeTranslator
  );
  assert.equal(result, 'LÍNEA UNO  \nLÍNEA DOS\n\n[**TEXTO**](https://x.com/a) Y ~~VIEJO~~');
});

test('conserva enlaces de referencia y sus identificadores', async () => {
  const result = await translateMarkdownWith(
    '[texto][ref] y [otro][ref]\n\n[ref]: https://example.com',
    fakeTranslator
  );
  assert.equal(result, '[TEXTO][ref] Y [OTRO][ref]\n\n[ref]: https://example.com');
});

test('protege código con varias comillas invertidas, tareas, notas y escapes', async () => {
  const result = await translateMarkdownWith(
    '- [ ] tarea con [^1] y \\*literal\\*\n\nUsa ``código ` interno`` y `simple` aquí\n\n[^1]: nota al pie',
    fakeTranslator
  );
  const lines = result.split('\n');
  assert.equal(lines[0], '- [ ] TAREA CON [^1] Y \\*LITERAL\\*');
  assert.equal(lines[2], 'USA ``código ` interno`` Y `simple` AQUÍ');
  assert.equal(lines[4], '[^1]: nota al pie');
});

test('protege URLs con paréntesis y traduce leyendas de imágenes en línea', async () => {
  assert.equal(
    await translateMarkdownWith('Mira https://es.wikipedia.org/wiki/Foo_(bar) ahora', fakeTranslator),
    'MIRA https://es.wikipedia.org/wiki/Foo_(bar) AHORA'
  );
  assert.equal(
    await translateMarkdownWith('Texto antes ![leyenda de foto](assets/a.png) texto después', fakeTranslator),
    'TEXTO ANTES ![LEYENDA DE FOTO](assets/a.png) TEXTO DESPUÉS'
  );
  assert.equal(
    await translateMarkdownWith('Texto antes ![imagen](assets/a.png) texto después', fakeTranslator),
    'TEXTO ANTES ![imagen](assets/a.png) TEXTO DESPUÉS'
  );
});

test('agrupa párrafos multilínea para no perder contexto', async () => {
  const plan = buildArticlePlan(
    {
      title: '',
      subtitle: '',
      markdown: 'Primera línea de la frase\ny segunda línea.\n\nOtro párrafo.'
    },
    { translateMeta: false }
  );
  assert.equal(plan.units.length, 2);
  assert.ok(plan.units[0].xml.includes('\n'));
  const result = await translateMarkdownWith(
    'Primera línea de la frase\ny segunda línea.\n\nOtro párrafo.',
    fakeTranslator
  );
  assert.equal(result, 'PRIMERA LÍNEA DE LA FRASE\nY SEGUNDA LÍNEA.\n\nOTRO PÁRRAFO.');
});

test('respeta vallas de código de cuatro backticks', async () => {
  const markdown = ['````md', '# no traducir', '``` interna', '````'].join('\n');
  const result = await translateMarkdownWith(markdown, fakeTranslator);
  assert.equal(result, markdown);
});

test('divide textos largos por bytes sin perder contenido ni formato', async () => {
  const words = 'palabra '.repeat(8000).trim();
  const plan = buildArticlePlan({ title: '', subtitle: '', markdown: words }, { translateMeta: false });
  assert.ok(plan.units.length > 1, 'debería dividir el párrafo largo');
  for (const unit of plan.units) {
    assert.ok(Buffer.byteLength(unit.xml, 'utf8') <= MAX_UNIT_XML_BYTES + 30);
  }
  const result = await translateMarkdownWith(words, fakeTranslator);
  assert.equal(result, words.toUpperCase());

  const cjk = '中文'.repeat(12000);
  const cjkPlan = buildArticlePlan({ title: '', subtitle: '', markdown: cjk }, { translateMeta: false });
  assert.ok(cjkPlan.units.length > 1, 'debería dividir texto sin espacios por bytes');
  const cjkResult = await translateMarkdownWith(cjk, fakeTranslator);
  assert.equal(cjkResult, cjk);

  const boldWords = 'palabra '.repeat(7000).trim();
  const boldMarkdown = `**${boldWords}**`;
  const boldPlan = buildArticlePlan(
    { title: '', subtitle: '', markdown: boldMarkdown },
    { translateMeta: false }
  );
  assert.ok(boldPlan.units.length > 1, 'debería dividir texto largo dentro de etiquetas');
  const boldResult = await translateMarkdownWith(boldMarkdown, fakeTranslator);
  assert.ok(boldResult.includes('**'));
  assert.equal(
    boldResult.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(),
    boldWords.toUpperCase().replace(/\s+/g, ' ')
  );
});

test('acepta variantes XML razonables de DeepL', () => {
  const unit = { tokens: ['X'], xCount: 1, expected: { b: 0, i: 0, s: 0, a: 0, code: 0 } };
  assert.equal(parseTranslatedXml('<root>Hola <x id="0" />!</root>', unit), 'Hola X!');
  assert.equal(parseTranslatedXml('<root>Hola <x id="0"></x>!</root>', unit), 'Hola X!');
});

test('estima caracteres excluyendo código protegido', () => {
  const count = estimateArticleCharacters(
    { title: 'Hola', subtitle: '', markdown: 'Texto `codigo` mas' },
    { translateMeta: true }
  );
  assert.equal(count, 14);
});

test('detecta si DeepL altera el formato y no devuelve Markdown corrupto', async () => {
  await assert.rejects(
    () =>
      translateMarkdownWith('Hola **mundo**', (xmlTexts) =>
        Promise.resolve(xmlTexts.map((xml) => xml.replace(/<\/?b>/g, '')))
      ),
    (error) => error.code === 'DEEPL_FORMAT'
  );
  await assert.rejects(
    () =>
      translateMarkdownWith('Usa `código` aquí', (xmlTexts) =>
        Promise.resolve(xmlTexts.map((xml) => xml.replace(/<\/?code>/g, '')))
      ),
    (error) => error.code === 'DEEPL_FORMAT'
  );
  await assert.rejects(
    () =>
      translateMarkdownWith('Mira [aquí](https://x.com)', (xmlTexts) =>
        Promise.resolve(xmlTexts.map((xml) => xml.replace(/<\/?a[^>]*>/g, '')))
      ),
    (error) => error.code === 'DEEPL_FORMAT'
  );
  await assert.rejects(
    () =>
      translateMarkdownWith('Mira https://x.com aquí', (xmlTexts) =>
        Promise.resolve(xmlTexts.map((xml) => xml.replace(/<x id="0"\/>/g, '')))
      ),
    (error) => error.code === 'DEEPL_FORMAT'
  );
});

test('buildInlineXml omite unidades sin texto traducible', () => {
  assert.equal(buildInlineXml('![](assets/a.png)').hasText, false);
  assert.equal(buildInlineXml('`solo código`').hasText, false);
  assert.equal(buildInlineXml('Hola').hasText, true);
});

test('renderPlan mantiene título y subtítulo cuando no se traducen', async () => {
  const plan = buildArticlePlan(
    { title: 'Título', subtitle: 'Sub', markdown: 'Texto' },
    { translateMeta: false }
  );
  plan.metaTitle = 'Título';
  plan.metaSubtitle = 'Sub';
  const rendered = renderPlan(
    plan,
    plan.units.map((unit) => unit.xml.replace(/>([^<]+)</g, (m, t) => `>${upperOutsideEntities(t)}<`))
  );
  assert.equal(rendered.title, 'Título');
  assert.equal(rendered.subtitle, 'Sub');
  assert.equal(rendered.markdown, 'TEXTO');
});


test('protege enlaces de referencia abreviados sin romper su definición', async () => {
  const markdown = 'Mira [texto] aquí\n\n[texto]: https://example.com';
  const result = await translateMarkdownWith(markdown, fakeTranslator);
  assert.equal(result, 'MIRA [texto] AQUÍ\n\n[texto]: https://example.com');
});

test('estima caracteres por grafemas', () => {
  const count = estimateArticleCharacters(
    { title: '😀😀', subtitle: '', markdown: '' },
    { translateMeta: true }
  );
  assert.equal(count, 2);
});
