import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { AlertCircle, ArrowRightIcon, Lock, MailIcon, RefreshCw, UserIcon } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Waitlist04,
} from '@/components/ui/shadcn-studio-waitlist-04.tsx';
import type { UserProfile } from '../game/types.ts';
import {
  clearStoredGuestSession,
  createLocalGuestProfile,
} from '../services/apiFallback.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import {
  getSupabaseAuthErrorMessage,
  isSupabaseConfigured,
  loginAnonymouslySupabase,
  loginWithEmail,
  loginWithGoogle,
  logoutSupabase,
  refreshSupabaseSession,
  registerWithEmail,
  resetPassword,
  supabase,
  syncSupabaseUserProfile,
} from '../services/supabase.ts';
import {
  extractSupabaseErrorInfo,
  parseOAuthCallbackError,
} from '../services/supabaseHelpers.ts';

interface AuthScreenProps {
  language?: Language;
  onLanguageChange?: (lang: Language) => void;
  onAuthenticated: (token: string, profile: UserProfile, isSupabaseAccount: boolean) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  language = 'en',
  onLanguageChange,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [guestName, setGuestName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pendingSync, setPendingSync] = useState<{
    user: User;
    accessToken: string;
    preferredName?: string;
    detail: string;
  } | null>(null);
  const pendingPreferredNameRef = useRef<string | undefined>(undefined);

  const isId = language === 'id';

  const formatProfileSyncDetail = useCallback(
    (syncErr: unknown): string => {
      const { code, message } = extractSupabaseErrorInfo(syncErr);
      const lower = `${code} ${message}`.toLowerCase();
      if (lower.includes('42501') || lower.includes('row-level security') || lower.includes('permission')) {
        return isId
          ? 'Aturan RLS Supabase menolak akses baca/tulis profil. Pastikan migration SQL sudah dijalankan.'
          : 'Supabase RLS policy denied profile read/write access. Ensure the SQL migration has been applied.';
      }
      if (lower.includes('relation') && lower.includes('does not exist')) {
        return isId
          ? 'Tabel database Supabase belum dibuat. Jalankan file SQL migration di Supabase SQL Editor.'
          : 'Supabase database tables are not created yet. Run the SQL migration in Supabase SQL Editor.';
      }
      if (lower.includes('failed to fetch') || lower.includes('network')) {
        return isId
          ? 'Koneksi ke server Supabase sedang terputus atau tidak dapat dijangkau.'
          : 'Supabase server is unreachable right now. Check your connection.';
      }
      return message || t(language, 'profileSyncFailed');
    },
    [isId, language],
  );

  const completeSupabaseSignIn = useCallback(
    async (user: User, accessToken: string, preferredName?: string) => {
      const effectivePreferred = preferredName ?? pendingPreferredNameRef.current;
      try {
        const profile = await syncSupabaseUserProfile(user, effectivePreferred);
        pendingPreferredNameRef.current = undefined;
        setPendingSync(null);
        setError(null);
        onAuthenticated(accessToken, profile, true);
      } catch (syncErr: unknown) {
        setPendingSync({
          user,
          accessToken,
          preferredName: effectivePreferred,
          detail: formatProfileSyncDetail(syncErr),
        });
      }
    },
    [formatProfileSyncDetail, onAuthenticated],
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const oauthErr = parseOAuthCallbackError(window.location.search, window.location.hash);
      if (oauthErr) {
        if (oauthErr.isGoogle403) {
          setError(
            isId
              ? `Google Login 403 (${oauthErr.code}): ${oauthErr.description || 'Akses ditolak.'} Pastikan Callback Google tepat ke https://quvhqhgbxcdrjebniesm.supabase.co/auth/v1/callback, Test Users / status Publish di Google Cloud Console aktif, Client ID/Secret cocok, dan URL preview terdaftar di Supabase Auth Redirect URLs.`
              : `Google Login 403 (${oauthErr.code}): ${oauthErr.description || 'Access denied.'} Verify Google Cloud Callback URI https://quvhqhgbxcdrjebniesm.supabase.co/auth/v1/callback, OAuth Consent Screen Test Users / In Production status, Client ID/Secret match, and this Preview URL is allowed in Supabase Redirect URLs.`,
          );
        } else {
          setError(
            getSupabaseAuthErrorMessage(
              { code: oauthErr.code, message: oauthErr.description },
              language,
            ),
          );
        }
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('error');
          url.searchParams.delete('error_code');
          url.searchParams.delete('error_description');
          window.history.replaceState({}, '', `${url.pathname}${url.search}`);
        } catch {
          // Ignore URL cleanup errors
        }
      }
    }

    if (!supabase) return undefined;
    let active = true;

    void refreshSupabaseSession().then(async (session) => {
      if (!active || !session?.user) return;
      setLoading(true);
      try {
        await completeSupabaseSignIn(session.user, session.access_token);
      } finally {
        if (active) setLoading(false);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
        setLoading(true);
        try {
          await completeSupabaseSignIn(session.user, session.access_token);
        } finally {
          if (active) setLoading(false);
        }
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [completeSupabaseSignIn, isId, language]);

  const handleRetryProfileSync = async () => {
    audioEngine.unlock();
    audioEngine.playClick();
    setError(null);
    setLoading(true);
    try {
      const freshSession = await refreshSupabaseSession();
      const targetUser = freshSession?.user || pendingSync?.user;
      const targetToken = freshSession?.access_token || pendingSync?.accessToken;
      if (!targetUser || !targetToken) {
        setPendingSync(null);
        setError(
          isId
            ? 'Sesi autentikasi berakhir. Silakan masuk ulang terlebih dahulu.'
            : 'Authentication session expired. Please sign in again.',
        );
        return;
      }
      await completeSupabaseSignIn(targetUser, targetToken, pendingSync?.preferredName);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelPendingSync = async () => {
    audioEngine.playClick();
    setLoading(true);
    try {
      await logoutSupabase();
    } catch {
      // Ignore sign out cleanup error
    } finally {
      setPendingSync(null);
      setError(null);
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    audioEngine.unlock();
    audioEngine.playClick();
    setError(null);
    setInfo(null);

    if (!isSupabaseConfigured()) {
      setError(t(language, 'supabaseNotConfigured'));
      return;
    }

    setLoading(true);
    try {
      // Persist any ?room=CODE across the OAuth redirect hop
      const urlParams = new URLSearchParams(window.location.search);
      const pendingRoom = urlParams.get('room');
      if (pendingRoom) {
        try {
          window.sessionStorage.setItem('zenn_pending_room', pendingRoom);
        } catch {
          // Ignore storage restrictions
        }
      }
      await loginWithGoogle();
    } catch (err: unknown) {
      setError(getSupabaseAuthErrorMessage(err, language));
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    audioEngine.unlock();
    audioEngine.playClick();
    setError(null);
    setInfo(null);

    if (!isSupabaseConfigured()) {
      setError(t(language, 'supabaseNotConfigured'));
      return;
    }

    if (!email.trim()) {
      setError(isId ? 'Masukkan alamat email Anda.' : 'Please enter your email address.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'forgot') {
        await resetPassword(email.trim());
        setInfo(
          isId
            ? 'Tautan atur ulang kata sandi sudah dikirim ke email Anda.'
            : 'Password reset link has been sent to your email.',
        );
        setMode('login');
      } else if (mode === 'register') {
        if (password.length < 6) {
          setError(isId ? 'Kata sandi minimal 6 karakter.' : 'Password must be at least 6 characters.');
          return;
        }
        const preferred = username.trim() || undefined;
        pendingPreferredNameRef.current = preferred;
        const result = await registerWithEmail(email.trim(), password, preferred);
        if (result.needsEmailConfirmation) {
          pendingPreferredNameRef.current = undefined;
          setInfo(t(language, 'emailConfirmSent'));
          setMode('login');
        } else if (result.user && result.session?.access_token) {
          await completeSupabaseSignIn(result.user, result.session.access_token, preferred);
        }
      } else {
        pendingPreferredNameRef.current = undefined;
        await loginWithEmail(email.trim(), password);
        const session = await refreshSupabaseSession();
        if (session?.user && session.access_token) {
          await completeSupabaseSignIn(session.user, session.access_token);
        }
      }
    } catch (err: unknown) {
      pendingPreferredNameRef.current = undefined;
      setError(getSupabaseAuthErrorMessage(err, language));
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    if (loading) return;
    audioEngine.unlock();
    audioEngine.playClick();
    setError(null);
    setInfo(null);
    setLoading(true);

    const preferred = guestName.trim() || undefined;
    pendingPreferredNameRef.current = preferred;
    clearStoredGuestSession();

    try {
      // 1. Primary path: Supabase Anonymous Auth so each device gets a unique UID & works cross-device
      if (isSupabaseConfigured()) {
        try {
          const anonUser = await loginAnonymouslySupabase();
          const session = await refreshSupabaseSession();
          if (anonUser && session?.access_token) {
            await completeSupabaseSignIn(anonUser, session.access_token, preferred);
            return;
          }
          pendingPreferredNameRef.current = undefined;
          setError(
            isId
              ? 'Sesi Guest Supabase tidak berhasil dibuat. Silakan coba lagi.'
              : 'Could not initialize Supabase Guest session. Please try again.',
          );
          return;
        } catch (supaErr: unknown) {
          pendingPreferredNameRef.current = undefined;
          setError(getSupabaseAuthErrorMessage(supaErr, language));
          return;
        }
      }

      // 2. Fallback only when Supabase env vars are not yet configured in preview
      pendingPreferredNameRef.current = undefined;
      const localGuest = createLocalGuestProfile(preferred);
      onAuthenticated('', localGuest, false);
    } finally {
      setLoading(false);
    }
  };

  const headerTitle =
    mode === 'register'
      ? isId
        ? 'Buat Akun ZENN BILLIARD'
        : 'Create ZENN BILLIARD Account'
      : mode === 'forgot'
        ? isId
          ? 'Atur Ulang Kata Sandi'
          : 'Reset Account Password'
        : isId
          ? 'Masuk ke ZENN BILLIARD'
          : 'Sign In to ZENN BILLIARD';

  const headerDesc =
    mode === 'register'
      ? isId
        ? 'Daftar gratis untuk bermain 8 Ball, 9 Ball, dan mabar online bersama teman.'
        : 'Register free to play 8 Ball, 9 Ball, and online friend matches.'
      : mode === 'forgot'
        ? isId
          ? 'Masukkan email terdaftar untuk menerima tautan pemulihan akun.'
          : 'Enter your registered email to receive a password recovery link.'
        : isId
          ? 'Mainkan 8 Ball dan 9 Ball bersama teman atau berlatih melawan komputer.'
          : 'Play 8 Ball and 9 Ball online with friends or practice against smart AI.';

  return (
    <Waitlist04
      brandName='ZENN BILLIARD'
      title={headerTitle}
      description={headerDesc}
      language={language}
      onLanguageChange={onLanguageChange}
    >
      <div className='w-full rounded-2xl neu-inset p-3 sm:p-3.5 text-left space-y-2.5'>
        {/* Mode Switcher */}
        <div className='flex items-center justify-between gap-2 border-b border-white/10 pb-2'>
          <span className='text-xs sm:text-sm font-bold text-zinc-100'>
            {mode === 'login'
              ? isId
                ? 'Masuk Akun'
                : 'Member Sign In'
              : mode === 'register'
                ? isId
                  ? 'Daftar Baru'
                  : 'Create Account'
                : isId
                  ? 'Pemulihan'
                  : 'Recovery'}
          </span>
          <div className='inline-flex items-center rounded-lg bg-[#161922] border border-white/10 p-0.5 gap-1'>
            <button
              type='button'
              data-testid='auth-tab-login'
              onClick={() => {
                setMode('login');
                setError(null);
                setInfo(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer border ${
                mode === 'login'
                  ? 'bg-[#222531] border-amber-400/70 text-amber-300 shadow-xs'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {isId ? 'Masuk' : 'Sign In'}
            </button>
            <button
              type='button'
              data-testid='auth-tab-register'
              onClick={() => {
                setMode('register');
                setError(null);
                setInfo(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-red-700 text-white shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {isId ? 'Daftar' : 'Sign Up'}
            </button>
          </div>
        </div>

        {pendingSync && (
          <div
            role='alert'
            data-testid='profile-sync-alert'
            className='rounded-xl border border-amber-400/45 bg-amber-950/45 px-3 py-2.5 text-[11px] sm:text-xs text-amber-100 space-y-2'
          >
            <div className='font-bold text-amber-300'>
              {t(language, 'authSucceededSyncHeader')}
            </div>
            <div className='text-amber-100/90 leading-relaxed'>
              {pendingSync.user.email
                ? `${pendingSync.user.email} · `
                : `UID: ${pendingSync.user.id.slice(0, 10)}… · `}
              {pendingSync.detail}
            </div>
            <div className='flex items-center gap-2 pt-0.5'>
              <button
                type='button'
                disabled={loading}
                data-testid='retry-profile-sync-btn'
                onClick={() => void handleRetryProfileSync()}
                className='px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black font-bold text-[11px] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer'
              >
                <RefreshCw className='size-3' />
                <span>{t(language, 'retryProfileSync')}</span>
              </button>
              <button
                type='button'
                disabled={loading}
                data-testid='switch-account-btn'
                onClick={() => void handleCancelPendingSync()}
                className='px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-zinc-200 font-semibold text-[11px] cursor-pointer'
              >
                {t(language, 'switchAccount')}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role='alert'
            className='flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-950/50 px-2.5 py-2 text-[11px] sm:text-xs text-red-200'
          >
            <AlertCircle className='size-3.5 shrink-0 mt-0.5 text-red-400' />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className='rounded-lg border border-amber-400/35 bg-amber-950/40 px-2.5 py-2 text-[11px] sm:text-xs font-medium text-amber-200'>
            {info}
          </div>
        )}

        {/* Continue with Google */}
        <Button
          type='button'
          variant='outline'
          disabled={loading}
          onClick={handleGoogle}
          data-testid='google-login-btn'
          className='w-full h-9 bg-[#171a22] hover:bg-[#1f232e] border-white/14 text-zinc-100 font-bold text-xs sm:text-sm justify-center gap-2 shadow-xs'
        >
          <svg className='size-4 shrink-0' viewBox='0 0 24 24' aria-hidden='true'>
            <path
              fill='#4285F4'
              d='M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z'
            />
            <path
              fill='#34A853'
              d='M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z'
            />
            <path
              fill='#FBBC05'
              d='M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z'
            />
            <path
              fill='#EA4335'
              d='M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z'
            />
          </svg>
          <span>{isId ? 'Lanjutkan dengan Google' : 'Continue with Google'}</span>
        </Button>

        <div className='flex items-center gap-2.5 text-[11px] font-medium text-zinc-500'>
          <div className='flex-1 h-px bg-white/10' />
          <span>{isId ? 'atau gunakan email' : 'or continue with email'}</span>
          <div className='flex-1 h-px bg-white/10' />
        </div>

        {/* Email Sign In / Sign Up Form */}
        <form onSubmit={handleEmailSubmit} className='space-y-2'>
          {mode === 'register' && (
            <div className='space-y-0.5'>
              <label htmlFor='auth-username' className='block text-[11px] font-semibold text-zinc-300'>
                Username
              </label>
              <InputGroup className='h-8.5'>
                <InputGroupAddon>
                  <UserIcon className='size-3.5 text-zinc-400' />
                </InputGroupAddon>
                <InputGroupInput
                  id='auth-username'
                  type='text'
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder='Username'
                  maxLength={24}
                  className='text-xs sm:text-sm'
                />
              </InputGroup>
            </div>
          )}

          <div className='space-y-0.5'>
            <label htmlFor='auth-email' className='block text-[11px] font-semibold text-zinc-300'>
              Email
            </label>
            <InputGroup className='h-8.5'>
              <InputGroupAddon>
                <MailIcon className='size-3.5 text-zinc-400' />
              </InputGroupAddon>
              <InputGroupInput
                id='auth-email'
                type='email'
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder='yourmail@gmail.com'
                className='text-xs sm:text-sm'
              />
            </InputGroup>
          </div>

          {mode !== 'forgot' && (
            <div className='space-y-0.5'>
              <div className='flex items-center justify-between'>
                <label htmlFor='auth-password' className='block text-[11px] font-semibold text-zinc-300'>
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type='button'
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setInfo(null);
                    }}
                    className='text-[11px] font-semibold text-amber-400 hover:text-amber-300 hover:underline cursor-pointer'
                  >
                    {isId ? 'Lupa Password?' : 'Forgot Password?'}
                  </button>
                )}
              </div>
              <InputGroup className='h-8.5'>
                <InputGroupAddon>
                  <Lock className='size-3.5 text-zinc-400' />
                </InputGroupAddon>
                <InputGroupInput
                  id='auth-password'
                  type='password'
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder='Password'
                  className='text-xs sm:text-sm'
                />
              </InputGroup>
            </div>
          )}

          {mode === 'forgot' && (
            <div className='flex justify-end'>
              <button
                type='button'
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className='text-xs font-semibold text-amber-400 hover:underline cursor-pointer'
              >
                {isId ? 'Kembali ke Masuk' : 'Back to Sign In'}
              </button>
            </div>
          )}

          <Button
            type='submit'
            disabled={loading}
            className='w-full h-9 gap-2 text-xs sm:text-sm font-extrabold neu-btn-blue shadow-sm'
          >
            <span>
              {mode === 'login'
                ? isId
                  ? 'Masuk'
                  : 'Sign In'
                : mode === 'register'
                  ? isId
                    ? 'Buat Akun'
                    : 'Create Account'
                  : isId
                    ? 'Kirim Tautan Reset'
                    : 'Send Reset Link'}
            </span>
            <ArrowRightIcon className='size-3.5' />
          </Button>
        </form>

        {/* Instant Guest Access with Liquid Metal Animated Border Button */}
        <div className='pt-2 border-t border-white/10 space-y-2'>
          <div className='flex items-center justify-between'>
            <span className='text-[11px] font-bold text-zinc-400'>
              {isId ? 'Akses Cepat Tamu' : 'Quick Guest Access'}
            </span>
            <span className='text-[10px] font-bold text-amber-400 tracking-wide'>
              {isId ? 'Langsung Main' : 'Instant Play'}
            </span>
          </div>
          <div className='flex flex-col min-[340px]:flex-row items-stretch min-[340px]:items-center gap-2'>
            <InputGroup className='flex-1 h-10 min-w-0'>
              <InputGroupInput
                type='text'
                aria-label='Guest nickname'
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder='Guest nickname'
                maxLength={20}
                className='text-xs'
              />
            </InputGroup>
            <div className='shrink-0 flex justify-center min-[340px]:justify-end'>
              <LiquidMetalButton
                label={isId ? 'Masuk Tamu' : 'Guest Login'}
                width={138}
                height={40}
                disabled={loading}
                onClick={() => void handleGuest()}
                testId='guest-login-btn'
                dataStart
                icon={<ArrowRightIcon className='size-3.5' />}
              />
            </div>
          </div>
        </div>
      </div>
    </Waitlist04>
  );
};
