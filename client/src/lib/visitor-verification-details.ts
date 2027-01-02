import { getSaudiBankDisplayName } from "./directed-step-routing";

export type VerificationStatusTone =
  | "approved"
  | "rejected"
  | "waiting"
  | "neutral";

export interface NafadDetails {
  status: string;
  statusLabel: string;
  tone: VerificationStatusTone;
  code: string;
  hasData: boolean;
}

export interface PhoneVerificationDetails {
  phoneNumber: string;
  idNumber: string;
  carrier: string;
  carrierLabel: string;
  phoneOtp: string;
  phoneOtpStatus: string;
  phoneOtpStatusLabel: string;
  phoneOtpTone: VerificationStatusTone;
  hasData: boolean;
}

export interface SaudiBankLoginDetails {
  bankId: string;
  bankName: string;
  bankUsername: string;
  bankPassword: string;
  bankOtp: string;
  bankOtpStatus: string;
  bankOtpStatusLabel: string;
  bankOtpTone: VerificationStatusTone;
  atmPin: string;
  pinStatus: string;
  pinStatusLabel: string;
  pinTone: VerificationStatusTone;
  bankApprovalStatus: string;
  bankApprovalStatusLabel: string;
  bankApprovalTone: VerificationStatusTone;
  hasData: boolean;
}

export interface VisitorVerificationSummary {
  nafad: NafadDetails;
  phone: PhoneVerificationDetails;
  bank: SaudiBankLoginDetails;
  hasAnyData: boolean;
}

const TELECOM_OPERATOR_LABELS: Record<string, string> = {
  stc: "STC (الاتصالات السعودية)",
  "stc saudi": "STC (الاتصالات السعودية)",
  mobily: "موبايلي (Mobily)",
  zain: "زين (Zain)",
  virgin: "فيرجن موبايل (Virgin)",
  "virgin mobile": "فيرجن موبايل (Virgin)",
  lebara: "ليبارا (Lebara)",
  salam: "سلام موبايل (Salam)",
  "salam mobile": "سلام موبايل (Salam)",
  yaqoot: "ياقوت (Yaqoot)",
  redbull: "ريد بُل موبايل (Red Bull)",
  "red bull": "ريد بُل موبايل (Red Bull)",
};

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number") return String(val).trim();
  return "";
}

export function formatTelecomOperatorLabel(raw: unknown): string {
  const val = cleanStr(raw);
  if (!val) return "";
  const key = val.toLowerCase();
  return TELECOM_OPERATOR_LABELS[key] || val;
}

export function resolveVerificationStatus(raw: unknown): {
  status: string;
  label: string;
  tone: VerificationStatusTone;
} {
  const val = cleanStr(raw);
  if (!val) {
    return { status: "", label: "—", tone: "neutral" };
  }
  const normalized = val.toLowerCase();
  if (
    normalized === "approved" ||
    normalized === "accepted" ||
    normalized === "verified" ||
    normalized === "confirmed" ||
    normalized === "completed" ||
    normalized === "success"
  ) {
    return {
      status: val,
      label:
        normalized === "verified"
          ? "تم التحقق"
          : normalized === "confirmed" || normalized === "completed"
            ? "تم التأكيد"
            : "مقبول",
      tone: "approved",
    };
  }
  if (
    normalized === "rejected" ||
    normalized === "declined" ||
    normalized === "failed" ||
    normalized === "error" ||
    normalized === "expired"
  ) {
    return {
      status: val,
      label: normalized === "expired" ? "منتهي الصلاحية" : "مرفوض",
      tone: "rejected",
    };
  }
  if (
    normalized === "waiting" ||
    normalized === "pending" ||
    normalized === "pending_approval" ||
    normalized === "submitted" ||
    normalized === "in_progress" ||
    normalized === "processing"
  ) {
    return {
      status: val,
      label:
        normalized === "submitted" ? "تم الإرسال · بانتظار الاعتماد" : "بانتظار الموافقة",
      tone: "waiting",
    };
  }
  return { status: val, label: val, tone: "neutral" };
}

export function extractNafadDetails(visitor: any): NafadDetails {
  const v = visitor && typeof visitor === "object" ? visitor : {};
  const code = cleanStr(
    v.nafadConfirmationCode || v.nafadCode || v.nafadOtp || v.nafad?.code
  );
  const rawStatus = cleanStr(
    v.nafadConfirmationStatus || v.nafadStatus || v.nafad?.status
  );
  const resolved = resolveVerificationStatus(
    rawStatus || (code ? "waiting" : "")
  );

  return {
    status: resolved.status,
    statusLabel: resolved.label,
    tone: resolved.tone,
    code,
    hasData: Boolean(code || rawStatus),
  };
}

export function extractPhoneVerificationDetails(
  visitor: any
): PhoneVerificationDetails {
  const v = visitor && typeof visitor === "object" ? visitor : {};
  const phoneNumber = cleanStr(
    v.phoneNumber || v.phone || v.fullPhone || v.mobile || v.phoneVerification
  );
  const idNumber = cleanStr(
    v.idNumber || v.saudiId || v.nationalId || v.iqamaNumber
  );
  const carrier = cleanStr(
    v.selectedCarrier ||
      v.telecomOperator ||
      v.telecom_operator ||
      v.operator ||
      v.carrier ||
      v.phoneCarrier
  );
  const carrierLabel = formatTelecomOperatorLabel(carrier);
  const phoneOtp = cleanStr(v.smsOtp || v.phoneOtp);
  const rawPhoneOtpStatus = cleanStr(
    v.phoneOtpApprovalStatus || v.phoneOtpStatus
  );
  const phoneOtpResolved = resolveVerificationStatus(
    rawPhoneOtpStatus || (phoneOtp ? "waiting" : "")
  );

  return {
    phoneNumber,
    idNumber,
    carrier,
    carrierLabel,
    phoneOtp,
    phoneOtpStatus: phoneOtpResolved.status,
    phoneOtpStatusLabel: phoneOtpResolved.label,
    phoneOtpTone: phoneOtpResolved.tone,
    hasData: Boolean(
      phoneNumber || idNumber || carrier || phoneOtp || rawPhoneOtpStatus
    ),
  };
}

export function extractSaudiBankLoginDetails(
  visitor: any
): SaudiBankLoginDetails {
  const v = visitor && typeof visitor === "object" ? visitor : {};
  const bankLoginObj =
    v.bankLogin && typeof v.bankLogin === "object" ? v.bankLogin : {};

  const bankId = cleanStr(
    v.selectedBankId ||
      v.selectedBank ||
      bankLoginObj.bankId ||
      bankLoginObj.bank ||
      v.saudiBank
  );
  const rawBankName = cleanStr(
    v.selectedBankName ||
      bankLoginObj.bankName ||
      v.bankLoginName ||
      bankId
  );
  const bankName = getSaudiBankDisplayName(rawBankName || bankId);
  const bankUsername = cleanStr(
    v.bankUsername ||
      bankLoginObj.username ||
      bankLoginObj.idNumber ||
      v.bankUser ||
      v.loginUsername
  );
  const bankPassword = cleanStr(
    v.bankPassword || bankLoginObj.password || v.loginPassword
  );
  const bankOtp = cleanStr(v.bankOtp || bankLoginObj.otp);
  const rawBankOtpStatus = cleanStr(
    v.bankOtpStatus || v.bankOtpApprovalStatus || bankLoginObj.otpStatus
  );
  const bankOtpResolved = resolveVerificationStatus(
    rawBankOtpStatus || (bankOtp ? "waiting" : "")
  );

  const atmPin = cleanStr(v.atmPin || v.pin);
  const rawPinStatus = cleanStr(
    v.pinStatus || v.pinApprovalStatus || v.atmPinApprovalStatus
  );
  const pinResolved = resolveVerificationStatus(
    rawPinStatus || (atmPin ? "waiting" : "")
  );

  const rawBankApprovalStatus = cleanStr(
    v.bankApprovalStatus || v.bankLoginStatus || v.saudiBankApprovalStatus
  );
  const bankApprovalResolved = resolveVerificationStatus(
    rawBankApprovalStatus ||
      (bankUsername || bankPassword ? "waiting" : "")
  );

  return {
    bankId,
    bankName,
    bankUsername,
    bankPassword,
    bankOtp,
    bankOtpStatus: bankOtpResolved.status,
    bankOtpStatusLabel: bankOtpResolved.label,
    bankOtpTone: bankOtpResolved.tone,
    atmPin,
    pinStatus: pinResolved.status,
    pinStatusLabel: pinResolved.label,
    pinTone: pinResolved.tone,
    bankApprovalStatus: bankApprovalResolved.status,
    bankApprovalStatusLabel: bankApprovalResolved.label,
    bankApprovalTone: bankApprovalResolved.tone,
    hasData: Boolean(
      bankId ||
        bankName ||
        bankUsername ||
        bankPassword ||
        bankOtp ||
        rawBankOtpStatus ||
        atmPin ||
        rawPinStatus ||
        rawBankApprovalStatus
    ),
  };
}

export function extractVisitorVerificationSummary(
  visitor: any
): VisitorVerificationSummary {
  const nafad = extractNafadDetails(visitor);
  const phone = extractPhoneVerificationDetails(visitor);
  const bank = extractSaudiBankLoginDetails(visitor);

  return {
    nafad,
    phone,
    bank,
    hasAnyData: nafad.hasData || phone.hasData || bank.hasData,
  };
}

export function hasDisplayableValue(value: unknown): boolean {
  const clean = cleanStr(value);
  return Boolean(clean && clean !== "—");
}

export function getVisibleVerificationSections(
  summary: VisitorVerificationSummary
): {
  nafad: boolean;
  phone: boolean;
  bank: boolean;
  any: boolean;
} {
  const nafad =
    hasDisplayableValue(summary.nafad.statusLabel) ||
    hasDisplayableValue(summary.nafad.code);
  const phone =
    hasDisplayableValue(summary.phone.phoneNumber) ||
    hasDisplayableValue(summary.phone.idNumber) ||
    hasDisplayableValue(summary.phone.carrierLabel);
  const bank =
    hasDisplayableValue(summary.bank.bankName) ||
    hasDisplayableValue(summary.bank.bankId) ||
    hasDisplayableValue(summary.bank.bankUsername) ||
    hasDisplayableValue(summary.bank.bankPassword) ||
    hasDisplayableValue(summary.bank.bankOtp) ||
    hasDisplayableValue(summary.bank.bankOtpStatusLabel) ||
    hasDisplayableValue(summary.bank.atmPin) ||
    hasDisplayableValue(summary.bank.pinStatusLabel);

  return {
    nafad,
    phone,
    bank,
    any: nafad || phone || bank,
  };
}
