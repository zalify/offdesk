/**
 * Language tags for text runs. PowerPoint expects a language and region
 * (including for a bare "fr" or a script tag such as "zh-Hant").
 */
function localeOf(value?: string): Intl.Locale | undefined {
  if (!value) return;
  try {
    return new Intl.Locale(value).maximize();
  } catch {
    return;
  }
}

// For unlabeled text, consider the letters, ignoring punctuation and digits.
// Scripts shared by several languages respect a matching slide language.
const scriptLanguages = {
  Hangul: 'ko', Hebrew: 'he', Arabic: 'ar', Thai: 'th', Devanagari: 'hi',
  Bengali: 'bn', Gujarati: 'gu', Tamil: 'ta', Telugu: 'te', Malayalam: 'ml',
  Kannada: 'kn', Gurmukhi: 'pa', Sinhala: 'si', Khmer: 'km', Georgian: 'ka',
  Armenian: 'hy', Greek: 'el', Cyrillic: 'ru',
};
const hints = Object.entries(scriptLanguages).map(([script, language]) => ({
  script: new RegExp(`\\p{Script=${script}}`, 'u'),
  language,
}));

function languageHint(text: string, fallback?: Intl.Locale): string | undefined {
  const letters = text.match(/\p{L}/gu);
  if (!letters?.length || !/[^\x00-\x7f]/.test(text)) return;
  const most = (pattern: RegExp) => {
    let found = 0;
    for (const letter of letters) if (pattern.test(letter) && ++found > letters.length / 2) return true;
    return false;
  };
  if (most(/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}]/u)) {
    if (/[\p{Script=Katakana}\p{Script=Hiragana}]/u.test(text)) return 'ja';
    if (fallback && ['ja', 'ko', 'zh', 'yue'].includes(fallback.language)) return;
    return letters.length > 1 ? 'zh' : undefined;
  }
  const candidate = hints.find(({ script }) => most(script))?.language;
  if (!candidate || fallback?.script === localeOf(candidate)?.script) return;
  if (candidate === 'ru' && /[\u0457\u0456\u0454\u0491]/iu.test(text)) return 'uk';
  if (candidate === 'el' && !/\p{Script=Greek}{2}/u.test(text)) return;
  if (candidate === 'ar') {
    if (/[\u0679\u0688\u0691\u06ba\u06d2]/u.test(text)) return 'ur';
    if (/[\u067e\u0686\u0698\u06af\u06a9]/u.test(text)) return 'fa';
  }
  return candidate;
}

export function proofingLanguage(text: string, stated?: string, inherited?: string): string {
  const fallback = localeOf(inherited);
  const chosen = localeOf(stated) ?? localeOf(languageHint(text, fallback)) ?? fallback;
  if (!chosen) return 'en-US';
  return chosen.region ? `${chosen.language}-${chosen.region}` : chosen.language;
}
