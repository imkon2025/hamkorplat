import React, { useEffect, useState } from 'react';
import {
  User,
  MultiFactorError,
  MultiFactorResolver,
  TotpMultiFactorGenerator,
  TotpSecret,
  getMultiFactorResolver,
  multiFactor,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  Mail,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { auth, db, googleProvider } from '../firebase';
import { useTranslation } from '../i18n/LanguageContext';
import {
  checkFallbackLockout,
  checkPreLoginLockout,
  recordAuthFailureWithLockout,
  recordAuthSuccessWithLockout,
} from '../utils/loginLockoutFallback';
import { HamkorLogo } from './HamkorLogo';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ThemeToggle } from './ThemeToggle';

interface SuperAdminAuthViewProps {
  isDark: boolean;
  onToggleTheme: () => void;
  authNotice?: string | null;
  onClearNotice?: () => void;
}

export function SuperAdminAuthView({
  isDark,
  onToggleTheme,
  authNotice,
  onClearNotice,
}: SuperAdminAuthViewProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  // TOTP MFA challenge during sign-in
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [verifyingMfa, setVerifyingMfa] = useState(false);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResetSent(false);
    onClearNotice?.();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setErrorMsg(t.auth.invalidCredentials);
      return;
    }

    setLoading(true);
    try {
      const lockout = await checkPreLoginLockout(cleanEmail);
      if (lockout.locked) {
        setErrorMsg(t.auth.lockoutError);
        setLoading(false);
        return;
      }

      await signInWithEmailAndPassword(auth, cleanEmail, password);
      await recordAuthSuccessWithLockout(cleanEmail);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';

      if (code === 'auth/multi-factor-auth-required') {
        try {
          const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
          setMfaResolver(resolver);
          setTotpCode('');
        } catch {
          setErrorMsg(t.auth.mfaInvalidCode);
        }
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        const res = await recordAuthFailureWithLockout({ email: cleanEmail });
        setErrorMsg(res.locked ? t.auth.lockoutError : t.auth.invalidCredentials);
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg(t.auth.tooManyRequests);
      } else {
        setErrorMsg(t.auth.invalidCredentials);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    onClearNotice?.();
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/multi-factor-auth-required') {
        try {
          const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
          setMfaResolver(resolver);
          setTotpCode('');
        } catch {
          setErrorMsg(t.auth.mfaInvalidCode);
        }
      } else if (code !== 'auth/popup-closed-by-user') {
        setErrorMsg(t.auth.invalidCredentials);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaResolver) return;
    setErrorMsg(null);
    const cleanCode = totpCode.replace(/\s+/g, '');
    if (cleanCode.length !== 6) {
      setErrorMsg(t.auth.mfaInvalidCode);
      return;
    }

    const totpHint =
      mfaResolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID) ||
      mfaResolver.hints[0];
    if (!totpHint) {
      setErrorMsg(t.auth.mfaInvalidCode);
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const mfaSecondaryKey = `mfa_hint:${totpHint.uid}`;

    setVerifyingMfa(true);
    try {
      const hintLockout = await checkFallbackLockout(mfaSecondaryKey);
      if (hintLockout.locked) {
        setErrorMsg(t.auth.lockoutError);
        setMfaResolver(null);
        setTotpCode('');
        return;
      }
      if (cleanEmail) {
        const emailLockout = await checkPreLoginLockout(cleanEmail);
        if (emailLockout.locked) {
          setErrorMsg(t.auth.lockoutError);
          setMfaResolver(null);
          setTotpCode('');
          return;
        }
      }

      const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, cleanCode);
      const cred = await mfaResolver.resolveSignIn(assertion);
      const resolvedEmail = (cred.user.email || cleanEmail).trim().toLowerCase();
      await recordAuthSuccessWithLockout(resolvedEmail, mfaSecondaryKey);
      setMfaResolver(null);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/too-many-requests') {
        setErrorMsg(t.auth.tooManyRequests);
      } else {
        const res = await recordAuthFailureWithLockout({
          email: cleanEmail || undefined,
          secondaryKey: mfaSecondaryKey,
        });
        if (res.locked) {
          setMfaResolver(null);
          setTotpCode('');
          setErrorMsg(t.auth.lockoutError);
        } else {
          setErrorMsg(t.auth.mfaInvalidCode);
        }
      }
    } finally {
      setVerifyingMfa(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrorMsg(null);
    setResetSent(false);
    const clean = email.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setErrorMsg(t.auth.invalidEmailFormat);
      return;
    }
    try {
      await sendPasswordResetEmail(auth, clean);
      setResetSent(true);
    } catch {
      setErrorMsg(t.auth.resetEmailError);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F9FC] dark:bg-[#070B14] text-slate-900 dark:text-slate-100">
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <HamkorLogo variant="auto" className="h-7 sm:h-8" alt="HAMKOR" />
          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher persistFirestore={false} />
            <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#EEF4FF] dark:bg-blue-950/60 text-[#0943FF] dark:text-blue-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {mfaResolver ? t.auth.mfaVerifyTitle : t.auth.superAdminTitle}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {mfaResolver ? t.auth.mfaVerifyDesc : t.auth.superAdminSubtitle}
              </p>
            </div>
          </div>

          {authNotice && (
            <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {resetSent && (
            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t.auth.resetEmailSent}</span>
            </div>
          )}

          {mfaResolver ? (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  {t.auth.mfaCodeLabel}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-center text-lg tracking-[0.35em] font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMfaResolver(null);
                    setErrorMsg(null);
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  {t.common.back}
                </button>
                <button
                  type="submit"
                  disabled={verifyingMfa || totpCode.length !== 6}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold"
                >
                  {verifyingMfa ? t.common.loading : t.auth.mfaVerifyBtn}
                </button>
              </div>
            </form>
          ) : (
            <>
              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    {t.auth.emailOrLoginLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@hamkor.tj"
                      className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      {t.auth.passwordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className="text-xs font-medium text-[#0943FF] dark:text-blue-400 hover:underline"
                    >
                      {t.auth.forgotPassword}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-60 text-white text-sm font-semibold"
                >
                  {loading ? t.auth.signingIn : t.auth.signIn}
                </button>
              </form>

              <div className="relative flex items-center gap-3 py-1">
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                <span className="text-xs text-slate-400">{t.common.or}</span>
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={googleLoading}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium flex items-center justify-center gap-2.5 transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>{googleLoading ? t.auth.signingIn : 'Google'}</span>
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

interface SuperAdminTotpEnrollViewProps {
  firebaseUser: User;
  onEnrolled: () => void;
}

export function SuperAdminTotpEnrollView({
  firebaseUser,
  onEnrolled,
}: SuperAdminTotpEnrollViewProps) {
  const { t } = useTranslation();
  const [totpSecret, setTotpSecret] = useState<TotpSecret | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [code, setCode] = useState('');
  const [loadingSecret, setLoadingSecret] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mfaDisabledInConsole, setMfaDisabledInConsole] = useState(false);

  const loadTotpSecret = async () => {
    setLoadingSecret(true);
    setErrorMsg(null);
    setMfaDisabledInConsole(false);
    try {
      const session = await multiFactor(firebaseUser).getSession();
      const secret = await TotpMultiFactorGenerator.generateSecret(session);
      setTotpSecret(secret);
      const otpAuthUrl = secret.generateQrCodeUrl(
        firebaseUser.email || 'super_admin@hamkor.tj',
        'Hamkor'
      );
      const dataUrl = await QRCode.toDataURL(otpAuthUrl, { width: 200, margin: 1 });
      setQrDataUrl(dataUrl);
    } catch (err: unknown) {
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (
        errCode === 'auth/operation-not-allowed' ||
        errCode === 'auth/unsupported-first-factor' ||
        errCode === 'auth/unverified-email' ||
        errCode === 'auth/requires-recent-login'
      ) {
        if (errCode === 'auth/requires-recent-login') {
          setErrorMsg(t.forcePassword.errRecentLogin);
        } else {
          setMfaDisabledInConsole(true);
          setErrorMsg(t.auth.mfaNotEnabledGuide);
        }
      } else {
        setMfaDisabledInConsole(true);
        setErrorMsg(t.auth.mfaNotEnabledGuide);
      }
    } finally {
      setLoadingSecret(false);
    }
  };

  useEffect(() => {
    loadTotpSecret();
  }, [firebaseUser.uid]);

  const handleConfirmEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpSecret) return;
    setErrorMsg(null);
    const clean = code.replace(/\s+/g, '');
    if (clean.length !== 6) {
      setErrorMsg(t.auth.mfaInvalidCode);
      return;
    }

    setEnrolling(true);
    try {
      const assertion = TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, clean);
      await multiFactor(firebaseUser).enroll(assertion, 'Hamkor Authenticator');
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        mfaEnabled: true,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      onEnrolled();
    } catch {
      setErrorMsg(t.auth.mfaInvalidCode);
    } finally {
      setEnrolling(false);
    }
  };

  const handleCopySecret = async () => {
    if (!totpSecret) return;
    try {
      await navigator.clipboard.writeText(totpSecret.secretKey);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F9FC] dark:bg-[#070B14] p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <HamkorLogo variant="auto" className="h-7" alt="HAMKOR" />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t.common.logout}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {t.auth.mfaEnrollTitle}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {t.auth.mfaEnrollDesc}
          </p>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs leading-relaxed space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            {mfaDisabledInConsole && (
              <button
                type="button"
                onClick={loadTotpSecret}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0943FF] dark:text-blue-400 hover:underline pl-6"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t.common.retry}
              </button>
            )}
          </div>
        )}

        {loadingSecret ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.common.loading}
          </div>
        ) : totpSecret ? (
          <form onSubmit={handleConfirmEnroll} className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3 text-center">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {t.auth.mfaEnrollStep1}
              </p>
              {qrDataUrl && (
                <div className="inline-block p-2.5 bg-white rounded-xl border border-slate-200">
                  <img src={qrDataUrl} alt="TOTP QR" className="w-44 h-44" />
                </div>
              )}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-left">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t.auth.mfaManualKey}
                </div>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <code className="text-xs font-mono-tabular text-slate-800 dark:text-slate-200 break-all">
                    {totpSecret.secretKey}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopySecret}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium shrink-0"
                  >
                    {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSecret ? t.common.copied : t.common.copy}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                {t.auth.mfaEnrollStep2}
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-center text-lg tracking-[0.35em] font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              />
            </div>

            <button
              type="submit"
              disabled={enrolling || code.length !== 6}
              className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold"
            >
              {enrolling ? t.common.loading : t.auth.mfaConfirmEnrollBtn}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
