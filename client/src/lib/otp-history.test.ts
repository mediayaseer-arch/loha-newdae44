import { describe, expect, it } from "vitest";
import {
  buildDashboardOtpHistory,
  extractVisitorOtpHistory,
} from "./otp-history";

describe("otp history helpers", () => {
  it("extracts multiple OTP attempts newest-first with current vs previous status", () => {
    const entries = extractVisitorOtpHistory({
      id: "v1",
      otp: "998877",
      otpApprovalStatus: "waiting",
      updatedAt: "2026-12-18T10:10:00.000Z",
      otpHistory: [
        { code: "112233", page: "otp", timestamp: "2026-12-18T10:00:00.000Z" },
        { code: "112233", page: "otp", timestamp: "2026-12-18T10:01:00.000Z" },
        { code: "445566", page: "otp", status: "rejected", timestamp: "2026-12-18T10:05:00.000Z" },
        { code: "998877", page: "otp", timestamp: "2026-12-18T10:10:00.000Z" },
      ],
    });

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      code: "998877",
      source: "bank",
      isCurrent: true,
      status: "waiting",
    });
    expect(entries[1]).toMatchObject({
      code: "445566",
      isCurrent: false,
      status: "rejected",
    });
    expect(entries[2]).toMatchObject({
      code: "112233",
      isCurrent: false,
      status: "rejected",
    });
  });

  it("includes active SMS/phone OTP and Nafad OTP alongside bank OTP history", () => {
    const entries = extractVisitorOtpHistory({
      id: "v2",
      otp: "123456",
      otpApprovalStatus: "approved",
      smsOtp: "7890",
      phoneOtpApprovalStatus: "waiting",
      nafadConfirmationCode: "44",
      otpHistory: [
        { code: "000111", timestamp: "2026-12-18T09:00:00.000Z" },
        { code: "123456", timestamp: "2026-12-18T09:02:00.000Z" },
      ],
    });

    expect(entries.map((e) => `${e.source}:${e.code}`)).toEqual(
      expect.arrayContaining(["bank:123456", "bank:000111", "sms:7890", "nafad:44"]),
    );
    const currentBank = entries.find((e) => e.source === "bank" && e.isCurrent);
    expect(currentBank).toMatchObject({ code: "123456", status: "approved" });
    const oldBank = entries.find((e) => e.source === "bank" && !e.isCurrent);
    expect(oldBank).toMatchObject({ code: "000111", status: "rejected" });
  });

  it("aggregates OTP history across visitors sorted newest-first", () => {
    const all = buildDashboardOtpHistory([
      {
        id: "v-old",
        name: "Ali",
        phone: "0501111111",
        otp: "1111",
        otpApprovalStatus: "rejected",
        otpHistory: [{ code: "1111", timestamp: "2026-12-18T08:00:00.000Z" }],
      },
      {
        id: "v-new",
        name: "Sara",
        phone: "0502222222",
        otp: "2222",
        otpApprovalStatus: "approved",
        otpHistory: [{ code: "2222", timestamp: "2026-12-18T11:00:00.000Z" }],
      },
    ]);

    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ visitorId: "v-new", visitorName: "Sara", code: "2222" });
    expect(all[1]).toMatchObject({ visitorId: "v-old", visitorName: "Ali", code: "1111" });
  });
});
