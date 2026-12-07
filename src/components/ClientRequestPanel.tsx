import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileImage,
  Megaphone,
  Send,
  Trash2,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { type CompressedProofImage, compressPaymentProofImage } from '../lib/imageProof';
import { formatFirestoreActionError, submitClientShareRequest } from '../services/firestoreService';
import { formatDateTime } from '../lib/format';
import type { ClientRequestType, RequestCurrency } from '../types';

interface LocalReceipt {
  id: string;
  requestType: ClientRequestType;
  targetName: string;
  selectedPageName?: string;
  note?: string;
  requestedAmount?: number | null;
  amountCurrency?: RequestCurrency | null;
  paymentMethod?: string;
  transactionRef?: string;
  hasPaymentProof: boolean;
  proofFileName?: string;
  submittedAt: string;
}

const PAYMENT_METHODS = ['bKash', 'Nagad', 'Rocket', 'Bank', 'Card', 'Other'] as const;

function getReceiptStorageKey(token: string, requestType: ClientRequestType): string {
  return `khuzama_client_receipts_${requestType}_${token.slice(0, 16)}`;
}

function loadLocalReceipts(token: string, requestType: ClientRequestType): LocalReceipt[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getReceiptStorageKey(token, requestType));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveLocalReceipt(token: string, receipt: LocalReceipt): LocalReceipt[] {
  const existing = loadLocalReceipts(token, receipt.requestType);
  const next = [receipt, ...existing].slice(0, 12);
  try {
    window.localStorage.setItem(
      getReceiptStorageKey(token, receipt.requestType),
      JSON.stringify(next)
    );
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

interface ClientRequestPanelProps {
  mode: ClientRequestType;
  shareToken: string;
  targetId: string;
  targetName: string;
  clientName?: string;
  metaAccountId?: string;
  pageOptions?: string[];
  onBackToReport?: () => void;
}

export const ClientRequestPanel: React.FC<ClientRequestPanelProps> = ({
  mode,
  shareToken,
  targetId,
  targetName,
  clientName,
  metaAccountId,
  pageOptions,
  onBackToReport,
}) => {
  const isTopUp = mode === 'topup_request';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedPageName, setSelectedPageName] = useState<string>(() =>
    pageOptions && pageOptions.length > 0 ? pageOptions[0] : ''
  );
  const [note, setNote] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [amountCurrency, setAmountCurrency] = useState<RequestCurrency>(isTopUp ? 'USD' : 'BDT');
  const [paymentMethod, setPaymentMethod] = useState<string>('');
  const [transactionRef, setTransactionRef] = useState('');
  const [proof, setProof] = useState<CompressedProofImage | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successId, setSuccessId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<LocalReceipt[]>(() =>
    loadLocalReceipts(shareToken, mode)
  );

  const showPagePicker = useMemo(
    () => !isTopUp && Array.isArray(pageOptions) && pageOptions.length > 1,
    [isTopUp, pageOptions]
  );

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setSuccessId(null);
    setCompressing(true);
    try {
      const compressed = await compressPaymentProofImage(file);
      setProof(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ইমেজ প্রসেস করা যায়নি।');
    } finally {
      setCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFilePicked(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessId(null);

    const trimmedNote = note.trim();
    if (!isTopUp && trimmedNote.length < 2) {
      setError('অনুগ্রহ করে নোট বক্সে আপনার ক্যাম্পেইনের সব ডিটেইলস লিখুন।');
      return;
    }
    if (isTopUp && !proof) {
      setError('টপ-আপ রিকোয়েস্ট পাঠাতে পেমেন্ট প্রুফ স্ক্রিনশট আপলোড করুন।');
      return;
    }

    let parsedAmount: number | null = null;
    if (amountInput.trim()) {
      const n = Number(amountInput.trim().replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0) {
        setError('সঠিক অ্যামাউন্ট সংখ্যা লিখুন।');
        return;
      }
      parsedAmount = Number(n.toFixed(2));
    }

    setSubmitting(true);
    try {
      const res = await submitClientShareRequest({
        requestType: mode,
        shareToken,
        targetId,
        targetName,
        clientName,
        metaAccountId,
        selectedPageName: showPagePicker ? selectedPageName || undefined : undefined,
        note: trimmedNote || undefined,
        requestedAmount: parsedAmount,
        amountCurrency: parsedAmount !== null ? amountCurrency : null,
        paymentMethod: paymentMethod || undefined,
        transactionRef: transactionRef.trim() || undefined,
        proof: proof
          ? {
              imageDataUrl: proof.imageDataUrl,
              mimeType: proof.mimeType,
              fileName: proof.fileName,
              sizeBytes: proof.sizeBytes,
            }
          : null,
      });

      const updatedReceipts = saveLocalReceipt(shareToken, {
        id: res.id,
        requestType: mode,
        targetName,
        selectedPageName: showPagePicker ? selectedPageName || undefined : undefined,
        note: trimmedNote || undefined,
        requestedAmount: parsedAmount,
        amountCurrency: parsedAmount !== null ? amountCurrency : null,
        paymentMethod: paymentMethod || undefined,
        transactionRef: transactionRef.trim() || undefined,
        hasPaymentProof: Boolean(proof),
        proofFileName: proof?.fileName,
        submittedAt: new Date().toISOString(),
      });
      setReceipts(updatedReceipts);
      setSuccessId(res.id);
      setNote('');
      setAmountInput('');
      setPaymentMethod('');
      setTransactionRef('');
      setProof(null);
    } catch (err) {
      setError(formatFirestoreActionError(err, 'রিকোয়েস্ট পাঠানো যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <section className="rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#E6F1FC] dark:bg-blue-500/15 text-[#1668C4] dark:text-sky-300">
              {isTopUp ? <Wallet className="h-5 w-5" /> : <Megaphone className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                {isTopUp ? 'Ad Account Top-Up Request' : 'New Campaign Request'}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {isTopUp
                  ? `"${targetName}" অ্যাকাউন্টে ব্যালেন্স যোগ করতে শুধু পেমেন্ট প্রুফ স্ক্রিনশট আপলোড করে পাঠিয়ে দিন।`
                  : `"${targetName}"-এর জন্য নতুন ক্যাম্পেইন চালাতে নিচের নোট বক্সে সব ডিটেইলস লিখে পেমেন্ট প্রুফ (থাকলে) পাঠিয়ে দিন।`}
              </p>
            </div>
          </div>

          {onBackToReport && (
            <button
              type="button"
              onClick={onBackToReport}
              className="text-xs font-semibold text-[#1668C4] dark:text-sky-300 hover:underline shrink-0"
            >
              ← রিপোর্টে ফিরুন
            </button>
          )}
        </div>

        {successId && (
          <div className="mt-5 flex items-start gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/30 p-4 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm leading-relaxed">
              <p className="font-bold">
                {isTopUp
                  ? 'আপনার টপ-আপ রিকোয়েস্ট সফলভাবে পাঠানো হয়েছে!'
                  : 'আপনার ক্যাম্পেইন রিকোয়েস্ট সফলভাবে পাঠানো হয়েছে!'}
              </p>
              <p className="mt-0.5 text-emerald-800/85 dark:text-emerald-200/80">
                আমাদের টিম রিকোয়েস্ট ও পেমেন্ট প্রুফ যাচাই করে দ্রুত ব্যবস্থা নেবে। রেফারেন্স আইডি:{' '}
                <span className="font-mono font-semibold">{successId.slice(-8).toUpperCase()}</span>
              </p>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-5 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs sm:text-sm font-medium text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
          {/* Payment Proof Upload — First and primary for Top-Up requests! */}
          {isTopUp && (
            <div>
              <label className="block text-sm font-semibold text-slate-900 dark:text-white mb-2">
                Payment Proof Screenshot <span className="text-red-500">*</span>
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                onClick={() => !proof && fileInputRef.current?.click()}
                className={`relative rounded-2xl border-2 border-dashed transition-colors ${
                  proof
                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/15 p-3'
                    : dragActive
                      ? 'border-[#1668C4] bg-[#E6F1FC]/60 dark:bg-sky-950/30 p-7 cursor-pointer'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 hover:border-[#1668C4] p-7 cursor-pointer'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleFilePicked(e.target.files?.[0])}
                />

                {compressing ? (
                  <div className="flex flex-col items-center justify-center py-6 text-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-3 border-blue-100 dark:border-slate-700 border-t-[#1668C4]" />
                    <p className="mt-3 text-xs font-medium text-slate-600 dark:text-slate-300">
                      স্ক্রিনশট প্রস্তুত করা হচ্ছে…
                    </p>
                  </div>
                ) : proof ? (
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    <img
                      src={proof.imageDataUrl}
                      alt="Payment proof preview"
                      className="h-44 w-full sm:w-44 rounded-xl object-contain bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-1"
                    />
                    <div className="flex-1 min-w-0 text-center sm:text-left space-y-2">
                      <div className="flex items-center justify-center sm:justify-start gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                        <FileImage className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="truncate">{proof.fileName}</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {proof.width} × {proof.height} px · {Math.max(1, Math.round(proof.sizeBytes / 1024))} KB (অপ্টিমাইজড)
                      </p>
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            fileInputRef.current?.click();
                          }}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                        >
                          অন্য ছবি দিন
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setProof(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          মুছুন
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#1668C4] dark:text-sky-300 shadow-2xs">
                      <UploadCloud className="h-6 w-6" />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                      পেমেন্ট প্রুফ স্ক্রিনশট আপলোড করুন
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      bKash / Nagad / Rocket / Bank ট্রান্সফারের স্ক্রিনশট সিলেক্ট করুন (JPG, PNG, WebP)
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Optional page selector for merged multi-page campaign report */}
          {showPagePicker && pageOptions && (
            <div>
              <label className="block text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                Facebook Page নির্বাচন করুন
              </label>
              <select
                value={selectedPageName}
                onChange={(e) => setSelectedPageName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-[#1668C4] focus:outline-none"
              >
                {pageOptions.map((pageName) => (
                  <option key={pageName} value={pageName}>
                    {pageName}
                  </option>
                ))}
                <option value="Multiple Pages">একাধিক পেজ (নোটে উল্লেখ করা হয়েছে)</option>
              </select>
            </div>
          )}

          {/* Campaign Details Note Box (required for campaign request, optional for top-up) */}
          {!isTopUp && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-sm font-semibold text-slate-900 dark:text-white">
                  Campaign Details / Note Box <span className="text-red-500">*</span>
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {note.length}/3000
                </span>
              </div>
              <textarea
                rows={6}
                maxLength={3000}
                required
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={`ক্যাম্পেইনের সব ডিটেইলস এখানে লিখুন...\n• পোস্ট / ভিডিও লিংক:\n• ডেইলি বা মোট বাজেট:\n• কতদিন চলবে:\n• ক্যাম্পেইন টাইপ (Message / Website Sales / Video Views):\n• লোকেশন, বয়স ও টার্গেট অডিয়েন্স:`}
                className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-4 py-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#1668C4] focus:bg-white dark:focus:bg-slate-950 focus:outline-none leading-relaxed"
              />
            </div>
          )}

          {/* Optional compact Payment details row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                {isTopUp ? 'অ্যামাউন্ট (ঐচ্ছিক)' : 'বাজেট / পেমেন্ট (ঐচ্ছিক)'}
              </label>
              <div className="flex rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden focus-within:border-[#1668C4]">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder={amountCurrency === 'USD' ? '50' : '5000'}
                  className="w-full min-w-0 bg-transparent px-3 py-2 text-sm tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />
                <select
                  value={amountCurrency}
                  onChange={(e) => setAmountCurrency(e.target.value as RequestCurrency)}
                  className="border-l border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none"
                >
                  <option value="BDT">BDT</option>
                  <option value="USD">USD</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                পেমেন্ট মাধ্যম (ঐচ্ছিক)
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-[#1668C4] focus:outline-none"
              >
                <option value="">সিলেক্ট করুন</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                TrxID / শেষ ৪ ডিজিট (ঐচ্ছিক)
              </label>
              <input
                type="text"
                maxLength={100}
                value={transactionRef}
                onChange={(e) => setTransactionRef(e.target.value)}
                placeholder="যেমন: 9X7A2K বা 4512"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#1668C4] focus:outline-none"
              />
            </div>
          </div>

          {/* Optional note for Top-Up requests */}
          {isTopUp && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                অতিরিক্ত নোট (ঐচ্ছিক)
              </label>
              <textarea
                rows={2}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="কোনো কিছু লিখতে চাইলে লিখুন (না লিখলেও চলবে)…"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#1668C4] focus:bg-white dark:focus:bg-slate-950 focus:outline-none"
              />
            </div>
          )}

          {/* Payment Proof Upload — for Campaign Request (optional) */}
          {!isTopUp && (
            <div>
              <label className="block text-sm font-semibold text-slate-900 dark:text-white mb-2">
                Payment Proof Screenshot{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                  (থাকলে আপলোড করুন)
                </span>
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                onClick={() => !proof && fileInputRef.current?.click()}
                className={`relative rounded-2xl border-2 border-dashed transition-colors ${
                  proof
                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/15 p-3'
                    : dragActive
                      ? 'border-[#1668C4] bg-[#E6F1FC]/60 dark:bg-sky-950/30 p-5 cursor-pointer'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 hover:border-[#1668C4] p-5 cursor-pointer'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleFilePicked(e.target.files?.[0])}
                />

                {compressing ? (
                  <div className="flex items-center justify-center gap-3 py-4">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-blue-100 dark:border-slate-700 border-t-[#1668C4]" />
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      স্ক্রিনশট প্রস্তুত করা হচ্ছে…
                    </span>
                  </div>
                ) : proof ? (
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    <img
                      src={proof.imageDataUrl}
                      alt="Payment proof preview"
                      className="h-32 w-full sm:w-32 rounded-xl object-contain bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-1"
                    />
                    <div className="flex-1 min-w-0 text-center sm:text-left space-y-1.5">
                      <div className="flex items-center justify-center sm:justify-start gap-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                        <FileImage className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="truncate">{proof.fileName}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {proof.width} × {proof.height} px · {Math.max(1, Math.round(proof.sizeBytes / 1024))} KB
                      </p>
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            fileInputRef.current?.click();
                          }}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                        >
                          বদলান
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setProof(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3 w-3" />
                          মুছুন
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3 text-center sm:text-left">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#1668C4] dark:text-sky-300">
                      <UploadCloud className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100">
                        পেমেন্ট স্ক্রিনশট আপলোড করতে ক্লিক করুন বা টেনে আনুন
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        bKash / Nagad / Rocket / Bank রিসিপ্ট (JPG, PNG, WebP)
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="pt-1 flex flex-wrap items-center justify-end gap-3">
            <button
              type="submit"
              disabled={submitting || compressing}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] px-6 py-3 text-sm font-bold text-white shadow-sm disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Send className="h-4 w-4" />
              {submitting
                ? 'পাঠানো হচ্ছে…'
                : isTopUp
                  ? 'Top-Up Request পাঠান'
                  : 'Campaign Request পাঠান'}
            </button>
          </div>
        </form>
      </section>

      {/* Local-device submission receipts (zero extra Firestore reads, zero cross-client leakage) */}
      {receipts.length > 0 && (
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              এই ডিভাইস থেকে পাঠানো রিকোয়েস্ট ({receipts.length})
            </h3>
            <span className="text-[11px] text-slate-400">শুধু আপনার ব্রাউজারে সেভ করা</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {receipts.map((item) => (
              <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                      #{item.id.slice(-8).toUpperCase()}
                    </span>
                    {item.selectedPageName && (
                      <span className="text-slate-500 dark:text-slate-400">· {item.selectedPageName}</span>
                    )}
                    {typeof item.requestedAmount === 'number' && (
                      <span className="font-semibold text-[#1668C4] dark:text-sky-300 tabular-nums">
                        · {item.amountCurrency === 'USD' ? '$' : '৳'}
                        {item.requestedAmount.toLocaleString()}
                      </span>
                    )}
                    {item.paymentMethod && (
                      <span className="text-slate-500 dark:text-slate-400">· {item.paymentMethod}</span>
                    )}
                    {item.hasPaymentProof && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        · <FileImage className="h-3 w-3" /> Proof attached
                      </span>
                    )}
                  </div>
                  {item.note && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 whitespace-pre-wrap">
                      {item.note}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-400 shrink-0 tabular-nums">
                  <Clock className="h-3 w-3" />
                  <span>{formatDateTime(item.submittedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
