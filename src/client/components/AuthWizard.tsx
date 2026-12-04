import React, { useState } from 'react';
import { KeyRound, Lock, Phone, Scissors, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '../../shared/types';
import { apiClient } from '../api/client';

interface AuthWizardProps {
  readonly status: AuthStatus;
  readonly onStatusChange: (next: AuthStatus) => void;
}

export function AuthWizard({ status, onStatusChange }: AuthWizardProps): React.JSX.Element {
  const [apiId, setApiId] = useState(status.defaultApiId ? String(status.defaultApiId) : '');
  const [apiHash, setApiHash] = useState('');
  const [showApiFields, setShowApiFields] = useState(!status.hasConfiguredApiCredentials);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSendCode(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await apiClient.sendCode({
        apiId: apiId.trim() ? Number(apiId.trim()) : undefined,
        apiHash: apiHash.trim() || undefined,
        phoneNumber,
      });
      onStatusChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request login code');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await apiClient.verifyCode(code);
      onStatusChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyPassword(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await apiClient.verifyPassword(password);
      onStatusChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetFlow(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const next = await apiClient.logout();
      setCode('');
      setPassword('');
      onStatusChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset login flow');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0e1621] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#17212b] border border-[#242f3d] rounded-2xl shadow-2xl p-7">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
            <Scissors className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white tracking-tight">TeleClip Studio</h1>
            <p className="text-xs text-slate-400">
              Sign in to Telegram to browse chats, stream videos &amp; clip instantly
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {status.stage === 'unauthenticated' && (
          <form onSubmit={handleSendCode} className="space-y-4">
            {status.hasConfiguredApiCredentials && !showApiFields ? (
              <div className="flex items-center justify-between rounded-xl bg-[#0e1621] border border-[#242f3d] px-3.5 py-2.5 text-xs text-slate-300">
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Saved Telegram API credentials ready
                </span>
                <button
                  type="button"
                  onClick={() => setShowApiFields(true)}
                  className="text-sky-400 hover:text-sky-300 font-medium"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl bg-[#0e1621]/70 border border-[#242f3d] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-sky-400" />
                    Telegram App Credentials
                  </span>
                  <a
                    href="https://my.telegram.org"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-sky-400 hover:underline"
                  >
                    Get free at my.telegram.org →
                  </a>
                </div>

                <div>
                  <label htmlFor="api-id-input" className="block text-xs text-slate-400 mb-1">
                    API ID
                  </label>
                  <input
                    id="api-id-input"
                    type="text"
                    inputMode="numeric"
                    required={showApiFields || !status.hasConfiguredApiCredentials}
                    placeholder="e.g. 12345678"
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    className="w-full rounded-lg bg-[#17212b] border border-[#242f3d] px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label htmlFor="api-hash-input" className="block text-xs text-slate-400 mb-1">
                    API Hash
                  </label>
                  <input
                    id="api-hash-input"
                    type="password"
                    required={showApiFields || !status.hasConfiguredApiCredentials}
                    placeholder="32-character hex hash"
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    className="w-full rounded-lg bg-[#17212b] border border-[#242f3d] px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="phone-input" className="block text-xs text-slate-300 mb-1.5">
                Phone Number (with country code)
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="phone-input"
                  type="tel"
                  required
                  placeholder="+1 415 555 2671"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="w-full rounded-xl bg-[#0e1621] border border-[#242f3d] pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm transition"
            >
              {busy ? 'Sending Code...' : 'Send Login Code'}
            </button>
          </form>
        )}

        {status.stage === 'awaiting_code' && (
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <p className="text-xs text-slate-300 bg-[#0e1621] border border-[#242f3d] rounded-xl p-3">
              Enter the Telegram login code sent to{' '}
              <span className="font-semibold text-white">{status.maskedPhone ?? 'your phone'}</span>{' '}
              (check your Telegram app chat from &ldquo;Telegram&rdquo;).
            </p>

            <div>
              <label htmlFor="otp-input" className="block text-xs text-slate-300 mb-1.5">
                Verification Code
              </label>
              <input
                id="otp-input"
                type="text"
                inputMode="numeric"
                autoFocus
                required
                placeholder="12345"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full rounded-xl bg-[#0e1621] border border-[#242f3d] px-3.5 py-2.5 text-center tracking-[0.3em] text-lg font-mono text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm transition"
            >
              {busy ? 'Verifying...' : 'Verify Code'}
            </button>

            <button
              type="button"
              onClick={handleResetFlow}
              className="w-full text-xs text-slate-400 hover:text-slate-200 py-1"
            >
              Use a different phone number
            </button>
          </form>
        )}

        {status.stage === 'awaiting_password' && (
          <form onSubmit={handleVerifyPassword} className="space-y-4">
            <p className="text-xs text-slate-300 bg-[#0e1621] border border-[#242f3d] rounded-xl p-3">
              Two-Step Verification is enabled on this Telegram account. Enter your cloud password
              to finish signing in.
            </p>

            <div>
              <label htmlFor="twofa-input" className="block text-xs text-slate-300 mb-1.5">
                2FA Cloud Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="twofa-input"
                  type="password"
                  autoFocus
                  required
                  placeholder="Your Telegram 2FA password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl bg-[#0e1621] border border-[#242f3d] pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm transition"
            >
              {busy ? 'Signing In...' : 'Unlock Account'}
            </button>

            <button
              type="button"
              onClick={handleResetFlow}
              className="w-full text-xs text-slate-400 hover:text-slate-200 py-1"
            >
              Cancel login
            </button>
          </form>
        )}

        <p className="mt-5 text-[11px] text-slate-500 text-center">
          Your session is encrypted locally with AES-256-GCM and never leaves your machine.
        </p>
      </div>
    </div>
  );
}
