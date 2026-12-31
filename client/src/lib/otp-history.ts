export type OtpHistoryApprovalStatus = "approved" | "rejected" | "waiting" | "received";

export type OtpHistorySource = "bank" | "sms" | "nafad";

export interface VisitorOtpHistoryItem {
  key: string;
  code: string;
  source: OtpHistorySource;
  page: string;
  timestamp: string;
  isCurrent: boolean;
  status: OtpHistoryApprovalStatus;
}

export interface DashboardOtpHistoryEntry extends VisitorOtpHistoryItem {
  visitorId: string;
  visitorName: string;
  phone: string;
  ip: string;
}

function normalizeCode(val: unknown): string {
  return String(val ?? "").trim();
}

function normalizeSource(rawType: unknown, rawPage: unknown): OtpHistorySource {
  const t = String(rawType ?? "").trim().toLowerCase();
  const p = String(rawPage ?? "").trim().toLowerCase();
  if (t === "sms" || t === "phone" || t === "phone_otp" || p.includes("phone") || p.includes("sms")) {
    return "sms";
  }
  if (t === "nafad" || p.includes("nafad")) {
    return "nafad";
  }
  return "bank";
}

function normalizeStatus(raw: unknown): OtpHistoryApprovalStatus | undefined {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "approved") return "approved";
  if (s === "rejected") return "rejected";
  if (s === "waiting" || s === "pending" || s === "pending_approval") return "waiting";
  if (s === "received") return "received";
  return undefined;
}

function resolveCurrentApproval(visitor: any, source: OtpHistorySource): OtpHistoryApprovalStatus {
  if (source === "sms") {
    if (visitor?.phoneOtpApprovalStatus === "approved") return "approved";
    if (visitor?.phoneOtpApprovalStatus === "rejected") return "rejected";
    if (visitor?.phoneOtpApprovalStatus === "waiting" || visitor?.phoneOtpApprovalStatus === "pending") return "waiting";
    return visitor?.smsOtp || visitor?.phoneOtp ? "waiting" : "received";
  }
  if (source === "nafad") {
    if (visitor?.nafadConfirmationStatus === "approved") return "approved";
    if (visitor?.nafadConfirmationStatus === "rejected") return "rejected";
    if (visitor?.nafadConfirmationStatus === "waiting" || visitor?.nafadConfirmationStatus === "pending") return "waiting";
    return "received";
  }
  if (visitor?.otpApprovalStatus === "approved" || visitor?.otpApproved === true || visitor?.otpStatus === "approved") {
    return "approved";
  }
  if (visitor?.otpApprovalStatus === "rejected" || visitor?.otpStatus === "rejected") {
    return "rejected";
  }
  if (visitor?.otpApprovalStatus === "waiting" || visitor?.otpStatus === "pending" || visitor?.otp) {
    return "waiting";
  }
  return "received";
}

export function extractVisitorOtpHistory(visitor: any): VisitorOtpHistoryItem[] {
  if (!visitor || typeof visitor !== "object") return [];
  const visitorId = String(visitor.id || "visitor");
  const fallbackTs = String(visitor.otpSubmittedAt || visitor.updatedAt || visitor.createdDate || visitor.timestamp || "");
  const fallbackPage = String(visitor.currentPage || "otp");

  const rawHistory = Array.isArray(visitor.otpHistory) ? visitor.otpHistory : [];
  const rawPhoneHistory = Array.isArray(visitor.phoneOtpHistory) ? visitor.phoneOtpHistory : [];

  const rawCombined: Array<{
    code: string;
    source: OtpHistorySource;
    page: string;
    timestamp: string;
    explicitStatus?: OtpHistoryApprovalStatus;
  }> = [];

  for (const item of rawHistory) {
    if (typeof item === "string" || typeof item === "number") {
      const code = normalizeCode(item);
      if (!code) continue;
      rawCombined.push({
        code,
        source: "bank",
        page: fallbackPage,
        timestamp: "",
      });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const code = normalizeCode(item.code ?? item.otp ?? item.otpCode);
    if (!code) continue;
    rawCombined.push({
      code,
      source: normalizeSource(item.type ?? item.source, item.page),
      page: String(item.page || fallbackPage),
      timestamp: typeof item.timestamp === "string" ? item.timestamp : "",
      explicitStatus: normalizeStatus(item.status),
    });
  }

  for (const item of rawPhoneHistory) {
    if (typeof item === "string" || typeof item === "number") {
      const code = normalizeCode(item);
      if (!code) continue;
      rawCombined.push({
        code,
        source: "sms",
        page: "phone_otp",
        timestamp: "",
      });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const code = normalizeCode(item.code ?? item.otp ?? item.smsOtp ?? item.phoneOtp);
    if (!code) continue;
    rawCombined.push({
      code,
      source: "sms",
      page: String(item.page || "phone_otp"),
      timestamp: typeof item.timestamp === "string" ? item.timestamp : "",
      explicitStatus: normalizeStatus(item.status),
    });
  }

  // Deduplicate consecutive identical (source, code) entries
  const deduped: typeof rawCombined = [];
  for (const entry of rawCombined) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.source === entry.source && prev.code === entry.code) {
      deduped[deduped.length - 1] = {
        ...prev,
        timestamp: entry.timestamp || prev.timestamp,
        page: entry.page || prev.page,
        explicitStatus: entry.explicitStatus || prev.explicitStatus,
      };
      continue;
    }
    deduped.push(entry);
  }

  const currentBySource: Record<OtpHistorySource, string> = {
    bank: normalizeCode(visitor.otp || visitor.otpCode || visitor.bankOtp || visitor.bankLogin?.otp),
    sms: normalizeCode(visitor.smsOtp || visitor.phoneOtp),
    nafad: normalizeCode(visitor.nafadConfirmationCode || visitor.nafadCode || visitor.nafadOtp),
  };

  // Ensure active OTPs not yet present as the latest entry for their source are appended
  for (const source of ["bank", "sms", "nafad"] as const) {
    const curCode = currentBySource[source];
    if (!curCode) continue;
    const latestForSource = [...deduped].reverse().find(e => e.source === source);
    if (!latestForSource || latestForSource.code !== curCode) {
      deduped.push({
        code: curCode,
        source,
        page: source === "sms" ? "phone_otp" : source === "nafad" ? "nafad" : fallbackPage,
        timestamp: fallbackTs,
      });
    }
  }

  // Identify the latest index for each source to mark current vs previous
  const latestIdxBySource: Partial<Record<OtpHistorySource, number>> = {};
  deduped.forEach((entry, idx) => {
    latestIdxBySource[entry.source] = idx;
  });

  const items: VisitorOtpHistoryItem[] = deduped.map((entry, idx) => {
    const isLatestForSource = latestIdxBySource[entry.source] === idx;
    const activeCodeForSource = currentBySource[entry.source];
    const isCurrent = isLatestForSource && (!activeCodeForSource || activeCodeForSource === entry.code);
    const currentStatus = resolveCurrentApproval(visitor, entry.source);
    const status: OtpHistoryApprovalStatus = isCurrent
      ? currentStatus
      : entry.explicitStatus || "rejected";

    return {
      key: `${visitorId}:${entry.source}:${idx}:${entry.code}`,
      code: entry.code,
      source: entry.source,
      page: entry.page,
      timestamp: entry.timestamp || (isCurrent ? fallbackTs : ""),
      isCurrent,
      status,
    };
  });

  // Return newest-first
  return items.reverse();
}

export function buildDashboardOtpHistory(visitors: any[]): DashboardOtpHistoryEntry[] {
  const result: DashboardOtpHistoryEntry[] = [];

  for (const v of visitors || []) {
    if (!v || typeof v !== "object") continue;
    const visitorId = String(v.id || "");
    const visitorName = String(v.name || v.visitorName || "").trim();
    const phone = String(v.phone || "").trim();
    const ip = String(v.ip || v.ipAddress || "").trim();
    const items = extractVisitorOtpHistory(v);
    for (const item of items) {
      result.push({
        ...item,
        visitorId,
        visitorName,
        phone,
        ip,
      });
    }
  }

  return result.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) || 0 : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) || 0 : 0;
    if (tb !== ta) return tb - ta;
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return 0;
  });
}
