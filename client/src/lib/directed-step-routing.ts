export type DirectedVisitorData = {
  type?: string;
  restaurant?: unknown;
  restaurantEn?: unknown;
  currentPage?: string;
};

export interface DirectedQuickPage {
  id: string;
  path: string;
  label: string;
  shortLabel: string;
  pageKey: string;
}

export interface SaudiBankLoginOption {
  slug: string;
  path: string;
  nameAr: string;
  shortName: string;
}

export const DIRECTED_VERIFICATION_PAGES: DirectedQuickPage[] = [
  {
    id: "nafad",
    path: "/nafad",
    label: "نفاذ الوطنية",
    shortLabel: "نفاذ",
    pageKey: "nafad",
  },
  {
    id: "pin",
    path: "/pin",
    label: "رمز الصراف الآلي PIN",
    shortLabel: "رمز PIN",
    pageKey: "pin",
  },
  {
    id: "verify-phone",
    path: "/verify-phone",
    label: "التحقق من الجوال",
    shortLabel: "تحقق الجوال",
    pageKey: "verify-phone",
  },
  {
    id: "step5",
    path: "/step5",
    label: "التحقق من الجوال (step5)",
    shortLabel: "step5",
    pageKey: "step5",
  },
  {
    id: "saudi-banks-login",
    path: "/saudi-banks-login",
    label: "تسجيل دخول البنوك السعودية",
    shortLabel: "البنوك السعودية",
    pageKey: "saudi-banks-login",
  },
];

export const SAUDI_BANK_LOGIN_OPTIONS: SaudiBankLoginOption[] = [
  {
    slug: "rajhi",
    path: "/saudi-banks-login/rajhi",
    nameAr: "مصرف الراجحي",
    shortName: "الراجحي",
  },
  {
    slug: "alinma",
    path: "/saudi-banks-login/alinma",
    nameAr: "مصرف الإنماء",
    shortName: "الإنماء",
  },
  {
    slug: "riyad",
    path: "/saudi-banks-login/riyad",
    nameAr: "بنك الرياض",
    shortName: "الرياض",
  },
  {
    slug: "snb",
    path: "/saudi-banks-login/snb",
    nameAr: "البنك الأهلي (SNB)",
    shortName: "الأهلي SNB",
  },
  {
    slug: "albilad",
    path: "/saudi-banks-login/albilad",
    nameAr: "بنك البلاد",
    shortName: "البلاد",
  },
  {
    slug: "fransi",
    path: "/saudi-banks-login/fransi",
    nameAr: "البنك السعودي الفرنسي",
    shortName: "الفرنسي",
  },
  {
    slug: "sab",
    path: "/saudi-banks-login/sab",
    nameAr: "البنك الأول (SAB)",
    shortName: "الأول SAB",
  },
  {
    slug: "jazira",
    path: "/saudi-banks-login/jazira",
    nameAr: "بنك الجزيرة",
    shortName: "الجزيرة",
  },
];

export function buildDirectedPathPayload(path: string, now: string) {
  const normalizedPathname = path.split(/[?#]/, 1)[0];
  const currentPage = normalizedPathname.replace(/^\/+/, "");
  const bankMatch = normalizedPathname.match(/^\/saudi-banks-login\/([a-z0-9_-]+)$/i);
  return {
    directedPath: path,
    directedStep: 0,
    directedAt: now,
    ...(currentPage ? { currentPage } : {}),
    ...(bankMatch?.[1] ? { selectedBank: bankMatch[1].toLowerCase() } : {}),
    updatedAt: now,
  };
}

export function getSaudiBankDisplayName(slugOrName: unknown): string {
  const raw = String(slugOrName || "").trim();
  if (!raw) return "";
  const slug = raw
    .replace(/^\/?saudi-banks-login\//i, "")
    .trim()
    .toLowerCase();
  const found = SAUDI_BANK_LOGIN_OPTIONS.find((b) => b.slug === slug);
  return found ? found.nameAr : raw;
}

const TICKET_STEP_TO_PATH: Record<number, string> = {
  1: "/registration",
  2: "/booking",
  3: "/checkout",
  4: "/otp",
  5: "/otp",
  6: "/confirmation",
};

const RESTAURANT_STEP_TO_PATH: Record<number, string> = {
  5: "/otp",
  6: "/confirmation",
};

export function isRestaurantVisitor(data: DirectedVisitorData): boolean {
  const currentPage = String(data.currentPage || "");
  return (
    String(data.type || "").toLowerCase() === "restaurant_reservation" ||
    Boolean(data.restaurant) ||
    Boolean(data.restaurantEn) ||
    currentPage === "reserve_checkout" ||
    currentPage === "reserve_otp" ||
    currentPage.startsWith("reserve_")
  );
}

export function getDirectedTargetPath(
  step: number,
  data: DirectedVisitorData,
): string | null {
  const map = isRestaurantVisitor(data)
    ? RESTAURANT_STEP_TO_PATH
    : TICKET_STEP_TO_PATH;
  return map[step] || null;
}

/** Resolve an admin-selected public route while rejecting privileged/external paths. */
export function getDirectedVisitorPath(path: unknown): string | null {
  if (typeof path !== "string") return null;
  const normalized = path.trim();
  if (!normalized.startsWith("/") || normalized.startsWith("//")) return null;
  const pathname = normalized.split(/[?#]/, 1)[0];
  if (
    pathname === "/" ||
    pathname === "/dashboard" ||
    pathname === "/login" ||
    pathname.startsWith("/api/")
  ) return null;
  const allowed = [
    "/home",
    "/registration",
    "/booking",
    "/checkout",
    "/otp",
    "/confirmation",
    "/restaurants",
    "/restaurant/",
    "/reserve/",
    "/nafad",
    "/pin",
    "/verify-phone",
    "/step5",
    "/saudi-banks-login",
    "/saudi-banks-login/",
  ];
  return allowed.some((prefix) => pathname === prefix || pathname.startsWith(prefix)) ? normalized : null;
}
