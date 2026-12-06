import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { Lang } from '../lib/i18n.ts';
import type { RetailerSummaryDto } from './LedgerPanel.tsx';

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

interface RetailerFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  lang: Lang;
  homeGstState: string;
  retailer?: RetailerSummaryDto | null;
  onClose: () => void;
  onSaved: (savedRetailerId: string, message: string) => void;
}

export const RetailerFormModal: React.FC<RetailerFormModalProps> = ({
  open,
  mode,
  lang,
  homeGstState,
  retailer,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [stateCode, setStateCode] = useState(homeGstState || '27');
  const [creditLimit, setCreditLimit] = useState('50000');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [upiVpa, setUpiVpa] = useState('');
  const [email, setEmail] = useState('');
  const [aliases, setAliases] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (mode === 'edit' && retailer) {
      setName(retailer.name);
      setStateCode(retailer.stateCode);
      setCreditLimit(String(Math.round(retailer.creditLimitPaise / 100)));
      setOpeningBalance(String(Math.round(retailer.openingBalancePaise / 100)));
      setUpiVpa(retailer.upiVpa || '');
      setEmail(retailer.email || '');
      setAliases((retailer.aliases ?? []).join(', '));
    } else {
      setName('');
      setStateCode(homeGstState || '27');
      setCreditLimit('50000');
      setOpeningBalance('0');
      setUpiVpa('');
      setEmail('');
      setAliases('');
    }
  }, [open, mode, retailer, homeGstState]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError(lang === 'hi' ? 'Dukaandar ka naam likhein.' : 'Please enter the retailer name.');
      return;
    }

    const creditNum = Number(creditLimit);
    if (!Number.isFinite(creditNum) || creditNum < 0) {
      setError(
        lang === 'hi' ? 'Credit limit sahi number hona chahiye.' : 'Enter a valid credit limit.',
      );
      return;
    }

    const openingNum = Number(openingBalance || '0');
    if (mode === 'create' && (!Number.isFinite(openingNum) || openingNum < 0)) {
      setError(
        lang === 'hi'
          ? 'Opening balance sahi number hona chahiye.'
          : 'Enter a valid opening balance.',
      );
      return;
    }

    setSaving(true);
    try {
      const url =
        mode === 'edit' && retailer ? `/api/retailers/${retailer.retailerId}` : '/api/retailers';
      const method = mode === 'edit' ? 'PATCH' : 'POST';

      const payload: Record<string, unknown> = {
        name: trimmedName,
        stateCode,
        creditLimitRupees: creditNum,
        upiVpa: upiVpa.trim() || undefined,
        email: email.trim(),
        aliases: aliases
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (mode === 'create') {
        payload.openingBalanceRupees = openingNum;
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save retailer.');
        return;
      }

      const savedId = (data.retailer?.retailerId as string) || retailer?.retailerId || '';
      const msg =
        mode === 'edit'
          ? lang === 'hi'
            ? `${trimmedName} ki jankari update ho gayi.`
            : `${trimmedName} updated.`
          : lang === 'hi'
            ? `Naya dukaandar ${trimmedName} jod diya gaya.`
            : `${trimmedName} added.`;
      onSaved(savedId, msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="retailer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2 id="retailer-modal-title" className="text-lg font-bold text-slate-900">
            {mode === 'edit'
              ? lang === 'hi'
                ? 'Dukaandar Update Karein'
                : 'Update Retailer'
              : lang === 'hi'
                ? 'Naya Dukaandar Jodein'
                : 'Add New Retailer'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-900"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="retailer-name"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {lang === 'hi' ? 'Dukaan / Retailer ka Naam *' : 'Shop / Retailer Name *'}
            </label>
            <input
              id="retailer-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Patel Kirana Store"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="retailer-state"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                {lang === 'hi' ? 'GST Rajya (State) *' : 'GST State *'}
              </label>
              <select
                id="retailer-state"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                {GST_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.name} ({s.code === homeGstState ? 'CGST+SGST' : 'IGST'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="retailer-limit"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                {lang === 'hi' ? 'Credit Limit (₹) *' : 'Credit Limit (₹) *'}
              </label>
              <input
                id="retailer-limit"
                type="number"
                required
                min="0"
                step="1"
                value={creditLimit}
                onChange={(e) => setCreditLimit(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {mode === 'create' && (
              <div>
                <label
                  htmlFor="retailer-opening"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {lang === 'hi' ? 'Purana Baaki (₹)' : 'Opening Balance (₹)'}
                </label>
                <input
                  id="retailer-opening"
                  type="number"
                  min="0"
                  step="1"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
            )}

            <div className={mode === 'edit' ? 'sm:col-span-2' : ''}>
              <label
                htmlFor="retailer-upi"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                {lang === 'hi' ? 'UPI ID (Optional)' : 'UPI ID (Optional)'}
              </label>
              <input
                id="retailer-upi"
                type="text"
                maxLength={80}
                value={upiVpa}
                onChange={(e) => setUpiVpa(e.target.value)}
                placeholder="shopname@upi"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="retailer-email"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {lang === 'hi'
                ? 'Retailer Email ID (Invoice bhejne ke liye — Optional)'
                : 'Retailer Email ID (for emailing invoices — Optional)'}
            </label>
            <input
              id="retailer-email"
              type="email"
              maxLength={120}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. patelkirana@gmail.com"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>

          <div>
            <label
              htmlFor="retailer-aliases"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {lang === 'hi'
                ? 'Bolne wale naam / Nicknames (Optional)'
                : 'Voice Nicknames / Aliases (Optional)'}
            </label>
            <input
              id="retailer-aliases"
              type="text"
              maxLength={200}
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="e.g. patel, patel ji, patel store"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              {lang === 'hi'
                ? 'Comma lagakar likhein — aawaaz se entry karte waqt pehchanne mein madad milegi.'
                : 'Comma-separated names so voice commands recognize this retailer easily.'}
            </p>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              {lang === 'hi' ? 'Band Karein' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {mode === 'edit'
                  ? lang === 'hi'
                    ? 'Save Karein'
                    : 'Save Changes'
                  : lang === 'hi'
                    ? 'Retailer Jodein'
                    : 'Add Retailer'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
