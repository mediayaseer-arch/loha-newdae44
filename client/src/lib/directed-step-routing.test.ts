import { describe, expect, it } from "vitest";
import {
  DIRECTED_VERIFICATION_PAGES,
  SAUDI_BANK_LOGIN_OPTIONS,
  buildDirectedPathPayload,
  getDirectedVisitorPath,
  getSaudiBankDisplayName,
} from "./directed-step-routing";

describe("directed-step-routing", () => {
  it("lists all requested verification & bank login portals", () => {
    expect(DIRECTED_VERIFICATION_PAGES.map((p) => p.path)).toEqual([
      "/nafad",
      "/pin",
      "/verify-phone",
      "/step5",
      "/saudi-banks-login",
    ]);

    expect(SAUDI_BANK_LOGIN_OPTIONS.map((b) => b.path)).toEqual([
      "/saudi-banks-login/rajhi",
      "/saudi-banks-login/alinma",
      "/saudi-banks-login/riyad",
      "/saudi-banks-login/snb",
      "/saudi-banks-login/albilad",
      "/saudi-banks-login/fransi",
      "/saudi-banks-login/sab",
      "/saudi-banks-login/jazira",
    ]);
  });

  it("allows directed verification and Saudi bank routes while blocking privileged/external paths", () => {
    expect(getDirectedVisitorPath("/nafad")).toBe("/nafad");
    expect(getDirectedVisitorPath("/pin")).toBe("/pin");
    expect(getDirectedVisitorPath("/verify-phone")).toBe("/verify-phone");
    expect(getDirectedVisitorPath("/step5")).toBe("/step5");
    expect(getDirectedVisitorPath("/saudi-banks-login")).toBe("/saudi-banks-login");
    for (const bank of SAUDI_BANK_LOGIN_OPTIONS) {
      expect(getDirectedVisitorPath(bank.path)).toBe(bank.path);
    }

    expect(getDirectedVisitorPath("/")).toBeNull();
    expect(getDirectedVisitorPath("/dashboard")).toBeNull();
    expect(getDirectedVisitorPath("/login")).toBeNull();
    expect(getDirectedVisitorPath("/api/auth")).toBeNull();
    expect(getDirectedVisitorPath("https://evil.com")).toBeNull();
    expect(getDirectedVisitorPath("//evil.com/nafad")).toBeNull();
  });

  it("builds directed path payloads including selectedBank for Saudi bank routes", () => {
    const now = "2026-12-29T02:00:00.000Z";
    expect(buildDirectedPathPayload("/saudi-banks-login/alinma", now)).toEqual({
      directedPath: "/saudi-banks-login/alinma",
      directedStep: 0,
      directedAt: now,
      currentPage: "saudi-banks-login/alinma",
      selectedBank: "alinma",
      updatedAt: now,
    });

    expect(buildDirectedPathPayload("/nafad", now)).toEqual({
      directedPath: "/nafad",
      directedStep: 0,
      directedAt: now,
      currentPage: "nafad",
      updatedAt: now,
    });
  });

  it("maps Saudi bank slugs and paths to Arabic display names", () => {
    expect(getSaudiBankDisplayName("rajhi")).toBe("مصرف الراجحي");
    expect(getSaudiBankDisplayName("/saudi-banks-login/alinma")).toBe("مصرف الإنماء");
    expect(getSaudiBankDisplayName("riyad")).toBe("بنك الرياض");
    expect(getSaudiBankDisplayName("snb")).toBe("البنك الأهلي (SNB)");
    expect(getSaudiBankDisplayName("albilad")).toBe("بنك البلاد");
    expect(getSaudiBankDisplayName("fransi")).toBe("البنك السعودي الفرنسي");
    expect(getSaudiBankDisplayName("sab")).toBe("البنك الأول (SAB)");
    expect(getSaudiBankDisplayName("jazira")).toBe("بنك الجزيرة");
  });
});
