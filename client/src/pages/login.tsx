import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { auth, loginWithEmail, onAuthStateChanged } from "@/lib/firebase";
import {
  getSavedAdminEmail,
  getStoredAccessToken,
  getStoredAdminUser,
  setSavedAdminEmail,
} from "@/lib/auth-transport";
import { Lock, Mail } from "lucide-react";

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState(() => getSavedAdminEmail());
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (getStoredAdminUser() && getStoredAccessToken()) {
      setLocation("/");
      return;
    }
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u) {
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
      return "انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول";
    }
    if (
      err?.code === "auth/invalid-credential" ||
      msg.includes("invalid login") ||
      msg.includes("invalid")
    ) {
      return "البريد الإلكتروني أو كلمة المرور غير صحيحة";
    }
    if (msg.includes("email not confirmed")) {
      return "البريد الإلكتروني لم يتم تأكيده";
    }
    if (msg.includes("administrator")) {
      return "هذا الحساب لا يملك صلاحية الدخول للوحة التحكم";
    }
    return "حدث خطأ، يرجى المحاولة مرة أخرى";
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError("");
    setLoading(true);

    try {
      await loginWithEmail(email, password, rememberMe);
      if (rememberMe) {
        setSavedAdminEmail(email);
      } else {
        setSavedAdminEmail(null);
      }
      setLocation("/");
    } catch (err: any) {
      setError(mapLoginError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="admin-panel-root min-h-screen relative bg-[#f1f5f9] flex items-center justify-center p-4 sm:p-8"
      dir="rtl"
    >
      <div
        className="relative z-10 w-full animate-fade-in"
        style={{ maxWidth: "26.5rem" }}
      >
        <div
          className="bg-white border border-[#e2e8f0] rounded-2xl p-6 sm:p-8 shadow-[0_20px_50px_rgba(15,23,42,0.08)]"
          style={{ boxSizing: "border-box" }}
        >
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
              style={{
                fontFamily:
                  "'Plus Jakarta Sans', 'IBM Plex Sans Arabic', sans-serif",
              }}
            >
              Diriyah Panel · لوحة تحكم الدرعية
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-[#334155] text-xs font-semibold">
                البريد الإلكتروني
              </Label>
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
              <Label className="text-[#334155] text-xs font-semibold">
                كلمة المرور
              </Label>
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
              {loading ? "جاري التحقق..." : "تسجيل الدخول"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
