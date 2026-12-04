import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

interface TempPasswordModalProps {
  isOpen: boolean;
  fullName?: string;
  email?: string;
  tempPassword?: string;
  activationCode?: string;
  activationExpiresAtLabel?: string;
  onClose: () => void;
}

export function TempPasswordModal({
  isOpen,
  fullName,
  email,
  tempPassword,
  activationCode,
  activationExpiresAtLabel,
  onClose,
}: TempPasswordModalProps) {
  const { t } = useTranslation();
  const [copiedPwd, setCopiedPwd] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedBoth, setCopiedBoth] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const hasPassword = Boolean(tempPassword);
  const hasCode = Boolean(activationCode);

  const modalTitle =
    hasCode && !hasPassword
      ? t.tempPasswordModal.activationOnlyTitle
      : hasCode && hasPassword
      ? t.tempPasswordModal.titleWithActivation
      : t.tempPasswordModal.title;

  const modalSubtitle =
    hasCode && !hasPassword
      ? t.tempPasswordModal.activationOnlySubtitle
      : t.tempPasswordModal.subtitle;

  const modalWarning =
    hasCode && !hasPassword
      ? t.tempPasswordModal.activationOnlyWarning
      : t.tempPasswordModal.warning;

  const copyText = async (text: string, which: 'pwd' | 'code' | 'both') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    if (which === 'pwd') {
      setCopiedPwd(true);
      setTimeout(() => setCopiedPwd(false), 2000);
    } else if (which === 'code') {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } else {
      setCopiedBoth(true);
      setTimeout(() => setCopiedBoth(false), 2000);
    }
  };

  const allCopyLines = [
    email ? `${t.tempPasswordModal.loginLabel}: ${email}` : '',
    tempPassword ? `${t.tempPasswordModal.passwordLabel}: ${tempPassword}` : '',
    activationCode ? `${t.tempPasswordModal.activationCodeLabel}: ${activationCode}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EEF4FF] dark:bg-slate-800 text-[#0943FF] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              {hasCode && !hasPassword ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <KeyRound className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {modalTitle}
              </h3>
              {fullName && (
                <p className="text-xs font-medium text-[#0943FF] dark:text-[#60A5FA]">
                  {fullName}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          {modalSubtitle}
        </p>

        <div className="space-y-3">
          {email && (
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t.tempPasswordModal.loginLabel}
              </div>
              <div className="text-sm font-mono-tabular font-semibold text-slate-900 dark:text-white break-all">
                {email}
              </div>
            </div>
          )}

          {tempPassword && (
            <div className="p-3.5 rounded-xl border border-[#0943FF]/30 dark:border-[#60A5FA]/30 bg-[#EEF4FF]/60 dark:bg-slate-900 space-y-2">
              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                {t.tempPasswordModal.passwordLabel}
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="text-base font-mono-tabular font-bold text-[#0132AB] dark:text-[#60A5FA] break-all select-all">
                  {tempPassword}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(tempPassword, 'pwd')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold shrink-0 transition-colors"
                >
                  {copiedPwd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPwd ? t.common.copied : t.tempPasswordModal.copyPassword}</span>
                </button>
              </div>
            </div>
          )}

          {activationCode && (
            <div className="p-3.5 rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  {t.tempPasswordModal.activationCodeLabel}
                </span>
                {activationExpiresAtLabel && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-400">
                    {activationExpiresAtLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="text-xl font-mono-tabular font-extrabold tracking-wider text-amber-900 dark:text-amber-200 select-all">
                  {activationCode}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(activationCode, 'code')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 transition-colors"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? t.common.copied : t.tempPasswordModal.copyActivationCode}</span>
                </button>
              </div>
              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                {t.tempPasswordModal.activationCodeExpiresHint}
              </p>
            </div>
          )}
        </div>

        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span className="leading-relaxed">{modalWarning}</span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          {(hasPassword || (hasCode && email)) && (
            <button
              type="button"
              onClick={() => copyText(allCopyLines, 'both')}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              {copiedBoth ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>
                {copiedBoth
                  ? t.common.copied
                  : hasCode
                  ? t.tempPasswordModal.copyAll
                  : t.tempPasswordModal.copyBoth}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90"
          >
            {t.tempPasswordModal.done}
          </button>
        </div>
      </div>
    </div>
  );
}
