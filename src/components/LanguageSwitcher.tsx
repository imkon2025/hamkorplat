import { AppLanguage } from '../i18n/types';
import { useTranslation } from '../i18n/LanguageContext';

const OPTIONS: { code: AppLanguage; label: string }[] = [
  { code: 'tj', label: 'TJ' },
  { code: 'ru', label: 'RU' },
  { code: 'en', label: 'EN' },
];

export function LanguageSwitcher({ persistFirestore = true }: { persistFirestore?: boolean }) {
  const { lang, setLanguage } = useTranslation();

  return (
    <div
      role="group"
      aria-label="Language switcher"
      className="inline-flex items-center p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shrink-0"
    >
      {OPTIONS.map((opt) => {
        const active = lang === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => void setLanguage(opt.code, persistFirestore)}
            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              active
                ? 'bg-[#0943FF] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
