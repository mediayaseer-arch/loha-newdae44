import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import QRCode from "qrcode";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW_STEPS = 1;
const PENDING_SETUP_TTL_MS = 15 * 60 * 1000;
const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;

let ephemeralFallbackKey: string | null = null;

function getEphemeralFallbackKey(): string {
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = randomBytes(32).toString("hex");
  }
  return ephemeralFallbackKey;
}

export const ADMIN_2FA_SETTINGS_PREFIX = "admin_2fa_";
export const ADMIN_ACCESS_SETTINGS_ID = "admin_access";
export const ADMIN_SECURITY_SETTINGS_ID = "admin_security_state";
export const ADMIN_BLOCKED_CARDS_SETTINGS_ID = "blockedCards";
export const ADMIN_CURSORS_SETTINGS_ID = "admin_cursors_live";

export function isTwoFactorSettingsId(id: string): boolean {
  return String(id || "").startsWith(ADMIN_2FA_SETTINGS_PREFIX);
}

export function isProtectedAdminSettingId(id: string): boolean {
  const clean = String(id || "");
  return (
    isTwoFactorSettingsId(clean) ||
    clean === ADMIN_ACCESS_SETTINGS_ID ||
    clean === ADMIN_SECURITY_SETTINGS_ID ||
    clean === ADMIN_BLOCKED_CARDS_SETTINGS_ID ||
    clean === ADMIN_CURSORS_SETTINGS_ID
  );
}

export function getTwoFactorSettingsId(userId: string): string {
  return `${ADMIN_2FA_SETTINGS_PREFIX}${String(userId || "").trim()}`;
}

function getEncryptionKey(): Buffer {
  const raw =
    process.env.TWO_FACTOR_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    getEphemeralFallbackKey();
  return createHash("sha256").update(`diriyah-2fa-v1:${raw}`).digest();
}

export function encryptTwoFactorSecret(plainSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plainSecret, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptTwoFactorSecret(payload: string): string {
  const parts = String(payload || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted 2FA secret");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = String(input || "")
    .toUpperCase()
    .replace(/=+$/g, "")
    .replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function buildOtpAuthUri(
  email: string,
  secretBase32: string,
  issuer = "Diriyah Panel",
): string {
  const safeIssuer = encodeURIComponent(issuer);
  const label = `${safeIssuer}:${encodeURIComponent(email || "admin")}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secretBase32)}&issuer=${safeIssuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}

export async function buildQrCodeDataUrl(otpauthUrl: string): Promise<string> {
  const svg = await QRCode.toString(otpauthUrl, {
    type: "svg",
    width: 220,
    margin: 1,
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
): string {
  const counter = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  return generateHotpCode(secretBase32, counter);
}

function generateHotpCode(secretBase32: string, counter: number): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** TOTP_DIGITS;
  return String(binCode % mod).padStart(TOTP_DIGITS, "0");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options?: { timestampMs?: number; lastUsedStep?: number | null },
): { valid: boolean; matchedStep?: number } {
  const normalized = String(rawCode || "").replace(/\D/g, "");
  if (normalized.length !== TOTP_DIGITS) {
    return { valid: false };
  }
  const timestampMs = options?.timestampMs ?? Date.now();
  const currentStep = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  const lastUsedStep =
    typeof options?.lastUsedStep === "number" ? options.lastUsedStep : -1;

  for (let delta = -TOTP_WINDOW_STEPS; delta <= TOTP_WINDOW_STEPS; delta++) {
    const step = currentStep + delta;
    if (step < 0 || step <= lastUsedStep) continue;
    const expected = generateHotpCode(secretBase32, step);
    if (safeEqualStrings(normalized, expected)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false };
}

export function normalizeRecoveryCode(rawCode: string): string {
  return String(rawCode || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function hashWithSalt(value: string, saltHex: string): string {
  return scryptSync(value, saltHex, 32).toString("hex");
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): {
  plainCodes: string[];
  hashedCodes: Array<{ salt: string; hash: string }>;
} {
  const plainCodes: string[] = [];
  const hashedCodes: Array<{ salt: string; hash: string }> = [];
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let raw = "";
    for (let j = 0; j < 8; j++) {
      raw += alphabet[bytes[j] % alphabet.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    const salt = randomBytes(16).toString("hex");
    plainCodes.push(formatted);
    hashedCodes.push({ salt, hash: hashWithSalt(raw, salt) });
  }

  return { plainCodes, hashedCodes };
}

export function consumeRecoveryCode(
  hashedCodes: Array<{ salt: string; hash: string }>,
  rawCode: string,
): { valid: boolean; remaining: Array<{ salt: string; hash: string }> } {
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length < 8 || !Array.isArray(hashedCodes)) {
    return { valid: false, remaining: hashedCodes || [] };
  }

  let matchedIndex = -1;
  for (let i = 0; i < hashedCodes.length; i++) {
    const entry = hashedCodes[i];
    if (!entry?.salt || !entry?.hash) continue;
    const candidate = hashWithSalt(normalized, entry.salt);
    if (safeEqualStrings(candidate, entry.hash)) {
      matchedIndex = i;
      break;
    }
  }

  if (matchedIndex === -1) {
    return { valid: false, remaining: hashedCodes };
  }

  const remaining = hashedCodes.filter((_, idx) => idx !== matchedIndex);
  return { valid: true, remaining };
}

export function generateEmailOtp(): {
  code: string;
  salt: string;
  hash: string;
  expiresAt: number;
} {
  const num = randomBytes(4).readUInt32BE(0) % 1_000_000;
  const code = String(num).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  return {
    code,
    salt,
    hash: hashWithSalt(code, salt),
    expiresAt: Date.now() + EMAIL_OTP_TTL_MS,
  };
}

export function verifyEmailOtp(
  pendingEmailOtp:
    | { salt: string; hash: string; expiresAt: number }
    | null
    | undefined,
  rawCode: string,
  nowMs = Date.now(),
): boolean {
  if (!pendingEmailOtp?.salt || !pendingEmailOtp?.hash) return false;
  if (nowMs > pendingEmailOtp.expiresAt) return false;
  const normalized = String(rawCode || "").replace(/\D/g, "");
  if (normalized.length !== 6) return false;
  const candidate = hashWithSalt(normalized, pendingEmailOtp.salt);
  return safeEqualStrings(candidate, pendingEmailOtp.hash);
}

export function maskEmailAddress(email: string | null | undefined): string {
  const clean = String(email || "").trim();
  const at = clean.indexOf("@");
  if (at <= 0) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length <= 2) {
    return `${local[0] || "*"}***@${domain}`;
  }
  return `${local.slice(0, 2)}${"*".repeat(Math.min(local.length - 2, 5))}@${domain}`;
}

export type StoredTwoFactorRecord = {
  userId: string;
  email: string;
  enabled: boolean;
  secretEncrypted?: string;
  pendingSecretEncrypted?: string;
  pendingCreatedAt?: number;
  lastUsedStep?: number;
  recoveryCodeHashes?: Array<{ salt: string; hash: string }>;
  pendingEmailOtp?: { salt: string; hash: string; expiresAt: number } | null;
  updatedAt: string;
};

export function isPendingSetupFresh(record: StoredTwoFactorRecord | null): boolean {
  if (!record?.pendingSecretEncrypted || !record.pendingCreatedAt) return false;
  return Date.now() - record.pendingCreatedAt <= PENDING_SETUP_TTL_MS;
}

export function newChallengeId(): string {
  return randomUUID();
}
