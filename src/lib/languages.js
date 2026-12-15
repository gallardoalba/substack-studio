const FORMALITY_CODES = new Set([
  'DE',
  'ES',
  'FR',
  'IT',
  'JA',
  'NL',
  'PL',
  'PT-BR',
  'PT-PT',
  'RU'
])

const TARGET_BASE = [
  { code: 'ES', label: 'Español' },
  { code: 'EN-US', label: 'Inglés (EE. UU.)' },
  { code: 'EN-GB', label: 'Inglés (Reino Unido)' },
  { code: 'DE', label: 'Alemán' },
  { code: 'FR', label: 'Francés' },
  { code: 'IT', label: 'Italiano' },
  { code: 'PT-BR', label: 'Portugués (Brasil)' },
  { code: 'PT-PT', label: 'Portugués (Portugal)' },
  { code: 'NL', label: 'Neerlandés' },
  { code: 'PL', label: 'Polaco' },
  { code: 'RO', label: 'Rumano' },
  { code: 'RU', label: 'Ruso' },
  { code: 'UK', label: 'Ucraniano' },
  { code: 'TR', label: 'Turco' },
  { code: 'CS', label: 'Checo' },
  { code: 'SK', label: 'Eslovaco' },
  { code: 'HU', label: 'Húngaro' },
  { code: 'BG', label: 'Búlgaro' },
  { code: 'EL', label: 'Griego' },
  { code: 'DA', label: 'Danés' },
  { code: 'SV', label: 'Sueco' },
  { code: 'NB', label: 'Noruego (Bokmål)' },
  { code: 'FI', label: 'Finés' },
  { code: 'ET', label: 'Estonio' },
  { code: 'LV', label: 'Letón' },
  { code: 'LT', label: 'Lituano' },
  { code: 'SL', label: 'Esloveno' },
  { code: 'AR', label: 'Árabe' },
  { code: 'HE', label: 'Hebreo' },
  { code: 'HI', label: 'Hindi' },
  { code: 'JA', label: 'Japonés' },
  { code: 'KO', label: 'Coreano' },
  { code: 'ZH-HANS', label: 'Chino simplificado' },
  { code: 'ZH-HANT', label: 'Chino tradicional' },
  { code: 'ID', label: 'Indonesio' },
  { code: 'VI', label: 'Vietnamita' },
  { code: 'TH', label: 'Tailandés' }
]

export const TARGET_LANGUAGES = TARGET_BASE.filter(
  (language, index, list) => list.findIndex((item) => item.code === language.code) === index
).map((language) => ({
  ...language,
  supportsFormality: FORMALITY_CODES.has(language.code)
}))

const SOURCE_BASE = [
  { code: '', label: 'Detectar automáticamente' },
  { code: 'ES', label: 'Español' },
  { code: 'EN', label: 'Inglés' },
  { code: 'DE', label: 'Alemán' },
  { code: 'FR', label: 'Francés' },
  { code: 'IT', label: 'Italiano' },
  { code: 'PT', label: 'Portugués' },
  { code: 'NL', label: 'Neerlandés' },
  { code: 'PL', label: 'Polaco' },
  { code: 'RO', label: 'Rumano' },
  { code: 'RU', label: 'Ruso' },
  { code: 'UK', label: 'Ucraniano' },
  { code: 'TR', label: 'Turco' },
  { code: 'CS', label: 'Checo' },
  { code: 'SK', label: 'Eslovaco' },
  { code: 'HU', label: 'Húngaro' },
  { code: 'BG', label: 'Búlgaro' },
  { code: 'EL', label: 'Griego' },
  { code: 'DA', label: 'Danés' },
  { code: 'SV', label: 'Sueco' },
  { code: 'NB', label: 'Noruego' },
  { code: 'FI', label: 'Finés' },
  { code: 'ET', label: 'Estonio' },
  { code: 'LV', label: 'Letón' },
  { code: 'LT', label: 'Lituano' },
  { code: 'SL', label: 'Esloveno' },
  { code: 'AR', label: 'Árabe' },
  { code: 'HE', label: 'Hebreo' },
  { code: 'HI', label: 'Hindi' },
  { code: 'JA', label: 'Japonés' },
  { code: 'KO', label: 'Coreano' },
  { code: 'ZH', label: 'Chino' },
  { code: 'ID', label: 'Indonesio' },
  { code: 'VI', label: 'Vietnamita' },
  { code: 'TH', label: 'Tailandés' }
]

export const SOURCE_LANGUAGES = SOURCE_BASE.filter(
  (language, index, list) => list.findIndex((item) => item.code === language.code) === index
)

export function languageLabel(code) {
  return TARGET_LANGUAGES.find((language) => language.code === code)?.label || code
}

export function baseLanguage(code) {
  return String(code || '').trim().toUpperCase().split('-')[0]
}
