import type { ReactNode } from 'react';
import { ArrowLeft, Clock } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

interface UnderDevelopmentViewProps {
  sectionTitle: string;
  onBack: () => void;
  icon?: ReactNode;
}

export function UnderDevelopmentView({
  sectionTitle,
  onBack,
  icon,
}: UnderDevelopmentViewProps) {
  const { t } = useTranslation();

  return (
    <div className="py-8 sm:py-12 px-2">
      <div className="max-w-xl mx-auto rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm p-8 sm:p-10 text-center space-y-6">
        <div className="flex flex-col items-center gap-3">
          <div className="w-16 h-16 rounded-2xl bg-[#EEF4FF] dark:bg-[#0943FF]/15 border border-[#0943FF]/15 dark:border-[#60A5FA]/20 flex items-center justify-center text-[#0943FF] dark:text-[#60A5FA]">
            {icon ?? <Clock className="w-8 h-8" />}
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#EEF4FF] dark:bg-slate-800/90 border border-[#0943FF]/15 dark:border-slate-700 text-xs font-semibold text-[#0132AB] dark:text-[#60A5FA]">
            <Clock className="w-3.5 h-3.5" />
            <span>{t.underDevelopment.badge}</span>
          </span>
        </div>

        <div className="space-y-3">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {sectionTitle}
          </h2>
          <div className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed space-y-1">
            <p>{t.underDevelopment.line1}</p>
            <p>{t.underDevelopment.line2}</p>
            <p className="font-medium text-slate-800 dark:text-slate-100">
              {t.underDevelopment.line3}
            </p>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold transition-colors shadow-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t.underDevelopment.backBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
