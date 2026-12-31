import { describe, expect, it, vi, beforeEach } from "vitest";
import express from "express";
import { createServer } from "node:http";
import {
  buildOtpAuthUri,
  buildQrCodeDataUrl,
  consumeRecoveryCode,
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  generateEmailOtp,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  maskEmailAddress,
  verifyEmailOtp,
  verifyTotpCode,
} from "./two-factor";

const fake = vi.hoisted(() => {
  const rows = new Map<string, { id: string; data: any; updated_at?: string }>();
  const key = (table: string, id: string) => `${table}:${id}`;
  const from = (table: string) => {
    const query: any = {
      select: () => query,
      eq: (_column: string, id: string) => {
        query.id = id;
        return query;
      },
      order: () => query,
      range: () => query,
      maybeSingle: async () => ({
        data: query.id ? rows.get(key(table, query.id)) ?? null : null,
        error: null,
      }),
      upsert: async (row: { id: string; data: any; updated_at?: string }) => {
        rows.set(key(table, row.id), row);
        return { error: null };
      },
      delete: () => ({
        eq: async (_column: string, id: string) => {
          rows.delete(key(table, id));
          return { error: null };
        },
      }),
      then: (resolve: (value: any) => void) => {
        const prefix = `${table}:`;
        const matching = Array.from(rows.entries())
          .filter(([k]) => k.startsWith(prefix))
          .map(([, v]) => v);
        resolve({ data: matching, error: null });
      },
    };
    return query;
  };
  return {
    rows,
    from,
    auth: {
      signInWithPassword: vi.fn(),
      getUser: vi.fn(),
      admin: { getUserById: vi.fn() },
    },
  };
});

vi.mock("./supabase", () => ({
  serverSupabase: fake,
  createSupabaseAuthClient: () => ({ auth: fake.auth }),
}));

import { registerRoutes } from "./routes";

describe("Two-Factor Authentication module", () => {
  it("encrypts and decrypts TOTP secrets with AES-256-GCM", () => {
    const secret = generateTotpSecret();
    expect(secret.length).toBeGreaterThanOrEqual(32);
    const encrypted = encryptTwoFactorSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptTwoFactorSecret(encrypted)).toBe(secret);
  });

  it("verifies TOTP codes and prevents replay in the same time window", () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);

    const first = verifyTotpCode(secret, code, { timestampMs: now });
    expect(first.valid).toBe(true);
    expect(typeof first.matchedStep).toBe("number");

    const replay = verifyTotpCode(secret, code, {
      timestampMs: now,
      lastUsedStep: first.matchedStep,
    });
    expect(replay.valid).toBe(false);
  });

  it("generates and consumes single-use backup recovery codes", () => {
    const { plainCodes, hashedCodes } = generateRecoveryCodes(4);
    expect(plainCodes).toHaveLength(4);
    expect(hashedCodes).toHaveLength(4);

    const target = plainCodes[1];
    const first = consumeRecoveryCode(hashedCodes, target.toLowerCase().replace("-", ""));
    expect(first.valid).toBe(true);
    expect(first.remaining).toHaveLength(3);

    const second = consumeRecoveryCode(first.remaining, target);
    expect(second.valid).toBe(false);
  });

  it("validates email OTP and QR data URL generation", async () => {
    const otp = generateEmailOtp();
    expect(verifyEmailOtp(otp, otp.code, Date.now())).toBe(true);
    expect(verifyEmailOtp(otp, "000000", Date.now())).toBe(otp.code === "000000");
    expect(verifyEmailOtp(otp, otp.code, otp.expiresAt + 1000)).toBe(false);

    const uri = buildOtpAuthUri("admin@example.com", "JBSWY3DPEHPK3PXP");
    expect(uri).toContain("otpauth://totp/");
    const qr = await buildQrCodeDataUrl(uri);
    expect(qr.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(maskEmailAddress("admin@example.com")).toBe("ad***@example.com");
  });
});

describe("Admin 2-step verification routes", () => {
  beforeEach(() => {
    delete process.env.ADMIN_EMAILS;
    delete process.env.ADMIN_EMAIL;
    fake.rows.clear();
    fake.auth.signInWithPassword.mockReset();
    fake.auth.getUser.mockReset();
  });

  async function startTestApp() {
    const app = express();
    app.use(express.json());
    const server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { server, base: `http://127.0.0.1:${port}` };
  }

  it("requires 2FA setup on first login, isolates challenge tokens, and issues session cookie after verification", async () => {
    fake.auth.admin.getUserById.mockResolvedValue({
      data: {
        user: {
          id: "11111111-1111-1111-1111-111111111111",
          email: "admin@example.com",
          app_metadata: { role: "admin" },
        },
      },
      error: null,
    });
    fake.auth.getUser.mockResolvedValue({ data: { user: null }, error: { message: "Invalid" } });
    fake.auth.signInWithPassword.mockResolvedValue({
      data: {
        session: { access_token: "raw-supabase-step1-token" },
        user: {
          id: "11111111-1111-1111-1111-111111111111",
          email: "admin@example.com",
          app_metadata: { role: "admin" },
        },
      },
      error: null,
    });

    const { server, base } = await startTestApp();
    try {
      // Step 1: password login returns challenge, NOT session cookie or accessToken
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@example.com", password: "secret" }),
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.headers.get("set-cookie")).toBeNull();
      const loginJson = await loginRes.json();
      expect(loginJson.data.requiresTwoFactor).toBe(true);
      expect(loginJson.data.setupRequired).toBe(true);
      expect(loginJson.data.accessToken).toBeUndefined();
      const challengeToken = loginJson.data.challengeToken;
      expect(typeof challengeToken).toBe("string");

      // Challenge token must NOT grant access to protected dashboard routes
      const dbWithChallenge = await fetch(`${base}/api/db/pays`, {
        headers: { authorization: `Bearer ${challengeToken}` },
      });
      expect(dbWithChallenge.status).toBe(401);

      // Step 2A: initialize 2FA setup using challenge token
      const setupRes = await fetch(`${base}/api/auth/2fa/setup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken }),
      });
      expect(setupRes.status).toBe(200);
      const setupJson = await setupRes.json();
      expect(setupJson.data.secret).toBeTruthy();
      expect(setupJson.data.qrDataUrl).toContain("data:image/svg+xml;base64,");

      // Wrong 6-digit code fails
      const badVerify = await fetch(`${base}/api/auth/2fa/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken, code: "000000" }),
      });
      if (generateTotpCode(setupJson.data.secret) !== "000000") {
        expect(badVerify.status).toBe(401);
      }

      // Valid TOTP activates 2FA and issues real session cookie + recovery codes
      const validCode = generateTotpCode(setupJson.data.secret);
      const verifyRes = await fetch(`${base}/api/auth/2fa/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken, code: validCode, rememberMe: true }),
      });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.headers.get("set-cookie")).toContain("sb-access-token=");
      expect(verifyRes.headers.get("set-cookie")).toContain("HttpOnly");
      const verifyJson = await verifyRes.json();
      expect(verifyJson.data.setupCompleted).toBe(true);
      expect(verifyJson.data.recoveryCodes).toHaveLength(8);
      const sessionToken = verifyJson.data.accessToken;
      expect(sessionToken).toBeTruthy();

      // Replaying same challengeToken fails
      const replayChallenge = await fetch(`${base}/api/auth/2fa/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken, code: validCode }),
      });
      expect(replayChallenge.status).toBe(401);

      // Admin session token works for 2FA status & hides admin_2fa_* from /api/db/settings
      const statusRes = await fetch(`${base}/api/auth/2fa/status`, {
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      expect(statusRes.status).toBe(200);
      const statusJson = await statusRes.json();
      expect(statusJson.data.enabled).toBe(true);
      expect(statusJson.data.remainingRecoveryCodes).toBe(8);

      const settingsListRes = await fetch(`${base}/api/db/settings`, {
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      expect(settingsListRes.status).toBe(200);
      const settingsList = await settingsListRes.json();
      expect(settingsList.data).toEqual([]);

      const direct2faRead = await fetch(
        `${base}/api/db/settings/admin_2fa_11111111-1111-1111-1111-111111111111`,
        { headers: { authorization: `Bearer ${sessionToken}` } },
      );
      expect(direct2faRead.status).toBe(403);

      // Subsequent login requires verify (setupRequired: false) and supports recovery code
      const login2Res = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@example.com", password: "secret" }),
      });
      const login2Json = await login2Res.json();
      expect(login2Json.data.setupRequired).toBe(false);
      const challenge2 = login2Json.data.challengeToken;

      // Enrolled user cannot re-run /setup using a challenge token
      const blockedSetup = await fetch(`${base}/api/auth/2fa/setup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeToken: challenge2 }),
      });
      expect(blockedSetup.status).toBe(403);

      // Recovery code login works once
      const recoveryRes = await fetch(`${base}/api/auth/2fa/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: challenge2,
          code: verifyJson.data.recoveryCodes[0],
          isRecoveryCode: true,
        }),
      });
      expect(recoveryRes.status).toBe(200);
      const recoveryJson = await recoveryRes.json();
      expect(recoveryJson.data.remainingRecoveryCodes).toBe(7);

      // admin_access setting cannot be accessed via generic /api/db/settings
      const directAccessRead = await fetch(
        `${base}/api/db/settings/admin_access`,
        { headers: { authorization: `Bearer ${sessionToken}` } },
      );
      expect(directAccessRead.status).toBe(403);
    } finally {
      server.close();
    }
  });

  it("restricts login strictly to allowed admin emails", async () => {
    process.env.ADMIN_EMAILS = "boss@diriyah.sa";
    fake.auth.signInWithPassword.mockImplementation(async ({ email }: { email: string }) => ({
      data: {
        session: { access_token: "token" },
        user: {
          id: "22222222-2222-2222-2222-222222222222",
          email,
          app_metadata: { role: "admin" },
        },
      },
      error: null,
    }));

    const { server, base } = await startTestApp();
    try {
      const deniedRes = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "other-user@diriyah.sa", password: "secret" }),
      });
      expect(deniedRes.status).toBe(403);

      const allowedRes = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "BOSS@diriyah.sa", password: "secret" }),
      });
      expect(allowedRes.status).toBe(200);
      const allowedJson = await allowedRes.json();
      expect(allowedJson.data.requiresTwoFactor).toBe(true);
    } finally {
      server.close();
    }
  });
});
