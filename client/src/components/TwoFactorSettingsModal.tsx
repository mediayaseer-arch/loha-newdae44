import { useEffect, useState } from "react";
import {
  confirmAdminTwoFactorReset,
  fetchAdminAllowedEmails,
  fetchAdminTwoFactorStatus,
  regenerateAdminRecoveryCodes,
  startAdminTwoFactorReset,
  updateAdminAllowedEmails,
  type AdminEmailAccessConfig,
  type TwoFactorStatus,
} from "@/lib/firebase";
import { Check, Copy, KeyRound, Mail, RefreshCw, ShieldCheck, X } from "lucide-react";

export function TwoFactorSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [emailAccess, setEmailAccess] = useState<AdminEmailAccessConfig | null>(null);
  const [emailsInput, setEmailsInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<
    "overview" | "regen" | "reset-verify" | "reset-confirm" | "codes" | "admin-emails"
  >("overview");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetData, setResetData] = useState<{
    secret: string;
    qrDataUrl: string;
  } | null>(null);
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [copiedCodes, setCopiedCodes] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode("overview");
    setCode("");
    setError("");
    setResetData(null);
    setNewCodes([]);
    setLoading(true);
    void Promise.all([
      fetchAdminTwoFactorStatus(),
      fetchAdminAllowedEmails().catch(() => null),
    ])
      .then(([s, emails]) => {
        setStatus(s);
        if (emails) {
          setEmailAccess(emails);
          setEmailsInput(
            emails.allowedEmails.length > 0
              ? emails.allowedEmails.join("\n")
              : emails.currentAdminEmail,
          );
        }
      })
      .catch((e) => setError(e?.message || "تعذر تحميل إعدادات الأمان"))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || code.length < 6) return;
    setError("");
    setBusy(true);
    try {
      const res = await regenerateAdminRecoveryCodes(code);
      setNewCodes(res.recoveryCodes);
      setStatus((prev) =>
        prev
          ? { ...prev, remainingRecoveryCodes: res.remainingRecoveryCodes }
          : prev,
      );
      setCode("");
      setMode("codes");
    } catch {
      setError("رمز التحقق غير صحيح");
    } finally {
      setBusy(false);
    }
  };

  const handleStartReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || (status?.enabled && code.length < 6)) return;
    setError("");
    setBusy(true);
    try {
      const res = await startAdminTwoFactorReset(code);
      setResetData({ secret: res.secret, qrDataUrl: res.qrDataUrl });
      setCode("");
      setMode("reset-confirm");
    } catch {
      setError("رمز التحقق الحالي غير صحيح");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || code.length < 6) return;
    setError("");
    setBusy(true);
    try {
      const res = await confirmAdminTwoFactorReset(code);
      setNewCodes(res.recoveryCodes);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              enabled: true,
              remainingRecoveryCodes: res.remainingRecoveryCodes,
              updatedAt: res.updatedAt,
            }
          : prev,
      );
      setResetData(null);
      setCode("");
      setMode("codes");
    } catch {
      setError("الرمز الجديد غير صحيح، يرجى المحاولة مرة أخرى");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAllowedEmails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || code.length < 6) return;
    setError("");
    setBusy(true);
    try {
      const parsed = emailsInput
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const updated = await updateAdminAllowedEmails(parsed, code);
      setEmailAccess(updated);
      setEmailsInput(updated.allowedEmails.join("\n"));
      setCode("");
      setMode("overview");
    } catch (err: any) {
      setError(
        String(err?.message || "").toLowerCase().includes("invalid")
          ? "رمز التحقق غير صحيح"
          : "تعذر تحديث قائمة بريد الإدارة",
      );
    } finally {
      setBusy(false);
    }
  };

  const copyAllCodes = async () => {
    try {
      await navigator.clipboard.writeText(newCodes.join("\n"));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
      onClick={onClose}
      data-testid="two-factor-settings-backdrop"
      dir="rtl"
    >
      <div
        className="w-full max-w-md bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-gray-900 font-bold text-sm">
            <KeyRound className="w-4 h-4 text-[#1849c6]" />
            <span>أمان لوحة التحكم (2FA وبريد الإدارة)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="text-center py-6 text-xs text-gray-500">جاري التحميل...</div>
          ) : (
            <>
              {mode === "overview" && status && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <ShieldCheck className="w-5 h-5 text-emerald-600" />
                      <div>
                        <div className="text-xs font-bold text-emerald-900">
                          {status.enabled ? "التحقق بخطوتين مفعّل" : "التحقق بخطوتين غير مكتمل"}
                        </div>
                        <div className="text-[11px] text-emerald-700 mt-0.5">
                          رموز الاسترداد المتبقية: {status.remainingRecoveryCodes}
                        </div>
                      </div>
                    </div>
                  </div>

                  {emailAccess && (
                    <div className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 space-y-1">
                      <div className="flex items-center justify-between text-xs font-semibold text-gray-800">
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-[#1849c6]" />
                          بريد الإدارة المصرح له بالدخول
                        </span>
                        {emailAccess.envManaged && (
                          <span className="text-[10px] text-gray-500 font-normal">
                            (ADMIN_EMAILS)
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-gray-600 font-mono break-all" dir="ltr">
                        {emailAccess.allowedEmails.length > 0
                          ? emailAccess.allowedEmails.join(", ")
                          : `${emailAccess.currentAdminEmail} (admin role)`}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCode("");
                        setError("");
                        setMode("regen");
                      }}
                      className="w-full h-10 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 flex items-center justify-between cursor-pointer"
                    >
                      <span>تجديد رموز الاسترداد الاحتياطية</span>
                      <RefreshCw className="w-3.5 h-3.5 text-gray-500" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCode("");
                        setError("");
                        setMode("reset-verify");
                      }}
                      className="w-full h-10 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 flex items-center justify-between cursor-pointer"
                    >
                      <span>تغيير تطبيق المصادقة (مفتاح QR جديد)</span>
                      <KeyRound className="w-3.5 h-3.5 text-gray-500" />
                    </button>

                    {emailAccess && !emailAccess.envManaged && (
                      <button
                        type="button"
                        onClick={() => {
                          setCode("");
                          setError("");
                          setMode("admin-emails");
                        }}
                        className="w-full h-10 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 flex items-center justify-between cursor-pointer"
                      >
                        <span>حصر الدخول ببريد الإدارة فقط</span>
                        <Mail className="w-3.5 h-3.5 text-gray-500" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {(mode === "regen" || mode === "reset-verify") && (
                <form
                  onSubmit={mode === "regen" ? handleRegenerateCodes : handleStartReset}
                  className="space-y-3"
                >
                  <p className="text-xs text-gray-600 leading-relaxed">
                    {mode === "regen"
                      ? "أدخل الرمز الحالي المكون من 6 أرقام لتوليد 8 رموز استرداد جديدة (سيتم إلغاء الرموز السابقة)."
                      : "أدخل الرمز الحالي من تطبيق المصادقة لبدء ربط جهاز جديد."}
                  </p>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    className="w-full h-10 bg-gray-50 border border-gray-200 rounded-xl text-center font-mono text-base tracking-[0.35em] text-gray-900 focus:outline-none focus:border-[#1849c6]"
                    autoFocus
                  />
                  {error && (
                    <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
                      {error}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={busy || code.length < 6}
                      className="flex-1 h-9 bg-[#1849c6] hover:bg-[#133ba3] text-white rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? "جاري التحقق..." : "متابعة"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("overview");
                        setError("");
                      }}
                      className="h-9 px-4 rounded-xl border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </form>
              )}

              {mode === "admin-emails" && (
                <form onSubmit={handleSaveAllowedEmails} className="space-y-3">
                  <p className="text-xs text-gray-600 leading-relaxed">
                    أدخل بريد الإدارة المصرح له فقط بالوصول للوحة التحكم (بريد واحد في كل سطر). لن يتمكن أي بريد آخر من تسجيل الدخول.
                  </p>
                  <textarea
                    dir="ltr"
                    rows={3}
                    value={emailsInput}
                    onChange={(e) => setEmailsInput(e.target.value)}
                    placeholder="admin@example.com"
                    className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl font-mono text-xs text-gray-900 focus:outline-none focus:border-[#1849c6]"
                  />
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-gray-700 block">
                      رمز التحقق (2FA) للتأكيد:
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      maxLength={6}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      className="w-full h-10 bg-gray-50 border border-gray-200 rounded-xl text-center font-mono text-base tracking-[0.35em] text-gray-900 focus:outline-none focus:border-[#1849c6]"
                    />
                  </div>
                  {error && (
                    <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
                      {error}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={busy || code.length < 6}
                      className="flex-1 h-9 bg-[#1849c6] hover:bg-[#133ba3] text-white rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? "جاري الحفظ..." : "حفظ بريد الإدارة"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("overview");
                        setError("");
                      }}
                      className="h-9 px-4 rounded-xl border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </form>
              )}

              {mode === "reset-confirm" && resetData && (
                <form onSubmit={handleConfirmReset} className="space-y-3">
                  <p className="text-xs text-gray-600 text-center">
                    امسح رمز QR الجديد ثم أدخل الرمز المكون من 6 أرقام للتأكيد:
                  </p>
                  <div className="flex justify-center">
                    <div className="p-2 bg-white border border-gray-200 rounded-xl">
                      <img src={resetData.qrDataUrl} alt="QR جديد" className="w-36 h-36" />
                    </div>
                  </div>
                  <div
                    dir="ltr"
                    className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5 font-mono text-[11px] text-gray-700 text-center break-all select-all"
                  >
                    {resetData.secret}
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    className="w-full h-10 bg-gray-50 border border-gray-200 rounded-xl text-center font-mono text-base tracking-[0.35em] text-gray-900 focus:outline-none focus:border-[#1849c6]"
                    autoFocus
                  />
                  {error && (
                    <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
                      {error}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={busy || code.length < 6}
                      className="flex-1 h-9 bg-[#1849c6] hover:bg-[#133ba3] text-white rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? "جاري الحفظ..." : "تأكيد التحديث"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("overview");
                        setError("");
                      }}
                      className="h-9 px-4 rounded-xl border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </form>
              )}

              {mode === "codes" && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-600">
                    تم توليد رموز الاسترداد الجديدة. احفظها في مكان آمن:
                  </p>
                  <div className="grid grid-cols-2 gap-2 bg-gray-50 border border-gray-200 rounded-xl p-3" dir="ltr">
                    {newCodes.map((c) => (
                      <div
                        key={c}
                        className="bg-white border border-gray-200 rounded-lg py-1.5 px-2 text-center font-mono text-xs font-semibold text-gray-800 select-all"
                      >
                        {c}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyAllCodes()}
                      className="flex-1 h-9 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 hover:bg-gray-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedCodes ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedCodes ? "تم النسخ" : "نسخ الرموز"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("overview")}
                      className="h-9 px-4 bg-[#1849c6] hover:bg-[#133ba3] text-white rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      تم
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
