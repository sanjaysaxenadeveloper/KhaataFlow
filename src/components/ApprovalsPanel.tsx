import React, { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatInrClient, formatTimeShort } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';

export interface ApprovalDto {
  approvalId: string;
  kind: 'CREDIT_BREACH' | 'DAMAGE_DISPUTE';
  proposalId: string;
  retailerId: string;
  retailerName: string;
  claimId?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reasons: string[];
  summary: string;
  amountPaise: number;
  photoUrl?: string;
  requestedBy: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}

interface ApprovalsPanelProps {
  lang: Lang;
  approvals: ApprovalDto[];
  supervisorAuthMode: 'env_secret' | 'claimed' | 'needs_setup';
  supervisorToken: string | null;
  supervisorActor: string | null;
  onAuthenticated: (token: string, actor: string) => void;
  onLogout: () => void;
  onMutated: () => void;
}

export const ApprovalsPanel: React.FC<ApprovalsPanelProps> = ({
  lang,
  approvals,
  supervisorAuthMode,
  supervisorToken,
  supervisorActor,
  onAuthenticated,
  onLogout,
  onMutated,
}) => {
  const [passcode, setPasscode] = useState('');
  const [name, setName] = useState('Warehouse Supervisor');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint =
        supervisorAuthMode === 'needs_setup' ? '/api/supervisor/claim' : '/api/supervisor/auth';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed.');
      } else {
        setPasscode('');
        onAuthenticated(data.token, data.actor);
        onMutated();
      }
    } catch {
      setAuthError('Network error during supervisor sign-in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDecision = async (approvalId: string, action: 'approve' | 'reject') => {
    if (!supervisorToken) return;
    setActionBusy(approvalId);
    setActionError(null);
    try {
      const res = await fetch(`/api/approvals/${approvalId}/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${supervisorToken}`,
        },
        body: JSON.stringify({ note: notes[approvalId] ?? '' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || data.speak || 'Decision failed.');
      } else {
        onMutated();
      }
    } catch {
      setActionError('Network error submitting supervisor decision.');
    } finally {
      setActionBusy(null);
    }
  };

  const handlePhotoUpload = async (claimId: string, file: File) => {
    setActionError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      try {
        const res = await fetch(`/api/claims/${claimId}/photo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl }),
        });
        const data = await res.json();
        if (!res.ok) {
          setActionError(data.error || 'Photo upload failed.');
        } else {
          onMutated();
        }
      } catch {
        setActionError('Network error uploading photo.');
      }
    };
    reader.readAsDataURL(file);
  };

  const pending = approvals.filter((a) => a.status === 'PENDING');
  const decided = approvals.filter((a) => a.status !== 'PENDING');

  return (
    <div className="space-y-6">
      {/* Supervisor Auth Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t(lang, 'approvalsTitle')}</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              The AI agent has zero approval or override tools. Decisions require authenticated HTTP supervisor credentials.
            </p>
          </div>

          {supervisorToken && (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="w-4 h-4" />
                Signed in as {supervisorActor}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>

        {!supervisorToken && (
          <form
            onSubmit={handleAuthSubmit}
            className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Supervisor Name (Audit Trail)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {supervisorAuthMode === 'needs_setup'
                  ? 'First-Run Supervisor Passcode (min 6 chars)'
                  : 'Supervisor Passcode'}
              </label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                minLength={supervisorAuthMode === 'needs_setup' ? 6 : 1}
                placeholder={
                  supervisorAuthMode === 'needs_setup'
                    ? 'Choose a passcode to claim supervisor role'
                    : 'Enter server supervisor passcode'
                }
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              {supervisorAuthMode === 'needs_setup'
                ? 'Set Passcode & Sign In'
                : 'Sign In as Supervisor'}
            </button>

            {authError && (
              <p className="md:col-span-3 text-xs font-medium text-red-700">{authError}</p>
            )}
          </form>
        )}
      </section>

      {actionError && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-900">
          {actionError}
        </div>
      )}

      {/* Pending Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Pending Queue</h3>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {pending.length} pending
          </span>
        </div>

        {pending.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            No pending escalations. Try proposing Gupta Kirana "das peti tel" (credit breach) or a large damage claim to test supervisor approval.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {pending.map((apr) => (
              <div key={apr.approvalId} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
                      <span className="font-semibold text-slate-900">{apr.approvalId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{apr.kind === 'CREDIT_BREACH' ? 'Credit Limit Breach' : 'Damage Dispute'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimeShort(apr.createdAt)}</span>
                    </div>
                    <h4 className="text-base font-bold text-slate-900 mt-1">{apr.retailerName}</h4>
                    <p className="text-sm text-slate-700 mt-1">{apr.summary}</p>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {formatInrClient(apr.amountPaise)}
                    </div>
                    <div className="text-xs text-slate-500">Requested by {apr.requestedBy}</div>
                  </div>
                </div>

                {/* Policy Escalation Reasons */}
                <div className="flex flex-wrap gap-1.5">
                  {apr.reasons.map((r) => (
                    <span
                      key={r}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-300 font-mono text-[11px] font-semibold text-amber-900"
                    >
                      <ShieldAlert className="w-3 h-3" />
                      {r}
                    </span>
                  ))}
                </div>

                {/* Photo Evidence Upload / Preview for Damage Disputes */}
                {apr.claimId && (
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    {apr.photoUrl ? (
                      <div className="flex items-center gap-3">
                        <img
                          src={apr.photoUrl}
                          alt={`Damage evidence for ${apr.claimId}`}
                          className="w-16 h-16 rounded-lg object-cover border border-slate-200"
                        />
                        <span className="text-xs text-emerald-800 font-medium">
                          Damage photo attached (evidence only, no automated vision approval)
                        </span>
                      </div>
                    ) : (
                      <label className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                        <Camera className="w-4 h-4" />
                        <span>Attach Damage Photo</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f && apr.claimId) void handlePhotoUpload(apr.claimId, f);
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}

                {/* Decision Controls */}
                {supervisorToken ? (
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      value={notes[apr.approvalId] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [apr.approvalId]: e.target.value }))
                      }
                      placeholder="Optional supervisor audit note..."
                      className="flex-1 min-w-[200px] min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={actionBusy === apr.approvalId}
                      onClick={() => void handleDecision(apr.approvalId, 'approve')}
                      className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {t(lang, 'approveBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy === apr.approvalId}
                      onClick={() => void handleDecision(apr.approvalId, 'reject')}
                      className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      {t(lang, 'rejectBtn')}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-amber-800 font-medium pt-1">
                    {t(lang, 'approvalsLocked')}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Decided History */}
      {decided.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Decided Audit History (Immutable)</h3>
          </div>
          <div className="divide-y divide-slate-200">
            {decided.map((apr) => (
              <div key={apr.approvalId} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <span className="font-mono text-xs font-semibold text-slate-900 mr-2">
                    {apr.approvalId}
                  </span>
                  <span className="font-semibold text-slate-900">{apr.retailerName}</span>
                  <p className="text-xs text-slate-600 mt-0.5">{apr.summary}</p>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold ${
                      apr.status === 'APPROVED' ? 'text-emerald-800' : 'text-red-800'
                    }`}
                  >
                    {apr.status === 'APPROVED' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                    {apr.status}
                  </span>
                  <div className="text-xs text-slate-500">
                    by {apr.decidedBy} {apr.decidedAt ? `· ${formatTimeShort(apr.decidedAt)}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
