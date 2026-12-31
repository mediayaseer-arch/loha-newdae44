import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  auth,
  loginWithEmail,
  onAuthStateChanged,
  sendAdminTwoFactorEmailCode,
  setupAdminTwoFactor,
  verifyAdminTwoFactor,
  type TwoFactorSetupResponse,
} from "@/lib/firebase";
import {
  getSavedAdminEmail,
  getStoredAccessToken,
  getStoredAdminUser,
  setSavedAdminEmail,
} from "@/lib/auth-transport";
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

type LoginStage = "credentials" | "setup" | "verify" | "recovery";

type TwoFactorChallengeState = {
  challengeToken: string;
  maskedEmail: string;
  emailOtpAvailable: boolean;
  remainingRecoveryCodes: number;
};

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const [stage, setStage] = useState<LoginStage>("credentials");
  const [email, setEmail] = useState(() => getSavedAdminEmail());
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);

  const [challenge, setChallenge] = useState<TwoFactorChallengeState | null>(null);
  const [setupData, setSetupData] = useState<TwoFactorSetupResponse | null>(null);
  const [code, setCode] = useState("");
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [sendingEmailCode, setSendingEmailCode] = useState(false);

  const holdRedirectRef = useRef(false);

  useEffect(() => {
    if (holdRedirectRef.current) return;
    if (getStoredAdminUser() && getStoredAccessToken()) {
      setLocation("/");
      return;
    }
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u && !holdRedirectRef.current) {
        setLocation("/");
      }
    });
    return () => unsub();
  }, [setLocation]);

  const mapLoginError = (err: any) => {
    const msg = String(err?.message || "").toLowerCase();
    if (msg.includes("too many")) {
      return "تم تجاوز الحد المسموح للمحاولات، يرجى الانتظار والمحاولة لاحقاً";
    }
    if (msg.includes("expired") || msg.includes("session")) {
      return "انتهت صلاحية جلسة التحقق، يرجى إعادة تسجيل الدخول";
    }
    if (err?.code === "auth/invalid-credential" || msg.includes("invalid login") || msg.includes("invalid")) {
      return stage === "credentials"
        ? "البريد الإلكتروني أو كلمة المرور غير صحيحة"
        : "رمز التحقق غير صحيح";
    }
    if (msg.includes("email not confirmed")) {
      return "البريد الإلكتروني لم يتم تأكيده";
    }
    if (msg.includes("administrator")) {
      return "هذا الحساب لا يملك صلاحية الدخول للوحة التحكم";
    }
    return "حدث خطأ، يرجى المحاولة مرة أخرى";
  };

  const resetToCredentials = () => {
    holdRedirectRef.current = false;
    setStage("credentials");
    setChallenge(null);
    setSetupData(null);
    setCode("");
    setUseRecoveryMode(false);
    setRecoveryCodes([]);
    setError("");
    setInfo("");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError("");
    setInfo("");
    setLoading(true);

    try {
      const res = await loginWithEmail(email, password, rememberMe);
      if (rememberMe) {
        setSavedAdminEmail(email);
      } else {
        setSavedAdminEmail(null);
      }

      if (res?.requiresTwoFactor && res.challengeToken) {
        const nextChallenge: TwoFactorChallengeState = {
          challengeToken: res.challengeToken,
          maskedEmail: res.maskedEmail || email,
          emailOtpAvailable: Boolean(res.emailOtpAvailable),
          remainingRecoveryCodes: Number(res.remainingRecoveryCodes || 0),
        };
        setChallenge(nextChallenge);
        setCode("");
        setUseRecoveryMode(false);

        if (res.setupRequired) {
          const setup = await setupAdminTwoFactor(res.challengeToken);
          setSetupData(setup);
          setStage("setup");
        } else {
          setStage("verify");
        }
        return;
      }

      setLocation("/");
    } catch (err: any) {
      setError(mapLoginError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !challenge?.challengeToken) return;
    const trimmed = code.trim();
    if (!trimmed) {
      setError("يرجى إدخال رمز التحقق");
      return;
    }
    setError("");
    setInfo("");
    setLoading(true);

    try {
      if (stage === "setup") {
        holdRedirectRef.current = true;
      }
      const res = await verifyAdminTwoFactor({
        challengeToken: challenge.challengeToken,
        code: trimmed,
        isRecoveryCode: stage === "verify" && useRecoveryMode,
        rememberMe,
      });

      if (res?.recoveryCodes && res.recoveryCodes.length > 0) {
        holdRedirectRef.current = true;
        setRecoveryCodes(res.recoveryCodes);
        setStage("recovery");
        return;
      }

      holdRedirectRef.current = false;
      setLocation("/");
    } catch (err: any) {
      holdRedirectRef.current = false;
      const msg = String(err?.message || "").toLowerCase();
      setError(mapLoginError(err));
      if (msg.includes("expired") || msg.includes("too many")) {
        setTimeout(() => {
          setChallenge(null);
          setSetupData(null);
          setCode("");
          setStage("credentials");
        }, 1800);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendEmailCode = async () => {
    if (!challenge?.challengeToken || sendingEmailCode) return;
    setError("");
    setInfo("");
    setSendingEmailCode(true);
    try {
      const res = await sendAdminTwoFactorEmailCode(challenge.challengeToken);
      setUseRecoveryMode(false);
      setCode("");
      setInfo(`تم إرسال رمز مكون من 6 أرقام إلى ${res.maskedEmail}`);
    } catch (err: any) {
      setError(mapLoginError(err));
    } finally {
      setSendingEmailCode(false);
    }
  };

  const handleCopyText = async (value: string, which: "secret" | "recovery") => {
    try {
      await navigator.clipboard.writeText(value);
      if (which === "secret") {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 1800);
      } else {
        setCopiedRecovery(true);
        setTimeout(() => setCopiedRecovery(false), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadRecoveryCodes = () => {
    const content = [
      "Diriyah Panel - 2FA Recovery Codes",
      `Account: ${email}`,
      `Generated: ${new Date().toISOString()}`,
      "",
      ...recoveryCodes,
      "",
      "Each recovery code can only be used once.",
    ].join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "diriyah-2fa-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="admin-panel-root min-h-screen relative bg-[#f1f5f9] flex items-center justify-center p-4 sm:p-8"
      dir="rtl"
    >
      <div
        className="relative z-10 w-full animate-fade-in"
        style={{ maxWidth: stage === "setup" || stage === "recovery" ? "29.5rem" : "26.5rem" }}
      >
        <div
          className="bg-white border border-[#e2e8f0] rounded-2xl p-6 sm:p-8 shadow-[0_20px_50px_rgba(15,23,42,0.08)]"
          style={{ boxSizing: "border-box" }}
        >
          {stage === "credentials" && (
            <>
              <div className="text-center mb-7">
                <div className="w-12 h-12 bg-gradient-to-br from-[#0f172a] to-[#1e293b] rounded-2xl shadow-sm flex items-center justify-center mx-auto mb-4 text-white">
                  <svg
                    viewBox="0 0 24 24"
                    className="w-6 h-6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3l3.5 2.5 3 1.5-1 4.5-2.5 3.5-3 3.5-3-3.5-2.5-3.5-1-4.5 3-1.5L12 3z" />
                    <circle cx="9.5" cy="10" r="0.8" fill="currentColor" />
                    <circle cx="14.5" cy="10" r="0.8" fill="currentColor" />
                    <path d="M10 14h4" />
                  </svg>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-[#0f172a] tracking-tight">
                  تسجيل الدخول
                </h1>
                <p
                  className="text-[#64748b] mt-1 text-xs font-medium tracking-tight"
                  style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans Arabic', sans-serif" }}
                >
                  Diriyah Panel · لوحة تحكم الدرعية
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-[#334155] text-xs font-semibold">البريد الإلكتروني</Label>
                  <div className="relative">
                    <Mail className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94a3b8]" />
                    <Input
                      type="email"
                      name="email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value.slice(0, 120))}
                      maxLength={120}
                      className="h-10.5 bg-[#f8fafc] border-[#e2e8f0] text-[#0f172a] pr-9 text-sm placeholder:text-[#94a3b8] focus:bg-white focus:border-[#1849c6] rounded-xl transition"
                      placeholder="admin@example.com"
                      required
                      data-testid="input-login-email"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[#334155] text-xs font-semibold">كلمة المرور</Label>
                  <div className="relative">
                    <Lock className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94a3b8]" />
                    <Input
                      type="password"
                      name="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value.slice(0, 128))}
                      maxLength={128}
                      className="h-10.5 bg-[#f8fafc] border-[#e2e8f0] text-[#0f172a] pr-9 text-sm placeholder:text-[#94a3b8] focus:bg-white focus:border-[#1849c6] rounded-xl transition"
                      placeholder="••••••••"
                      required
                      data-testid="input-login-password"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-[#475569] pt-1">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded border-[#cbd5e1] accent-[#1849c6] cursor-pointer"
                    data-testid="checkbox-remember-session"
                  />
                  <span>حفظ جلسة تسجيل الدخول</span>
                </label>

                {error && (
                  <p
                    className="text-red-600 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 text-xs text-center"
                    data-testid="error-login"
                  >
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-10.5 bg-gradient-to-r from-[#1d4ed8] to-[#1e40af] hover:from-[#1e40af] hover:to-[#1e3a8a] text-white rounded-xl text-sm font-semibold shadow-[0_6px_16px_rgba(24,73,198,0.22)] transition"
                  data-testid="button-login-submit"
                >
                  {loading ? "جاري التحقق..." : "متابعة"}
                </Button>
              </form>
            </>
          )}

          {stage === "setup" && setupData && (
            <>
              <div className="text-center mb-5">
                <div className="w-12 h-12 bg-[#1849c6]/10 text-[#1849c6] rounded-full flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h1 className="text-lg sm:text-xl font-bold text-gray-900">
                  إعداد التحقق بخطوتين
                </h1>
                <p className="text-gray-500 mt-1 text-xs leading-relaxed">
                  امسح رمز الاستجابة السريعة باستخدام تطبيق المصادقة (Google Authenticator أو Authy) لحساب{" "}
                  <span className="font-mono text-gray-700" dir="ltr">
                    {setupData.maskedEmail}
                  </span>
                </p>
              </div>

              <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-4 flex flex-col items-center gap-3">
                <div className="bg-white p-2.5 rounded-xl border border-gray-200 shadow-2xs">
                  <img
                    src={setupData.qrDataUrl}
                    alt="رمز QR لإعداد التحقق بخطوتين"
                    className="w-44 h-44 block"
                    data-testid="img-2fa-qr"
                  />
                </div>
                <div className="w-full space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-gray-500">
                    <span>أو أدخل المفتاح يدوياً:</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(setupData.secret, "secret")}
                      className="inline-flex items-center gap-1 text-[#1849c6] hover:underline font-medium cursor-pointer"
                    >
                      {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedSecret ? "تم النسخ" : "نسخ المفتاح"}
                    </button>
                  </div>
                  <div
                    dir="ltr"
                    className="bg-white border border-gray-200 rounded-lg px-3 py-2 font-mono text-xs text-gray-800 text-center tracking-wider break-all select-all"
                    data-testid="text-2fa-secret"
                  >
                    {setupData.secret}
                  </div>
                </div>
              </div>

              <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-gray-700 text-xs font-semibold">
                    أدخل الرمز المكون من 6 أرقام من التطبيق
                  </Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    dir="ltr"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    maxLength={6}
                    placeholder="000000"
                    className="h-11 bg-gray-50/70 border-gray-200 text-gray-900 text-center font-mono text-lg tracking-[0.35em] placeholder:text-gray-300 focus:border-[#1849c6]"
                    required
                    autoFocus
                    data-testid="input-login-2fa-code"
                  />
                </div>

                {error && (
                  <p
                    className="text-red-600 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 text-xs text-center"
                    data-testid="error-login"
                  >
                    {error}
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  <Button
                    type="submit"
                    disabled={loading || code.length < 6}
                    className="w-full h-10.5 bg-gradient-to-r from-[#1d4ed8] to-[#1e40af] hover:from-[#1e40af] hover:to-[#1e3a8a] text-white rounded-xl text-sm font-semibold shadow-[0_6px_16px_rgba(24,73,198,0.22)] transition"
                    data-testid="button-verify-2fa"
                  >
                    {loading ? "جاري التفعيل..." : "تفعيل وإتمام الدخول"}
                  </Button>
                  <button
                    type="button"
                    onClick={resetToCredentials}
                    className="w-full h-9 text-xs text-gray-500 hover:text-gray-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>العودة لتسجيل الدخول</span>
                  </button>
                </div>
              </form>
            </>
          )}

          {stage === "verify" && challenge && (
            <>
              <div className="text-center mb-6">
                <div className="w-12 h-12 bg-[#1849c6]/10 text-[#1849c6] rounded-full flex items-center justify-center mx-auto mb-3">
                  <KeyRound className="w-6 h-6" />
                </div>
                <h1 className="text-lg sm:text-xl font-bold text-gray-900">التحقق بخطوتين</h1>
                <p className="text-gray-500 mt-1 text-xs leading-relaxed">
                  {useRecoveryMode
                    ? "أدخل أحد رموز الاسترداد الاحتياطية لمرة واحدة"
                    : "أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة للحساب"}
                  {!useRecoveryMode && (
                    <span className="block font-mono text-gray-700 mt-0.5" dir="ltr">
                      {challenge.maskedEmail}
                    </span>
                  )}
                </p>
              </div>

              <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-gray-700 text-xs font-semibold">
                    {useRecoveryMode ? "رمز الاسترداد" : "رمز التحقق"}
                  </Label>
                  <Input
                    type="text"
                    inputMode={useRecoveryMode ? "text" : "numeric"}
                    autoComplete="one-time-code"
                    dir="ltr"
                    value={code}
                    onChange={(e) => {
                      if (useRecoveryMode) {
                        setCode(
                          e.target.value
                            .toUpperCase()
                            .replace(/[^A-Z0-9-]/g, "")
                            .slice(0, 12)
                        );
                      } else {
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                      }
                    }}
                    maxLength={useRecoveryMode ? 12 : 6}
                    placeholder={useRecoveryMode ? "XXXX-XXXX" : "000000"}
                    className={`h-11 bg-gray-50/70 border-gray-200 text-gray-900 text-center font-mono text-lg placeholder:text-gray-300 focus:border-[#1849c6] ${
                      useRecoveryMode ? "tracking-[0.2em]" : "tracking-[0.35em]"
                    }`}
                    required
                    autoFocus
                    data-testid="input-login-2fa-code"
                  />
                </div>

                {info && (
                  <p className="text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs text-center">
                    {info}
                  </p>
                )}

                {error && (
                  <p
                    className="text-red-600 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 text-xs text-center"
                    data-testid="error-login"
                  >
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={loading || (useRecoveryMode ? code.trim().length < 8 : code.length < 6)}
                  className="w-full h-10.5 bg-gradient-to-r from-[#1d4ed8] to-[#1e40af] hover:from-[#1e40af] hover:to-[#1e3a8a] text-white rounded-xl text-sm font-semibold shadow-[0_6px_16px_rgba(24,73,198,0.22)] transition"
                  data-testid="button-verify-2fa"
                >
                  {loading ? "جاري التحقق..." : "تحقق ودخول"}
                </Button>

                <div className="pt-1 flex flex-col gap-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryMode((prev) => !prev);
                      setCode("");
                      setError("");
                    }}
                    className="text-xs text-[#1849c6] hover:underline font-medium cursor-pointer"
                    data-testid="toggle-recovery-mode"
                  >
                    {useRecoveryMode
                      ? "استخدام رمز تطبيق المصادقة"
                      : `استخدام رمز استرداد احتياطي (${challenge.remainingRecoveryCodes} متبقي)`}
                  </button>

                  {challenge.emailOtpAvailable && (
                    <button
                      type="button"
                      disabled={sendingEmailCode}
                      onClick={() => void handleSendEmailCode()}
                      className="text-xs text-gray-600 hover:text-gray-900 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${sendingEmailCode ? "animate-spin" : ""}`} />
                      <span>إرسال رمز تحقق إلى البريد الإلكتروني</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={resetToCredentials}
                    className="text-xs text-gray-500 hover:text-gray-800 inline-flex items-center justify-center gap-1.5 cursor-pointer pt-1"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>تسجيل الدخول بحساب آخر</span>
                  </button>
                </div>
              </form>
            </>
          )}

          {stage === "recovery" && (
            <>
              <div className="text-center mb-5">
                <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h1 className="text-lg sm:text-xl font-bold text-gray-900">
                  تم تفعيل التحقق بخطوتين
                </h1>
                <p className="text-gray-500 mt-1 text-xs leading-relaxed">
                  احفظ رموز الاسترداد الاحتياطية التالية في مكان آمن. يُستخدم كل رمز لمرة واحدة فقط في حال فقدان تطبيق المصادقة.
                </p>
              </div>

              <div
                className="grid grid-cols-2 gap-2 bg-gray-50 border border-gray-200 rounded-xl p-3.5 mb-4"
                dir="ltr"
                data-testid="recovery-codes-list"
              >
                {recoveryCodes.map((rc) => (
                  <div
                    key={rc}
                    className="bg-white border border-gray-200 rounded-lg py-2 px-2.5 text-center font-mono text-xs font-semibold text-gray-800 tracking-wider select-all"
                  >
                    {rc}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 mb-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCopyText(recoveryCodes.join("\n"), "recovery")}
                  className="h-9 text-xs border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl"
                >
                  {copiedRecovery ? (
                    <Check className="w-3.5 h-3.5 ml-1.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 ml-1.5" />
                  )}
                  {copiedRecovery ? "تم النسخ" : "نسخ الرموز"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDownloadRecoveryCodes}
                  className="h-9 text-xs border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl"
                >
                  <Download className="w-3.5 h-3.5 ml-1.5" />
                  تنزيل ملف
                </Button>
              </div>

              <Button
                type="button"
                onClick={() => {
                  holdRedirectRef.current = false;
                  setLocation("/");
                }}
                className="w-full h-10.5 bg-gradient-to-r from-[#1d4ed8] to-[#1e40af] hover:from-[#1e40af] hover:to-[#1e3a8a] text-white rounded-xl text-sm font-semibold shadow-[0_6px_16px_rgba(24,73,198,0.22)] transition"
                data-testid="button-recovery-continue"
              >
                حفظ والمتابعة للوحة التحكم
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
