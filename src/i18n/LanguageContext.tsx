import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { en } from './en';
import { ru } from './ru';
import { tj } from './tj';
import { AppLanguage, TranslationBundle } from './types';

const STORAGE_KEY = 'hamkor_lang';

const BUNDLES: Record<AppLanguage, TranslationBundle> = {
  tj,
  ru,
  en,
};

interface LanguageContextValue {
  lang: AppLanguage;
  t: TranslationBundle;
  setLanguage: (next: AppLanguage, persistFirestore?: boolean) => Promise<void>;
  syncLanguageFromProfile: (profileLang?: AppLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readStoredLang(): AppLanguage {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'tj' || raw === 'ru' || raw === 'en') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'tj';
}

export function getCurrentTranslation(): TranslationBundle {
  return BUNDLES[readStoredLang()];
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<AppLanguage>(() => readStoredLang());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
    const htmlLang = lang === 'tj' ? 'tg' : lang;
    document.documentElement.setAttribute('lang', htmlLang);
  }, [lang]);

  const setLanguage = useCallback(
    async (next: AppLanguage, persistFirestore = true) => {
      setLang(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      if (persistFirestore && auth.currentUser) {
        try {
          await updateDoc(doc(db, 'users', auth.currentUser.uid), {
            language: next,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // User doc may not exist yet or user isn't active; localStorage still persists
        }
      }
    },
    []
  );

  const syncLanguageFromProfile = useCallback((profileLang?: AppLanguage) => {
    if (profileLang === 'tj' || profileLang === 'ru' || profileLang === 'en') {
      setLang(profileLang);
    }
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      t: BUNDLES[lang],
      setLanguage,
      syncLanguageFromProfile,
    }),
    [lang, setLanguage, syncLanguageFromProfile]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useTranslation(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useTranslation must be used within LanguageProvider');
  }
  return ctx;
}
