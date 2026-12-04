import React, { useEffect, useState } from 'react';
import {
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  Eye,
  EyeOff,
  Lock,
  Mail,
  ArrowRight,
  AlertCircle,
  ExternalLink,
  GraduationCap,
  BookOpen,
  ShieldCheck,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
} from 'lucide-react';
import {
  auth,
  FIREBASE_PROJECT_ID,
  normalizeAuthIdentifier,
} from '../firebase';
import { useTranslation } from '../i18n/LanguageContext';
import {
  checkPreLoginLockout,
  recordAuthFailureWithLockout,
  recordAuthSuccessWithLockout,
} from '../utils/loginLockoutFallback';
import { ThemeToggle } from './ThemeToggle';
import { LanguageSwitcher } from './LanguageSwitcher';
import { HamkorEmblem, HamkorLogo } from './HamkorLogo';

export type LoginChoiceRole = 'student' | 'teacher' | 'admin';

interface LoginViewProps {
  isDark: boolean;
  onToggleTheme: () => void;
  authNotice?: string | null;
  onClearNotice?: () => void;
  onSelectExpectedRole: (role: LoginChoiceRole) => void;
}

export function LoginView({
  isDark,
  onToggleTheme,
  authNotice,
  onClearNotice,
  onSelectExpectedRole,
}: LoginViewProps) {
  const { t } = useTranslation();
  const [selectedRole, setSelectedRole] = useState<LoginChoiceRole | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showEmailDisabledGuide, setShowEmailDisabledGuide] = useState(false);

  // Forgot password flow
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    if (!showForgotModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !resetLoading) {
        setShowForgotModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showForgotModal, resetLoading]);

  const roleCards: Array<{
    role: LoginChoiceRole;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      role: 'student',
      label: t.auth.roleStudent,
      icon: <GraduationCap className="w-5 h-5" />,
      accent: 'text-[#0943FF] bg-[#EEF4FF] dark:bg-blue-950/50 dark:text-blue-400',
    },
    {
      role: 'teacher',
      label: t.auth.roleTeacher,
      icon: <BookOpen className="w-5 h-5" />,
      accent: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 dark:text-emerald-400',
    },
    {
      role: 'admin',
      label: t.auth.roleAdmin,
      icon: <ShieldCheck className="w-5 h-5" />,
      accent: 'text-violet-700 bg-violet-50 dark:bg-violet-950/50 dark:text-violet-400',
    },
  ];

  const handleChooseRole = (role: LoginChoiceRole) => {
    setSelectedRole(role);
    setErrorMsg(null);
    onClearNotice?.();
    onSelectExpectedRole(role);
    try {
      sessionStorage.setItem('hamkor_expected_role', role);
    } catch {
      // ignore storage errors
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRole) return;
    setErrorMsg(null);
    setShowEmailDisabledGuide(false);
    onClearNotice?.();

    const cleanEmail = normalizeAuthIdentifier(email);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !password) {
      setErrorMsg(t.auth.invalidCredentials);
      return;
    }

    onSelectExpectedRole(selectedRole);
    try {
      sessionStorage.setItem('hamkor_expected_role', selectedRole);
    } catch {
      // ignore storage errors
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
      if (code === 'auth/operation-not-allowed') {
        setShowEmailDisabledGuide(true);
        setErrorMsg(t.auth.emailDisabledError);
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        const res = await recordAuthFailureWithLockout({ email: cleanEmail });
        setErrorMsg(res.locked ? t.auth.lockoutError : t.auth.invalidCredentials);
      } else if (code === 'auth/invalid-email') {
        setErrorMsg(t.auth.invalidEmailFormat);
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg(t.auth.tooManyRequests);
      } else {
        setErrorMsg(t.auth.invalidCredentials);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetMessage(null);
    const clean = normalizeAuthIdentifier(resetEmail || email);
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setResetError(t.auth.invalidEmailFormat);
      return;
    }
    setResetLoading(true);
    try {
      await sendPasswordResetEmail(auth, clean);
      setResetMessage(t.auth.resetEmailSent);
    } catch {
      setResetError(t.auth.resetEmailError);
    } finally {
      setResetLoading(false);
    }
  };

  const consoleAuthUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;
  const activeRoleCard = roleCards.find((r) => r.role === selectedRole) || null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F9FC] dark:bg-[#070B14] text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center min-w-0">
            <HamkorLogo variant="auto" className="h-7 sm:h-8" alt="HAMKOR Group" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher persistFirestore={false} />
            <ThemeToggle isDark={isDark} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm">
          {/* Left Institutional Showcase Panel */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#01288E] via-[#0132AB] to-[#0943FF] text-white p-7 sm:p-10 flex flex-col justify-between gap-8">
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-4">
                <HamkorLogo variant="white" className="h-8 sm:h-9" alt="HAMKOR" />
                <HamkorEmblem
                  className="w-16 sm:w-20 aspect-[1271/1238] rounded-xl ring-1 ring-white/25 shadow-md"
                  alt="HAMKOR emblem"
                />
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold tracking-wide text-blue-100/90">
                  {t.brand.name}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold leading-snug text-balance">
                  {t.brand.tagline}
                </h1>
                <p className="text-sm text-blue-50/90 leading-relaxed">
                  {t.brand.subtitle}
                </p>
              </div>
            </div>
          </div>

          {/* Right Auth Form Panel */}
          <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
            <div className="max-w-md w-full mx-auto space-y-6">
              {!selectedRole ? (
                /* Step 1: Role Selection */
                <div className="space-y-5">
                  <div className="space-y-1.5">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {t.auth.whoAreYou}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {t.auth.selectRoleHint}
                    </p>
                  </div>

                  {authNotice && (
                    <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs leading-relaxed flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{authNotice}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3">
                    {roleCards.map((card) => (
                      <button
                        key={card.role}
                        type="button"
                        onClick={() => handleChooseRole(card.role)}
                        className="group w-full min-h-[64px] p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 hover:border-[#0943FF] dark:hover:border-blue-500 hover:bg-white dark:hover:bg-slate-900 flex items-center justify-between gap-4 text-left transition-all"
                      >
                        <div className="flex items-center gap-3.5">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${card.accent}`}>
                            {card.icon}
                          </div>
                          <span className="text-base font-semibold text-slate-900 dark:text-white">
                            {card.label}
                          </span>
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0943FF] dark:group-hover:text-blue-400 transition-colors" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                /* Step 2: Login Credentials */
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    {activeRoleCard && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        <span className={`p-1 rounded-md ${activeRoleCard.accent}`}>
                          {activeRoleCard.icon}
                        </span>
                        <span>{activeRoleCard.label}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRole(null);
                        setErrorMsg(null);
                        setShowForgotModal(false);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0943FF] dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {t.auth.changeRole}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {t.auth.loginTitle}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {t.auth.loginSubtitle}
                    </p>
                  </div>

                  {authNotice && (
                    <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs leading-relaxed flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{authNotice}</span>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs leading-relaxed space-y-2">
                      <div className="flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                        <span>{errorMsg}</span>
                      </div>
                      {showEmailDisabledGuide && (
                        <div className="pl-6 space-y-1.5 text-slate-700 dark:text-slate-300">
                          <a
                            href={consoleAuthUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                          >
                            Firebase Console
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {!showForgotModal ? (
                    <>
                      <form onSubmit={handleEmailLogin} className="space-y-4">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="login-email"
                            className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                          >
                            {t.auth.emailOrLoginLabel}
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-email"
                              type="text"
                              autoComplete="username"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder={t.auth.emailPlaceholder}
                              className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0943FF] focus:border-transparent transition-shadow"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="login-password"
                              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                            >
                              {t.auth.passwordLabel}
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setResetEmail(email);
                                setResetError(null);
                                setResetMessage(null);
                                setShowForgotModal(true);
                              }}
                              className="text-xs font-medium text-[#0943FF] dark:text-blue-400 hover:underline"
                            >
                              {t.auth.forgotPassword}
                            </button>
                          </div>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="current-password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0943FF] focus:border-transparent transition-shadow"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((prev) => !prev)}
                              aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={loading}
                          className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                        >
                          <span>{loading ? t.auth.signingIn : t.auth.signIn}</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </form>
                    </>
                  ) : (
                    /* Inline Password Reset Form */
                    <form onSubmit={handleSendPasswordReset} className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                        <KeyRound className="w-4 h-4 text-[#0943FF]" />
                        <span>{t.auth.resetPasswordTitle}</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {t.auth.resetPasswordDesc}
                      </p>

                      {resetError && (
                        <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{resetError}</span>
                        </div>
                      )}
                      {resetMessage && (
                        <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{resetMessage}</span>
                        </div>
                      )}

                      <input
                        type="text"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder={t.auth.emailPlaceholder}
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                      />

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setShowForgotModal(false)}
                          className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          {t.common.back}
                        </button>
                        <button
                          type="submit"
                          disabled={resetLoading}
                          className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-60 text-white text-xs font-semibold"
                        >
                          {resetLoading ? t.common.loading : t.auth.sendResetEmail}
                        </button>
                      </div>
                    </form>
                  )}

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                    {t.auth.firstLoginHint}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
