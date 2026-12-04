import React, { useState } from 'react';
import { updatePassword, signOut } from 'firebase/auth';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { Eye, EyeOff, LogOut, AlertCircle } from 'lucide-react';
import { auth, db, buildFirestoreErrorInfo, OperationType, formatFirebaseErrorMessage } from '../firebase';
import { hashUserPassword } from '../services/centerService';
import { useTranslation } from '../i18n/LanguageContext';
import { UserAccount } from '../types';
import { HamkorLogo } from './HamkorLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

interface ForcePasswordModalProps {
  userAccount: UserAccount;
  onCompleted: () => void;
}

export function ForcePasswordModal({ userAccount, onCompleted }: ForcePasswordModalProps) {
  const { t } = useTranslation();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (newPassword.length < 8) {
      setErrorMsg(t.forcePassword.errMinLength);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(t.forcePassword.errMismatch);
      return;
    }
    if (!auth.currentUser) {
      setErrorMsg(t.forcePassword.errNoSession);
      return;
    }

    setLoading(true);
    try {
      await updatePassword(auth.currentUser, newPassword);
      let passwordHash: string | undefined;
      try {
        passwordHash = await hashUserPassword(newPassword);
      } catch {
        // Proceed with Firestore update even if hash endpoint is temporarily unreachable
      }

      try {
        await updateDoc(doc(db, 'users', userAccount.uid), {
          mustChangePassword: false,
          ...(passwordHash ? { passwordHash } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        const info = buildFirestoreErrorInfo(err, OperationType.UPDATE, `users/${userAccount.uid}`);
        console.error('ForcePassword Firestore update error:', JSON.stringify(info));
        setErrorMsg(formatFirebaseErrorMessage(err) || t.forcePassword.errGeneric);
        return;
      }
      onCompleted();
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/requires-recent-login') {
        setErrorMsg(t.forcePassword.errRecentLogin);
      } else if (code === 'auth/weak-password') {
        setErrorMsg(t.forcePassword.errWeak);
      } else {
        setErrorMsg(formatFirebaseErrorMessage(err) || t.forcePassword.errGeneric);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F9FC] dark:bg-[#070B14] p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <HamkorLogo variant="auto" className="h-7" alt="HAMKOR" />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t.common.logout}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {t.forcePassword.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {t.forcePassword.greeting}{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {userAccount.fullName}
            </span>
            . {t.forcePassword.desc}
          </p>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="new-password"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t.forcePassword.newPassword}
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showPass ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t.forcePassword.minLengthHint}
                className="w-full min-h-[44px] pl-4 pr-11 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              />
              <button
                type="button"
                onClick={() => setShowPass((p) => !p)}
                aria-label={showPass ? t.auth.hidePassword : t.auth.showPassword}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="confirm-password"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t.forcePassword.confirmPassword}
            </label>
            <input
              id="confirm-password"
              type={showPass ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t.forcePassword.confirmPlaceholder}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {loading ? t.forcePassword.saving : t.forcePassword.submit}
          </button>
        </form>
      </div>
    </div>
  );
}
