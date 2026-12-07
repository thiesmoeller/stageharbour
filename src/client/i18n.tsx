import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { scopedStorageKey } from './local/storageScope.js';

export type Language = 'en' | 'de';
export type Translate = (english: string, german: string) => string;

const languageKey = scopedStorageKey('stageharbour.language');
const locales = { en: 'en-GB', de: 'de-DE' } as const;

export function preferredLanguage(preference: string | null, browserLanguages: readonly string[]): Language {
  if (preference === 'en' || preference === 'de') return preference;
  for (const locale of browserLanguages) {
    const language = locale.toLowerCase().split('-')[0];
    if (language === 'en' || language === 'de') return language;
  }
  return 'en';
}

const Locale = createContext<{
  language: Language;
  locale: typeof locales[Language];
  t: Translate;
  setLanguage: (language: Language) => void;
}>({ language: 'en', locale: locales.en, t: english => english, setLanguage: () => {} });

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(languageKey); } catch { /* Storage can be disabled. */ }
    return preferredLanguage(saved, navigator.languages);
  });

  useLayoutEffect(() => { document.documentElement.lang = language; }, [language]);

  const context = useMemo(() => ({
    language, locale: locales[language],
    t: (english: string, german: string) => language === 'de' ? german : english,
    setLanguage(next: Language) {
      setLanguage(next);
      try { localStorage.setItem(languageKey, next); } catch { /* Keep the in-memory preference. */ }
    },
  }), [language]);

  return <Locale value={context}>{children}</Locale>;
}

export function useLocale() {
  return useContext(Locale);
}

export function LanguageSelect() {
  const { language, setLanguage, t } = useLocale();
  return <select className="workspace-language" aria-label={t('Language', 'Sprache')} value={language}
    onChange={event => setLanguage(event.target.value === 'de' ? 'de' : 'en')}>
    <option lang="en" value="en">English</option>
    <option lang="de" value="de">Deutsch</option>
  </select>;
}
