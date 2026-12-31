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

describe("Admin single-step authentication routes", () => {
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

  it("issues session cookie and access token directly after password login without 2FA", async () => {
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
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@example.com", password: "secret", rememberMe: true }),
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.headers.get("set-cookie")).toContain("sb-access-token=");
      expect(loginRes.headers.get("set-cookie")).toContain("HttpOnly");
      const loginJson = await loginRes.json();
      expect(loginJson.data.requiresTwoFactor).toBeUndefined();
      expect(loginJson.data.user.email).toBe("admin@example.com");
      const sessionToken = loginJson.data.accessToken;
      expect(typeof sessionToken).toBe("string");
      expect(sessionToken.length).toBeGreaterThan(10);

      // Session token immediately grants access to protected dashboard routes
      const dbRes = await fetch(`${base}/api/db/pays`, {
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      expect(dbRes.status).toBe(200);

      // Protected admin settings remain inaccessible via generic /api/db/settings
      const direct2faRead = await fetch(
        `${base}/api/db/settings/admin_2fa_11111111-1111-1111-1111-111111111111`,
        { headers: { authorization: `Bearer ${sessionToken}` } },
      );
      expect(direct2faRead.status).toBe(403);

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
      expect(allowedJson.data.accessToken).toBeTruthy();
      expect(allowedJson.data.user.email).toBe("boss@diriyah.sa");
    } finally {
      server.close();
    }
  });
});
