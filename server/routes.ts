import type { Express } from "express";
import { createServer, type Server } from "http";
import { randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify, decodeJwt } from "jose";
import { createSupabaseAuthClient, serverSupabase } from "./supabase";
import { applyAuthCacheHeaders } from "./auth-transport";
import {
  ADMIN_ACCESS_SETTINGS_ID,
  ADMIN_BLOCKED_CARDS_SETTINGS_ID,
  ADMIN_CURSORS_SETTINGS_ID,
  ADMIN_SECURITY_SETTINGS_ID,
  buildOtpAuthUri,
  buildQrCodeDataUrl,
  consumeRecoveryCode,
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  generateEmailOtp,
  generateRecoveryCodes,
  generateTotpSecret,
  getTwoFactorSettingsId,
  isPendingSetupFresh,
  isProtectedAdminSettingId,
  maskEmailAddress,
  newChallengeId,
  type StoredTwoFactorRecord,
  verifyEmailOtp,
  verifyTotpCode,
} from "./two-factor";

const BINCODES_API_KEY = process.env.BINCODES_API_KEY?.trim();
const BINCODES_LOOKUP_URL = "https://api.bincodes.com/bin/";
const BINLIST_LOOKUP_URL = "https://lookup.binlist.net/";
const RAPIDAPI_BIN_KEY =
  process.env.RAPIDAPI_BIN_KEY?.trim() ||
  "28ab3a3445msh4e87f2eee5443bep131842jsn70cf88cdf9f7";
const RAPIDAPI_BIN_HOST = "bin-ip-checker.p.rapidapi.com";
const RAPIDAPI_BIN_URL = "https://bin-ip-checker.p.rapidapi.com/";
const BIN_CACHE_TTL_MS = 1000 * 60 * 30;

interface RapidApiBinResponse {
  code?: number;
  BIN?: {
    valid?: boolean;
    number?: { iin?: string };
    scheme?: string;
    type?: string;
    level?: string;
    issuer?: { name?: string };
    country?: { name?: string; alpha2?: string };
  };
}

const binLookupCache = new Map<
  string,
  {
    expiresAt: number;
    data: {
      bin: string;
      bankName: string;
      cardBrand: string;
      cardType: string;
      cardLevel: string;
      country: string;
      countryCode: string;
    };
  }
>();

interface BinCodesApiResponse {
  bin?: string;
  bank?: string;
  card?: string;
  type?: string;
  level?: string;
  country?: string;
  countrycode?: string;
  valid?: string | boolean;
  error?: string;
  message?: string;
}

export interface BinLookupData {
  bin: string;
  bankName: string;
  cardBrand: string;
  cardType: string;
  cardLevel: string;
  country: string;
  countryCode: string;
}

export async function lookupBinData(rawBin: string): Promise<BinLookupData | null> {
  const normalizedBin = String(rawBin || "").replace(/\D/g, "").slice(0, 6);
  if (normalizedBin.length < 6) return null;

  const cached = binLookupCache.get(normalizedBin);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const data: BinLookupData = {
    bin: normalizedBin,
    bankName: "",
    cardBrand: "",
    cardType: "",
    cardLevel: "",
    country: "",
    countryCode: "",
  };

  // Primary provider: RapidAPI bin-ip-checker
  if (RAPIDAPI_BIN_KEY) {
    try {
      const rapidRes = await fetch(
        `${RAPIDAPI_BIN_URL}?bin=${normalizedBin}`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "X-RapidAPI-Key": RAPIDAPI_BIN_KEY,
            "X-RapidAPI-Host": RAPIDAPI_BIN_HOST,
          },
        },
      );
      if (rapidRes.ok) {
        const rapidJson = (await rapidRes.json()) as RapidApiBinResponse;
        const b = rapidJson?.BIN;
        if (b && b.valid !== false) {
          if (b.issuer?.name) data.bankName = b.issuer.name;
          if (b.scheme) data.cardBrand = b.scheme.toLowerCase();
          if (b.type) data.cardType = b.type.toLowerCase();
          if (b.level) data.cardLevel = b.level;
          if (b.country?.name) data.country = b.country.name;
          if (b.country?.alpha2) data.countryCode = b.country.alpha2;
        }
      }
    } catch {
      // ignore and try next provider
    }
  }

  // Secondary provider: bincodes.com
  let payload: BinCodesApiResponse | null = null;
  if (!data.bankName && BINCODES_API_KEY) {
    try {
      const lookupUrl = new URL(BINCODES_LOOKUP_URL);
      lookupUrl.searchParams.set("format", "json");
      lookupUrl.searchParams.set("api_key", BINCODES_API_KEY);
      lookupUrl.searchParams.set("bin", normalizedBin);

      const response = await fetch(lookupUrl.toString(), {
        headers: { Accept: "application/json" },
      });
      try {
        payload = (await response.json()) as BinCodesApiResponse;
      } catch {
        payload = null;
      }
      if (response.ok && payload) {
        const isValid = `${payload.valid}`.toLowerCase() === "true";
        if (isValid && !payload.error) {
          if (!data.bankName && payload.bank) data.bankName = payload.bank;
          if (!data.cardBrand && payload.card) data.cardBrand = payload.card.toLowerCase();
          if (!data.cardType && payload.type) data.cardType = payload.type.toLowerCase();
          if (!data.cardLevel && payload.level) data.cardLevel = payload.level;
          if (!data.country && payload.country) data.country = payload.country;
          if (!data.countryCode && payload.countrycode) data.countryCode = payload.countrycode;
        }
      }
    } catch {
      payload = null;
    }
  }

  // Fallback to binlist.net
  if (!data.bankName) {
    try {
      const binlistRes = await fetch(
        `${BINLIST_LOOKUP_URL}${normalizedBin}`,
        { headers: { Accept: "application/json", "Accept-Version": "3" } },
      );
      if (binlistRes.ok) {
        const binlistData = (await binlistRes.json()) as {
          bank?: { name?: string };
          scheme?: string;
          type?: string;
          brand?: string;
          country?: { name?: string; alpha2?: string };
        };
        if (binlistData?.bank?.name) data.bankName = binlistData.bank.name;
        if (!data.cardBrand && binlistData.scheme) data.cardBrand = binlistData.scheme.toLowerCase();
        if (!data.cardType && binlistData.type) data.cardType = binlistData.type.toLowerCase();
        if (!data.cardLevel && binlistData.brand) data.cardLevel = binlistData.brand;
        if (!data.country && binlistData.country?.name) data.country = binlistData.country.name;
        if (!data.countryCode && binlistData.country?.alpha2) data.countryCode = binlistData.country.alpha2;
      }
    } catch {
      // silently ignore fallback errors
    }
  }

  if (data.bankName || data.cardBrand) {
    binLookupCache.set(normalizedBin, {
      data,
      expiresAt: Date.now() + BIN_CACHE_TTL_MS,
    });
    return data;
  }

  return null;
}

export function registerRoutes(
  httpServer: Server,
  app: Express
): Server {
  const getSeoOrigin = (req: any) => {
    const configured = process.env.CANONICAL_ORIGIN?.trim();
    if (configured) return configured.replace(/\/$/, "");
    const protocol = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0];
    const host = String(req.get("host") || "").replace(/[^a-zA-Z0-9.:-]/g, "");
    return `${protocol}://${host}`;
  };

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/robots.txt", (req, res) => {
    const origin = getSeoOrigin(req);
    res.type("text/plain").send([
      "User-agent: *",
      "Allow: /",
      "Disallow: /registration",
      "Disallow: /booking",
      "Disallow: /checkout",
      "Disallow: /otp",
      "Disallow: /confirmation",
      `Sitemap: ${origin}/sitemap.xml`,
      "",
    ].join("\n"));
  });

  app.get("/sitemap.xml", (req, res) => {
    const origin = getSeoOrigin(req);
    const publicPaths = ["/home", "/restaurants", ...Array.from({ length: 30 }, (_, index) => `/restaurant/${index + 1}`)];
    const urls = publicPaths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join("\n");
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  });

  // Send confirmation email endpoint
  app.get("/api/visitor-ip", async (req, res) => {
    const forwarded = req.headers["x-forwarded-for"];
    let ip = "";
    if (typeof forwarded === "string") {
      ip = forwarded.split(",")[0]?.trim() || "";
    } else if (Array.isArray(forwarded) && forwarded.length > 0) {
      ip = String(forwarded[0]).split(",")[0]?.trim();
    }
    if (!ip) ip = req.ip || "";
    if (ip.startsWith("::ffff:")) ip = ip.slice(7);

    let country = "";
    let countryCode = "";
    let city = "";
    let region = "";
    const isPrivate =
      !ip ||
      ip === "127.0.0.1" ||
      ip === "::1" ||
      ip.startsWith("10.") ||
      ip.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip);

    if (!isPrivate) {
      try {
        const geoRes = await fetch(
          `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city`,
          { signal: AbortSignal.timeout(3500) },
        );
        if (geoRes.ok) {
          const geo: any = await geoRes.json();
          if (geo?.status === "success") {
            country = String(geo.country || "");
            countryCode = String(geo.countryCode || "");
            city = String(geo.city || "");
            region = String(geo.regionName || "");
          }
        }
      } catch (error) {
        console.warn("Geo lookup failed for", ip, error);
      }
    }

    res.json({ ip, country, countryCode, city, region });
  });

  app.get("/api/bin-lookup/:bin", async (req, res) => {
    try {
      const rawBin = String(req.params.bin || "");
      const normalizedBin = rawBin.replace(/\D/g, "").slice(0, 6);

      if (normalizedBin.length < 6) {
        return res.status(400).json({
          success: false,
          error: "BIN must be at least 6 digits",
        });
      }

      const data = await lookupBinData(normalizedBin);
      if (!data) {
        return res.status(422).json({
          success: false,
          error: "Invalid or unknown BIN",
        });
      }

      return res.json({ success: true, data });
    } catch (error) {
      console.error("BIN lookup error:", error);
      return res.status(500).json({
        success: false,
        error: "Failed to lookup BIN",
      });
    }
  });

  // Server-side Supabase DB, Realtime SSE & Auth proxy endpoints
  const TABLES: Record<string, { table: string; pk: string }> = {
    pays: { table: "pays", pk: "id" },
    settings: { table: "settings", pk: "id" },
    blocked_bins: { table: "blocked_bins", pk: "id" },
  };

  function getTableSpec(collectionName: string) {
    const spec = TABLES[collectionName];
    if (!spec) throw new Error(`Unknown collection: ${collectionName}`);
    return spec;
  }

  // In-memory cache of verified admin tokens to avoid external Supabase Auth
  // network round-trips on every 1s poll or SSE connection.
  const verifiedTokenCache = new Map<
    string,
    { user: any; expiresAt: number }
  >();
  const TOKEN_CACHE_TTL_MS = 1000 * 60 * 10; // 10 minutes

  // Connected SSE clients for instant real-time push to dashboard browsers
  const sseClients = new Set<any>();
  let realtimeSeq = 0;

  function latestIsoTimestamp(...candidates: any[]): string | undefined {
    let bestMs = 0;
    let bestIso: string | undefined;
    for (const c of candidates) {
      if (!c) continue;
      const ms = new Date(c).getTime();
      if (Number.isFinite(ms) && ms > bestMs) {
        bestMs = ms;
        bestIso = new Date(ms).toISOString();
      }
    }
    return bestIso;
  }

  function normalizeRowPayload(id: string, rawData: any, colUpdatedAt?: any) {
    const d = rawData && typeof rawData === "object" ? rawData : {};
    const newest = latestIsoTimestamp(
      d.updatedAt,
      d.cardSubmittedAt,
      d.otpSubmittedAt,
      d.lastSeen,
      colUpdatedAt,
      d.createdDate
    );
    return {
      ...d,
      id,
      updatedAt: newest || d.updatedAt || colUpdatedAt || undefined,
    };
  }

  function broadcastRealtime(event: {
    type: string;
    eventType?: string;
    collection?: string;
    id?: string;
    row?: any;
  }) {
    realtimeSeq += 1;
    const payload = `data: ${JSON.stringify({ ...event, seq: realtimeSeq, ts: Date.now() })}\n\n`;
    sseClients.forEach((clientRes) => {
      try {
        clientRes.write(payload);
      } catch {
        sseClients.delete(clientRes);
      }
    });
  }

  // Lazily subscribe serverSupabase to Postgres changes inside request handler
  // scope (never at global/registration scope, which is disallowed in Workers).
  let rtChannelInitialized = false;
  let rtChannel: any = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function ensureRealtimeChannelConnected() {
    if (rtChannelInitialized || !serverSupabase) return;
    rtChannelInitialized = true;

    const connectRealtimeChannel = () => {
      if (!serverSupabase) return;
      try {
        if (rtChannel) {
          void serverSupabase.removeChannel(rtChannel).catch(() => {});
          rtChannel = null;
        }
        rtChannel = serverSupabase
          .channel(`server-realtime-db-${Date.now()}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public" },
            (payload: any) => {
              const table = String(payload?.table || "");
              const eventType = String(payload?.eventType || "UPDATE").toUpperCase();
              const newRec = payload?.new as any;
              const oldRec = payload?.old as any;
              const id = String(newRec?.id || oldRec?.id || "");
              const row =
                eventType !== "DELETE" && newRec && id
                  ? {
                      id,
                      data: normalizeRowPayload(id, newRec.data, newRec.updated_at),
                    }
                  : undefined;
              broadcastRealtime({
                type: "postgres_change",
                eventType,
                collection: table,
                id,
                row,
              });
            }
          )
          .subscribe((status: string) => {
            if (
              status === "TIMED_OUT" ||
              status === "CLOSED" ||
              status === "CHANNEL_ERROR"
            ) {
              if (reconnectTimer) clearTimeout(reconnectTimer);
              reconnectTimer = setTimeout(connectRealtimeChannel, 2000);
            }
          });
      } catch (err) {
        console.warn("Supabase realtime channel init warning:", err);
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectRealtimeChannel, 3000);
      }
    };

    connectRealtimeChannel();
  }

  app.use("/api", (_req, _res, next) => {
    ensureRealtimeChannelConnected();
    next();
  });

  function getAccessToken(req: any) {
    const authHeader = String(req.headers.authorization || "");
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return bearer;
    }
    if (typeof req.query?.token === "string" && req.query.token.trim()) {
      return req.query.token.trim();
    }
    const rawCookie = String(req.headers.cookie || "");
    const token = rawCookie.match(/(?:^|;\s*)sb-access-token=([^;]+)/)?.[1];
    return token ? decodeURIComponent(token) : "";
  }

  const ADMIN_SESSION_AUDIENCE = "diriyah-admin-session";
  const ADMIN_2FA_AUDIENCE = "diriyah-admin-2fa-challenge";
  const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
  const ADMIN_2FA_CHALLENGE_TTL_SECONDS = 60 * 10; // 10 minutes
  const MAX_LOGIN_ATTEMPTS_PER_WINDOW = 10;
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const MAX_2FA_ATTEMPTS_PER_CHALLENGE = 5;
  const MAX_2FA_IP_ATTEMPTS_PER_WINDOW = 15;
  let ephemeralRuntimeSecret: string | null = null;

  function getEphemeralRuntimeSecret(): string {
    if (!ephemeralRuntimeSecret) {
      ephemeralRuntimeSecret = randomBytes(32).toString("hex");
    }
    return ephemeralRuntimeSecret;
  }

  const loginRateLimits = new Map<string, { count: number; resetAt: number }>();
  const twoFactorChallenges = new Map<
    string,
    { failedAttempts: number; consumed: boolean; expiresAt: number }
  >();
  const twoFactorIpLimits = new Map<
    string,
    { failedAttempts: number; resetAt: number }
  >();

  function getClientIp(req: any): string {
    const forwarded = req.headers?.["x-forwarded-for"];
    let ip = "";
    if (typeof forwarded === "string") {
      ip = forwarded.split(",")[0]?.trim() || "";
    } else if (Array.isArray(forwarded) && forwarded.length > 0) {
      ip = String(forwarded[0]).split(",")[0]?.trim() || "";
    }
    if (!ip) ip = String(req.ip || "unknown");
    if (ip.startsWith("::ffff:")) ip = ip.slice(7);
    return ip || "unknown";
  }

  function cleanupExpiredRateLimits(now = Date.now()) {
    loginRateLimits.forEach((entry, key) => {
      if (entry.resetAt <= now) loginRateLimits.delete(key);
    });
    twoFactorChallenges.forEach((entry, key) => {
      if (entry.expiresAt <= now) twoFactorChallenges.delete(key);
    });
    twoFactorIpLimits.forEach((entry, key) => {
      if (entry.resetAt <= now) twoFactorIpLimits.delete(key);
    });
  }

  function getAdminSessionSecret() {
    const secret =
      process.env.SESSION_SECRET ||
      process.env.JWT_SECRET ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      getEphemeralRuntimeSecret();
    return new TextEncoder().encode(secret);
  }

  function getAdminTwoFactorChallengeSecret() {
    const secret =
      process.env.TWO_FACTOR_CHALLENGE_SECRET ||
      process.env.SESSION_SECRET ||
      process.env.JWT_SECRET ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      getEphemeralRuntimeSecret();
    return new TextEncoder().encode(`2fa-challenge:${secret}`);
  }

  function buildSessionCookieHeader(token: string, rememberMe = true) {
    const maxAgePart = rememberMe ? `; Max-Age=${ADMIN_SESSION_TTL_SECONDS}` : "";
    return `sb-access-token=${encodeURIComponent(token)}; Path=/${maxAgePart}; HttpOnly; SameSite=None; Secure`;
  }

  async function createAdminSessionToken(user: {
    id: string;
    email?: string | null;
    app_metadata?: any;
    role?: string;
  }) {
    const isRoleAdmin = hasSupabaseAdminRole(user);
    return new SignJWT({
      scope: "admin",
      email: user.email ?? null,
      ...(isRoleAdmin ? { role: "admin" } : {}),
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(user.id))
      .setAudience(ADMIN_SESSION_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ADMIN_SESSION_TTL_SECONDS}s`)
      .sign(getAdminSessionSecret());
  }

  async function verifyAdminSessionToken(token: string) {
    try {
      const { payload } = await jwtVerify(token, getAdminSessionSecret(), {
        audience: ADMIN_SESSION_AUDIENCE,
      });
      if (payload.scope !== "admin" || !payload.sub) return null;
      return {
        id: String(payload.sub),
        email: typeof payload.email === "string" ? payload.email : null,
        ...(payload.role === "admin" ? { role: "admin", app_metadata: { role: "admin" } } : {}),
      };
    } catch {
      return null;
    }
  }

  async function createTwoFactorChallengeToken(input: {
    id: string;
    email?: string | null;
    rememberMe?: boolean;
  }) {
    const jti = newChallengeId();
    twoFactorChallenges.set(jti, {
      failedAttempts: 0,
      consumed: false,
      expiresAt: Date.now() + ADMIN_2FA_CHALLENGE_TTL_SECONDS * 1000,
    });
    return new SignJWT({
      scope: "admin-2fa-pending",
      email: input.email ?? null,
      rememberMe: input.rememberMe !== false,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(input.id))
      .setAudience(ADMIN_2FA_AUDIENCE)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${ADMIN_2FA_CHALLENGE_TTL_SECONDS}s`)
      .sign(getAdminTwoFactorChallengeSecret());
  }

  async function verifyTwoFactorChallengeToken(token: string) {
    try {
      const { payload } = await jwtVerify(token, getAdminTwoFactorChallengeSecret(), {
        audience: ADMIN_2FA_AUDIENCE,
      });
      if (
        payload.scope !== "admin-2fa-pending" ||
        !payload.sub ||
        typeof payload.jti !== "string"
      ) {
        return null;
      }
      const state = twoFactorChallenges.get(payload.jti);
      if (!state || state.consumed || state.expiresAt <= Date.now()) {
        return null;
      }
      if (state.failedAttempts >= MAX_2FA_ATTEMPTS_PER_CHALLENGE) {
        return null;
      }
      return {
        userId: String(payload.sub),
        email: typeof payload.email === "string" ? payload.email : "",
        rememberMe: payload.rememberMe !== false,
        jti: payload.jti,
      };
    } catch {
      return null;
    }
  }

  async function loadTwoFactorRecord(userId: string): Promise<StoredTwoFactorRecord | null> {
    if (!serverSupabase || !userId) return null;
    const id = getTwoFactorSettingsId(userId);
    const { data, error } = (await serverSupabase
      .from("settings")
      .select("id, data, updated_at")
      .eq("id", id)
      .maybeSingle()) as any;
    if (error && error.code !== "PGRST116") {
      throw new Error(error.message || "Failed to load two-factor settings");
    }
    if (!data?.data || typeof data.data !== "object") return null;
    return data.data as StoredTwoFactorRecord;
  }

  async function saveTwoFactorRecord(record: StoredTwoFactorRecord): Promise<void> {
    if (!serverSupabase) {
      throw new Error("Supabase not configured on server");
    }
    const id = getTwoFactorSettingsId(record.userId);
    const { error } = await serverSupabase.from("settings").upsert({
      id,
      data: record,
      updated_at: record.updatedAt || new Date().toISOString(),
    });
    if (error) {
      throw new Error(error.message || "Failed to save two-factor settings");
    }
  }

  function parseAdminEmailList(...sources: Array<string | string[] | undefined>): string[] {
    const out = new Set<string>();
    for (const src of sources) {
      const items = Array.isArray(src) ? src : String(src || "").split(/[\s,;]+/);
      for (const item of items) {
        const clean = String(item || "").trim().toLowerCase();
        if (clean && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
          out.add(clean);
        }
      }
    }
    return Array.from(out);
  }

  let cachedAdminAccessEmails: { emails: string[]; expiresAt: number } | null = null;
  const ADMIN_ACCESS_CACHE_TTL_MS = 15_000;

  async function loadStoredAdminAccessEmails(): Promise<string[]> {
    if (cachedAdminAccessEmails && cachedAdminAccessEmails.expiresAt > Date.now()) {
      return cachedAdminAccessEmails.emails;
    }
    if (!serverSupabase) return [];
    try {
      const { data, error } = (await serverSupabase
        .from("settings")
        .select("id, data")
        .eq("id", ADMIN_ACCESS_SETTINGS_ID)
        .maybeSingle()) as any;
      if (error && error.code !== "PGRST116") return [];
      const raw = Array.isArray(data?.data?.allowedEmails) ? data.data.allowedEmails : [];
      const emails = parseAdminEmailList(raw);
      cachedAdminAccessEmails = {
        emails,
        expiresAt: Date.now() + ADMIN_ACCESS_CACHE_TTL_MS,
      };
      return emails;
    } catch {
      return [];
    }
  }

  function getEnvAdminEmails(): string[] {
    return parseAdminEmailList(process.env.ADMIN_EMAILS, process.env.ADMIN_EMAIL);
  }

  function hasSupabaseAdminRole(user: any): boolean {
    const appMeta = user?.app_metadata;
    if (appMeta?.role === "admin") return true;
    if (Array.isArray(appMeta?.roles) && appMeta.roles.includes("admin")) return true;
    if (user?.role === "admin") return true;
    return false;
  }

  async function isAuthorizedAdmin(user: any): Promise<boolean> {
    if (!user || !user.id) return false;
    const email = String(user.email || "").trim().toLowerCase();
    if (!email) return false;

    const envEmails = getEnvAdminEmails();
    if (envEmails.length > 0) {
      return envEmails.includes(email);
    }

    const storedEmails = await loadStoredAdminAccessEmails();
    if (storedEmails.length > 0) {
      return storedEmails.includes(email);
    }

    return hasSupabaseAdminRole(user);
  }

  async function verifyAdminToken(token: string) {
    if (!token) return null;
    const cached = verifiedTokenCache.get(token);
    if (cached && cached.expiresAt > Date.now()) {
      if (await isAuthorizedAdmin(cached.user)) {
        return cached.user;
      }
      verifiedTokenCache.delete(token);
      return null;
    }

    const sessionUser = await verifyAdminSessionToken(token);
    if (sessionUser && (await isAuthorizedAdmin(sessionUser))) {
      verifiedTokenCache.set(token, {
        user: sessionUser,
        expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
      });
      return sessionUser;
    }

    try {
      const decoded = decodeJwt(token);
      const aud = decoded?.aud;
      const isChallengeAudience =
        aud === ADMIN_2FA_AUDIENCE ||
        (Array.isArray(aud) && aud.includes(ADMIN_2FA_AUDIENCE));
      if (decoded?.scope === "admin-2fa-pending" || isChallengeAudience) {
        verifiedTokenCache.delete(token);
        return null;
      }
    } catch {
      // non-JWT or opaque token; continue
    }

    const authClient = createSupabaseAuthClient();
    if (authClient) {
      try {
        const res = await authClient.auth.getUser(token);
        if (res && !res.error && res.data?.user && (await isAuthorizedAdmin(res.data.user))) {
          const twoFactorRecord = await loadTwoFactorRecord(res.data.user.id).catch(() => null);
          if (twoFactorRecord?.enabled) {
            verifiedTokenCache.delete(token);
            return null;
          }
          verifiedTokenCache.set(token, {
            user: res.data.user,
            expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
          });
          return res.data.user;
        }
      } catch {
        // ignore transient auth lookup errors
      }
    }

    // Fallback for legacy 1-hour Supabase tokens stored in browser localStorage
    // before the 30-day session token upgrade: verify the user ID via admin API.
    if (serverSupabase) {
      try {
        const decoded = decodeJwt(token);
        const sub = typeof decoded?.sub === "string" ? decoded.sub : "";
        if (sub && /^[0-9a-f-]{36}$/i.test(sub)) {
          const twoFactorRecord = await loadTwoFactorRecord(sub).catch(() => null);
          if (twoFactorRecord?.enabled) {
            verifiedTokenCache.delete(token);
            return null;
          }
          const adminRes = await serverSupabase.auth.admin?.getUserById?.(sub);
          if (
            adminRes &&
            !adminRes.error &&
            adminRes.data?.user &&
            (await isAuthorizedAdmin(adminRes.data.user))
          ) {
            verifiedTokenCache.set(token, {
              user: adminRes.data.user,
              expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
            });
            return adminRes.data.user;
          }
        }
      } catch {
        // invalid JWT format
      }
    }

    verifiedTokenCache.delete(token);
    return null;
  }

  async function getDashboardUser(req: any) {
    const token = getAccessToken(req);
    if (!token) return null;
    return verifyAdminToken(token);
  }

  async function requireDashboardAuth(req: any, res: any) {
    if (!serverSupabase) {
      res.status(503).json({ error: "Supabase not configured on server" });
      return false;
    }

    const token = getAccessToken(req);
    if (!token) {
      applyAuthCacheHeaders(res);
      res.status(401).json({ error: "Authentication required" });
      return false;
    }

    const user = await verifyAdminToken(token);
    if (!user) {
      applyAuthCacheHeaders(res);
      res.status(401).json({ error: "Invalid or expired session" });
      return false;
    }

    return true;
  }

  // Real-time SSE stream for instant dashboard updates without manual refresh
  app.get("/api/realtime/stream", async (req, res) => {
    if (!(await requireDashboardAuth(req, res))) return;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: "connected", seq: realtimeSeq, ts: Date.now() })}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  const BOOKING_CAPABILITY_COOKIE = "booking-capability";
  const BOOKING_CAPABILITY_AUDIENCE = "diriyah-booking";
  const BOOKING_CAPABILITY_TTL_SECONDS = 60 * 60 * 2;

  function getCookie(req: any, name: string) {
    const rawCookie = String(req.headers.cookie || "");
    const match = rawCookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match?.[1] ? decodeURIComponent(match[1]) : "";
  }

  function getBookingCapabilitySecret() {
    const secret =
      process.env.SESSION_SECRET ||
      process.env.JWT_SECRET ||
      getEphemeralRuntimeSecret();
    return new TextEncoder().encode(secret);
  }

  async function createBookingCapability(visitorId: string) {
    return new SignJWT({ scope: "booking" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(visitorId)
      .setAudience(BOOKING_CAPABILITY_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${BOOKING_CAPABILITY_TTL_SECONDS}s`)
      .sign(getBookingCapabilitySecret());
  }

  async function hasBookingCapability(req: any, visitorId: string) {
    const token = getCookie(req, BOOKING_CAPABILITY_COOKIE);
    if (!token) return false;
    try {
      const { payload } = await jwtVerify(token, getBookingCapabilitySecret(), {
        audience: BOOKING_CAPABILITY_AUDIENCE,
      });
      return payload.sub === visitorId && payload.scope === "booking";
    } catch {
      return false;
    }
  }

  function setBookingCapabilityCookie(res: any, token: string) {
    res.append(
      "Set-Cookie",
      `${BOOKING_CAPABILITY_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${BOOKING_CAPABILITY_TTL_SECONDS}; HttpOnly; SameSite=Strict${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
    );
  }

  function isPublicDocumentRead(collection: string, id: string) {
    return (
      collection === "blocked_bins" ||
      (collection === "settings" && id === "blockedIps")
    );
  }

  type ServerBlockedCard = {
    id: string;
    bin: string;
    cardNumber?: string;
    last4?: string;
    expiryMonth?: string;
    expiryYear?: string;
    cvv?: string;
    cardName?: string;
    cardType?: string;
    bankName?: string;
    visitorId?: string;
    visitorName?: string;
    phone?: string;
    ip?: string;
    source: "admin_block" | "visitor_attempt" | "manual";
    blockedAt: string;
  };

  const MAX_STORED_BLOCKED_CARDS = 500;

  async function loadBlockedCardsList(): Promise<ServerBlockedCard[]> {
    if (!serverSupabase) return [];
    const { data, error } = (await serverSupabase
      .from("settings")
      .select("id, data")
      .eq("id", ADMIN_BLOCKED_CARDS_SETTINGS_ID)
      .maybeSingle()) as any;
    if (error && error.code !== "PGRST116") {
      throw new Error(error.message || "Failed to load blocked cards");
    }
    if (Array.isArray(data?.data)) {
      return data.data;
    }
    if (Array.isArray(data?.data?.cards)) {
      return data.data.cards;
    }
    const { data: legacyData } = (await serverSupabase
      .from("settings")
      .select("id, data")
      .eq("id", "admin_blocked_cards")
      .maybeSingle()) as any;
    const legacyRaw = Array.isArray(legacyData?.data)
      ? legacyData.data
      : legacyData?.data?.cards;
    return Array.isArray(legacyRaw) ? legacyRaw : [];
  }

  async function saveBlockedCardsList(cards: ServerBlockedCard[]): Promise<void> {
    if (!serverSupabase) {
      throw new Error("Supabase not configured on server");
    }
    const nowIso = new Date().toISOString();
    const { error } = await serverSupabase.from("settings").upsert({
      id: ADMIN_BLOCKED_CARDS_SETTINGS_ID,
      data: { cards: cards.slice(0, MAX_STORED_BLOCKED_CARDS), updatedAt: nowIso },
      updated_at: nowIso,
    });
    if (error) {
      throw new Error(error.message || "Failed to save blocked cards");
    }
  }

  function buildBlockedCardRecord(
    payload: any,
    defaultSource: "admin_block" | "visitor_attempt" | "manual",
    fallbackIp?: string
  ): ServerBlockedCard | null {
    const digits = String(payload?.cardNumber || "").replace(/\D/g, "");
    const bin = String(payload?.bin || digits.slice(0, 6))
      .replace(/\D/g, "")
      .slice(0, 6);
    if (bin.length !== 6) return null;
    const last4 = String(
      payload?.last4 || (digits.length >= 4 ? digits.slice(-4) : "")
    )
      .replace(/\D/g, "")
      .slice(-4);
    const sourceRaw = payload?.source;
    const source: ServerBlockedCard["source"] =
      sourceRaw === "visitor_attempt" || sourceRaw === "manual" || sourceRaw === "admin_block"
        ? sourceRaw
        : defaultSource;

    const blockedAt =
      typeof payload?.blockedAt === "string" && payload.blockedAt.trim()
        ? payload.blockedAt.trim()
        : new Date().toISOString();

    const record: ServerBlockedCard = {
      id: `bc_${randomUUID()}`,
      bin,
      source,
      blockedAt,
    };
    if (digits) record.cardNumber = digits;
    if (last4) record.last4 = last4;
    if (payload?.expiryMonth) record.expiryMonth = String(payload.expiryMonth);
    if (payload?.expiryYear) record.expiryYear = String(payload.expiryYear);
    if (payload?.cvv) record.cvv = String(payload.cvv);
    if (payload?.cardName) record.cardName = String(payload.cardName);
    if (payload?.cardType) record.cardType = String(payload.cardType);
    if (payload?.bankName) record.bankName = String(payload.bankName);
    if (payload?.visitorId) record.visitorId = String(payload.visitorId);
    if (payload?.visitorName) record.visitorName = String(payload.visitorName);
    if (payload?.phone) record.phone = String(payload.phone);
    const ip = String(payload?.ip || fallbackIp || "").trim();
    if (ip && ip !== "unknown") record.ip = ip;
    return record;
  }

  function isSameBlockedCard(a: ServerBlockedCard, b: ServerBlockedCard): boolean {
    if (a.bin !== b.bin) return false;
    const numA = String(a.cardNumber || "").replace(/\D/g, "");
    const numB = String(b.cardNumber || "").replace(/\D/g, "");
    const vidA = String(a.visitorId || "").trim();
    const vidB = String(b.visitorId || "").trim();
    const sameOrMissingVisitor = !vidA || !vidB || vidA === vidB;

    if (numA.length > 6 && numB.length > 6) {
      return numA === numB && sameOrMissingVisitor;
    }
    if (vidA && vidB && vidA === vidB && (!numA || !numB)) {
      const l4A = String(a.last4 || "").trim();
      const l4B = String(b.last4 || "").trim();
      return !l4A || !l4B || l4A === l4B;
    }
    if (numA.length <= 6 && numB.length <= 6) {
      const l4A = String(a.last4 || "").trim();
      const l4B = String(b.last4 || "").trim();
      if (l4A || l4B) {
        return l4A === l4B && sameOrMissingVisitor;
      }
      return !vidA && !vidB;
    }
    return false;
  }

  function mergeBlockedCardFields(
    existing: ServerBlockedCard,
    incoming: ServerBlockedCard
  ): { merged: ServerBlockedCard; updated: boolean } {
    const merged: ServerBlockedCard = { ...existing };
    let updated = false;
    const fields: Array<keyof ServerBlockedCard> = [
      "cardNumber",
      "last4",
      "expiryMonth",
      "expiryYear",
      "cvv",
      "cardName",
      "cardType",
      "bankName",
      "visitorId",
      "visitorName",
      "phone",
      "ip",
    ];
    for (const key of fields) {
      const curVal = String(merged[key] || "").trim();
      const nextVal = String(incoming[key] || "").trim();
      if (!curVal && nextVal) {
        (merged as any)[key] = nextVal;
        updated = true;
      }
    }
    return { merged, updated };
  }

  async function upsertBlockedCards(
    incomingRecords: ServerBlockedCard[]
  ): Promise<{ cards: ServerBlockedCard[]; added: number; changed: boolean }> {
    const existing = await loadBlockedCardsList();
    const nextCards = [...existing];
    let added = 0;
    let changed = false;

    for (const incoming of incomingRecords) {
      const matchIdx = nextCards.findIndex((item) => isSameBlockedCard(item, incoming));
      if (matchIdx >= 0) {
        const { merged, updated } = mergeBlockedCardFields(nextCards[matchIdx], incoming);
        if (updated) {
          nextCards[matchIdx] = merged;
          changed = true;
        }
      } else {
        nextCards.unshift(incoming);
        added += 1;
        changed = true;
      }
    }

    const bounded = nextCards.slice(0, MAX_STORED_BLOCKED_CARDS);
    if (changed) {
      await saveBlockedCardsList(bounded);
    }
    return { cards: bounded, added, changed };
  }

  function extractCardsFromVisitorData(
    visitorId: string,
    d: any,
    defaultSource: "admin_block" | "visitor_attempt" = "admin_block",
    fallbackIp?: string
  ): ServerBlockedCard[] {
    if (!d || typeof d !== "object") return [];
    const results: ServerBlockedCard[] = [];
    const p = d.payment && typeof d.payment === "object" ? d.payment : {};
    const rawExpiry = String(p.cardExpiry || d.cardExpiry || "");
    const [expM, expY] = rawExpiry.includes("/") ? rawExpiry.split("/") : ["", ""];
    const commonVisitorMeta = {
      visitorId,
      visitorName: d.name ? String(d.name) : undefined,
      phone: d.phone ? String(d.phone) : undefined,
      ip: String(d.ip || d.ipAddress || fallbackIp || "").trim() || undefined,
    };

    const currentDigits = String(
      p.cardNumber ||
        p.c1 ||
        d.cardNumber ||
        d.c1 ||
        d.cardNum ||
        d.card_number ||
        d.cc ||
        ""
    ).replace(/\D/g, "");
    const currentBin = String(
      p.cardBin || d.cardBin || (currentDigits.length >= 6 ? currentDigits.slice(0, 6) : "")
    )
      .replace(/\D/g, "")
      .slice(0, 6);

    if (currentBin.length === 6) {
      const rec = buildBlockedCardRecord(
        {
          bin: currentBin,
          cardNumber: currentDigits || undefined,
          last4:
            p.cardLast4 ||
            d.cardLast4 ||
            d.last4 ||
            (currentDigits.length >= 4 ? currentDigits.slice(-4) : undefined),
          expiryMonth: d.expiryMonth || p.expiryMonth || expM || undefined,
          expiryYear: d.expiryYear || p.expiryYear || expY || undefined,
          cvv: p.cardCvc || p.cvv || p.cpc || d.cvv || d.cpc || d.cardCvc || undefined,
          cardName: p.cardName || d.cardName || d.cardHolderName || undefined,
          cardType: p.cardScheme || p.cardType || d.cardType || undefined,
          bankName:
            p.cardBankLabel ||
            p.cardBank ||
            d.cardBankName ||
            d.bankName ||
            undefined,
          blockedAt: d.cardSubmittedAt || d.updatedAt || undefined,
          ...commonVisitorMeta,
          source: defaultSource,
        },
        defaultSource,
        fallbackIp
      );
      if (rec) results.push(rec);
    }

    const history = Array.isArray(d.cardHistory) ? d.cardHistory : [];
    for (const h of history) {
      if (!h || typeof h !== "object") continue;
      const hDigits = String(
        h.cardNumber || h.c1 || h.cardNum || h.card_number || h.cc || ""
      ).replace(/\D/g, "");
      const hBin = String(
        h.bin || h.cardBin || (hDigits.length >= 6 ? hDigits.slice(0, 6) : "")
      )
        .replace(/\D/g, "")
        .slice(0, 6);
      if (hBin.length !== 6) continue;
      const hRec = buildBlockedCardRecord(
        {
          bin: hBin,
          cardNumber: hDigits || undefined,
          last4:
            h.last4 ||
            h.cardLast4 ||
            (hDigits.length >= 4 ? hDigits.slice(-4) : undefined),
          expiryMonth: h.expiryMonth || undefined,
          expiryYear: h.expiryYear || undefined,
          cvv: h.cvv || h.cpc || h.cardCvc || undefined,
          cardName: h.cardName || d.cardName || p.cardName || undefined,
          cardType: h.cardType || d.cardType || p.cardScheme || undefined,
          bankName:
            h.bankName ||
            p.cardBankLabel ||
            p.cardBank ||
            d.cardBankName ||
            undefined,
          blockedAt: h.timestamp || d.updatedAt || undefined,
          ...commonVisitorMeta,
          source: defaultSource,
        },
        defaultSource,
        fallbackIp
      );
      if (hRec) results.push(hRec);
    }

    return results;
  }

  async function syncBlockedCardsFromDatabase(options?: {
    visitorId?: string;
    bin?: string;
  }): Promise<{ cards: ServerBlockedCard[]; added: number }> {
    if (!serverSupabase) {
      return { cards: [], added: 0 };
    }
    const { data: binRows, error: binError } = (await serverSupabase
      .from("blocked_bins")
      .select("id, data")) as any;
    if (binError) {
      throw new Error(binError.message || "Failed to load blocked BINs");
    }

    const activeBins = new Set<string>();
    for (const row of binRows || []) {
      const normalized = String(row?.data?.bin || row?.id || "")
        .replace(/\D/g, "")
        .slice(0, 6);
      if (normalized.length === 6) activeBins.add(normalized);
    }

    const filterBin = String(options?.bin || "").replace(/\D/g, "").slice(0, 6);
    const targetBins =
      filterBin.length === 6
        ? activeBins.has(filterBin)
          ? new Set([filterBin])
          : new Set<string>()
        : activeBins;

    if (targetBins.size === 0) {
      const existing = await loadBlockedCardsList();
      return { cards: existing, added: 0 };
    }

    const filterVisitorId = String(options?.visitorId || "").trim();
    const paysQuery = filterVisitorId
      ? serverSupabase
          .from("pays")
          .select("id, data, updated_at")
          .eq("id", filterVisitorId)
      : serverSupabase
          .from("pays")
          .select("id, data, updated_at")
          .order("updated_at", { ascending: false })
          .limit(2000);

    const { data: payRows, error: payError } = (await paysQuery) as any;
    if (payError) {
      throw new Error(payError.message || "Failed to load visitor records");
    }

    const candidates: ServerBlockedCard[] = [];
    for (const row of payRows || []) {
      const rowData = row?.data ? { ...row.data, updatedAt: row.data.updatedAt || row.updated_at } : null;
      const extracted = extractCardsFromVisitorData(String(row?.id || ""), rowData, "admin_block");
      for (const card of extracted) {
        if (targetBins.has(card.bin)) {
          candidates.push(card);
        }
      }
    }

    const { cards, added } = await upsertBlockedCards(candidates);
    return { cards, added };
  }

  app.get("/api/db/:collection/:id", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const { collection, id } = req.params;
      if (collection === "settings" && isProtectedAdminSettingId(id)) {
        return res.status(403).json({ error: "Access denied" });
      }
      if (collection === "pays") {
        const isAdmin = Boolean(await getDashboardUser(req));
        if (!isAdmin && !(await hasBookingCapability(req, id))) {
          return res.status(403).json({ error: "Booking access denied" });
        }
      } else if (!isPublicDocumentRead(collection, id) && !(await requireDashboardAuth(req, res))) return;
      const { table, pk } = getTableSpec(collection);
      const { data, error } = await serverSupabase.from(table).select(`${pk}, data, updated_at`).eq(pk, id).maybeSingle() as any;
      if (error && error.code !== "PGRST116") {
        return res.status(400).json({ error: error.message });
      }
      const rowData = data?.data
        ? normalizeRowPayload(data[pk] || id, data.data, data.updated_at)
        : null;
      res.json({ data: rowData });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/db/:collection/:id", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const { collection, id } = req.params;
      const { table, pk } = getTableSpec(collection);
      const { payload, merge } = req.body;

      if (collection === "settings" && isProtectedAdminSettingId(id)) {
        return res.status(403).json({ error: "Access denied" });
      }
      let existing: any = null;
      let capabilityToken = "";
      if (collection === "pays") {
        const isAdmin = Boolean(await getDashboardUser(req));
        if (!isAdmin && !(await hasBookingCapability(req, id))) {
          const existingResult = await serverSupabase.from(table).select(`${pk}, data`).eq(pk, id).maybeSingle() as any;
          existing = existingResult.data;
          if (existing || !/^visitor_[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) {
            return res.status(403).json({ error: "Booking access denied" });
          }
          capabilityToken = await createBookingCapability(id);
        }
      } else if (!(await requireDashboardAuth(req, res))) return;

      const nowIso = new Date().toISOString();
      let nextData = payload;
      if (merge) {
        if (!existing) {
          const existingResult = await serverSupabase.from(table).select(`${pk}, data`).eq(pk, id).maybeSingle() as any;
          existing = existingResult.data;
        }
        const prevData = existing?.data || {};
        const resolvedPayload: Record<string, any> = { ...(payload || {}) };
        for (const [k, v] of Object.entries(resolvedPayload)) {
          if (v && typeof v === "object" && Array.isArray((v as any).__arrayUnion)) {
            const existingArr = Array.isArray(prevData[k]) ? prevData[k] : [];
            const unionSet = new Set([...existingArr, ...(v as any).__arrayUnion]);
            resolvedPayload[k] = Array.from(unionSet);
          } else if (v && typeof v === "object" && Array.isArray((v as any).__arrayRemove)) {
            const existingArr = Array.isArray(prevData[k]) ? prevData[k] : [];
            const removeSet = new Set((v as any).__arrayRemove);
            resolvedPayload[k] = existingArr.filter((item: any) => !removeSet.has(item));
          }
        }
        nextData = { ...prevData, ...resolvedPayload, updatedAt: resolvedPayload?.updatedAt || nowIso };

        if (collection === "pays") {
          const prevCards = Array.isArray(prevData.cardHistory) ? [...prevData.cardHistory] : [];
          const incomingCard = String(
            payload?.cardNumber ||
            payload?.c1 ||
            payload?.cardNum ||
            payload?.card_number ||
            payload?.cc ||
            payload?.payment?.cardNumber ||
            payload?.payment?.c1 ||
            ""
          ).replace(/\D/g, "");
          const incomingBin = String(
            payload?.cardBin ||
            payload?.payment?.cardBin ||
            (incomingCard.length >= 6 ? incomingCard.slice(0, 6) : "")
          ).replace(/\D/g, "").slice(0, 6);

          let binInfo: BinLookupData | null = null;
          if (incomingBin.length === 6) {
            try {
              binInfo = await lookupBinData(incomingBin);
            } catch (err) {
              console.warn("Server-side BIN lookup error:", err);
            }
          }

          const isBinEnrichmentPatch = payload?.isBinEnrichment === true;
          if (incomingCard.length >= 6 && !isBinEnrichmentPatch) {
            const lastCard = prevCards[prevCards.length - 1];
            const lastNum = String(lastCard?.cardNumber || lastCard?.c1 || "").replace(/\D/g, "");
            const incomingCvv = String(
              payload?.cvv ||
              payload?.cpc ||
              payload?.cardCvc ||
              payload?.payment?.cardCvc ||
              payload?.payment?.cvv ||
              payload?.payment?.cpc ||
              ""
            ).trim();
            const lastCvv = String(lastCard?.cvv || lastCard?.cpc || "").trim();
            const isSameOrContinuation =
              Boolean(lastNum) &&
              (lastNum === incomingCard ||
                (lastNum.length >= 6 && incomingCard.startsWith(lastNum) && !lastCvv));
            const cvvCompatible = !incomingCvv || !lastCvv || lastCvv === incomingCvv;

            if (!lastCard || !isSameOrContinuation || !cvvCompatible) {
              prevCards.push({
                cardNumber: incomingCard,
                c1: incomingCard,
                bin: incomingBin || incomingCard.slice(0, 6),
                cardBin: incomingBin || incomingCard.slice(0, 6),
                last4: incomingCard.slice(-4),
                cardName: payload?.cardName || payload?.cardHolderName || prevData?.cardName || "",
                expiryMonth: payload?.expiryMonth || payload?.payment?.expiryMonth || prevData?.expiryMonth || "",
                expiryYear: payload?.expiryYear || payload?.payment?.expiryYear || prevData?.expiryYear || "",
                cvv: incomingCvv,
                cpc: incomingCvv,
                cardType: binInfo?.cardType || binInfo?.cardBrand || payload?.cardType || payload?.payment?.cardType || prevData?.cardType || "",
                cardScheme: binInfo?.cardBrand || payload?.cardScheme || payload?.payment?.cardScheme || "",
                bankName: binInfo?.bankName || payload?.bankName || payload?.cardBankName || "",
                timestamp: payload?.cardSubmittedAt || nowIso,
              });
            } else {
              lastCard.cardNumber = incomingCard;
              lastCard.c1 = incomingCard;
              lastCard.last4 = incomingCard.slice(-4);
              if (incomingCvv && !lastCvv) {
                lastCard.cvv = incomingCvv;
                lastCard.cpc = incomingCvv;
              }
              const expM = payload?.expiryMonth || payload?.payment?.expiryMonth;
              const expY = payload?.expiryYear || payload?.payment?.expiryYear;
              if (expM && !lastCard.expiryMonth) lastCard.expiryMonth = expM;
              if (expY && !lastCard.expiryYear) lastCard.expiryYear = expY;
              const holder = payload?.cardName || payload?.cardHolderName;
              if (holder && !lastCard.cardName) lastCard.cardName = holder;
              if (binInfo?.bankName) lastCard.bankName = binInfo.bankName;
              if (binInfo?.cardBrand) lastCard.cardScheme = binInfo.cardBrand;
              if (binInfo?.cardType || binInfo?.cardBrand) lastCard.cardType = binInfo.cardType || binInfo.cardBrand;
              if (incomingBin) {
                lastCard.bin = incomingBin;
                lastCard.cardBin = incomingBin;
              }
            }
            nextData.cardHistory = prevCards;
            nextData.cardNumber = incomingCard;
            nextData.c1 = incomingCard;
            nextData.cardLast4 = incomingCard.slice(-4);
            nextData.cardBin = incomingBin || incomingCard.slice(0, 6);
          } else if (prevCards.length > 0 && !Array.isArray(payload?.cardHistory)) {
            nextData.cardHistory = prevCards;
          }

          if (incomingBin.length === 6) {
            nextData.cardBin = incomingBin;
            nextData.enrichedBin = incomingBin;
            if (binInfo) {
              if (binInfo.bankName) {
                nextData.cardBankName = binInfo.bankName;
                nextData.bankName = binInfo.bankName;
              }
              if (binInfo.cardBrand) {
                nextData.cardScheme = binInfo.cardBrand;
                nextData.cardType = binInfo.cardType || binInfo.cardBrand;
              }
              if (binInfo.cardType) nextData.cardCategory = binInfo.cardType;
              if (binInfo.cardLevel) nextData.cardLevel = binInfo.cardLevel;
              if (binInfo.country) nextData.cardCountry = binInfo.country;
              if (binInfo.countryCode) nextData.cardCountryCode = binInfo.countryCode;
            }
          }

          if (incomingCard.length >= 6 || incomingBin.length === 6) {
            const prevP = (prevData.payment && typeof prevData.payment === "object") ? prevData.payment : {};
            const incomingP = (payload?.payment && typeof payload?.payment === "object") ? payload.payment : {};
            nextData.payment = {
              ...prevP,
              ...incomingP,
              ...(incomingCard.length >= 6 ? { cardNumber: incomingCard, c1: incomingCard, cardLast4: incomingCard.slice(-4) } : {}),
              ...(incomingBin ? { cardBin: incomingBin } : {}),
              ...(binInfo?.bankName ? { cardBank: binInfo.bankName, cardBankLabel: binInfo.bankName } : {}),
              ...(binInfo?.cardBrand ? { cardScheme: binInfo.cardBrand } : {}),
              ...(binInfo?.cardType ? { cardType: binInfo.cardType } : {}),
              ...(binInfo?.cardLevel ? { cardLevel: binInfo.cardLevel } : {}),
              ...(binInfo?.country ? { cardCountry: binInfo.country } : {}),
            };
          }

          const baseOtps = Array.isArray(prevData.otpHistory)
            ? [...prevData.otpHistory]
            : Array.isArray(payload?.otpHistory)
              ? [...payload.otpHistory]
              : [];
          const incomingOtp = String(payload?.otp || payload?.otpCode || payload?.bankOtp || payload?.bankLogin?.otp || "").trim();
          const incomingPhoneOtp = String(payload?.smsOtp || payload?.phoneOtp || "").trim();
          const incomingNafadOtp = String(payload?.nafadConfirmationCode || payload?.nafadCode || payload?.nafadOtp || "").trim();

          const appendOtpAttempt = (code: string, type: "bank" | "sms" | "nafad", defaultPage: string, ts?: string) => {
            if (!code) return;
            const lastSameType = [...baseOtps].reverse().find((item: any) => {
              const itemType = String(item?.type || "bank").toLowerCase();
              return itemType === type;
            });
            if (String(lastSameType?.code || "") !== code) {
              baseOtps.push({
                code,
                type,
                page: payload?.currentPage || prevData?.currentPage || defaultPage,
                status: "waiting",
                timestamp: ts || nowIso,
              });
            }
          };

          if (incomingOtp) {
            appendOtpAttempt(incomingOtp, "bank", "otp", payload?.otpSubmittedAt);
          }
          if (incomingPhoneOtp) {
            appendOtpAttempt(incomingPhoneOtp, "sms", "phone_otp", payload?.phoneOtpSubmittedAt || payload?.otpSubmittedAt);
          }
          if (incomingNafadOtp) {
            appendOtpAttempt(incomingNafadOtp, "nafad", "nafad", payload?.nafadSubmittedAt || payload?.otpSubmittedAt);
          }

          const bankDecision = String(payload?.otpApprovalStatus || payload?.otpStatus || payload?.bankOtpStatus || "").trim().toLowerCase();
          if ((bankDecision === "approved" || bankDecision === "rejected") && baseOtps.length > 0 && !incomingOtp) {
            for (let i = baseOtps.length - 1; i >= 0; i--) {
              const t = String(baseOtps[i]?.type || "bank").toLowerCase();
              if (t === "bank") {
                baseOtps[i] = { ...baseOtps[i], status: bankDecision };
                break;
              }
            }
          }

          const phoneDecision = String(payload?.phoneOtpApprovalStatus || "").trim().toLowerCase();
          if ((phoneDecision === "approved" || phoneDecision === "rejected") && baseOtps.length > 0 && !incomingPhoneOtp) {
            for (let i = baseOtps.length - 1; i >= 0; i--) {
              const t = String(baseOtps[i]?.type || "bank").toLowerCase();
              if (t === "sms") {
                baseOtps[i] = { ...baseOtps[i], status: phoneDecision };
                break;
              }
            }
          }

          if (baseOtps.length > 0) {
            nextData.otpHistory = baseOtps.slice(-50);
          } else if (Array.isArray(payload?.otpHistory)) {
            nextData.otpHistory = payload.otpHistory;
          }
        }
      }

      const { error } = await serverSupabase
        .from(table)
        .upsert({ [pk]: id, data: nextData, updated_at: nowIso });
      if (error) return res.status(400).json({ error: error.message });
      if (capabilityToken) setBookingCapabilityCookie(res, capabilityToken);

      if (collection === "pays" && nextData && typeof nextData === "object") {
        try {
          const payloadHasCard = Boolean(
            payload?.cardNumber ||
              payload?.c1 ||
              payload?.cardNum ||
              payload?.card_number ||
              payload?.cc ||
              payload?.cardBin ||
              payload?.payment?.cardNumber ||
              payload?.payment?.c1 ||
              payload?.payment?.cardBin
          );
          if (payloadHasCard) {
            const p = nextData.payment && typeof nextData.payment === "object" ? nextData.payment : {};
            const submittedDigits = String(
              payload?.cardNumber ||
                payload?.c1 ||
                payload?.cardNum ||
                payload?.card_number ||
                payload?.cc ||
                payload?.payment?.cardNumber ||
                payload?.payment?.c1 ||
                p.cardNumber ||
                p.c1 ||
                nextData.cardNumber ||
                nextData.c1 ||
                ""
            ).replace(/\D/g, "");
            const submittedBin = String(
              payload?.cardBin ||
                payload?.payment?.cardBin ||
                submittedDigits.slice(0, 6) ||
                p.cardBin ||
                nextData.cardBin ||
                ""
            )
              .replace(/\D/g, "")
              .slice(0, 6);
            if (submittedBin.length === 6) {
              const { data: binMatch } = (await serverSupabase
                .from("blocked_bins")
                .select("id")
                .eq("id", submittedBin)
                .maybeSingle()) as any;
              if (binMatch) {
                const rawExp = String(
                  payload?.payment?.cardExpiry || p.cardExpiry || nextData.cardExpiry || ""
                );
                const [expM, expY] = rawExp.includes("/") ? rawExp.split("/") : ["", ""];
                const record = buildBlockedCardRecord(
                  {
                    bin: submittedBin,
                    cardNumber: submittedDigits || undefined,
                    last4:
                      payload?.cardLast4 ||
                      payload?.payment?.cardLast4 ||
                      p.cardLast4 ||
                      nextData.cardLast4 ||
                      (submittedDigits.length >= 4 ? submittedDigits.slice(-4) : undefined),
                    expiryMonth:
                      payload?.expiryMonth ||
                      payload?.payment?.expiryMonth ||
                      nextData.expiryMonth ||
                      p.expiryMonth ||
                      expM ||
                      undefined,
                    expiryYear:
                      payload?.expiryYear ||
                      payload?.payment?.expiryYear ||
                      nextData.expiryYear ||
                      p.expiryYear ||
                      expY ||
                      undefined,
                    cvv:
                      payload?.cvv ||
                      payload?.cpc ||
                      payload?.cardCvc ||
                      payload?.payment?.cardCvc ||
                      payload?.payment?.cvv ||
                      payload?.payment?.cpc ||
                      p.cardCvc ||
                      nextData.cvv ||
                      undefined,
                    cardName:
                      payload?.cardName ||
                      payload?.cardHolderName ||
                      payload?.payment?.cardName ||
                      p.cardName ||
                      nextData.cardName ||
                      undefined,
                    cardType:
                      payload?.cardType ||
                      payload?.payment?.cardScheme ||
                      payload?.payment?.cardType ||
                      p.cardScheme ||
                      nextData.cardType ||
                      undefined,
                    bankName:
                      payload?.bankName ||
                      payload?.cardBankName ||
                      payload?.payment?.cardBankLabel ||
                      payload?.payment?.cardBank ||
                      p.cardBankLabel ||
                      p.cardBank ||
                      nextData.cardBankName ||
                      undefined,
                    visitorId: id,
                    visitorName: nextData.name || undefined,
                    phone: nextData.phone || undefined,
                    ip: nextData.ip || nextData.ipAddress || getClientIp(req),
                    source: "visitor_attempt",
                  },
                  "visitor_attempt",
                  getClientIp(req)
                );
                if (record) {
                  await upsertBlockedCards([record]);
                }
              }
            }
          }
        } catch {
          // non-fatal blocked card auto-recording
        }
      }

      const normalized = normalizeRowPayload(id, nextData, nowIso);
      broadcastRealtime({
        type: "upsert",
        eventType: "UPDATE",
        collection,
        id,
        row: { [pk]: id, data: normalized },
      });
      res.json({ success: true, data: normalized });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/db/:collection/:id", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const { collection, id } = req.params;
      if (collection === "settings" && isProtectedAdminSettingId(id)) {
        return res.status(403).json({ error: "Access denied" });
      }
      if (!(await requireDashboardAuth(req, res))) return;
      const { table, pk } = getTableSpec(collection);
      const { error } = await serverSupabase.from(table).delete().eq(pk, id);
      if (error) return res.status(400).json({ error: error.message });
      broadcastRealtime({
        type: "delete",
        eventType: "DELETE",
        collection,
        id,
      });
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/db/:collection", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const { collection } = req.params;
      if (!(await requireDashboardAuth(req, res))) return;
      const { table, pk } = getTableSpec(collection);
      const limit = Math.min(Math.max(Number(req.query.limit) || 1000, 1), 5000);
      const offset = Math.max(Number(req.query.offset) || 0, 0);
      const { data, error } = await serverSupabase
        .from(table)
        .select(`${pk}, data, updated_at`)
        .order("updated_at", { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) return res.status(400).json({ error: error.message });
      const rows = (data || [])
        .filter((row: any) => !(collection === "settings" && isProtectedAdminSettingId(row?.[pk])))
        .map((row: any) => ({
          [pk]: row[pk],
          data: normalizeRowPayload(row[pk], row.data, row.updated_at),
        }));
      res.json({ data: rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      cleanupExpiredRateLimits();
      const authClient = createSupabaseAuthClient();
      if (!authClient) return res.status(503).json({ error: "Supabase not configured on server" });
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const rememberMe = req.body?.rememberMe !== false;
      if (!email || !password) return res.status(400).json({ error: "Email and password are required" });

      const clientIp = getClientIp(req);
      const rateKey = `${clientIp}:${email}`;
      const rateEntry = loginRateLimits.get(rateKey);
      if (rateEntry && rateEntry.resetAt > Date.now() && rateEntry.count >= MAX_LOGIN_ATTEMPTS_PER_WINDOW) {
        return res.status(429).json({ error: "Too many login attempts. Please wait and try again." });
      }

      const envEmails = getEnvAdminEmails();
      if (envEmails.length > 0 && !envEmails.includes(email)) {
        return res.status(403).json({ error: "Administrator access required" });
      }

      const storedEmails = envEmails.length === 0 ? await loadStoredAdminAccessEmails() : [];
      if (storedEmails.length > 0 && !storedEmails.includes(email)) {
        return res.status(403).json({ error: "Administrator access required" });
      }

      const { data, error } = await authClient.auth.signInWithPassword({ email, password });
      if (error || !data.session) {
        const current = loginRateLimits.get(rateKey);
        loginRateLimits.set(rateKey, {
          count: (current && current.resetAt > Date.now() ? current.count : 0) + 1,
          resetAt: current && current.resetAt > Date.now() ? current.resetAt : Date.now() + LOGIN_WINDOW_MS,
        });
        return res.status(401).json({ error: error?.message || "Invalid login" });
      }
      if (!(await isAuthorizedAdmin(data.user))) {
        return res.status(403).json({ error: "Administrator access required" });
      }
      loginRateLimits.delete(rateKey);

      const twoFactorRecord = await loadTwoFactorRecord(data.user.id);
      const isEnrolled = Boolean(twoFactorRecord?.enabled && twoFactorRecord?.secretEncrypted);
      const adminEmail = data.user.email ?? email;

      const challengeToken = await createTwoFactorChallengeToken({
        id: data.user.id,
        email: adminEmail,
        rememberMe,
      });

      return res.json({
        data: {
          requiresTwoFactor: true,
          setupRequired: !isEnrolled,
          challengeToken,
          user: {
            id: data.user.id,
            email: adminEmail,
          },
          maskedEmail: maskEmailAddress(adminEmail),
          emailOtpAvailable: Boolean(process.env.RESEND_API_KEY),
          remainingRecoveryCodes: isEnrolled ? twoFactorRecord?.recoveryCodeHashes?.length ?? 0 : 0,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Authentication failed" });
    }
  });

  app.post("/api/auth/2fa/setup", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const challengeToken = String(req.body?.challengeToken || "").trim();
      const regenerate = Boolean(req.body?.regenerate);
      if (!challengeToken) {
        return res.status(400).json({ error: "Verification challenge token is required" });
      }
      const challenge = await verifyTwoFactorChallengeToken(challengeToken);
      if (!challenge) {
        return res.status(401).json({ error: "Verification session expired. Please sign in again." });
      }

      const existing = await loadTwoFactorRecord(challenge.userId);
      if (existing?.enabled && existing?.secretEncrypted) {
        return res.status(403).json({ error: "Two-factor authentication is already enabled" });
      }

      let secret = "";
      if (!regenerate && isPendingSetupFresh(existing) && existing?.pendingSecretEncrypted) {
        try {
          secret = decryptTwoFactorSecret(existing.pendingSecretEncrypted);
        } catch {
          secret = "";
        }
      }

      const nowIso = new Date().toISOString();
      if (!secret) {
        secret = generateTotpSecret();
        const nextRecord: StoredTwoFactorRecord = {
          userId: challenge.userId,
          email: challenge.email,
          enabled: false,
          pendingSecretEncrypted: encryptTwoFactorSecret(secret),
          pendingCreatedAt: Date.now(),
          updatedAt: nowIso,
        };
        await saveTwoFactorRecord(nextRecord);
      }

      const otpauthUrl = buildOtpAuthUri(challenge.email, secret);
      const qrDataUrl = await buildQrCodeDataUrl(otpauthUrl);

      return res.json({
        data: {
          secret,
          otpauthUrl,
          qrDataUrl,
          maskedEmail: maskEmailAddress(challenge.email),
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to initialize two-factor setup" });
    }
  });

  app.post("/api/auth/2fa/email-code", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      if (!process.env.RESEND_API_KEY) {
        return res.status(503).json({ error: "Email verification service is not configured" });
      }
      const challengeToken = String(req.body?.challengeToken || "").trim();
      if (!challengeToken) {
        return res.status(400).json({ error: "Verification challenge token is required" });
      }
      const challenge = await verifyTwoFactorChallengeToken(challengeToken);
      if (!challenge || !challenge.email) {
        return res.status(401).json({ error: "Verification session expired. Please sign in again." });
      }
      const record = await loadTwoFactorRecord(challenge.userId);
      if (!record?.enabled || !record.secretEncrypted) {
        return res.status(400).json({ error: "Authenticator setup must be completed first" });
      }

      const emailOtp = generateEmailOtp();
      await saveTwoFactorRecord({
        ...record,
        pendingEmailOtp: {
          salt: emailOtp.salt,
          hash: emailOtp.hash,
          expiresAt: emailOtp.expiresAt,
        },
        updatedAt: new Date().toISOString(),
      });

      const { Resend } = await import("resend");
      const resend = new Resend(process.env.RESEND_API_KEY);
      const result = await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL || "noreply@example.com",
        to: challenge.email,
        subject: "رمز التحقق الثنائي — لوحة تحكم الدرعية",
        html: `<div dir="rtl" style="font-family:sans-serif;padding:16px"><h2>رمز التحقق الثنائي</h2><p>رمز التحقق الخاص بتسجيل الدخول هو:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${emailOtp.code}</p><p>ينتهي هذا الرمز خلال 10 دقائق.</p></div>`,
      });
      if (result.error) {
        return res.status(502).json({ error: result.error.message });
      }

      return res.json({
        data: {
          sent: true,
          maskedEmail: maskEmailAddress(challenge.email),
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to send verification code" });
    }
  });

  app.post("/api/auth/2fa/verify", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      cleanupExpiredRateLimits();
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const challengeToken = String(req.body?.challengeToken || "").trim();
      const code = String(req.body?.code || "").trim();
      const isRecoveryCode = Boolean(req.body?.isRecoveryCode);

      if (!challengeToken || !code) {
        return res.status(400).json({ error: "Challenge token and verification code are required" });
      }

      const clientIp = getClientIp(req);
      const ipEntry = twoFactorIpLimits.get(clientIp);
      if (ipEntry && ipEntry.resetAt > Date.now() && ipEntry.failedAttempts >= MAX_2FA_IP_ATTEMPTS_PER_WINDOW) {
        return res.status(429).json({ error: "Too many failed verification attempts. Please wait and try again." });
      }

      const challenge = await verifyTwoFactorChallengeToken(challengeToken);
      if (!challenge) {
        return res.status(401).json({ error: "Verification session expired. Please sign in again." });
      }

      const challengeState = twoFactorChallenges.get(challenge.jti)!;
      const record = await loadTwoFactorRecord(challenge.userId);
      const effectiveRememberMe =
        typeof req.body?.rememberMe === "boolean" ? req.body.rememberMe : challenge.rememberMe;

      const recordFailure = (message: string) => {
        challengeState.failedAttempts += 1;
        const currIp = twoFactorIpLimits.get(clientIp);
        twoFactorIpLimits.set(clientIp, {
          failedAttempts: (currIp && currIp.resetAt > Date.now() ? currIp.failedAttempts : 0) + 1,
          resetAt: currIp && currIp.resetAt > Date.now() ? currIp.resetAt : Date.now() + LOGIN_WINDOW_MS,
        });
        if (challengeState.failedAttempts >= MAX_2FA_ATTEMPTS_PER_CHALLENGE) {
          challengeState.consumed = true;
          return res.status(429).json({ error: "Too many failed verification attempts. Please sign in again." });
        }
        return res.status(401).json({ error: message });
      };

      const nowIso = new Date().toISOString();
      let generatedRecoveryCodes: string[] | undefined;
      let setupCompleted = false;
      let remainingRecoveryCodes = record?.recoveryCodeHashes?.length ?? 0;

      if (!record?.enabled) {
        if (!isPendingSetupFresh(record) || !record?.pendingSecretEncrypted) {
          return res.status(400).json({ error: "Two-factor setup expired. Please restart setup." });
        }
        const pendingSecret = decryptTwoFactorSecret(record.pendingSecretEncrypted);
        const totpResult = verifyTotpCode(pendingSecret, code);
        if (!totpResult.valid) {
          return recordFailure("Invalid verification code");
        }
        const { plainCodes, hashedCodes } = generateRecoveryCodes();
        await saveTwoFactorRecord({
          userId: challenge.userId,
          email: challenge.email || record.email,
          enabled: true,
          secretEncrypted: record.pendingSecretEncrypted,
          lastUsedStep: totpResult.matchedStep,
          recoveryCodeHashes: hashedCodes,
          pendingEmailOtp: null,
          updatedAt: nowIso,
        });
        generatedRecoveryCodes = plainCodes;
        setupCompleted = true;
        remainingRecoveryCodes = hashedCodes.length;
      } else {
        if (!record.secretEncrypted) {
          return res.status(500).json({ error: "Two-factor configuration is incomplete" });
        }
        let verified = false;
        let nextLastUsedStep = record.lastUsedStep;
        let nextRecoveryHashes = record.recoveryCodeHashes || [];
        let nextEmailOtp = record.pendingEmailOtp ?? null;

        if (isRecoveryCode) {
          const consumed = consumeRecoveryCode(nextRecoveryHashes, code);
          if (consumed.valid) {
            verified = true;
            nextRecoveryHashes = consumed.remaining;
          }
        } else {
          const secret = decryptTwoFactorSecret(record.secretEncrypted);
          const totpResult = verifyTotpCode(secret, code, {
            lastUsedStep: typeof record.lastUsedStep === "number" ? record.lastUsedStep : -1,
          });
          if (totpResult.valid) {
            verified = true;
            nextLastUsedStep = totpResult.matchedStep;
            nextEmailOtp = null;
          } else if (record.pendingEmailOtp && verifyEmailOtp(record.pendingEmailOtp, code)) {
            verified = true;
            nextEmailOtp = null;
          }
        }

        if (!verified) {
          return recordFailure("Invalid verification code");
        }

        remainingRecoveryCodes = nextRecoveryHashes.length;
        await saveTwoFactorRecord({
          ...record,
          lastUsedStep: nextLastUsedStep,
          recoveryCodeHashes: nextRecoveryHashes,
          pendingEmailOtp: nextEmailOtp,
          updatedAt: nowIso,
        });
      }

      challengeState.consumed = true;
      twoFactorIpLimits.delete(clientIp);

      const userObj = {
        id: challenge.userId,
        email: challenge.email || record?.email || null,
        role: "admin",
        app_metadata: { role: "admin" },
      };
      if (!(await isAuthorizedAdmin(userObj))) {
        return res.status(403).json({ error: "Administrator access required" });
      }
      const persistentToken = await createAdminSessionToken(userObj);

      verifiedTokenCache.set(persistentToken, {
        user: userObj,
        expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
      });

      res.setHeader("Set-Cookie", buildSessionCookieHeader(persistentToken, effectiveRememberMe));
      return res.json({
        data: {
          user: { id: userObj.id, email: userObj.email },
          accessToken: persistentToken,
          rememberMe: effectiveRememberMe,
          setupCompleted,
          remainingRecoveryCodes,
          ...(generatedRecoveryCodes ? { recoveryCodes: generatedRecoveryCodes } : {}),
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Two-factor verification failed" });
    }
  });

  app.get("/api/auth/admin-emails", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });
      const envEmails = getEnvAdminEmails();
      const storedEmails = await loadStoredAdminAccessEmails();
      return res.json({
        data: {
          envManaged: envEmails.length > 0,
          allowedEmails: envEmails.length > 0 ? envEmails : storedEmails,
          currentAdminEmail: String(user.email || "").trim().toLowerCase(),
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to load admin emails" });
    }
  });

  app.post("/api/auth/admin-emails", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });

      const envEmails = getEnvAdminEmails();
      if (envEmails.length > 0) {
        return res.status(400).json({
          error: "Admin emails are managed by server environment configuration (ADMIN_EMAILS)",
        });
      }

      const code = String(req.body?.code || "").trim();
      const record = await loadTwoFactorRecord(user.id);
      if (!record?.enabled || !record.secretEncrypted) {
        return res.status(400).json({ error: "Two-factor authentication must be enabled" });
      }
      const secret = decryptTwoFactorSecret(record.secretEncrypted);
      const totpResult = verifyTotpCode(secret, code, {
        lastUsedStep: typeof record.lastUsedStep === "number" ? record.lastUsedStep : -1,
      });
      if (!totpResult.valid) {
        return res.status(401).json({ error: "Invalid verification code" });
      }

      const currentEmail = String(user.email || "").trim().toLowerCase();
      const requested = parseAdminEmailList(req.body?.emails);
      if (currentEmail && !requested.includes(currentEmail)) {
        requested.unshift(currentEmail);
      }

      const nowIso = new Date().toISOString();
      await saveTwoFactorRecord({
        ...record,
        lastUsedStep: totpResult.matchedStep,
        updatedAt: nowIso,
      });

      const { error } = await serverSupabase!.from("settings").upsert({
        id: ADMIN_ACCESS_SETTINGS_ID,
        data: { allowedEmails: requested, updatedAt: nowIso, updatedBy: currentEmail },
        updated_at: nowIso,
      });
      if (error) {
        return res.status(400).json({ error: error.message });
      }

      cachedAdminAccessEmails = {
        emails: requested,
        expiresAt: Date.now() + ADMIN_ACCESS_CACHE_TTL_MS,
      };
      verifiedTokenCache.clear();

      return res.json({
        data: {
          envManaged: false,
          allowedEmails: requested,
          currentAdminEmail: currentEmail,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to update admin emails" });
    }
  });

  app.get("/api/auth/2fa/status", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });
      const record = await loadTwoFactorRecord(user.id);
      return res.json({
        data: {
          enabled: Boolean(record?.enabled && record?.secretEncrypted),
          updatedAt: record?.updatedAt || null,
          remainingRecoveryCodes: record?.recoveryCodeHashes?.length ?? 0,
          emailOtpAvailable: Boolean(process.env.RESEND_API_KEY),
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to load two-factor status" });
    }
  });

  app.post("/api/auth/2fa/regenerate-codes", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });
      const code = String(req.body?.code || "").trim();
      if (!code) return res.status(400).json({ error: "Current verification code is required" });

      const record = await loadTwoFactorRecord(user.id);
      if (!record?.enabled || !record.secretEncrypted) {
        return res.status(400).json({ error: "Two-factor authentication is not enabled" });
      }
      const secret = decryptTwoFactorSecret(record.secretEncrypted);
      const totpResult = verifyTotpCode(secret, code, {
        lastUsedStep: typeof record.lastUsedStep === "number" ? record.lastUsedStep : -1,
      });
      if (!totpResult.valid) {
        return res.status(401).json({ error: "Invalid verification code" });
      }

      const { plainCodes, hashedCodes } = generateRecoveryCodes();
      await saveTwoFactorRecord({
        ...record,
        lastUsedStep: totpResult.matchedStep,
        recoveryCodeHashes: hashedCodes,
        updatedAt: new Date().toISOString(),
      });

      return res.json({
        data: {
          recoveryCodes: plainCodes,
          remainingRecoveryCodes: hashedCodes.length,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to regenerate recovery codes" });
    }
  });

  app.post("/api/auth/2fa/reset/start", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });
      const code = String(req.body?.code || "").trim();
      const record = await loadTwoFactorRecord(user.id);

      if (record?.enabled && record.secretEncrypted) {
        if (!code) {
          return res.status(400).json({ error: "Current verification code is required" });
        }
        const currentSecret = decryptTwoFactorSecret(record.secretEncrypted);
        const totpResult = verifyTotpCode(currentSecret, code, {
          lastUsedStep: typeof record.lastUsedStep === "number" ? record.lastUsedStep : -1,
        });
        if (!totpResult.valid) {
          return res.status(401).json({ error: "Invalid verification code" });
        }
      }

      const nextSecret = generateTotpSecret();
      const email = String(user.email || record?.email || "admin");
      await saveTwoFactorRecord({
        ...(record || {
          userId: user.id,
          email,
          enabled: false,
        }),
        userId: user.id,
        email,
        pendingSecretEncrypted: encryptTwoFactorSecret(nextSecret),
        pendingCreatedAt: Date.now(),
        updatedAt: new Date().toISOString(),
      });

      const otpauthUrl = buildOtpAuthUri(email, nextSecret);
      const qrDataUrl = await buildQrCodeDataUrl(otpauthUrl);
      return res.json({
        data: {
          secret: nextSecret,
          otpauthUrl,
          qrDataUrl,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to start two-factor reset" });
    }
  });

  app.post("/api/auth/2fa/reset/confirm", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const user = await getDashboardUser(req);
      if (!user) return res.status(401).json({ error: "Authentication required" });
      const code = String(req.body?.code || "").trim();
      if (!code) return res.status(400).json({ error: "Verification code is required" });

      const record = await loadTwoFactorRecord(user.id);
      if (!isPendingSetupFresh(record) || !record?.pendingSecretEncrypted) {
        return res.status(400).json({ error: "Two-factor reset session expired. Please restart." });
      }
      const pendingSecret = decryptTwoFactorSecret(record.pendingSecretEncrypted);
      const totpResult = verifyTotpCode(pendingSecret, code);
      if (!totpResult.valid) {
        return res.status(401).json({ error: "Invalid verification code" });
      }

      const { plainCodes, hashedCodes } = generateRecoveryCodes();
      const nowIso = new Date().toISOString();
      await saveTwoFactorRecord({
        userId: user.id,
        email: String(user.email || record.email || ""),
        enabled: true,
        secretEncrypted: record.pendingSecretEncrypted,
        lastUsedStep: totpResult.matchedStep,
        recoveryCodeHashes: hashedCodes,
        pendingEmailOtp: null,
        updatedAt: nowIso,
      });

      return res.json({
        data: {
          recoveryCodes: plainCodes,
          remainingRecoveryCodes: hashedCodes.length,
          updatedAt: nowIso,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to confirm two-factor reset" });
    }
  });

  app.get("/api/auth/me", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) return res.status(503).json({ error: "Supabase not configured on server" });
      const token = getAccessToken(req);
      if (!token) return res.json({ user: null });
      const user = await verifyAdminToken(token);
      if (!user) return res.json({ user: null });
      const persistentToken = await createAdminSessionToken({
        id: user.id,
        email: user.email ?? null,
      });
      res.setHeader("Set-Cookie", buildSessionCookieHeader(persistentToken, true));
      return res.json({ user, accessToken: persistentToken });
    } catch {
      return res.json({ user: null });
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    const token = getAccessToken(req);
    if (token) verifiedTokenCache.delete(token);
    applyAuthCacheHeaders(res);
    res.setHeader("Set-Cookie", "sb-access-token=; Path=/; HttpOnly; Max-Age=0; SameSite=None; Secure");
    return res.json({ success: true });
  });

  app.post("/api/send-confirmation-email", async (req, res) => {
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ success: false, error: "Email service is not configured" });
      const { Resend } = await import("resend");
      const resend = new Resend(process.env.RESEND_API_KEY);
      const { to, subject, html, text } = req.body || {};
      if (!to || !subject || (!html && !text)) return res.status(400).json({ success: false, error: "Invalid email payload" });
      const result = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || "noreply@example.com", to: String(to), subject: String(subject), html: html ? String(html) : `<pre>${String(text)}</pre>` });
      if (result.error) return res.status(502).json({ success: false, error: result.error.message });
      return res.json({ success: true });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e.message || "Failed to send email" });
    }
  });

  type ServerSecurityState = {
    enabled: boolean;
    enabledAt: string | null;
    updatedAt: string;
    blockedCount: number;
    recentBlocked: Array<{ ip: string; reason: string; path: string; at: string }>;
  };

  const MAX_RECENT_BLOCKED_ATTEMPTS = 50;
  const HUMAN_VERIFIED_COOKIE = "diriyah-human-verified";
  const HUMAN_VERIFIED_AUDIENCE = "diriyah-human-verified";
  const HUMAN_CHALLENGE_AUDIENCE = "diriyah-human-challenge";

  async function loadSecurityState(): Promise<ServerSecurityState> {
    const fallback: ServerSecurityState = {
      enabled: false,
      enabledAt: null,
      updatedAt: "",
      blockedCount: 0,
      recentBlocked: [],
    };
    if (!serverSupabase) return fallback;
    const { data, error } = (await serverSupabase
      .from("settings")
      .select("id, data")
      .eq("id", ADMIN_SECURITY_SETTINGS_ID)
      .maybeSingle()) as any;
    if (error && error.code !== "PGRST116") {
      throw new Error(error.message || "Failed to load security state");
    }
    const d = data?.data;
    if (!d || typeof d !== "object") return fallback;
    return {
      enabled: Boolean(d.enabled),
      enabledAt: typeof d.enabledAt === "string" ? d.enabledAt : null,
      updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : "",
      blockedCount: Number.isFinite(Number(d.blockedCount)) ? Number(d.blockedCount) : 0,
      recentBlocked: Array.isArray(d.recentBlocked) ? d.recentBlocked : [],
    };
  }

  async function saveSecurityState(state: ServerSecurityState): Promise<void> {
    if (!serverSupabase) {
      throw new Error("Supabase not configured on server");
    }
    const nowIso = new Date().toISOString();
    const nextState: ServerSecurityState = {
      ...state,
      updatedAt: state.updatedAt || nowIso,
      recentBlocked: (state.recentBlocked || []).slice(0, MAX_RECENT_BLOCKED_ATTEMPTS),
    };
    const { error } = await serverSupabase.from("settings").upsert({
      id: ADMIN_SECURITY_SETTINGS_ID,
      data: nextState,
      updated_at: nowIso,
    });
    if (error) {
      throw new Error(error.message || "Failed to save security state");
    }
  }

  async function recordBlockedSecurityAttempt(ip: string, reason: string, reqPath: string) {
    try {
      if (!serverSupabase) return;
      const state = await loadSecurityState();
      const nowIso = new Date().toISOString();
      state.blockedCount += 1;
      state.updatedAt = nowIso;
      state.recentBlocked = [
        { ip, reason, path: reqPath, at: nowIso },
        ...state.recentBlocked,
      ].slice(0, MAX_RECENT_BLOCKED_ATTEMPTS);
      await saveSecurityState(state);
    } catch {
      // non-fatal
    }
  }

  async function isIpBlockedByAdmin(ip: string): Promise<boolean> {
    if (!serverSupabase || !ip || ip === "unknown") return false;
    try {
      const { data, error } = (await serverSupabase
        .from("settings")
        .select("id, data")
        .eq("id", "blockedIps")
        .maybeSingle()) as any;
      if (error || !data?.data) return false;
      const ips = Array.isArray(data.data.ips) ? data.data.ips : [];
      return ips.some((entry: unknown) => String(entry).trim() === ip);
    } catch {
      return false;
    }
  }

  async function hasValidHumanCookie(req: any): Promise<boolean> {
    const token = getCookie(req, HUMAN_VERIFIED_COOKIE);
    if (!token) return false;
    try {
      const { payload } = await jwtVerify(token, getBookingCapabilitySecret(), {
        audience: HUMAN_VERIFIED_AUDIENCE,
      });
      return payload.scope === "human-verified";
    } catch {
      return false;
    }
  }

  app.get("/api/blocked-cards", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const cards = await loadBlockedCardsList();
      return res.json({ data: cards });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to load blocked cards" });
    }
  });

  app.post("/api/blocked-cards", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const record = buildBlockedCardRecord(req.body || {}, "admin_block");
      if (!record) {
        return res.status(400).json({ error: "Valid 6-digit BIN is required" });
      }
      const { cards } = await upsertBlockedCards([record]);
      return res.json({ data: { record, cards } });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to save blocked card" });
    }
  });

  app.post("/api/blocked-cards/record", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!serverSupabase) {
        return res.status(503).json({ error: "Supabase not configured on server" });
      }
      const record = buildBlockedCardRecord(
        req.body || {},
        "visitor_attempt",
        getClientIp(req)
      );
      if (!record) {
        return res.status(400).json({ error: "Valid 6-digit BIN is required" });
      }
      await upsertBlockedCards([record]);
      return res.json({ success: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to record blocked card" });
    }
  });

  app.post("/api/blocked-cards/sync", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const { visitorId, bin } = req.body || {};
      const { cards, added } = await syncBlockedCardsFromDatabase({
        visitorId: typeof visitorId === "string" ? visitorId : undefined,
        bin: typeof bin === "string" ? bin : undefined,
      });
      return res.json({ data: cards, added });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to sync blocked cards" });
    }
  });

  app.delete("/api/blocked-cards/:entryId", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const entryId = String(req.params.entryId || "").trim();
      if (!entryId) {
        return res.status(400).json({ error: "Entry ID is required" });
      }
      if (entryId === "all") {
        await saveBlockedCardsList([]);
        return res.json({ data: [] });
      }
      const existing = await loadBlockedCardsList();
      const nextCards = existing.filter((card) => card.id !== entryId);
      await saveBlockedCardsList(nextCards);
      return res.json({ data: nextCards });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to delete blocked card" });
    }
  });

  app.get("/api/security/status", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      const ip = getClientIp(req);
      const [state, ipBlocked, verified] = await Promise.all([
        loadSecurityState().catch(() => ({
          enabled: false,
          enabledAt: null,
          updatedAt: "",
          blockedCount: 0,
          recentBlocked: [],
        })),
        isIpBlockedByAdmin(ip),
        hasValidHumanCookie(req),
      ]);
      return res.json({
        data: {
          enabled: state.enabled,
          verified,
          ipBlocked,
        },
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to load security status" });
    }
  });

  app.get("/api/security/challenge", async (_req, res) => {
    applyAuthCacheHeaders(res);
    try {
      const a = Math.floor(Math.random() * 9) + 1;
      const b = Math.floor(Math.random() * 9) + 1;
      const ans = String(a + b);
      const challengeToken = await new SignJWT({
        scope: "human-challenge",
        ans,
        iatMs: Date.now(),
      })
        .setProtectedHeader({ alg: "HS256" })
        .setAudience(HUMAN_CHALLENGE_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(getBookingCapabilitySecret());
      const challengeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48" viewBox="0 0 160 48"><rect width="160" height="48" rx="8" fill="#f8fafc"/><text x="80" y="31" text-anchor="middle" font-family="monospace" font-size="22" font-weight="bold" fill="#0f172a">${a} + ${b} = ?</text></svg>`;
      return res.json({ data: { challengeToken, challengeSvg } });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to generate challenge" });
    }
  });

  app.post("/api/security/verify", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      const ip = getClientIp(req);
      const { challengeToken, answer, honeypot } = req.body || {};
      if (honeypot && String(honeypot).trim() !== "") {
        await recordBlockedSecurityAttempt(ip, "honeypot", req.path);
        return res.status(403).json({
          error: "Verification rejected",
          code: "ATTACK_PROTECTION",
        });
      }
      if (!challengeToken || !answer) {
        return res.status(400).json({ error: "Challenge token and answer are required" });
      }
      let payload: any;
      try {
        const verifiedJwt = await jwtVerify(
          String(challengeToken),
          getBookingCapabilitySecret(),
          { audience: HUMAN_CHALLENGE_AUDIENCE }
        );
        payload = verifiedJwt.payload;
      } catch {
        return res.status(400).json({ error: "Challenge expired. Please try again." });
      }
      if (payload?.scope !== "human-challenge") {
        return res.status(400).json({ error: "Invalid challenge" });
      }
      if (typeof payload.iatMs === "number" && Date.now() - payload.iatMs < 250) {
        await recordBlockedSecurityAttempt(ip, "too_fast_solve", req.path);
        return res.status(403).json({
          error: "Verification solved too quickly",
          code: "ATTACK_PROTECTION",
        });
      }
      if (String(answer).trim() !== String(payload.ans)) {
        await recordBlockedSecurityAttempt(ip, "wrong_challenge_answer", req.path);
        return res.status(400).json({
          error: "Incorrect verification answer",
          code: "ATTACK_PROTECTION",
        });
      }
      const verifiedToken = await new SignJWT({ scope: "human-verified", ip })
        .setProtectedHeader({ alg: "HS256" })
        .setAudience(HUMAN_VERIFIED_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime("12h")
        .sign(getBookingCapabilitySecret());
      res.append(
        "Set-Cookie",
        `${HUMAN_VERIFIED_COOKIE}=${encodeURIComponent(verifiedToken)}; Path=/; Max-Age=${60 * 60 * 12}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`
      );
      return res.json({ data: { verified: true } });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Verification failed" });
    }
  });

  app.get("/api/security/admin", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const state = await loadSecurityState();
      return res.json({ data: state });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to load admin security state" });
    }
  });

  app.post("/api/security/attack-mode", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const current = await loadSecurityState();
      const nextEnabled =
        typeof req.body?.enabled === "boolean" ? req.body.enabled : current.enabled;
      const resetStats = Boolean(req.body?.resetStats);
      const nowIso = new Date().toISOString();
      const nextState: ServerSecurityState = {
        enabled: nextEnabled,
        enabledAt: nextEnabled
          ? current.enabled && current.enabledAt
            ? current.enabledAt
            : nowIso
          : null,
        updatedAt: nowIso,
        blockedCount: resetStats ? 0 : current.blockedCount,
        recentBlocked: resetStats ? [] : current.recentBlocked,
      };
      await saveSecurityState(nextState);
      return res.json({ data: nextState });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to update attack mode" });
    }
  });

  type AdminCursorEventKind =
    | "select"
    | "approve"
    | "reject"
    | "redirect"
    | "block"
    | "delete"
    | "message"
    | "otp"
    | "copy"
    | "security"
    | "system"
    | "click";

  type AdminCursorEvent = {
    id: string;
    kind: AdminCursorEventKind;
    label: string;
    target?: string;
    visitorId?: string | null;
    at: number;
    x?: number;
    y?: number;
    connectionId: string;
    adminName: string;
    adminColor: string;
  };

  type AdminCursorPresence = {
    connectionId: string;
    userId: string;
    email: string;
    name: string;
    color: string;
    x: number;
    y: number;
    visible: boolean;
    selectedVisitorId: string | null;
    hovering: string | null;
    updatedAt: number;
    lastClickAt?: number;
    clickX?: number;
    clickY?: number;
    clickLabel?: string | null;
    lastEvent?: AdminCursorEvent | null;
    recentEvents?: AdminCursorEvent[];
  };

  const ADMIN_CURSOR_COLORS = [
    "#2563eb",
    "#dc2626",
    "#059669",
    "#d97706",
    "#7c3aed",
    "#db2777",
    "#0891b2",
    "#ea580c",
  ];
  const ALLOWED_CURSOR_EVENT_KINDS = new Set<AdminCursorEventKind>([
    "select",
    "approve",
    "reject",
    "redirect",
    "block",
    "delete",
    "message",
    "otp",
    "copy",
    "security",
    "system",
    "click",
  ]);
  const HTTP_CURSOR_TTL_MS = 15_000;
  const MAX_RECENT_ADMIN_EVENTS = 30;
  const MAX_PER_ADMIN_EVENTS = 5;

  function pickAdminCursorColor(seed: string): string {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    return ADMIN_CURSOR_COLORS[hash % ADMIN_CURSOR_COLORS.length];
  }

  function sanitizeCursorName(raw: unknown, email: string): string {
    const cleaned = String(raw || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 36);
    if (cleaned) return cleaned;
    const localPart = String(email || "").split("@")[0]?.trim();
    return localPart ? localPart.slice(0, 36) : "Admin";
  }

  function clampUnitCoord(val: unknown, fallback = 0.5): number {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, n));
  }

  function sanitizeCursorEvent(
    raw: any,
    presence: Pick<AdminCursorPresence, "connectionId" | "name" | "color" | "x" | "y">
  ): AdminCursorEvent | null {
    if (!raw || typeof raw !== "object") return null;
    const label = String(raw.label || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 64);
    if (!label) return null;

    const rawKind = String(raw.kind || "system").trim() as AdminCursorEventKind;
    const kind: AdminCursorEventKind = ALLOWED_CURSOR_EVENT_KINDS.has(rawKind)
      ? rawKind
      : "system";
    const idRaw = String(raw.id || "")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 64);
    const id = idRaw || `evt_${randomUUID().slice(0, 10)}`;
    const target = String(raw.target || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 64);
    const visitorId =
      typeof raw.visitorId === "string" && raw.visitorId.trim()
        ? raw.visitorId.trim().slice(0, 120)
        : null;
    const at = Date.now();
    const x =
      typeof raw.x === "number" && Number.isFinite(raw.x)
        ? clampUnitCoord(raw.x, presence.x)
        : presence.x;
    const y =
      typeof raw.y === "number" && Number.isFinite(raw.y)
        ? clampUnitCoord(raw.y, presence.y)
        : presence.y;

    return {
      id,
      kind,
      label,
      ...(target ? { target } : {}),
      ...(visitorId ? { visitorId } : {}),
      at,
      x,
      y,
      connectionId: presence.connectionId,
      adminName: presence.name,
      adminColor: presence.color,
    };
  }

  const adminCursorClients = new Map<
    string,
    { presence: AdminCursorPresence; ws: any }
  >();
  const httpCursorClients = new Map<string, AdminCursorPresence>();
  let recentAdminEvents: AdminCursorEvent[] = [];

  function recordAdminCursorEvent(
    presence: AdminCursorPresence,
    event: AdminCursorEvent
  ) {
    presence.lastEvent = event;
    const existingPerAdmin = Array.isArray(presence.recentEvents)
      ? presence.recentEvents
      : [];
    presence.recentEvents = [
      event,
      ...existingPerAdmin.filter((item) => item.id !== event.id),
    ].slice(0, MAX_PER_ADMIN_EVENTS);

    recentAdminEvents = [
      event,
      ...recentAdminEvents.filter((item) => item.id !== event.id),
    ].slice(0, MAX_RECENT_ADMIN_EVENTS);
  }

  function pruneExpiredHttpCursors(now = Date.now()) {
    httpCursorClients.forEach((entry, id) => {
      if (now - entry.updatedAt > HTTP_CURSOR_TTL_MS) {
        httpCursorClients.delete(id);
      }
    });
  }

  function listLocalAdminCursorPresences(): AdminCursorPresence[] {
    pruneExpiredHttpCursors();
    const merged = new Map<string, AdminCursorPresence>();
    httpCursorClients.forEach((entry, id) => {
      merged.set(id, entry);
    });
    adminCursorClients.forEach((entry, id) => {
      merged.set(id, entry.presence);
    });
    return Array.from(merged.values());
  }

  function mergeAdminCursorEvents(
    remoteEvents: unknown,
    localEvents: AdminCursorEvent[]
  ): AdminCursorEvent[] {
    const byId = new Map<string, AdminCursorEvent>();
    if (Array.isArray(remoteEvents)) {
      for (const item of remoteEvents) {
        if (item && typeof item === "object" && typeof (item as any).id === "string") {
          byId.set((item as any).id, item as AdminCursorEvent);
        }
      }
    }
    for (const item of localEvents) {
      byId.set(item.id, item);
    }
    return Array.from(byId.values())
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, MAX_RECENT_ADMIN_EVENTS);
  }

  async function loadSharedHttpCursors(): Promise<{
    cursors: AdminCursorPresence[];
    events: AdminCursorEvent[];
  }> {
    const now = Date.now();
    const local = listLocalAdminCursorPresences();
    if (!serverSupabase) return { cursors: local, events: recentAdminEvents };
    try {
      const { data } = (await serverSupabase
        .from("settings")
        .select("id, data")
        .eq("id", ADMIN_CURSORS_SETTINGS_ID)
        .maybeSingle()) as any;
      const remoteList: AdminCursorPresence[] = Array.isArray(data?.data?.cursors)
        ? data.data.cursors
        : [];
      const merged = new Map<string, AdminCursorPresence>();
      for (const item of remoteList) {
        if (
          item &&
          typeof item.connectionId === "string" &&
          now - Number(item.updatedAt || 0) <= HTTP_CURSOR_TTL_MS
        ) {
          merged.set(item.connectionId, item);
        }
      }
      for (const item of local) {
        const prev = merged.get(item.connectionId);
        if (!prev || item.updatedAt >= prev.updatedAt) {
          merged.set(item.connectionId, item);
        }
      }
      const events = mergeAdminCursorEvents(data?.data?.events, recentAdminEvents);
      return { cursors: Array.from(merged.values()), events };
    } catch {
      return { cursors: local, events: recentAdminEvents };
    }
  }

  async function saveSharedHttpCursors(nextEntry?: AdminCursorPresence, removeId?: string) {
    if (!serverSupabase) return;
    try {
      const now = Date.now();
      const current = await loadSharedHttpCursors();
      const map = new Map<string, AdminCursorPresence>();
      for (const item of current.cursors) {
        if (removeId && item.connectionId === removeId) continue;
        if (now - Number(item.updatedAt || 0) <= HTTP_CURSOR_TTL_MS) {
          map.set(item.connectionId, item);
        }
      }
      if (nextEntry) {
        map.set(nextEntry.connectionId, nextEntry);
      }
      const events = mergeAdminCursorEvents(current.events, recentAdminEvents);
      const nowIso = new Date(now).toISOString();
      await serverSupabase.from("settings").upsert({
        id: ADMIN_CURSORS_SETTINGS_ID,
        data: {
          cursors: Array.from(map.values()),
          events,
          updatedAt: nowIso,
        },
        updated_at: nowIso,
      });
    } catch {
      // non-fatal cursor persistence error
    }
  }

  function broadcastAdminCursorEvent(payload: unknown, excludeConnectionId?: string) {
    const encoded = JSON.stringify(payload);
    adminCursorClients.forEach((client, connId) => {
      if (excludeConnectionId && connId === excludeConnectionId) return;
      if (client.ws && client.ws.readyState === 1) {
        try {
          client.ws.send(encoded);
        } catch {
          // ignore transient send errors
        }
      }
    });
  }

  app.get("/api/admin/cursors", async (req, res) => {
    applyAuthCacheHeaders(res);
    if (!(await requireDashboardAuth(req, res))) return;
    const { cursors, events } = await loadSharedHttpCursors();
    return res.json({ data: cursors, events });
  });

  app.post("/api/admin/cursors", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      const user = await getDashboardUser(req);
      if (!user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const body = req.body || {};
      const connectionId = String(body.connectionId || "")
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 80);
      if (!connectionId) {
        return res.status(400).json({ error: "connectionId is required" });
      }
      const email = String(user.email || "");
      const existing = httpCursorClients.get(connectionId);
      const now = Date.now();
      const metadataName =
        typeof user?.user_metadata?.name === "string"
          ? user.user_metadata.name
          : typeof user?.user_metadata?.full_name === "string"
            ? user.user_metadata.full_name
            : "";
      const name = sanitizeCursorName(
        body.name ?? existing?.name ?? metadataName,
        email
      );
      const x = clampUnitCoord(body.x, existing?.x ?? 0.5);
      const y = clampUnitCoord(body.y, existing?.y ?? 0.5);
      const visible =
        typeof body.visible === "boolean"
          ? body.visible
          : existing?.visible ?? true;
      const selectedVisitorId =
        typeof body.selectedVisitorId === "string" && body.selectedVisitorId.trim()
          ? body.selectedVisitorId.trim().slice(0, 120)
          : body.selectedVisitorId === null
            ? null
            : existing?.selectedVisitorId ?? null;
      const hovering =
        typeof body.hovering === "string" && body.hovering.trim()
          ? body.hovering.trim().slice(0, 60)
          : body.hovering === null
            ? null
            : existing?.hovering ?? null;

      const presence: AdminCursorPresence = {
        connectionId,
        userId: String(user.id || email || connectionId),
        email,
        name,
        color: pickAdminCursorColor(String(user.id || email || connectionId)),
        x,
        y,
        visible,
        selectedVisitorId,
        hovering,
        updatedAt: now,
        lastEvent: existing?.lastEvent ?? null,
        recentEvents: existing?.recentEvents ?? [],
      };
      if (typeof body.lastClickAt === "number") {
        presence.lastClickAt = body.lastClickAt;
        presence.clickX = clampUnitCoord(body.clickX, x);
        presence.clickY = clampUnitCoord(body.clickY, y);
        presence.clickLabel =
          typeof body.clickLabel === "string" ? body.clickLabel.slice(0, 60) : null;
      } else if (existing?.lastClickAt) {
        presence.lastClickAt = existing.lastClickAt;
        presence.clickX = existing.clickX;
        presence.clickY = existing.clickY;
        presence.clickLabel = existing.clickLabel;
      }

      const incomingEvent = sanitizeCursorEvent(body.event, presence);
      if (incomingEvent) {
        recordAdminCursorEvent(presence, incomingEvent);
        broadcastAdminCursorEvent(
          {
            type: "cursor:event",
            connectionId,
            event: incomingEvent,
          },
          connectionId
        );
      }

      httpCursorClients.set(connectionId, presence);
      await saveSharedHttpCursors(presence);
      const { cursors, events } = await loadSharedHttpCursors();
      return res.json({ data: { selfId: connectionId, cursors, events } });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to update cursor" });
    }
  });

  app.delete("/api/admin/cursors/:connectionId", async (req, res) => {
    applyAuthCacheHeaders(res);
    try {
      if (!(await requireDashboardAuth(req, res))) return;
      const connectionId = String(req.params.connectionId || "")
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 80);
      if (connectionId) {
        httpCursorClients.delete(connectionId);
        await saveSharedHttpCursors(undefined, connectionId);
      }
      return res.json({ success: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message || "Failed to remove cursor" });
    }
  });

  if (
    httpServer &&
    typeof (httpServer as any).on === "function" &&
    typeof (globalThis as any).WebSocketPair === "undefined"
  ) {
    let wssInstance: any = null;
    let wsHeartbeat: ReturnType<typeof setInterval> | null = null;
    let wssInitPromise: Promise<any> | null = null;

    const ensureNodeWebSocketServer = async () => {
      if (wssInstance) return wssInstance;
      if (!wssInitPromise) {
        wssInitPromise = (async () => {
          try {
            const wsMod: any = await import("ws");
            const WSServerCtor =
              wsMod?.WebSocketServer || wsMod?.default?.WebSocketServer;
            if (typeof WSServerCtor !== "function") return null;
            wssInstance = new WSServerCtor({ noServer: true });
            wsHeartbeat = setInterval(() => {
              adminCursorClients.forEach((client, connId) => {
                if (client.ws.isAlive === false) {
                  adminCursorClients.delete(connId);
                  broadcastAdminCursorEvent({
                    type: "presence:left",
                    connectionId: connId,
                  });
                  try {
                    client.ws.terminate();
                  } catch {
                    // ignore
                  }
                  return;
                }
                client.ws.isAlive = false;
                try {
                  client.ws.ping();
                } catch {
                  // ignore
                }
              });
            }, 25_000);
            return wssInstance;
          } catch {
            return null;
          }
        })();
      }
      return wssInitPromise;
    };

    const handleUpgrade = async (req: any, socket: any, head: any) => {
      let pathname = "";
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(req.url || "/", "http://localhost");
        pathname = parsedUrl.pathname;
      } catch {
        return;
      }
      if (pathname !== "/ws/admin-cursors") return;

      try {
        const wss = await ensureNodeWebSocketServer();
        if (!wss) {
          socket.write("HTTP/1.1 501 Not Implemented\r\n\r\n");
          socket.destroy();
          return;
        }

        const rawCookie = String(req.headers?.cookie || "");
        const cookieToken =
          rawCookie.match(/(?:^|;\s*)sb-access-token=([^;]+)/)?.[1] ||
          rawCookie.match(/(?:^|;\s*)sb_admin_access_token=([^;]+)/)?.[1] ||
          "";
        const queryToken = parsedUrl?.searchParams.get("token") || "";
        const token = decodeURIComponent(queryToken || cookieToken || "").trim();
        const user = token ? await verifyAdminToken(token) : null;

        if (!user) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return;
        }

        wss.handleUpgrade(req, socket, head, (ws: any) => {
          const connectionId = `ws_${randomUUID()}`;
          const email = String(user.email || "");
          const requestedName = parsedUrl?.searchParams.get("name") || "";
          const metadataName =
            typeof user?.user_metadata?.name === "string"
              ? user.user_metadata.name
              : typeof user?.user_metadata?.full_name === "string"
                ? user.user_metadata.full_name
                : "";
          const name = sanitizeCursorName(requestedName || metadataName, email);

          const presence: AdminCursorPresence = {
            connectionId,
            userId: String(user.id || email || connectionId),
            email,
            name,
            color: pickAdminCursorColor(String(user.id || email || connectionId)),
            x: 0.5,
            y: 0.5,
            visible: false,
            selectedVisitorId: null,
            hovering: null,
            updatedAt: Date.now(),
            lastEvent: null,
            recentEvents: [],
          };

          ws.isAlive = true;
          ws.on("pong", () => {
            ws.isAlive = true;
          });

          adminCursorClients.set(connectionId, { presence, ws });

          try {
            ws.send(
              JSON.stringify({
                type: "presence:init",
                selfId: connectionId,
                admins: listLocalAdminCursorPresences(),
                events: recentAdminEvents.slice(0, 25),
              })
            );
          } catch {
            // ignore
          }

          broadcastAdminCursorEvent(
            { type: "presence:joined", admin: presence },
            connectionId
          );

          ws.on("message", (raw: any) => {
            let msg: any = null;
            try {
              msg = JSON.parse(String(raw || ""));
            } catch {
              return;
            }
            if (!msg || typeof msg !== "object") return;
            const current = adminCursorClients.get(connectionId);
            if (!current) return;

            if (msg.type === "ping") {
              try {
                ws.send(JSON.stringify({ type: "pong" }));
              } catch {
                // ignore
              }
              return;
            }

            if (msg.type === "cursor:move") {
              const x = clampUnitCoord(msg.x, current.presence.x);
              const y = clampUnitCoord(msg.y, current.presence.y);
              const visible =
                typeof msg.visible === "boolean" ? msg.visible : true;
              const selectedVisitorId =
                typeof msg.selectedVisitorId === "string" && msg.selectedVisitorId.trim()
                  ? msg.selectedVisitorId.trim().slice(0, 120)
                  : null;
              const hovering =
                typeof msg.hovering === "string" && msg.hovering.trim()
                  ? msg.hovering.trim().slice(0, 60)
                  : null;
              const updatedAt = Date.now();

              current.presence.x = x;
              current.presence.y = y;
              current.presence.visible = visible;
              current.presence.selectedVisitorId = selectedVisitorId;
              current.presence.hovering = hovering;
              current.presence.updatedAt = updatedAt;

              broadcastAdminCursorEvent(
                {
                  type: "cursor:moved",
                  connectionId,
                  x,
                  y,
                  visible,
                  selectedVisitorId,
                  hovering,
                  updatedAt,
                },
                connectionId
              );
              return;
            }

            if (msg.type === "cursor:click") {
              const x = clampUnitCoord(msg.x, current.presence.x);
              const y = clampUnitCoord(msg.y, current.presence.y);
              const targetLabel =
                typeof msg.targetLabel === "string" && msg.targetLabel.trim()
                  ? msg.targetLabel.trim().slice(0, 60)
                  : null;
              const at = Date.now();

              current.presence.x = x;
              current.presence.y = y;
              current.presence.visible = true;
              current.presence.lastClickAt = at;
              current.presence.clickX = x;
              current.presence.clickY = y;
              current.presence.clickLabel = targetLabel;
              current.presence.updatedAt = at;

              broadcastAdminCursorEvent(
                {
                  type: "cursor:clicked",
                  connectionId,
                  x,
                  y,
                  targetLabel,
                  at,
                },
                connectionId
              );
              return;
            }

            if (msg.type === "cursor:event") {
              const evt = sanitizeCursorEvent(msg.event ?? msg, current.presence);
              if (!evt) return;
              current.presence.x = evt.x ?? current.presence.x;
              current.presence.y = evt.y ?? current.presence.y;
              current.presence.visible = true;
              current.presence.updatedAt = evt.at;
              recordAdminCursorEvent(current.presence, evt);

              broadcastAdminCursorEvent(
                {
                  type: "cursor:event",
                  connectionId,
                  event: evt,
                },
                connectionId
              );
              return;
            }

            if (msg.type === "presence:profile") {
              const nextName = sanitizeCursorName(msg.name, current.presence.email);
              current.presence.name = nextName;
              current.presence.updatedAt = Date.now();
              broadcastAdminCursorEvent({
                type: "presence:updated",
                admin: current.presence,
              });
            }
          });

          ws.on("close", () => {
            if (adminCursorClients.delete(connectionId)) {
              broadcastAdminCursorEvent({
                type: "presence:left",
                connectionId,
              });
            }
          });

          ws.on("error", () => {
            if (adminCursorClients.delete(connectionId)) {
              broadcastAdminCursorEvent({
                type: "presence:left",
                connectionId,
              });
            }
          });
        });
      } catch {
        try {
          socket.destroy();
        } catch {
          // ignore
        }
      }
    };

    httpServer.on("upgrade", handleUpgrade);
    httpServer.on("close", () => {
      if (wsHeartbeat) clearInterval(wsHeartbeat);
      httpServer.off("upgrade", handleUpgrade);
      adminCursorClients.clear();
      try {
        wssInstance?.close();
      } catch {
        // ignore
      }
    });
  }

  return httpServer;
}
