import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { Loader2, LogOut } from 'lucide-react';
import {
  auth,
  captureGmailTokenFromResult,
  clearGmailAccessToken,
  createUserShopAccount,
  fetchUserShopAccount,
  googleProvider,
  sanitizeShopAccountInput,
  type UserShopAccount,
} from '../lib/firebase.ts';
import type { Lang } from '../lib/i18n.ts';

const GST_STATES: Array<{ code: string; name: string }> = [
  { code: '27', name: 'Maharashtra' },
  { code: '24', name: 'Gujarat' },
  { code: '07', name: 'Delhi' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '29', name: 'Karnataka' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '08', name: 'Rajasthan' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '19', name: 'West Bengal' },
  { code: '06', name: 'Haryana' },
  { code: '36', name: 'Telangana' },
  { code: '03', name: 'Punjab' },
  { code: '10', name: 'Bihar' },
];

interface AuthPageProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  signedInUser: User | null;
  onAccountReady: (account: UserShopAccount) => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  lang,
  onChangeLang,
  signedInUser,
  onAccountReady,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>(signedInUser ? 'signup' : 'login');
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState(signedInUser?.displayName ?? '');
  const [stateCode, setStateCode] = useState('27');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (signedInUser) {
      setMode('signup');
      setOwnerName((prev) => prev || signedInUser.displayName || '');
    }
  }, [signedInUser]);

  const formatAuthError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes('popup-closed-by-user') || raw.includes('cancelled-popup-request')) {
      return lang === 'hi'
        ? 'Google sign-in band kar diya gaya. Dobara koshish karein.'
        : 'Sign-in window was closed before finishing. Please try again.';
    }
    if (raw.includes('popup-blocked')) {
      return lang === 'hi'
        ? 'Browser ne popup block kar diya. Kripya popup allow karein.'
        : 'Your browser blocked the sign-in popup. Please allow popups and try again.';
    }
    return raw;
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      captureGmailTokenFromResult(cred);
      const existing = await fetchUserShopAccount(cred.user.uid);
      if (existing) {
        onAccountReady(existing);
      } else {
        setOwnerName(cred.user.displayName ?? '');
        setMode('signup');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const previewEmail = signedInUser?.email || 'placeholder@example.com';
    const check = sanitizeShopAccountInput({
      shopName,
      ownerName,
      stateCode,
      language: lang,
      email: previewEmail,
      phone,
    });
    if (!check.ok) {
      setError(check.error);
      return;
    }

    setBusy(true);
    try {
      let activeUser = signedInUser;
      if (!activeUser) {
        const cred = await signInWithPopup(auth, googleProvider);
        captureGmailTokenFromResult(cred);
        activeUser = cred.user;
      }

      // If this Google account already has a KhaataFlow profile, sign them straight in
      const existing = await fetchUserShopAccount(activeUser.uid);
      if (existing) {
        onAccountReady(existing);
        return;
      }

      const created = await createUserShopAccount(activeUser.uid, {
        shopName,
        ownerName: ownerName.trim() || activeUser.displayName || 'Shop Owner',
        stateCode,
        language: lang,
        email: activeUser.email ?? '',
        phone,
      });
      onAccountReady(created);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSignedInSetup = async () => {
    setError(null);
    clearGmailAccessToken();
    await signOut(auth);
    setMode('login');
  };

  const isCompletingSetup = Boolean(signedInUser);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Simple Top Bar */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          KhaataFlow
        </span>

        <button
          type="button"
          onClick={() => onChangeLang(lang === 'en' ? 'hi' : 'en')}
          className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {lang === 'en' ? 'Hinglish' : 'English'}
        </button>
      </header>

      {/* Main Centered Auth Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          {/* Login / Signup Switcher (hidden while completing first-time Google signup) */}
          {!isCompletingSetup && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'Login' : 'Log In'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                }}
                className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lang === 'hi' ? 'Naya Account' : 'Sign Up'}
              </button>
            </div>
          )}

          {/* Heading */}
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight text-balance">
              {isCompletingSetup
                ? lang === 'hi'
                  ? 'Apni Dukaan ki Jankari Bharein'
                  : 'Finish Your Shop Account'
                : mode === 'login'
                  ? lang === 'hi'
                    ? 'Apne Khaata mein Login karein'
                    : 'Log in to KhaataFlow'
                  : lang === 'hi'
                    ? 'Apna Naya Shop Account Banayein'
                    : 'Create your shop account'}
            </h1>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              {isCompletingSetup
                ? lang === 'hi'
                  ? `${signedInUser?.email} se jude hain. Bas dukaan ka naam daalein aur shuru karein.`
                  : `Signed in as ${signedInUser?.email}. Add your shop details once to get started.`
                : mode === 'login'
                  ? lang === 'hi'
                    ? 'Apne Google account se turant login karein aur aaj ka hisaab dekhein.'
                    : 'Use your Google account to open your wholesale ledger and daily summary.'
                  : lang === 'hi'
                    ? 'Apni dukaan ka naam likhein aur Google se surakshit account banayein.'
                    : 'Enter your shop details below and connect your Google account.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-900"
            >
              {error}
            </div>
          )}

          {/* LOGIN VIEW */}
          {mode === 'login' && !isCompletingSetup ? (
            <div className="space-y-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleLogin()}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 flex items-center justify-center gap-2.5 cursor-pointer"
              >
                {busy ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.49-1.73 4.37-5.27 4.37-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.24 14.69 3.3 12.17 3.3 7.21 3.3 3.2 7.31 3.2 12.27s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.37z"
                    />
                  </svg>
                )}
                <span>
                  {busy
                    ? lang === 'hi'
                      ? 'Login ho raha hai...'
                      : 'Signing in...'
                    : lang === 'hi'
                      ? 'Google se Login Karein'
                      : 'Continue with Google'}
                </span>
              </button>

              <p className="text-center text-xs text-slate-600 pt-1">
                {lang === 'hi' ? 'Naye user hain?' : 'New to KhaataFlow?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                  className="font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  {lang === 'hi' ? 'Naya account banayein' : 'Create an account'}
                </button>
              </p>
            </div>
          ) : (
            /* SIGNUP / COMPLETE PROFILE FORM */
            <form onSubmit={(e) => void handleSignupSubmit(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="signup-shop-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {lang === 'hi' ? 'Dukaan / Business ka Naam *' : 'Shop / Business Name *'}
                </label>
                <input
                  id="signup-shop-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Agarwal Wholesale Traders"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="signup-owner-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {lang === 'hi' ? 'Aapka Naam *' : 'Your Name *'}
                </label>
                <input
                  id="signup-owner-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. Rajesh Agarwal"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="signup-state"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {lang === 'hi' ? 'GST Rajya (State) *' : 'GST State *'}
                  </label>
                  <select
                    id="signup-state"
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  >
                    {GST_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="signup-phone"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {lang === 'hi' ? 'Mobile Number (Optional)' : 'Phone (Optional)'}
                  </label>
                  <input
                    id="signup-phone"
                    type="tel"
                    maxLength={20}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {busy
                    ? lang === 'hi'
                      ? 'Account ban raha hai...'
                      : 'Creating account...'
                    : isCompletingSetup
                      ? lang === 'hi'
                        ? 'Account Pura Karein'
                        : 'Save & Open KhaataFlow'
                      : lang === 'hi'
                        ? 'Google se Account Banayein'
                        : 'Sign Up with Google'}
                </span>
              </button>

              {isCompletingSetup ? (
                <button
                  type="button"
                  onClick={() => void handleCancelSignedInSetup()}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'hi' ? 'Dusra Google account chunein' : 'Use a different Google account'}
                  </span>
                </button>
              ) : (
                <p className="text-center text-xs text-slate-600 pt-1">
                  {lang === 'hi' ? 'Pehle se account hai?' : 'Already have an account?'}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className="font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    {lang === 'hi' ? 'Login karein' : 'Log in'}
                  </button>
                </p>
              )}
            </form>
          )}
        </div>
      </main>
    </div>
  );
};
