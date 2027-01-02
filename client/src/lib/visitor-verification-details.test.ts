import { describe, expect, it } from "vitest";
import {
  extractNafadDetails,
  extractPhoneVerificationDetails,
  extractSaudiBankLoginDetails,
  extractVisitorVerificationSummary,
  formatTelecomOperatorLabel,
  getVisibleVerificationSections,
  hasDisplayableValue,
  resolveVerificationStatus,
} from "./visitor-verification-details";

describe("visitor-verification-details", () => {
  it("extracts Nafad details from nafadConfirmationCode or nafadCode and formats status", () => {
    expect(
      extractNafadDetails({
        nafadConfirmationStatus: "approved",
        nafadConfirmationCode: "48",
      }),
    ).toEqual({
      status: "approved",
      statusLabel: "مقبول",
      tone: "approved",
      code: "48",
      hasData: true,
    });

    expect(
      extractNafadDetails({
        nafadConfirmationStatus: "waiting",
        nafadCode: "73",
      }),
    ).toEqual({
      status: "waiting",
      statusLabel: "بانتظار الموافقة",
      tone: "waiting",
      code: "73",
      hasData: true,
    });
  });

  it("extracts Phone Verification details including phoneNumber, idNumber, and telecom carrier", () => {
    expect(
      extractPhoneVerificationDetails({
        phoneNumber: "0551234567",
        idNumber: "1098765432",
        selectedCarrier: "stc",
      }),
    ).toEqual({
      phoneNumber: "0551234567",
      idNumber: "1098765432",
      carrier: "stc",
      carrierLabel: "STC (الاتصالات السعودية)",
      phoneOtp: "",
      phoneOtpStatus: "",
      phoneOtpStatusLabel: "—",
      phoneOtpTone: "neutral",
      hasData: true,
    });

    expect(formatTelecomOperatorLabel("mobily")).toBe("موبايلي (Mobily)");
    expect(formatTelecomOperatorLabel("zain")).toBe("زين (Zain)");
    expect(
      extractPhoneVerificationDetails({
        phone: "0500001111",
        saudiId: "1022334455",
        telecomOperator: "zain",
        smsOtp: "4455",
        phoneOtpApprovalStatus: "waiting",
      }),
    ).toMatchObject({
      phoneNumber: "0500001111",
      idNumber: "1022334455",
      carrierLabel: "زين (Zain)",
      phoneOtp: "4455",
      phoneOtpStatusLabel: "بانتظار الموافقة",
    });
  });

  it("extracts Saudi Bank Login details including bankName/bankId, credentials, bankOtp/status, and atmPin/pinStatus", () => {
    const bank = extractSaudiBankLoginDetails({
      selectedBankId: "rajhi",
      selectedBankName: "مصرف الراجحي",
      bankUsername: "user1098",
      bankPassword: "secretPassword!",
      bankOtp: "654321",
      bankOtpStatus: "waiting",
      atmPin: "4321",
      pinStatus: "approved",
      bankApprovalStatus: "pending",
    });

    expect(bank).toEqual({
      bankId: "rajhi",
      bankName: "مصرف الراجحي",
      bankUsername: "user1098",
      bankPassword: "secretPassword!",
      bankOtp: "654321",
      bankOtpStatus: "waiting",
      bankOtpStatusLabel: "بانتظار الموافقة",
      bankOtpTone: "waiting",
      atmPin: "4321",
      pinStatus: "approved",
      pinStatusLabel: "مقبول",
      pinTone: "approved",
      bankApprovalStatus: "pending",
      bankApprovalStatusLabel: "بانتظار الموافقة",
      bankApprovalTone: "waiting",
      hasData: true,
    });

    expect(
      extractSaudiBankLoginDetails({
        selectedBankId: "alinma",
      }).bankName,
    ).toBe("مصرف الإنماء");
  });

  it("returns clean empty summary when visitor has no verification fields yet", () => {
    const summary = extractVisitorVerificationSummary({ id: "v_1" });
    expect(summary.hasAnyData).toBe(false);
    expect(summary.nafad.statusLabel).toBe("—");
    expect(summary.nafad.code).toBe("");
    expect(summary.phone.phoneNumber).toBe("");
    expect(summary.bank.bankOtpStatusLabel).toBe("—");
    expect(resolveVerificationStatus("rejected")).toEqual({
      status: "rejected",
      label: "مرفوض",
      tone: "rejected",
    });
  });

  it("hides empty verification sections and placeholder values", () => {
    expect(hasDisplayableValue("")).toBe(false);
    expect(hasDisplayableValue("   ")).toBe(false);
    expect(hasDisplayableValue("—")).toBe(false);
    expect(hasDisplayableValue(null)).toBe(false);
    expect(hasDisplayableValue("48")).toBe(true);

    const emptySections = getVisibleVerificationSections(
      extractVisitorVerificationSummary({ id: "v_empty" }),
    );
    expect(emptySections).toEqual({
      nafad: false,
      phone: false,
      bank: false,
      any: false,
    });

    const nafadOnlySections = getVisibleVerificationSections(
      extractVisitorVerificationSummary({ nafadCode: "48" }),
    );
    expect(nafadOnlySections).toEqual({
      nafad: true,
      phone: false,
      bank: false,
      any: true,
    });

    const phoneOtpOnlySections = getVisibleVerificationSections(
      extractVisitorVerificationSummary({ smsOtp: "1234" }),
    );
    expect(phoneOtpOnlySections).toEqual({
      nafad: false,
      phone: false,
      bank: false,
      any: false,
    });
  });
});
