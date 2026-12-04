import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

interface ConfirmArchiveModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  entityName: string;
  requiredExactText?: string;
  requiredPlaceholder?: string;
  mismatchErrorText?: string;
  confirmLabel?: string;
  dangerPermanent?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmArchiveModal({
  isOpen,
  title,
  description,
  entityName,
  requiredExactText,
  requiredPlaceholder,
  mismatchErrorText,
  confirmLabel,
  dangerPermanent = false,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmArchiveModalProps) {
  const { t } = useTranslation();
  const [typedText, setTypedText] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTypedText('');
      setLocalError(null);
    }
  }, [isOpen, entityName]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  const needsExactMatch = typeof requiredExactText === 'string' && requiredExactText.length > 0;
  const exactMatched = !needsExactMatch || typedText.trim() === requiredExactText.trim();

  const handleConfirmClick = async () => {
    if (!exactMatched) {
      setLocalError(mismatchErrorText || t.superAdmin.nameMismatchError);
      return;
    }
    setLocalError(null);
    try {
      await onConfirm();
    } catch {
      setLocalError(t.errors.unexpected);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                dangerPermanent
                  ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label={t.common.close}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{description}</p>

        <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm font-bold text-slate-900 dark:text-white break-words">
          {entityName}
        </div>

        {needsExactMatch && (
          <div className="space-y-1.5">
            <input
              type="text"
              value={typedText}
              onChange={(e) => {
                setTypedText(e.target.value);
                setLocalError(null);
              }}
              placeholder={requiredPlaceholder || t.superAdmin.typeCenterNamePlaceholder}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
        )}

        {localError && <p className="text-xs text-red-600 dark:text-red-400">{localError}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={busy || (needsExactMatch && !exactMatched)}
            onClick={handleConfirmClick}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-white text-sm font-semibold disabled:opacity-50 ${
              dangerPermanent ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {busy ? t.common.loading : confirmLabel || t.common.yesDelete}
          </button>
        </div>
      </div>
    </div>
  );
}
