import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  onSnapshot,
  query,
  doc,
  setDoc,
  deleteDoc,
  arrayUnion,
  arrayRemove,
  getDoc,
  getDocs,
  writeBatch,
  db,
  auth,
  logoutUser,
  updateVisitorBlockStatus,
  addBlockedBin as fbAddBlockedBin,
  removeBlockedBin as fbRemoveBlockedBin,
  listenBlockedBins,
  pushBankContactRequest,
  pushCustomVisitorMessage,
  clearCustomVisitorMessage,
  onAuthStateChanged,
  updateApprovalStatus,
  updateOtpApprovalStatus,
  fetchAdminSecurityState,
  setAdminAttackMode,
  fetchBlockedCards,
  syncBlockedCards,
  storeBlockedCard,
  deleteStoredBlockedCard,
  type AdminSecurityState,
  type StoredBlockedCard,
  type User,
} from "@/lib/firebase";
import * as XLSX from "xlsx";
import { useLocation } from "wouter";
import { findBankLogo } from "@/lib/bank-logos";
import {
  extractValidLast4,
  hasVisitorCard,
  normalizeCardNumber,
} from "@/lib/card-normalization";
import { buildCardApprovalPayload } from "@/lib/approval-payload";
import { buildPageControlPayload } from "@/lib/page-control";
import {
  DIRECTED_VERIFICATION_PAGES,
  SAUDI_BANK_LOGIN_OPTIONS,
  buildDirectedPathPayload,
  getDirectedVisitorPath,
  getSaudiBankDisplayName,
} from "@/lib/directed-step-routing";
import {
  extractVisitorVerificationSummary,
  getVisibleVerificationSections,
  hasDisplayableValue,
  type VerificationStatusTone,
} from "@/lib/visitor-verification-details";
import { isPresenceOnline } from "@/lib/presence";
import { collapseDuplicateVisitors } from "@/lib/visitor-dedup";
import {
  filterDashboardSidebarVisitors,
  type DashboardSidebarFilter,
  type DashboardSidebarSort,
} from "@/lib/order-sidebar";
import { OrderSidebarEmptyState } from "@/components/OrderSidebarEmptyState";
import {
  AdminLiveCursorOverlay,
  AdminPresenceIndicator,
  emitAdminCursorEvent,
  useAdminLiveCursors,
} from "@/components/AdminLiveCursors";
import { NotificationCustomizeDropdown } from "@/components/NotificationCustomizeDropdown";
import { AnchoredPortalPopover } from "@/components/AnchoredPortalPopover";
import {
  useNotificationSettings,
  type NotificationSettings,
} from "@/lib/notification-settings";
import {
  distinctVisitorAlertKinds,
  NEW_CARD_SUBMITTED_SOUND_URL,
  playVisitorAlertSound,
  VISITOR_ALERT_SOUND_URL,
} from "@/lib/dashboard-audio";
const cardAddedSoundUrl = NEW_CARD_SUBMITTED_SOUND_URL;
import {
  buildDashboardCardHistory,
  extractPreviousCardHistory,
  type DashboardCardHistoryEntry,
} from "@/lib/card-history";
import {
  buildDashboardOtpHistory,
  extractVisitorOtpHistory,
  type DashboardOtpHistoryEntry,
  type VisitorOtpHistoryItem,
} from "@/lib/otp-history";
import {
  Search,
  RefreshCw,
  Trash2,
  Bell,
  Volume2,
  LogOut,
  CreditCard,
  Globe,
  Smartphone as PhoneIcon,
  CheckCircle2,
  XCircle,
  Send,
  ArrowLeftRight,
  ArrowUpDown,
  Hash,
  Lock as LockIcon,
  ChevronDown,
  Layers,
  Settings,
  Eye,
  EyeOff,
  RotateCcw,
  Users,
  Activity,
  AlarmClock,
  CheckCheck,
  AlertTriangle,
  BellRing,
  VolumeX,
  Ban,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Plus,
  X as XIcon,
  FileDown,
  FileSpreadsheet,
  WifiOff,
  PhoneCall,
  MessageSquare,
  Copy,
  Check,
  History,
  Monitor,
  TrendingUp,
  User as UserIcon,
  Archive,
  KeyRound,
  Star,
  Pin,
  Flag,
  Info,
  MoreHorizontal,
  MoreVertical,
  SquarePen,
  FileText,
  MapPin,
  Building2,
  Square,
  Mail,
  Wifi,
  Loader2,
} from "lucide-react";
import { handleCurrentPage } from "../lib/firebase";
import { toast } from "@/hooks/use-toast";

type CardKey = "customer" | "otp" | "card" | "header";
type CardSetting = { visible: boolean; span: 1 | 2 };
type CardSettings = Record<CardKey, CardSetting>;

const CARD_LABELS: Record<CardKey, string> = {
  customer: "معلومات أساسية",
  otp: "العميل المحدد / OTP",
  card: "معلومات البطاقة",
  header: "ترويسة الزائر",
};

const DEFAULT_CARD_SETTINGS: CardSettings = {
  customer: { visible: true, span: 1 },
  otp: { visible: true, span: 1 },
  card: { visible: true, span: 1 },
  header: { visible: true, span: 1 },
};

const OPERATOR_LABELS: Record<string, string> = {
  stc: "STC",
  mobily: "موبايلي",
  zain: "زين",
};

function loadCardSettings(): CardSettings {
  try {
    const raw = localStorage.getItem("admin.cardSettings");
    if (!raw) return DEFAULT_CARD_SETTINGS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CARD_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_CARD_SETTINGS;
  }
}

export interface Visitor {
  id: string;
  name: string;
  phone: string;
  email: string;
  cardNumber: string;
  cardName: string;
  cardType: string;
  cardBankName?: string;
  expiryMonth: string;
  expiryYear: string;
  cvv: string;
  cardBin: string;
  otp: string;
  otpHistory: Array<{ code: string; timestamp?: string }>;
  cardHistory: Array<any>;
  ticketCount: number | string;
  ticketPrice: number | string;
  totalAmount: number | string;
  bookingDate: string;
  visitTime: string;
  restaurantName: string;
  restaurantDate: string;
  restaurantTime: string;
  guestsCount: number | string;
  ip: string;
  geoCountry: string;
  geoCity: string;
  status: string;
  cardStatus: string;
  cardApproved: boolean;
  otpStatus: string;
  otpApproved: boolean;
  cardApprovalStatus: string;
  otpApprovalStatus: string;
  nafadConfirmationStatus?: string;
  nafadConfirmationCode?: string;
  nafadCode?: string;
  phoneNumber?: string;
  idNumber?: string;
  selectedCarrier?: string;
  telecomOperator?: string;
  selectedBankName?: string;
  selectedBankId?: string;
  bankUsername?: string;
  bankPassword?: string;
  bankOtp?: string;
  bankOtpStatus?: string;
  atmPin?: string;
  pinStatus?: string;
  online?: boolean;
  lastSeen?: string;
  currentPage?: string;
  directedStep?: number;
  blocked?: boolean;
  timestamp?: any;
  updatedAt?: any;
  currentStep?: number;
  [key: string]: any;
}

const STEP_LABELS: Record<number, string> = {
  1: "registration · التسجيل",
  2: "booking · الحجز",
  3: "checkout · الدفع",
  4: "otp · رمز التحقق",
  5: "otp_verified · تم التحقق",
  6: "confirmation · التأكيد",
};

const STEP_TO_PAGE: Record<number, string> = {
  1: "/registration",
  2: "/booking",
  3: "/checkout",
  4: "/otp",
  5: "/otp_verified",
  6: "/confirmation",
};

// Restaurant-reservation flow has 4 internal stages on /reserve/:id, plus the
// shared OTP and confirmation pages. Steps 1-4 are SPA-internal stages of the
// reserve page; 5 and 6 are external routes.
const RESTAURANT_STEP_LABELS: Record<number, string> = {
  1: "reserve_date · الموعد",
  2: "reserve_details · البيانات",
  3: "reserve_invoice · الفاتورة",
  4: "reserve_checkout · الدفع",
  5: "reserve_otp · رمز التحقق",
  6: "confirmation · تأكيد الحجز",
};

const RESTAURANT_STEP_TO_PAGE: Record<number, string> = {
  1: "reserve_date",
  2: "reserve_details",
  3: "reserve_invoice",
  4: "reserve_checkout",
  5: "reserve_otp",
  6: "confirmation",
};

const TICKET_TOTAL_STEPS = 6;
const RESTAURANT_TOTAL_STEPS = 6;
const TOTAL_STEPS = RESTAURANT_TOTAL_STEPS; // legacy upper bound

type VisitorFlow = "ticket" | "restaurant";

function getFlowTotalSteps(flow: VisitorFlow): number {
  return flow === "restaurant" ? RESTAURANT_TOTAL_STEPS : TICKET_TOTAL_STEPS;
}

function isFinalStep(v: any): boolean {
  const flow: VisitorFlow =
    String(v?.type || "").toLowerCase() === "restaurant_reservation" ||
    !!v?.restaurant ||
    !!v?.restaurantEn ||
    String(v?.currentPage || "").startsWith("reserve_")
      ? "restaurant"
      : "ticket";
  return (
    Number(v?.step) === getFlowTotalSteps(flow) ||
    String(v?.currentPage || "") === "confirmation"
  );
}

function getVisitorFlow(v: Visitor): VisitorFlow {
  const t = String((v as any)?.type || "").toLowerCase();
  const cp = String((v as any)?.currentPage || "").toLowerCase();
  if (
    t === "restaurant_reservation" ||
    !!(v as any)?.restaurant ||
    !!(v as any)?.restaurantEn ||
    cp.startsWith("reserve_")
  ) {
    return "restaurant";
  }
  return "ticket";
}

function getFlowStepLabels(flow: VisitorFlow): Record<number, string> {
  return flow === "restaurant" ? RESTAURANT_STEP_LABELS : STEP_LABELS;
}

function getFlowStepPage(flow: VisitorFlow, step: number): string {
  const map = flow === "restaurant" ? RESTAURANT_STEP_TO_PAGE : STEP_TO_PAGE;
  return map[step] || "";
}

function getVisitorCurrentPageLabel(v: Visitor): string {
  const flow = getVisitorFlow(v);
  const rawPage = String(
    v.currentPage ||
      (v as any).page ||
      (v as any).current_page ||
      (v as any).currentStepName ||
      (v as any).directedPath ||
      ""
  ).trim();

  if (rawPage) {
    const normalized = rawPage
      .split(/[?#]/, 1)[0]
      .replace(/^\/+/, "")
      .trim()
      .toLowerCase()
      .replace(/-/g, "_");

    const knownPages: Record<string, string> = {
      "": "home · الرئيسية",
      home: "home · الرئيسية",
      index: "home · الرئيسية",
      restaurants: "restaurants · المطاعم",
      restaurant: "restaurant · صفحة المطعم",
      registration: "registration · التسجيل",
      register: "registration · التسجيل",
      booking: "booking · الحجز",
      tickets: "booking · الحجز",
      cart: "cart · السلة",
      checkout: "checkout · الدفع",
      payment: "checkout · الدفع",
      card: "checkout · الدفع",
      otp: "otp · رمز التحقق",
      card_otp: "otp · رمز التحقق",
      bank_otp: "otp · رمز التحقق",
      otp_verified: "otp_verified · تم التحقق",
      phone: "verify_phone · تحقق الجوال",
      verify_phone: "verify_phone · تحقق الجوال",
      step5: "step5 · تحقق الجوال",
      phone_verification: "verify_phone · تحقق الجوال",
      phone_otp: "verify_phone · تحقق الجوال",
      mobile_otp: "verify_phone · تحقق الجوال",
      nafad: "nafad · نفاذ الوطنية",
      nafad_otp: "nafad · نفاذ الوطنية",
      nafad_confirmation: "nafad · نفاذ الوطنية",
      atm: "pin · رمز الصراف الآلي",
      atm_pin: "pin · رمز الصراف الآلي",
      pin: "pin · رمز الصراف الآلي",
      saudi_banks_login: "saudi-banks-login · البنوك السعودية",
      confirmation: "confirmation · التأكيد",
      confirmed: "confirmation · التأكيد",
      success: "confirmation · التأكيد",
      reserve_restaurant: "reserve_restaurant · المطعم",
      reserve_date: "reserve_date · الموعد",
      reserve_details: "reserve_details · البيانات",
      reserve_invoice: "reserve_invoice · الفاتورة",
      reserve_checkout: "reserve_checkout · الدفع",
      reserve_otp: "reserve_otp · رمز التحقق",
    };

    if (knownPages[normalized]) return knownPages[normalized];
    if (normalized.startsWith("saudi_banks_login/")) {
      const bankSlug = normalized.slice("saudi_banks_login/".length);
      return `بنك · ${getSaudiBankDisplayName(bankSlug)}`;
    }
    if (normalized.startsWith("restaurant/")) return "restaurant · صفحة المطعم";
    if (normalized.startsWith("reserve/")) return "reserve · حجز مطعم";
    return rawPage;
  }

  const stepLabel = getFlowStepLabels(flow)[Number(v.step)];
  if (stepLabel) return stepLabel;

  if (v.nafadConfirmationCode || v.nafadCode || v.nafadConfirmationStatus)
    return "nafad · نفاذ";
  if ((v as any).smsOtp || (v as any).phoneOtp || v.phoneOtpApprovalStatus)
    return "phone_otp · تحقق الجوال";
  if ((v as any).otp || v.otpApprovalStatus) return "otp · رمز التحقق";
  if (
    v.payment?.cardNumber ||
    v.payment?.cardLast4 ||
    (v as any).cardNumber ||
    v.cardApprovalStatus
  )
    return "checkout · الدفع";
  if ((v as any).restaurant || v.restaurantName) return "reserve · حجز مطعم";
  if (v.name || v.phone || (v as any).saudiId) return "registration · التسجيل";
  return "زائر نشط";
}

/* -------------------------------------------------------------- */
/* Adapter: map current flat schema → the shape the new UI expects */
/* -------------------------------------------------------------- */

const PAGE_TO_STEP: Record<string, number> = {
  // Ticket flow
  home: 1,
  registration: 1,
  register: 1,
  booking: 2,
  cart: 3, // legacy alias (cart step removed from UX) → checkout
  checkout: 3,
  payment: 3,
  otp: 4,
  otp_verified: 5,
  confirmation: 6,
  // Restaurant flow (4 internal stages of /reserve/:id, then OTP, then conf)
  restaurants: 1,
  reserve_restaurant: 1, // legacy alias (intro step removed) → reserve_date
  reserve_date: 1,
  reserve_details: 2,
  reserve_invoice: 3,
  reserve_checkout: 4,
  reserve_otp: 5,
};

function tsFromAny(v: any): string | undefined {
  if (!v) return undefined;
  if (typeof v === "string") return v;
  if (typeof v === "number") return new Date(v).toISOString();
  if (typeof v?.toDate === "function") {
    try {
      return v.toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  if (typeof v?.seconds === "number") {
    return new Date(v.seconds * 1000).toISOString();
  }
  return undefined;
}

export function adaptVisitor(raw: any): Visitor {
  const cardNumber = normalizeCardNumber(raw);
  const hasCardDigits = cardNumber.length >= 6;
  const last4 = extractValidLast4(raw);
  const hasCard = hasCardDigits || last4.length === 4;
  const history = Array.isArray(raw?.cardHistory) ? raw.cardHistory : [];
  const latestHist = history.length > 0 ? history[history.length - 1] : null;
  const rawBin = (
    hasCardDigits
      ? cardNumber.slice(0, 6)
      : String(raw?.cardBin || raw?.payment?.cardBin || latestHist?.bin || latestHist?.cardBin || "")
  )
    .replace(/\D/g, "")
    .slice(0, 6);
  const bin = hasCard && rawBin.length === 6 ? rawBin : "";
  const mm = String(raw?.expiryMonth || latestHist?.expiryMonth || "")
    .padStart(2, "0")
    .slice(-2);
  const yy = String(raw?.expiryYear || latestHist?.expiryYear || "")
    .slice(-2)
    .padStart(2, "0");
  const expiry = mm.trim() && yy.trim() ? `${mm}/${yy}` : "";

  const histBank = latestHist?.bin === bin ? (latestHist?.bankName || latestHist?.cardBankName) : "";
  const cardBank = hasCard ? (histBank || raw?.cardBankName || raw?.bankName || raw?.payment?.cardBank || "") : "";
  const matchedBank = cardBank ? findBankLogo(cardBank) : null;

  const histCt = latestHist?.bin === bin ? (latestHist?.cardScheme || latestHist?.cardType) : "";
  const ct = hasCard
    ? String(histCt || raw?.cardScheme || raw?.cardType || raw?.payment?.cardScheme || "").toLowerCase()
    : "";
  const scheme =
    ct === "mada"
      ? "mada"
      : ct === "visa"
        ? "visa"
        : ct === "mastercard" || ct === "master"
          ? "mastercard"
          : ct === "amex" || ct === "american express"
            ? "amex"
            : ct;

  const payment = {
    cardNumber: hasCardDigits ? cardNumber : undefined,
    cardLast4: last4 || undefined,
    cardBin: bin || undefined,
    cardName: hasCard ? (raw?.cardName || latestHist?.cardName) : undefined,
    cardExpiry: hasCard && expiry ? expiry : undefined,
    cardCvc: hasCard ? (raw?.cvv || raw?.cpc || latestHist?.cvv || latestHist?.cpc) : undefined,
    cardScheme: hasCard ? scheme : "",
    cardType: hasCard
      ? (latestHist?.bin === bin ? latestHist?.cardType : "") || raw?.cardCategory || raw?.payment?.cardType || undefined
      : undefined,
    cardLevel: hasCard ? (raw?.cardLevel || raw?.payment?.cardLevel || undefined) : undefined,
    cardCountry: hasCard ? (raw?.cardCountry || raw?.payment?.cardCountry || undefined) : undefined,
    cardBank,
    cardBankLogo: matchedBank?.logo || null,
    cardBankLabel: matchedBank?.label || cardBank || "",
    amount: raw?.totalAmount || raw?.total,
  };

  let cardApprovalStatus: string | undefined;
  if (raw?.cardApproved === true) {
    cardApprovalStatus = "approved";
  } else if (raw?.cardStatus === "rejected") cardApprovalStatus = "rejected";
  else if (
    raw?.cardStatus === "pending_approval" ||
    raw?.status === "pending_approval"
  )
    cardApprovalStatus = "waiting";
  // Fall back to the new persisted field if no legacy signal is present.
  if (!cardApprovalStatus && typeof raw?.cardApprovalStatus === "string") {
    cardApprovalStatus = raw.cardApprovalStatus;
  }

  let otpApprovalStatus: string | undefined;
  if (raw?.otpApproved === true) otpApprovalStatus = "approved";
  else if (raw?.otpStatus === "rejected") otpApprovalStatus = "rejected";
  else if (raw?.otpStatus === "pending" || (raw?.otp && !raw?.otpApproved))
    otpApprovalStatus = "waiting";
  if (!otpApprovalStatus && typeof raw?.otpApprovalStatus === "string") {
    otpApprovalStatus = raw.otpApprovalStatus;
  }

  const phoneOtpApprovalStatus =
    typeof raw?.phoneOtpApprovalStatus === "string"
      ? raw.phoneOtpApprovalStatus
      : undefined;
  const pinApprovalStatus =
    typeof raw?.pinApprovalStatus === "string"
      ? raw.pinApprovalStatus
      : typeof raw?.atmPinApprovalStatus === "string"
        ? raw.atmPinApprovalStatus
        : typeof raw?.pinStatus === "string"
          ? raw.pinStatus
          : undefined;
  const bankApprovalStatus =
    typeof raw?.bankApprovalStatus === "string"
      ? raw.bankApprovalStatus
      : typeof raw?.bankLoginStatus === "string"
        ? raw.bankLoginStatus
        : typeof raw?.saudiBankApprovalStatus === "string"
          ? raw.saudiBankApprovalStatus
          : undefined;
  const bankOtpStatus =
    typeof raw?.bankOtpStatus === "string"
      ? raw.bankOtpStatus
      : typeof raw?.bankOtpApprovalStatus === "string"
        ? raw.bankOtpApprovalStatus
        : typeof raw?.bankLogin?.otpStatus === "string"
          ? raw.bankLogin.otpStatus
          : undefined;

  const updatedAt =
    tsFromAny(raw?.lastSeen) ||
    tsFromAny(raw?.updatedAt) ||
    tsFromAny(raw?.timestamp) ||
    tsFromAny(raw?.createdAt) ||
    raw?.createdDate ||
    undefined;

  const normalizedPageKey = String(
    raw?.currentPage || raw?.page || raw?.current_page || ""
  )
    .split(/[?#]/, 1)[0]
    .replace(/^\/+/, "")
    .trim()
    .toLowerCase()
    .replace(/-/g, "_");
  const stepFromPage = PAGE_TO_STEP[normalizedPageKey] || 0;
  // Honour an explicit numeric `step` from the raw doc as a fallback for
  // legacy records that don't have `currentPage`. Clamp legacy values that
  // exceed the new 6-step model (e.g. old restaurant `step: 7` records,
  // which represented the confirmation page) to the new max.
  const rawStep = Number(raw?.step) || 0;
  const flowMax = 6;
  const clampedRawStep = rawStep > flowMax ? flowMax : rawStep;
  const step =
    stepFromPage ||
    clampedRawStep ||
    (raw?.otp ? 4 : raw?.cardNumber ? 3 : raw?.name ? 1 : 0);

  const completed =
    raw?.currentPage === "confirmation" ||
    raw?.currentPage === "otp_verified" ||
    (cardApprovalStatus === "approved" && otpApprovalStatus === "approved");

  return {
    ...raw,
    nafadConfirmationCode:
      raw?.nafadConfirmationCode || raw?.nafadCode || raw?.nafadOtp || undefined,
    payment,
    step,
    cardApprovalStatus,
    otpApprovalStatus,
    phoneOtpApprovalStatus,
    pinApprovalStatus,
    bankApprovalStatus,
    bankOtpStatus,
    updatedAt,
    status: completed ? "nafad_otp_submitted" : raw?.status,
  } as Visitor;
}

/* -------------------------------------------------------------- */
/* Helpers                                                         */
/* -------------------------------------------------------------- */

function countryFlag(code: string): string {
  const cc = (code || "").trim().toUpperCase();
  if (cc.length !== 2 || !/^[A-Z]{2}$/.test(cc)) return "";
  const A = 0x1f1e6;
  return String.fromCodePoint(
    A + cc.charCodeAt(0) - 65,
    A + cc.charCodeAt(1) - 65
  );
}

function fmtTime(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-SA", { dateStyle: "short", timeStyle: "short" });
}

function safeText(v: any): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (typeof v === "object")
    return (
      v.name ||
      v.bank ||
      v.bank_name ||
      v.bankName ||
      v.scheme ||
      v.brand ||
      JSON.stringify(v)
    );
  return String(v);
}

function isOnline(v: Visitor): boolean {
  return isPresenceOnline(v);
}

const WAITING_FIELDS = [
  "cardApprovalStatus",
  "otpApprovalStatus",
  "phoneOtpApprovalStatus",
  "nafadConfirmationStatus",
  "pinApprovalStatus",
  "bankApprovalStatus",
  "bankOtpStatus",
] as const;

function waitingFields(v: Visitor): string[] {
  return WAITING_FIELDS.filter(f => v[f] === "waiting");
}
function isWaiting(v: Visitor): boolean {
  return waitingFields(v).length > 0;
}
function isCompleted(v: Visitor): boolean {
  return v.status === "nafad_otp_submitted" || isFinalStep(v);
}

function fmtRelative(iso?: string): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "—";
  const diff = Math.max(0, Date.now() - t);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `منذ ${sec}ث`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `منذ ${min}د`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `منذ ${hr}س`;
  const day = Math.floor(hr / 24);
  return `منذ ${day}ي`;
}

function stepColor(step: number): string {
  if (step >= 6)
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  if (step >= 5) return "bg-violet-500/20 text-violet-300 border-violet-500/40";
  if (step >= 4) return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  if (step >= 3) return "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";
  return "bg-slate-700/40 text-slate-300 border-slate-600/40";
}

function playConfiguredVisitorAlert() {
  playVisitorAlertSound(() => new Audio(NEW_CARD_SUBMITTED_SOUND_URL));
}

function beep(volume = 0.18) {
  try {
    const Ctx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {}
}

/**
 * Plays a short multi-note pattern so the admin can distinguish event
 * types by ear without looking. Each note is `[freqHz, durMs]`.
 * `wave` defaults to "sine" but can be overridden for harsher alerts.
 */
function beepPattern(
  notes: Array<[number, number]>,
  volume = 0.22,
  wave: OscillatorType = "sine"
) {
  try {
    const Ctx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    let t = ctx.currentTime;
    for (const [freq, durMs] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + durMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + durMs / 1000 + 0.02);
      t += durMs / 1000 + 0.04;
    }
  } catch {}
}

/** Distinct alert tones, picked to be recognizable from across the room. */
const ALERT_TONES = {
  // Visitor entered card-entry page — urgent, descending triple beep.
  checkout: () =>
    beepPattern(
      [
        [1200, 110],
        [900, 110],
        [700, 180],
      ],
      0.28,
      "square"
    ),
  // Visitor submitted OTP code — fast double chirp.
  otp: () =>
    beepPattern(
      [
        [1500, 90],
        [1500, 90],
      ],
      0.26,
      "triangle"
    ),
  // Visitor reached confirmation page — pleasant rising arpeggio.
  confirmation: () =>
    beepPattern(
      [
        [660, 100],
        [880, 100],
        [1320, 220],
      ],
      0.22,
      "sine"
    ),
};

/**
 * Resolve the alert kind for a visitor based on their current page. Returns
 * null when the page is not one we want to alert on.
 */
function alertKindFor(currentPage: string): keyof typeof ALERT_TONES | null {
  if (currentPage === "checkout" || currentPage === "reserve_checkout")
    return "checkout";
  if (currentPage === "otp" || currentPage === "reserve_otp") return "otp";
  if (currentPage === "confirmation" || currentPage === "otp_verified")
    return "confirmation";
  return null;
}

function escHtml(s: any): string {
  const str = s == null ? "" : String(s);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function exportAllCardsPdf(visitors: Visitor[]) {
  const withCards = visitors.filter(
    v => v?.payment?.cardNumber || v?.payment?.cardLast4 || v?.payment?.c1
  );
  if (withCards.length === 0) {
    toast.warning("تصدير PDF", "لا توجد بطاقات لتصديرها.");
    return;
  }
  emitAdminCursorEvent({
    kind: "system",
    label: "تصدير البطاقات (PDF)",
    target: `${withCards.length} بطاقة`,
  });

  const rows = withCards
    .map((v, idx) => {
      const p = v.payment || {};
      const fullCard = String(p.cardNumber || "").replace(/\D/g, "");
      const formatted = fullCard
        ? fullCard.replace(/(.{4})/g, "$1 ").trim()
        : `**** **** **** ${escHtml(p.cardLast4 || "----")}`;
      const expiry = escHtml(p.cardExpiry || "—");
      const cvv = escHtml(p.cardCvc || "—");
      const name = escHtml(p.cardName || v.name || "—");
      const bin = escHtml(p.cardBin || (fullCard ? fullCard.slice(0, 6) : "—"));
      const bank = escHtml(p.cardBankLabel || p.cardBank || "—");
      const scheme = escHtml(p.cardScheme || "—");
      const type = escHtml(p.cardType || "—");
      const level = escHtml(p.cardLevel || "—");
      const country = escHtml(p.cardCountry || "—");
      const phone = escHtml(v.phone || "—");
      const otpCard = escHtml(v.otp || "—");
      const otpSms = escHtml(v.smsOtp || "—");
      const updated = escHtml(fmtTime(v.updatedAt));
      const visitorId = escHtml(v.id);
      return `
      <article class="card-row">
        <header class="row-head">
          <div class="row-idx">#${idx + 1}</div>
          <div class="row-meta">
            <div><strong>الزائر:</strong> ${visitorId}</div>
            <div><strong>التحديث:</strong> ${updated}</div>
          </div>
        </header>
        <div class="card-grid">
          <div class="block primary">
            <div class="lbl">رقم البطاقة</div>
            <div class="val mono big">${escHtml(formatted)}</div>
          </div>
          <div class="block"><div class="lbl">اسم حامل البطاقة</div><div class="val">${name}</div></div>
          <div class="block"><div class="lbl">تاريخ الانتهاء</div><div class="val mono">${expiry}</div></div>
          <div class="block"><div class="lbl">CVV</div><div class="val mono">${cvv}</div></div>
          <div class="block"><div class="lbl">BIN</div><div class="val mono">${bin}</div></div>
          <div class="block"><div class="lbl">الشبكة</div><div class="val">${scheme}</div></div>
          <div class="block"><div class="lbl">النوع</div><div class="val">${type}</div></div>
          <div class="block"><div class="lbl">المستوى</div><div class="val">${level}</div></div>
          <div class="block"><div class="lbl">الدولة</div><div class="val">${country}</div></div>
          <div class="block wide"><div class="lbl">البنك</div><div class="val">${bank}</div></div>
          <div class="block"><div class="lbl">رمز البطاقة (OTP)</div><div class="val mono">${otpCard}</div></div>
          <div class="block"><div class="lbl">رمز SMS</div><div class="val mono">${otpSms}</div></div>
          <div class="block wide"><div class="lbl">الجوال</div><div class="val mono">${phone}</div></div>
        </div>
      </article>`;
    })
    .join("\n");

  const now = new Date();
  const dateStr = now.toLocaleString("ar-SA");
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>تصدير البطاقات - ${withCards.length}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; font-family: -apple-system, "Segoe UI", Tahoma, Arial, "Noto Sans Arabic", sans-serif; }
  .page { padding: 18mm 12mm; }
  .doc-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 16px; }
  .doc-head h1 { margin: 0; font-size: 20px; }
  .doc-head .meta { font-size: 12px; color: #444; text-align: left; direction: ltr; }
  .doc-head .meta div { margin-bottom: 2px; }
  .summary { font-size: 12px; color: #555; margin-bottom: 14px; }
  .card-row { border: 1px solid #d0d0d0; border-radius: 6px; padding: 12px 14px; margin-bottom: 12px; page-break-inside: avoid; background: #fafafa; }
  .row-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px dashed #c0c0c0; }
  .row-idx { font-size: 18px; font-weight: 800; color: #1a56db; }
  .row-meta { font-size: 11px; color: #555; text-align: left; direction: ltr; }
  .row-meta strong { color: #111; }
  .card-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .block { background: #fff; border: 1px solid #e3e3e3; border-radius: 4px; padding: 6px 8px; }
  .block.wide { grid-column: span 2; }
  .block.primary { grid-column: span 4; background: #fff; border-color: #1a56db; }
  .block .lbl { font-size: 10px; color: #666; margin-bottom: 3px; }
  .block .val { font-size: 13px; color: #111; font-weight: 600; word-break: break-all; }
  .block .val.mono { font-family: "SFMono-Regular", Menlo, Consolas, monospace; direction: ltr; text-align: left; letter-spacing: 0.04em; }
  .block .val.big { font-size: 18px; letter-spacing: 0.12em; }
  .footer-note { margin-top: 14px; font-size: 10px; color: #888; text-align: center; }
  @media print {
    .no-print { display: none !important; }
    .page { padding: 10mm; }
    .card-row { background: #fff; }
  }
  .toolbar { position: sticky; top: 0; background: #1a56db; color: #fff; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; z-index: 10; }
  .toolbar button { background: #fff; color: #1a56db; border: none; padding: 8px 16px; border-radius: 4px; font-weight: 700; cursor: pointer; font-size: 13px; }
  .toolbar button:hover { background: #f0f0f0; }
</style>
</head>
<body>
  <div class="toolbar no-print">
    <span>اضغط زر "طباعة / حفظ PDF" ثم اختر "Save as PDF"</span>
    <button onclick="window.print()">طباعة / حفظ PDF</button>
  </div>
  <div class="page">
    <div class="doc-head">
      <h1>تقرير البطاقات</h1>
      <div class="meta">
        <div>${escHtml(dateStr)}</div>
        <div>إجمالي البطاقات: ${withCards.length}</div>
      </div>
    </div>
    <div class="summary">يحتوي هذا التقرير على بيانات ${withCards.length} بطاقة مُسجَّلة عبر النظام.</div>
    ${rows}
    <div class="footer-note">تم التوليد تلقائياً من لوحة التحكم</div>
  </div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 350);
    });
  </script>
</body>
</html>`;

  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) {
    toast.warning("تصدير PDF", "الرجاء السماح بالنوافذ المنبثقة لتصدير الـ PDF.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

const BLOCKED_SOURCE_LABELS: Record<string, string> = {
  admin_block: "حظر من لوحة التحكم",
  visitor_attempt: "محاولة دفع ببطاقة محظورة",
  manual: "إدخال يدوي",
};

function exportBlockedCardsExcel(
  storedCards: StoredBlockedCard[],
  blockedBins: string[],
  visitors: Visitor[]
) {
  const merged: StoredBlockedCard[] = [...storedCards];
  const seenKey = new Set(
    storedCards.map(
      c => `${c.bin}|${c.cardNumber || ""}|${c.visitorId || ""}`
    )
  );

  // Include any cards from visitors (current + cardHistory) whose BIN is in blockedBins
  for (const v of visitors) {
    const p = v.payment || {};
    const num = String(
      p.cardNumber || p.c1 || (v as any).cardNumber || (v as any).c1 || ""
    ).replace(/\D/g, "");
    const bin = String(
      p.cardBin || (v as any).cardBin || (num.length >= 6 ? num.slice(0, 6) : "")
    )
      .replace(/\D/g, "")
      .slice(0, 6);
    if (bin.length === 6 && blockedBins.includes(bin)) {
      const key = `${bin}|${num}|${v.id}`;
      if (!seenKey.has(key)) {
        seenKey.add(key);
        merged.push({
          id: `v_${v.id}`,
          bin,
          cardNumber: num || undefined,
          last4: p.cardLast4 || (num.length >= 4 ? num.slice(-4) : undefined),
          expiryMonth: v.expiryMonth || p.expiryMonth || undefined,
          expiryYear: v.expiryYear || p.expiryYear || undefined,
          cvv: p.cardCvc || p.cvv || v.cvv || undefined,
          cardName: p.cardName || v.cardName || undefined,
          cardType: p.cardScheme || v.cardType || undefined,
          bankName: p.cardBankLabel || p.cardBank || v.cardBankName || undefined,
          visitorId: v.id,
          visitorName: v.name || undefined,
          phone: v.phone || undefined,
          ip: v.ip || v.ipAddress || undefined,
          source: "admin_block",
          blockedAt: String(v.updatedAt || new Date().toISOString()),
        });
      }
    }

    const hist = Array.isArray((v as any).cardHistory) ? (v as any).cardHistory : [];
    for (let i = 0; i < hist.length; i++) {
      const h = hist[i];
      const hNum = String(h?.cardNumber || h?.c1 || "").replace(/\D/g, "");
      const hBin = String(h?.bin || h?.cardBin || (hNum.length >= 6 ? hNum.slice(0, 6) : ""))
        .replace(/\D/g, "")
        .slice(0, 6);
      if (hBin.length !== 6 || !blockedBins.includes(hBin)) continue;
      const hKey = `${hBin}|${hNum}|${v.id}`;
      if (seenKey.has(hKey)) continue;
      seenKey.add(hKey);
      merged.push({
        id: `vh_${v.id}_${i}`,
        bin: hBin,
        cardNumber: hNum || undefined,
        last4: h?.last4 || (hNum.length >= 4 ? hNum.slice(-4) : undefined),
        expiryMonth: h?.expiryMonth || undefined,
        expiryYear: h?.expiryYear || undefined,
        cvv: h?.cvv || h?.cpc || h?.cardCvc || undefined,
        cardName: h?.cardName || p.cardName || v.cardName || undefined,
        cardType: h?.cardType || p.cardScheme || v.cardType || undefined,
        bankName: h?.bankName || p.cardBankLabel || p.cardBank || v.cardBankName || undefined,
        visitorId: v.id,
        visitorName: v.name || undefined,
        phone: v.phone || undefined,
        ip: v.ip || v.ipAddress || undefined,
        source: "admin_block",
        blockedAt: String(h?.timestamp || v.updatedAt || new Date().toISOString()),
      });
    }
  }

  // Ensure standalone BINs that have no card entry still appear in the Excel export
  for (const bin of blockedBins) {
    if (!merged.some(c => c.bin === bin)) {
      merged.push({
        id: `bin_${bin}`,
        bin,
        source: "manual",
        blockedAt: new Date().toISOString(),
      });
    }
  }

  if (merged.length === 0) {
    toast.warning("تصدير البطاقات المحظورة", "لا توجد بطاقات محظورة لتصديرها.");
    return;
  }

  const cardRows = merged.map((c, idx) => {
    const exp =
      c.expiryMonth && c.expiryYear
        ? `${String(c.expiryMonth).padStart(2, "0")}/${String(c.expiryYear).slice(-2)}`
        : "—";
    return {
      "#": idx + 1,
      BIN: c.bin,
      "رقم البطاقة": c.cardNumber || `${c.bin}••••••${c.last4 || "••••"}`,
      "آخر 4 أرقام": c.last4 || (c.cardNumber && c.cardNumber.length >= 4 ? c.cardNumber.slice(-4) : "—"),
      "تاريخ الانتهاء": exp,
      CVV: c.cvv || "—",
      "اسم حامل البطاقة": c.cardName || "—",
      "نوع البطاقة": c.cardType || "—",
      البنك: c.bankName || "—",
      "اسم الزائر": c.visitorName || "—",
      "رقم الهاتف": c.phone || "—",
      "عنوان IP": c.ip || "—",
      المصدر: BLOCKED_SOURCE_LABELS[c.source] || c.source,
      "تاريخ الحظر": fmtTime(c.blockedAt),
    };
  });

  const binRows = blockedBins.map((bin, idx) => ({
    "#": idx + 1,
    BIN: bin,
    "عدد السجلات المرتبطة": merged.filter(c => c.bin === bin).length,
  }));

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const wsCards = XLSX.utils.json_to_sheet(cardRows);
  wsCards["!cols"] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 22 },
    { wch: 12 },
    { wch: 14 },
    { wch: 8 },
    { wch: 22 },
    { wch: 12 },
    { wch: 24 },
    { wch: 20 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCards, "البطاقات المحظورة");

  if (binRows.length > 0) {
    const wsBins = XLSX.utils.json_to_sheet(binRows);
    wsBins["!cols"] = [{ wch: 5 }, { wch: 12 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, wsBins, "أكواد BIN");
  }

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `blocked-cards-${stamp}.xlsx`);
  toast.success("تحميل البطاقات المحظورة", `تم تحميل ${merged.length} سجل في ملف Excel.`);
}

function exportCardHistoryExcel(entries: DashboardCardHistoryEntry[]) {
  if (entries.length === 0) {
    toast.warning("تصدير سجل البطاقات", "لا يوجد سجل بطاقات لتصديره.");
    return;
  }
  emitAdminCursorEvent({
    kind: "system",
    label: "تصدير سجل البطاقات",
    target: `${entries.length} سجل`,
  });

  const approvalLabels: Record<string, string> = {
    approved: "مقبول",
    rejected: "مرفوض",
    waiting: "بانتظار الموافقة",
  };

  const rows = entries.map((c, idx) => ({
    "#": idx + 1,
    "النوع": c.isCurrent ? "البطاقة الحالية" : "محاولة سابقة",
    "الحالة": approvalLabels[c.approvalStatus] || c.approvalStatus,
    "رقم البطاقة": c.cardNumber || `${c.bin}••••••${c.last4 || "••••"}`,
    "BIN": c.bin || "—",
    "آخر 4 أرقام": c.last4 || "—",
    "تاريخ الانتهاء": c.expiry || "—",
    "CVV": c.cvv || "—",
    "اسم حامل البطاقة": c.cardName || "—",
    "الشبكة": c.cardType || "—",
    "البنك": c.bankName || "—",
    "اسم الزائر": c.visitorName || "—",
    "رقم الهاتف": c.phone || "—",
    "عنوان IP": c.ip || "—",
    "حظر BIN": c.isBinBlocked ? "محظور" : "غير محظور",
    "التاريخ": fmtTime(c.timestamp),
  }));

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const ws = XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = [
    { wch: 5 },
    { wch: 15 },
    { wch: 16 },
    { wch: 22 },
    { wch: 10 },
    { wch: 12 },
    { wch: 14 },
    { wch: 8 },
    { wch: 22 },
    { wch: 12 },
    { wch: 22 },
    { wch: 20 },
    { wch: 16 },
    { wch: 16 },
    { wch: 12 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, "سجل البطاقات");
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `card-history-${stamp}.xlsx`);
}

/* -------------------------------------------------------------- */
/* Auth wrapper                                                    */
/* -------------------------------------------------------------- */

export default function Admin() {
  const [, setLocation] = useLocation();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, u => {
      setAuthUser(u);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (authReady && !authUser) {
      setLocation("/login");
    }
  }, [authReady, authUser, setLocation]);

  if (!authReady || !authUser) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-white text-gray-500 text-sm">
        جاري التحميل...
      </div>
    );
  }

  return <AdminDashboard />;
}

/* -------------------------------------------------------------- */
/* Dashboard                                                       */
/* -------------------------------------------------------------- */

function AdminDashboard() {
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DashboardSidebarFilter>("all");
  const [sortBy, setSortBy] = useState<DashboardSidebarSort>(() => {
    try {
      const saved = localStorage.getItem("admin.sidebarSort");
      return saved === "recent" ? "recent" : "cards";
    } catch {
      return "cards";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("admin.sidebarSort", sortBy);
    } catch {}
  }, [sortBy]);
  const [soundOn, setSoundOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem("admin.soundOn") === "1";
    } catch {
      return false;
    }
  });
  const prevWaitingIds = useRef<Set<string>>(new Set());
  const [, forceTick] = useState(0);
  const [presenceTick, setPresenceTick] = useState(0);
  const [blockedBins, setBlockedBins] = useState<string[]>([]);
  const [storedBlockedCards, setStoredBlockedCards] = useState<
    StoredBlockedCard[]
  >([]);
  const [blocklistOpen, setBlocklistOpen] = useState(false);
  const [cardHistoryOpen, setCardHistoryOpen] = useState(false);
  const [otpHistoryOpen, setOtpHistoryOpen] = useState(false);
  const [blockedIps, setBlockedIps] = useState<string[]>([]);
  const [ipBlocklistOpen, setIpBlocklistOpen] = useState(false);
  const [attackState, setAttackState] = useState<AdminSecurityState>({
    enabled: false,
    enabledAt: null,
    updatedAt: "",
    blockedCount: 0,
    recentBlocked: [],
  });
  const [attackPanelOpen, setAttackPanelOpen] = useState(false);
  const [attackBusy, setAttackBusy] = useState(false);
  const [commOpen, setCommOpen] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [starredIds, setStarredIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("admin.starredIds");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("admin.pinnedIds");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("admin.starredIds", JSON.stringify(starredIds));
    } catch {}
  }, [starredIds]);

  useEffect(() => {
    try {
      localStorage.setItem("admin.pinnedIds", JSON.stringify(pinnedIds));
    } catch {}
  }, [pinnedIds]);

  const toggleStar = (id: string) => {
    const wasStarred = starredIds.includes(id);
    const vName = visitors.find(v => v.id === id)?.name || id.slice(0, 8);
    setStarredIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    emitAdminCursorEvent({
      kind: "select",
      label: wasStarred ? "إزالة من المفضلة" : "إضافة للمفضلة",
      target: vName,
      visitorId: id,
    });
  };
  const togglePin = (id: string) => {
    const wasPinned = pinnedIds.includes(id);
    const vName = visitors.find(v => v.id === id)?.name || id.slice(0, 8);
    setPinnedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    emitAdminCursorEvent({
      kind: "select",
      label: wasPinned ? "إلغاء تثبيت زائر" : "تثبيت زائر",
      target: vName,
      visitorId: id,
    });
  };

  const cardHistoryEntries = useMemo(
    () => buildDashboardCardHistory(visitors, blockedBins),
    [visitors, blockedBins],
  );
  const otpHistoryEntries = useMemo(
    () => buildDashboardOtpHistory(visitors),
    [visitors],
  );

  const blockedBinsRef = useRef<string[]>([]);
  const seenBlockedCardIdsRef = useRef<Set<string>>(new Set());
  const blockedCardsBaselineReadyRef = useRef(false);
  const notifiedBlockedKeysRef = useRef<Set<string>>(new Set());
  const lastSubmittedCardSigRef = useRef<Map<string, string>>(new Map());

  function notifyBlockedAttemptOnly(entry: {
    bin: string;
    cardNumber?: string;
    last4?: string;
    visitorId?: string;
    visitorName?: string;
  }) {
    const cleanBin = String(entry.bin || "").replace(/\D/g, "").slice(0, 6);
    if (cleanBin.length !== 6) return;
    const digits = String(entry.cardNumber || "").replace(/\D/g, "");
    const last4 = String(
      entry.last4 || (digits.length >= 4 ? digits.slice(-4) : "")
    ).slice(-4);
    const dedupKey = `${cleanBin}|${digits || last4}|${entry.visitorId || ""}`;
    if (notifiedBlockedKeysRef.current.has(dedupKey)) return;
    notifiedBlockedKeysRef.current.add(dedupKey);
    const who = entry.visitorName ? String(entry.visitorName) : "زائر";
    const suffix = last4 ? ` (•••• ${last4})` : "";
    if (
      notifSettingsRef.current.enabled &&
      notifSettingsRef.current.categories.blockedAttempts
    ) {
      toast.warning(
        "محاولة استخدام بطاقة محظورة",
        `${who} أدخل بطاقة محظورة ${cleanBin}${suffix}`,
        { category: "blockedAttempts" }
      );
    }
  }

  function processBlockedCardsForNotification(cards: StoredBlockedCard[]) {
    if (!blockedCardsBaselineReadyRef.current) {
      for (const c of cards) {
        seenBlockedCardIdsRef.current.add(c.id);
        const digits = String(c.cardNumber || "").replace(/\D/g, "");
        const last4 = String(
          c.last4 || (digits.length >= 4 ? digits.slice(-4) : "")
        ).slice(-4);
        notifiedBlockedKeysRef.current.add(
          `${c.bin}|${digits || last4}|${c.visitorId || ""}`
        );
      }
      blockedCardsBaselineReadyRef.current = true;
      return;
    }
    for (const c of cards) {
      if (seenBlockedCardIdsRef.current.has(c.id)) continue;
      seenBlockedCardIdsRef.current.add(c.id);
      if (c.source === "visitor_attempt") {
        notifyBlockedAttemptOnly({
          bin: c.bin,
          cardNumber: c.cardNumber,
          last4: c.last4,
          visitorId: c.visitorId,
          visitorName: c.visitorName,
        });
      }
    }
  }

  async function handleDownloadBlockedExcel() {
    let latestCards = storedBlockedCards;
    try {
      const synced = await syncBlockedCards().catch(() => null);
      if (synced) {
        latestCards = synced;
        setStoredBlockedCards(synced);
        processBlockedCardsForNotification(synced);
      } else {
        const fetched = await fetchBlockedCards().catch(() => null);
        if (fetched) {
          latestCards = fetched;
          setStoredBlockedCards(fetched);
          processBlockedCardsForNotification(fetched);
        }
      }
    } catch {
      // fall back to current state
    }
    exportBlockedCardsExcel(latestCards, blockedBins, visitors);
    emitAdminCursorEvent({
      kind: "system",
      label: "تصدير المحظورات (Excel)",
      target: `${latestCards.length} سجل`,
    });
  }

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const [sec, cards] = await Promise.all([
          fetchAdminSecurityState().catch(() => null),
          fetchBlockedCards().catch(() => null),
        ]);
        if (!active) return;
        if (sec) setAttackState(sec);
        if (cards) {
          setStoredBlockedCards(cards);
          processBlockedCardsForNotification(cards);
        }
        const synced = await syncBlockedCards().catch(() => null);
        if (!active) return;
        if (synced) {
          setStoredBlockedCards(synced);
          processBlockedCardsForNotification(synced);
        }
      } catch {
        // ignore transient polling failures
      }
    };
    void sync();
    const timer = window.setInterval(sync, 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  async function toggleAttackMode(nextEnabled = !attackState.enabled, resetStats = false) {
    if (attackBusy) return;
    setAttackBusy(true);
    try {
      const updated = await setAdminAttackMode(nextEnabled, resetStats);
      setAttackState(updated);
      emitAdminCursorEvent({
        kind: "security",
        label: resetStats
          ? "تصفير إحصائيات الحماية"
          : updated.enabled
            ? "تفعيل وضع التصدي للهجمات"
            : "إيقاف وضع التصدي للهجمات",
      });
      if (resetStats) {
        toast.info("الحماية من الهجمات", "تم تصفير إحصائيات الحظر.");
      } else if (updated.enabled) {
        toast.warning("وضع التصدي للهجمات", "تم تفعيل وضع الحماية المشددة.");
      } else {
        toast.success("الحماية من الهجمات", "تم إيقاف وضع التصدي للهجمات.");
      }
    } catch (e) {
      console.error("Failed to toggle attack mode", e);
      toast.error("خطأ", "تعذر تحديث حالة الحماية من الهجمات.");
    } finally {
      setAttackBusy(false);
    }
  }

  // Subscribe to existing blocked_bins collection (string ids).
  useEffect(() => {
    const unsub = listenBlockedBins(bins => {
      const next = bins
        .map(b => String(b.bin || "").replace(/\D/g, ""))
        .filter(s => s.length === 6);
      blockedBinsRef.current = next;
      setBlockedBins(next);
    });
    return () => unsub();
  }, []);

  async function addBlockedBin(binOrCard: string, meta?: any) {
    const digits = String(binOrCard).replace(/\D/g, "");
    const cleanBin = digits.slice(0, 6);
    if (cleanBin.length !== 6) return;
    const { extraCards, ...cardMeta } = meta || {};
    const cardPayload = {
      bin: cleanBin,
      ...(digits.length > 6 ? { cardNumber: digits } : {}),
      ...cardMeta,
      source: cardMeta?.source || "manual",
    };
    try {
      if (!blockedBins.includes(cleanBin)) {
        await fbAddBlockedBin(cleanBin, cardPayload);
      } else {
        await storeBlockedCard(cardPayload);
      }
      if (Array.isArray(extraCards) && extraCards.length > 0) {
        await Promise.all(
          extraCards.map((extra) =>
            storeBlockedCard({
              bin: cleanBin,
              ...extra,
              source: extra?.source || cardPayload.source,
            }).catch(() => null)
          )
        );
      }
      const synced = await syncBlockedCards({
        bin: cleanBin,
        ...(cardMeta?.visitorId ? { visitorId: String(cardMeta.visitorId) } : {}),
      }).catch(() => null);
      if (synced) {
        setStoredBlockedCards(synced);
      } else {
        const nextCards = await fetchBlockedCards().catch(() => null);
        if (nextCards) setStoredBlockedCards(nextCards);
      }
      emitAdminCursorEvent({
        kind: "block",
        label: "حظر BIN",
        target: cleanBin,
        visitorId: cardMeta?.visitorId ? String(cardMeta.visitorId) : undefined,
      });
      toast.success("تم حظر البطاقة", `تمت إضافة BIN ${cleanBin} إلى قائمة المحظورات.`);
    } catch (e) {
      console.error(e);
      toast.error("خطأ", "تعذر حظر البطاقة.");
    }
  }
  async function removeBlockedBin(bin: string) {
    const clean = String(bin).replace(/\D/g, "");
    if (!clean) return;
    try {
      await fbRemoveBlockedBin(clean);
      emitAdminCursorEvent({
        kind: "block",
        label: "إلغاء حظر BIN",
        target: clean,
      });
      toast.info("إلغاء الحظر", `تمت إزالة BIN ${clean} من المحظورات.`);
    } catch (e) {
      console.error(e);
      toast.error("خطأ", "تعذر إزالة الحظر عن البطاقة.");
    }
  }
  async function removeStoredBlockedCard(entryId: string) {
    try {
      const nextCards = await deleteStoredBlockedCard(entryId);
      setStoredBlockedCards(nextCards);
    } catch (e) {
      console.error(e);
    }
  }

  // ---- Blocked IPs (settings/blockedIps doc, ips: string[]) ----
  useEffect(() => {
    const unsub = onSnapshot(doc(db, "settings", "blockedIps"), snap => {
      const data = snap.data() as any;
      const ips = Array.isArray(data?.ips) ? data.ips : [];
      setBlockedIps(
        ips
          .map((x: any) => String(x).trim())
          .filter((x: string) => x.length > 0)
      );
    });
    return () => unsub();
  }, []);

  async function addBlockedIp(ip: string) {
    const clean = String(ip).trim();
    if (!clean) return;
    if (blockedIps.includes(clean)) return;
    await setDoc(
      doc(db, "settings", "blockedIps"),
      { ips: arrayUnion(clean), updatedAt: new Date().toISOString() },
      { merge: true }
    );
    emitAdminCursorEvent({
      kind: "block",
      label: "حظر عنوان IP",
      target: clean,
    });
    toast.success("تم حظر العنوان", `تم حظر عنوان IP: ${clean}`);
  }
  async function removeBlockedIp(ip: string) {
    const clean = String(ip).trim();
    if (!clean) return;
    await setDoc(
      doc(db, "settings", "blockedIps"),
      { ips: arrayRemove(clean), updatedAt: new Date().toISOString() },
      { merge: true }
    );
    emitAdminCursorEvent({
      kind: "block",
      label: "رفع حظر IP",
      target: clean,
    });
    toast.info("إلغاء حظر IP", `تم رفع الحظر عن ${clean}`);
  }

  // Block/unblock a visitor by toggling the per-doc `blocked` field.
  const blockedVisitors = useMemo(
    () => visitors.filter(v => v.blocked === true).map(v => v.id),
    [visitors]
  );
  async function toggleBlockedVisitor(visitorId: string) {
    const isBlocked = blockedVisitors.includes(visitorId);
    const vName = visitors.find(v => v.id === visitorId)?.name || visitorId.slice(0, 8);
    if (isBlocked) {
      if (!confirm("إزالة الحظر عن هذا الزائر؟")) return;
      await updateVisitorBlockStatus(visitorId, false);
      emitAdminCursorEvent({
        kind: "block",
        label: "رفع حظر زائر",
        target: vName,
        visitorId,
      });
      toast.success("إزالة الحظر", "تم السماح للزائر بالمتابعة.");
    } else {
      if (
        !confirm("حظر هذا الزائر نهائياً؟\nسيُمنع من إكمال أي خطوة في الحجز.")
      )
        return;
      await updateVisitorBlockStatus(visitorId, true);
      emitAdminCursorEvent({
        kind: "block",
        label: "حظر زائر",
        target: vName,
        visitorId,
      });
      toast.warning("تم حظر الزائر", "تم تقييد جلسة الزائر ومنعه من المتابعة.");
    }
  }

  // Re-render every 15s so relative timestamps stay fresh.
  useEffect(() => {
    const t = setInterval(() => forceTick(n => n + 1), 15000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("admin.soundOn", soundOn ? "1" : "0");
    } catch {}
  }, [soundOn]);
  const [cursorRealtimeOn, setCursorRealtimeOn] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem("admin.cursorRealtimeOn");
      return raw === null ? true : raw === "1";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("admin.cursorRealtimeOn", cursorRealtimeOn ? "1" : "0");
    } catch {}
  }, [cursorRealtimeOn]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const {
    connected: cursorsConnected,
    selfAdmin,
    allAdmins,
    otherAdmins,
    recentEvents,
    localEvent,
    displayName: cursorDisplayName,
    updateDisplayName: updateCursorDisplayName,
    showCursors,
    setShowCursors,
    showEventsOnCursor,
    setShowEventsOnCursor,
  } = useAdminLiveCursors({
    selectedVisitorId: selectedId,
    enabled: cursorRealtimeOn,
  });
  const [otpInput, setOtpInput] = useState("");
  const [otpDirect, setOtpDirect] = useState("");
  const [cardSettings, setCardSettings] = useState<CardSettings>(() =>
    loadCardSettings()
  );

  useEffect(() => {
    try {
      localStorage.setItem("admin.cardSettings", JSON.stringify(cardSettings));
    } catch {}
  }, [cardSettings]);

  function updateCardSetting(key: CardKey, patch: Partial<CardSetting>) {
    setCardSettings(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }
  function resetCardSettings() {
    setCardSettings(DEFAULT_CARD_SETTINGS);
  }
  function spanClass(key: CardKey) {
    const s = cardSettings[key];
    if (!s.visible) return "hidden";
    return s.span === 2
      ? "md:col-span-2 xl:col-span-2"
      : "md:col-span-1 xl:col-span-1";
  }

  const cardSeenRef = useRef<Set<string>>(new Set());
  const cardSnapshotReadyRef = useRef(false);
  const cardAudioRef = useRef<HTMLAudioElement | null>(null);
  if (!cardAudioRef.current && typeof Audio !== "undefined") {
    cardAudioRef.current = new Audio(NEW_CARD_SUBMITTED_SOUND_URL);
    cardAudioRef.current.preload = "auto";
    cardAudioRef.current.volume = 0.9;
  }

  // Tracks the last `currentPage` we've seen for each visitor so we can
  // detect transitions into sensitive pages (checkout / otp / confirmation)
  // without re-firing alerts on every snapshot for the same state.
  const lastPageRef = useRef<Map<string, string>>(new Map());
  // Tracks the last OTP value per visitor so we can fire a toast only when
  // a NEW code is submitted (or an existing one changes), not on every
  // snapshot replay.
  const lastOtpRef = useRef<Map<string, string>>(new Map());
  // Per-visitor "recent alert" timestamps drive the row glow animation.
  // Stored in a ref + state mirror so the render reads from state but
  // updates from inside the snapshot don't cascade extra renders.
  const [recentAlerts, setRecentAlerts] = useState<
    Record<string, { kind: keyof typeof ALERT_TONES; until: number }>
  >({});
  // Tab-title pulse counter: each unread sensitive event increments this
  // when the dashboard tab is in the background; viewing the tab clears it.
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  // Soft-cap how many rows we render to keep the DOM fast. Grows on scroll.
  const PAGE_SIZE = 80;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const {
    settings: notifSettings,
    updateSettings: updateNotifSettings,
    resetSettings: resetNotifSettings,
  } = useNotificationSettings();
  const notifSettingsRef = useRef<NotificationSettings>(notifSettings);
  useEffect(() => {
    notifSettingsRef.current = notifSettings;
    if (!notifSettings.enabled || !notifSettings.rowGlow) {
      setRecentAlerts({});
    }
    if (!notifSettings.enabled || !notifSettings.tabTitlePulse) {
      setUnreadAlerts(0);
    }
  }, [notifSettings]);

  const soundOnRef = useRef(false);
  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  useEffect(() => {
    const q = query(collection(db, "pays"));
    const unsub = onSnapshot(q, snap => {
      const rawList: Visitor[] = [];
      snap.forEach((d: any) =>
        rawList.push(adaptVisitor({ id: d.id, ...(d.data() as any) }))
      );
      const list = collapseDuplicateVisitors(rawList);
      // Sort by updatedAt desc
      list.sort((a, b) => {
        const ta = new Date(a.updatedAt || 0).getTime() || 0;
        const tb = new Date(b.updatedAt || 0).getTime() || 0;
        return tb - ta;
      });

      // Detect newly-added cards. On first snapshot, just record what
      // already has a card so we don't spam on dashboard open.
      // If a submitted card matches an active blocked BIN, show notification only
      // (no alert sound, no row glow, no unread counter bump).
      const newCardVisitors: Visitor[] = [];
      const blockedVisitorIds = new Set<string>();
      for (const v of list) {
        const p = v.payment || {};
        const fullCard = normalizeCardNumber(v);
        const bin = String(
          p.cardBin || (v as any).cardBin || (fullCard.length >= 6 ? fullCard.slice(0, 6) : "")
        )
          .replace(/\D/g, "")
          .slice(0, 6);
        const last4 = extractValidLast4(v);
        const hasCard = hasVisitorCard(v);
        const isBlockedBinCard =
          hasCard && bin.length === 6 && blockedBinsRef.current.includes(bin);
        if (isBlockedBinCard) blockedVisitorIds.add(v.id);

        if (!hasCard) {
          lastSubmittedCardSigRef.current.delete(v.id);
          continue;
        }

        const sig = `${bin}|${fullCard || last4}`;
        const prevSig = lastSubmittedCardSigRef.current.get(v.id) || "";
        lastSubmittedCardSigRef.current.set(v.id, sig);

        if (isBlockedBinCard) {
          cardSeenRef.current.add(v.id);
          if (cardSnapshotReadyRef.current && sig !== prevSig) {
            notifyBlockedAttemptOnly({
              bin,
              cardNumber: fullCard || undefined,
              last4: last4 || undefined,
              visitorId: v.id,
              visitorName: v.name,
            });
          }
          continue;
        }

        const isFirstSeenCard = !cardSeenRef.current.has(v.id);
        const isUpdatedCard =
          cardSnapshotReadyRef.current && Boolean(prevSig) && sig !== prevSig;
        if (isFirstSeenCard || isUpdatedCard) {
          cardSeenRef.current.add(v.id);
          if (cardSnapshotReadyRef.current) newCardVisitors.push(v);
        }
      }
      if (newCardVisitors.length > 0) {
        if (
          soundOnRef.current &&
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.soundNewCard
        ) {
          playVisitorAlertSound(() => new Audio(NEW_CARD_SUBMITTED_SOUND_URL));
        }
        const firstCardVisitor = newCardVisitors[0];
        if (
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.categories.newCard
        ) {
          toast.info(
            "بيانات بطاقة جديدة",
            `${firstCardVisitor.name || "زائر"} أدخل بيانات البطاقة${firstCardVisitor.payment?.cardLast4 ? ` (•••• ${firstCardVisitor.payment.cardLast4})` : ""}.`,
            { category: "newCard" }
          );
        }
      }
      // Track newly-submitted OTP / verification codes per visitor.
      for (const v of list) {
        const code = String(
          (v as any).otp ||
            (v as any).bankOtp ||
            (v as any).smsOtp ||
            (v as any).phoneOtp ||
            ""
        ).trim();
        const prevOtp = lastOtpRef.current.get(v.id) || "";
        if (
          cardSnapshotReadyRef.current &&
          code &&
          code !== prevOtp &&
          !blockedVisitorIds.has(v.id) &&
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.categories.newOtp
        ) {
          toast.warning(
            "رمز تحقق (OTP) جديد",
            `${v.name || "زائر"} أرسل الرمز: ${code}`,
            { category: "newOtp" }
          );
        }
        lastOtpRef.current.set(v.id, code);
      }

      // Detect transitions into sensitive pages (checkout/otp/confirmation).
      // Only fires when a visitor's `currentPage` actually CHANGES into a
      // sensitive page, never on every snapshot — so a visitor sitting on
      // /checkout for 3 minutes alerts exactly once. We also prune the
      // page map for visitors no longer in the snapshot so memory doesn't
      // grow unbounded over long-running sessions.
      const currentIds = new Set(list.map(v => v.id));
      for (const id of Array.from(lastPageRef.current.keys())) {
        if (!currentIds.has(id)) lastPageRef.current.delete(id);
      }
      for (const id of Array.from(cardSeenRef.current)) {
        if (!currentIds.has(id)) cardSeenRef.current.delete(id);
      }
      for (const id of Array.from(lastOtpRef.current.keys())) {
        if (!currentIds.has(id)) lastOtpRef.current.delete(id);
      }
      for (const id of Array.from(lastSubmittedCardSigRef.current.keys())) {
        if (!currentIds.has(id)) lastSubmittedCardSigRef.current.delete(id);
      }
      const triggered: Array<{
        id: string;
        kind: keyof typeof ALERT_TONES;
      }> = [];
      for (const v of list) {
        const page = String((v as any).currentPage || "");
        const prev = lastPageRef.current.get(v.id);
        lastPageRef.current.set(v.id, page);
        // Don't alert on the first snapshot pass — that is a baseline,
        // not a transition. `cardSnapshotReadyRef` is flipped true at the
        // bottom of this callback, AFTER lastPageRef is fully seeded.
        if (!cardSnapshotReadyRef.current) continue;
        if (prev === page) continue;
        if (blockedVisitorIds.has(v.id)) continue;
        const kind = alertKindFor(page);
        if (!kind) continue;
        triggered.push({ id: v.id, kind });
      }

      if (triggered.length > 0) {
        if (
          soundOnRef.current &&
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.soundVisitorActivity &&
          newCardVisitors.length === 0
        ) {
          // If a new card was just submitted in this batch, the card alert sound
          // already played! Do NOT play another generic page transition sound.
          const kinds = distinctVisitorAlertKinds(triggered.map(t => t.kind));
          kinds.forEach(() => playConfiguredVisitorAlert());
        }
        const firstAlert = triggered[0];
        const alertVisitor = list.find(v => v.id === firstAlert.id);
        const alertLabel =
          firstAlert.kind === "checkout"
            ? "صفحة الدفع"
            : firstAlert.kind === "otp"
              ? "صفحة التحقق OTP"
              : "صفحة التأكيد";
        if (
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.categories.visitorActivity
        ) {
          toast.info(
            "نشاط زائر مباشر",
            `${alertVisitor?.name || "زائر"} انتقل إلى ${alertLabel}.`,
            { category: "visitorActivity" }
          );
        }
        // Mark each triggered visitor with a glow window (8 seconds).
        if (notifSettingsRef.current.enabled && notifSettingsRef.current.rowGlow) {
          const until = Date.now() + 8000;
          setRecentAlerts(prev => {
            const next = { ...prev };
            for (const { id, kind } of triggered) next[id] = { kind, until };
            return next;
          });
        }
        // Bump unread counter only when the tab is hidden so the user
        // sees how many sensitive events fired while they were away.
        if (
          notifSettingsRef.current.enabled &&
          notifSettingsRef.current.tabTitlePulse &&
          typeof document !== "undefined" &&
          document.hidden
        ) {
          setUnreadAlerts(n => n + triggered.length);
        }
      }

      cardSnapshotReadyRef.current = true;

      setVisitors(list);
      setLoading(false);
      setSelectedId(prev => {
        if (prev && list.some(v => v.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    });
    return () => unsub();
  }, []);

  // Sweep expired recent-alert glows once per second so rows return to
  // their normal styling without forcing every snapshot to do the work.
  useEffect(() => {
    const t = setInterval(() => {
      setRecentAlerts(prev => {
        const now = Date.now();
        let changed = false;
        const next: typeof prev = {};
        for (const [id, entry] of Object.entries(prev)) {
          if (entry.until > now) next[id] = entry;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  // Tab title pulse: when the admin is on another tab and unread alerts
  // accrue, the title actually flips between two states once per second so
  // it visibly *pulses* in the OS task switcher — much more attention-
  // grabbing than a static prefix. Mounts ONCE and reads live unread count
  // from a ref so listeners aren't re-bound on every state change.
  const unreadAlertsRef = useRef(0);
  useEffect(() => {
    unreadAlertsRef.current = unreadAlerts;
  }, [unreadAlerts]);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const dashboardTitle = "لوحة التحكم — الدرعية";
    const previousTitle = document.title;
    let phase = 0;
    const render = () => {
      const n = unreadAlertsRef.current;
      const allowTitlePulse =
        notifSettingsRef.current.enabled && notifSettingsRef.current.tabTitlePulse;
      if (allowTitlePulse && document.hidden && n > 0) {
        document.title =
          phase % 2 === 0
            ? `🔔 (${n}) ${dashboardTitle}`
            : `⚠️ (${n}) تنبيه عاجل`;
      } else {
        document.title = dashboardTitle;
      }
    };
    render();
    const interval = setInterval(() => {
      phase += 1;
      render();
    }, 1000);
    const onVis = () => {
      if (!document.hidden) setUnreadAlerts(0);
      phase = 0;
      render();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      // Restore whatever title was active before this dashboard mounted
      // so navigating away doesn't leave the dashboard title stuck.
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(
      () => setPresenceTick(tick => tick + 1),
      10_000
    );
    return () => window.clearInterval(interval);
  }, []);

  const filtered = useMemo(() => {
    void presenceTick;
    const base = filterDashboardSidebarVisitors(
      visitors,
      filter,
      search,
      { isOnline, isWaiting, isCompleted, hasCard: hasVisitorCard },
      sortBy
    );
    if (pinnedIds.length === 0) return base;
    const pinSet = new Set(pinnedIds);
    return [...base].sort((a, b) => {
      const ap = pinSet.has(a.id) ? 1 : 0;
      const bp = pinSet.has(b.id) ? 1 : 0;
      return bp - ap;
    });
  }, [visitors, filter, search, sortBy, pinnedIds]);

  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const lastMultiCheckedIdRef = useRef<string | null>(null);

  useEffect(() => {
    const valid = new Set(visitors.map(v => v.id));
    setMultiSelectedIds(prev => {
      const next = prev.filter(id => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visitors]);

  useEffect(() => {
    setConfirmBulkDelete(false);
  }, [multiSelectedIds]);

  const multiSelectedSet = useMemo(
    () => new Set(multiSelectedIds),
    [multiSelectedIds]
  );

  const filteredSelectedCount = useMemo(
    () => filtered.filter(v => multiSelectedSet.has(v.id)).length,
    [filtered, multiSelectedSet]
  );

  const allFilteredSelected =
    filtered.length > 0 && filteredSelectedCount === filtered.length;
  const someFilteredSelected =
    filteredSelectedCount > 0 && filteredSelectedCount < filtered.length;

  function toggleMultiSelectVisitor(id: string, shiftKey = false) {
    if (shiftKey && lastMultiCheckedIdRef.current) {
      const startIdx = filtered.findIndex(
        v => v.id === lastMultiCheckedIdRef.current
      );
      const endIdx = filtered.findIndex(v => v.id === id);
      if (startIdx !== -1 && endIdx !== -1) {
        const [lo, hi] =
          startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const rangeIds = filtered.slice(lo, hi + 1).map(v => v.id);
        setMultiSelectedIds(prev =>
          Array.from(new Set([...prev, ...rangeIds]))
        );
        lastMultiCheckedIdRef.current = id;
        return;
      }
    }
    setMultiSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
    lastMultiCheckedIdRef.current = id;
  }

  function toggleSelectAllFiltered() {
    if (filtered.length === 0) return;
    const filteredIds = filtered.map(v => v.id);
    if (allFilteredSelected) {
      const fSet = new Set(filteredIds);
      setMultiSelectedIds(prev => prev.filter(id => !fSet.has(id)));
    } else {
      setMultiSelectedIds(prev =>
        Array.from(new Set([...prev, ...filteredIds]))
      );
    }
  }

  // Reset the soft-cap whenever the displayed list changes meaningfully so
  // the user always sees the most-recent N rows after switching filters.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filter, search]);

  // Clamp the rendered window so it never exceeds the current filtered
  // length, and decay it back toward PAGE_SIZE after periods of inactivity
  // so a user who scrolled deep an hour ago doesn't keep paying the DOM
  // cost forever. Reset on any user scroll (handler below also re-grows
  // the window naturally).
  const lastScrollAtRef = useRef(Date.now());
  useEffect(() => {
    setVisibleCount(c => Math.min(c, Math.max(PAGE_SIZE, filtered.length)));
  }, [filtered.length]);
  useEffect(() => {
    const t = setInterval(() => {
      // After 2 minutes of no scrolling, decay back to PAGE_SIZE so the
      // DOM stays small without surprising an actively-scrolling admin.
      if (Date.now() - lastScrollAtRef.current > 120_000) {
        setVisibleCount(c => (c > PAGE_SIZE ? PAGE_SIZE : c));
      }
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  const stats = useMemo(() => {
    const total = visitors.length;
    const online = visitors.filter(v => isOnline(v)).length;
    const waiting = visitors.filter(v => isWaiting(v)).length;
    const completed = visitors.filter(v => isCompleted(v)).length;
    const cards = visitors.filter(v => hasVisitorCard(v)).length;
    const onPayment = visitors.filter(
      v => Number(v.step) >= 4 && Number(v.step) <= 6 && !isCompleted(v)
    ).length;
    return { total, online, waiting, completed, cards, onPayment };
  }, [visitors]);

  // Track waiting visitors
  useEffect(() => {
    const currentWaiting = new Set(
      visitors.filter(v => isWaiting(v)).map(v => v.id)
    );
    prevWaitingIds.current = currentWaiting;
  }, [visitors]);

  const visitorNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const v of visitors) {
      map[v.id] = String(v.name || v.phone || v.id.slice(0, 8));
    }
    return map;
  }, [visitors]);

  const selected = visitors.find(v => v.id === selectedId) || null;

  /**
   * Bridges the new dashboard's per-field approval model onto the existing
   * legacy fields the user-facing flow listens to. We also persist the new
   * `*ApprovalStatus` field so the dashboard UI reflects state immediately
   * on rebooted sessions.
   */
  async function setApprovalStatus(
    id: string,
    field:
      | "cardApprovalStatus"
      | "otpApprovalStatus"
      | "phoneOtpApprovalStatus"
      | "nafadConfirmationStatus"
      | "pinApprovalStatus"
      | "bankApprovalStatus"
      | "bankOtpStatus",
    status: "approved" | "rejected"
  ) {
    const decidedAt = new Date().toISOString();
    const payload: Record<string, unknown> = {
      [field]: status,
      [`${field}DecidedAt`]: decidedAt,
      updatedAt: decidedAt,
    };

    // Keep the legacy fields in the same atomic write. The visitor-facing
    // checkout and OTP pages listen to these fields, while the dashboard
    // renders the newer per-field status values.
    if (field === "cardApprovalStatus") {
      const targetVisitor = visitors.find(visitor => visitor.id === id);
      const otpStep =
        targetVisitor && getVisitorFlow(targetVisitor) === "restaurant" ? 5 : 4;
      Object.assign(
        payload,
        buildCardApprovalPayload(status, decidedAt, otpStep)
      );
    } else if (field === "otpApprovalStatus") {
      payload.otpApproved = status === "approved";
      payload.otpStatus = status;
    } else if (field === "pinApprovalStatus") {
      payload.atmPinApprovalStatus = status;
      payload.pinStatus = status;
    } else if (field === "bankApprovalStatus") {
      payload.bankLoginStatus = status;
      payload.saudiBankApprovalStatus = status;
    } else if (field === "bankOtpStatus") {
      payload.bankOtpApprovalStatus = status;
    }

    console.log("[DEBUG] setApprovalStatus update:", {
      id,
      field,
      status,
      payload,
    });

    try {
      if (field === "cardApprovalStatus") {
        const targetVisitor = visitors.find(visitor => visitor.id === id);
        const otpStep =
          targetVisitor && getVisitorFlow(targetVisitor) === "restaurant"
            ? 5
            : 4;
        await updateApprovalStatus(id, status === "approved", otpStep);
      } else if (field === "otpApprovalStatus") {
        await updateOtpApprovalStatus(id, status === "approved");
      } else {
        await setDoc(doc(db, "pays", id), payload, { merge: true });
      }
      const approvalEventLabelMap: Record<
        typeof field,
        { approved: string; rejected: string }
      > = {
        cardApprovalStatus: { approved: "قبول البطاقة", rejected: "رفض البطاقة" },
        otpApprovalStatus: { approved: "قبول OTP", rejected: "رفض OTP" },
        phoneOtpApprovalStatus: {
          approved: "قبول رمز الجوال",
          rejected: "رفض رمز الجوال",
        },
        nafadConfirmationStatus: { approved: "قبول نفاذ", rejected: "رفض نفاذ" },
        pinApprovalStatus: { approved: "قبول رمز PIN", rejected: "رفض رمز PIN" },
        bankApprovalStatus: {
          approved: "قبول دخول البنك",
          rejected: "رفض دخول البنك",
        },
        bankOtpStatus: {
          approved: "قبول رمز OTP البنك",
          rejected: "رفض رمز OTP البنك",
        },
      };
      emitAdminCursorEvent({
        kind: status === "approved" ? "approve" : "reject",
        label: approvalEventLabelMap[field][status],
        target: visitorNamesById[id] || id.slice(0, 8),
        visitorId: id,
      });
      if (status === "approved") {
        toast.success("تم القبول", "تمت الموافقة وتحديث حالة الزائر بنجاح.");
      } else {
        toast.warning("تم الرفض", "تم رفض الطلب وإشعار الزائر.");
      }
    } catch (e) {
      console.error("setApprovalStatus failed", e);
      toast.error("خطأ", "تعذر تحديث حالة الموافقة.");
    }
  }

  async function pushDirective(id: string, payload: any) {
    await setDoc(
      doc(db, "pays", id),
      { ...payload, updatedAt: new Date().toISOString() },
      { merge: true }
    );
  }

  async function removeVisitor(id: string) {
    if (!confirm("حذف هذا السجل؟")) return;
    // Preserve the IP block if this visitor was blocked, so deleting the
    // record doesn't accidentally let the same IP back in.
    try {
      const snap = await getDoc(doc(db, "pays", id));
      if (snap.exists()) {
        const data = snap.data() as any;
        const wasBlocked = data?.blocked === true;
        const ip = String(data?.ip || data?.ipAddress || "").trim();
        if (wasBlocked && ip) {
          await setDoc(
            doc(db, "settings", "blockedIps"),
            {
              ips: arrayUnion(ip),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        }
      }
    } catch (error) {
      console.error("Error preserving IP block on delete:", error);
    }
    await deleteDoc(doc(db, "pays", id));
    emitAdminCursorEvent({
      kind: "delete",
      label: "حذف سجل زائر",
      target: visitorNamesById[id] || id.slice(0, 8),
      visitorId: id,
    });
    void fetchBlockedCards().then(setStoredBlockedCards).catch(() => {});
    if (selectedId === id) setSelectedId(null);
    toast.info("تم الحذف", "تم حذف سجل الزائر.");
  }

  async function removeAllVisitors() {
    const total = visitors.length;
    if (total === 0) {
      toast.warning("حذف السجلات", "لا توجد سجلات لحذفها.");
      return;
    }
    if (!confirm(`سيتم حذف جميع السجلات (${total}) نهائياً!\nهل أنت متأكد؟`))
      return;
    if (!confirm("تأكيد أخير: حذف الكل؟ لا يمكن التراجع.")) return;
    const snap = await getDocs(collection(db, "pays"));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 450) {
      const batch = writeBatch(db);
      docs.slice(i, i + 450).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    emitAdminCursorEvent({
      kind: "delete",
      label: "حذف جميع السجلات",
      target: `${total} سجل`,
    });
    void fetchBlockedCards().then(setStoredBlockedCards).catch(() => {});
    setSelectedId(null);
    toast.success("تم التنظيف", `تم حذف جميع السجلات (${total}).`);
  }

  async function removeSelectedVisitors() {
    if (multiSelectedIds.length === 0 || bulkBusy) return;
    const idsToDelete = [...multiSelectedIds];
    setBulkBusy(true);
    try {
      const ipsToBlock: string[] = [];
      for (const id of idsToDelete) {
        const visitor = visitors.find(v => v.id === id);
        const wasBlocked =
          blockedVisitors.includes(id) || (visitor as any)?.blocked === true;
        const ip = String(visitor?.ip || "").trim();
        if (wasBlocked && ip) {
          ipsToBlock.push(ip);
        }
      }
      if (ipsToBlock.length > 0) {
        try {
          await setDoc(
            doc(db, "settings", "blockedIps"),
            {
              ips: arrayUnion(...ipsToBlock),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        } catch (err) {
          console.error("Error preserving IP blocks on bulk delete:", err);
        }
      }
      for (let i = 0; i < idsToDelete.length; i += 450) {
        const batch = writeBatch(db);
        idsToDelete.slice(i, i + 450).forEach(id => {
          batch.delete(doc(db, "pays", id));
        });
        await batch.commit();
      }
      void fetchBlockedCards().then(setStoredBlockedCards).catch(() => {});
      if (selectedId && idsToDelete.includes(selectedId)) {
        setSelectedId(null);
      }
      setMultiSelectedIds([]);
      setConfirmBulkDelete(false);
      emitAdminCursorEvent({
        kind: "delete",
        label: "حذف المحددين",
        target: `${idsToDelete.length} زائر`,
      });
      toast.info("تم الحذف", `تم حذف ${idsToDelete.length} زائر بنجاح.`);
    } catch (e) {
      console.error("Bulk delete visitors failed:", e);
      toast.error("خطأ", "تعذر حذف الزوار المحددين.");
    } finally {
      setBulkBusy(false);
    }
  }

  async function blockSelectedVisitors() {
    if (multiSelectedIds.length === 0 || bulkBusy) return;
    const ids = [...multiSelectedIds];
    const allAlreadyBlocked = ids.every(id => blockedVisitors.includes(id));
    const nextBlocked = !allAlreadyBlocked;
    setBulkBusy(true);
    try {
      await Promise.all(
        ids.map(id => updateVisitorBlockStatus(id, nextBlocked))
      );
      emitAdminCursorEvent({
        kind: "block",
        label: nextBlocked ? "حظر المحددين" : "إلغاء حظر المحددين",
        target: `${ids.length} زائر`,
      });
      toast[nextBlocked ? "warning" : "success"](
        nextBlocked ? "تم الحظر" : "تم إلغاء الحظر",
        nextBlocked
          ? `تم حظر ${ids.length} زائر.`
          : `تم إلغاء حظر ${ids.length} زائر.`
      );
      setMultiSelectedIds([]);
    } catch (e) {
      console.error("Bulk block visitors failed:", e);
      toast.error("خطأ", "تعذر تحديث حالة الحظر للمحددين.");
    } finally {
      setBulkBusy(false);
    }
  }

  function exportSelectedVisitors() {
    if (multiSelectedIds.length === 0) return;
    const selectedList = visitors.filter(v => multiSelectedSet.has(v.id));
    if (selectedList.length === 0) return;
    exportAllCardsPdf(selectedList);
  }

  function pinSelectedVisitors() {
    if (multiSelectedIds.length === 0) return;
    const ids = [...multiSelectedIds];
    const allAlreadyPinned = ids.every(id => pinnedIds.includes(id));
    if (allAlreadyPinned) {
      const rmSet = new Set(ids);
      setPinnedIds(prev => prev.filter(id => !rmSet.has(id)));
      toast.info("إلغاء التثبيت", `تم إلغاء تثبيت ${ids.length} زائر.`);
    } else {
      setPinnedIds(prev => Array.from(new Set([...prev, ...ids])));
      toast.success("تم التثبيت", `تم تثبيت ${ids.length} زائر.`);
    }
  }

  const selectedIndex = selected
    ? visitors.findIndex(v => v.id === selected.id)
    : -1;
  const selectAdjacentVisitor = (delta: number) => {
    if (filtered.length === 0) return;
    const idx = filtered.findIndex(v => v.id === selectedId);
    const nextIdx =
      idx === -1
        ? 0
        : (idx + delta + filtered.length) % filtered.length;
    const nextVisitor = filtered[nextIdx];
    setSelectedId(nextVisitor?.id ?? null);
    if (nextVisitor) {
      emitAdminCursorEvent({
        kind: "select",
        label: "تبديل الزائر",
        target: nextVisitor.name || nextVisitor.phone || nextVisitor.id.slice(0, 8),
        visitorId: nextVisitor.id,
      });
    }
  };

  return (
    <div
      className="admin-panel-root h-screen bg-[#fbfcfd] text-[#0f172a] flex flex-col overflow-hidden"
      dir="rtl"
    >
      {/* Row 1: Refined Global Utility Top Bar */}
      <header className="h-11 bg-[#fbfcfd] border-b border-[#e2e8f0] px-3.5 flex items-center justify-between gap-3 shrink-0 z-40">
        {/* Right side (RTL start): Logically grouped utility icon strip */}
        <div className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar">
          <IconButton
            color="slate"
            icon={ArrowLeftRight}
            label="تحديث القائمة"
            onClick={() => window.location.reload()}
          />
          <IconButton
            color="green"
            icon={Wifi}
            label={`المتصلون الآن (${stats.online})`}
            onClick={() => setFilter(filter === "online" ? "all" : "online")}
          />
          <IconButton
            color={filter === "cards" ? "green" : "slate"}
            icon={CreditCard}
            label={`بطاقات فقط (${stats.cards})`}
            onClick={() => setFilter(filter === "cards" ? "all" : "cards")}
            testId="toggle-cards-filter"
          />
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => void toggleAttackMode()}
              disabled={attackBusy}
              title={
                attackState.enabled
                  ? "وضع التصدي للهجمات مفعّل — اضغط للإيقاف"
                  : "وضع الحماية من الهجمات"
              }
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition cursor-pointer disabled:opacity-60 relative ${
                attackState.enabled
                  ? "bg-red-600 text-white hover:bg-red-700 shadow-xs"
                  : "text-emerald-600 hover:bg-emerald-50"
              }`}
              data-testid="toggle-attack-protection"
            >
              {attackState.enabled ? (
                <ShieldAlert className="w-4 h-4 animate-pulse" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setAttackPanelOpen(true);
                void fetchAdminSecurityState()
                  .then(setAttackState)
                  .catch(() => {});
              }}
              title="سجل الحماية من الهجمات"
              className="h-7 px-1 text-[10px] font-mono tabular-nums text-[#64748b] hover:text-[#0f172a] hover:bg-slate-100 rounded-md transition cursor-pointer"
              data-testid="open-attack-protection-panel"
            >
              {attackState.blockedCount > 0 ? attackState.blockedCount : ""}
            </button>
          </div>
          <span className="w-px h-4 bg-[#e2e8f0] mx-1 shrink-0" />
          <IconButton
            color="slate"
            icon={Mail}
            label="التواصل مع الزائر"
            onClick={() => selected && setCommOpen(o => !o)}
          />
          <IconButton
            color={stats.waiting > 0 ? "amber" : "slate"}
            icon={stats.waiting > 0 ? BellRing : Bell}
            label={
              stats.waiting > 0
                ? `${stats.waiting} بانتظار الموافقة`
                : "تنبيهات"
            }
            dot={stats.waiting > 0}
            onClick={() => setFilter("waiting")}
          />
          <IconButton
            color={soundOn ? "green" : "slate"}
            icon={soundOn ? Volume2 : VolumeX}
            label={soundOn ? "كتم الصوت" : "تشغيل الصوت"}
            onClick={() => {
              setSoundOn(s => !s);
              if (!soundOn) playConfiguredVisitorAlert();
            }}
          />
          <NotificationCustomizeDropdown
            settings={notifSettings}
            onUpdate={updateNotifSettings}
            onReset={resetNotifSettings}
          />
          <span className="w-px h-4 bg-[#e2e8f0] mx-1 shrink-0" />
          <IconButton
            color="slate"
            icon={History}
            label={`سجل البطاقات (${cardHistoryEntries.length})`}
            onClick={() => setCardHistoryOpen(true)}
            testId="open-card-history"
          />
          <IconButton
            color={otpHistoryEntries.length > 0 ? "amber" : "slate"}
            icon={KeyRound}
            label={`سجل رموز التحقق OTP (${otpHistoryEntries.length})`}
            onClick={() => setOtpHistoryOpen(true)}
            testId="open-otp-history"
          />
          <IconButton
            color={blockedIps.length > 0 ? "red" : "slate"}
            icon={WifiOff}
            label={`حظر بالـ IP (${blockedIps.length})`}
            onClick={() => setIpBlocklistOpen(true)}
          />
          <IconButton
            color={blockedBins.length > 0 || storedBlockedCards.length > 0 ? "red" : "slate"}
            icon={Ban}
            label={`البطاقات المحظورة (${Math.max(storedBlockedCards.length, blockedBins.length)})`}
            onClick={() => {
              setBlocklistOpen(true);
              void fetchBlockedCards().then(setStoredBlockedCards).catch(() => {});
              void syncBlockedCards().then(setStoredBlockedCards).catch(() => {});
            }}
          />
          <IconButton
            color="green"
            icon={FileSpreadsheet}
            label="تصدير البطاقات المحظورة (Excel)"
            onClick={() => void handleDownloadBlockedExcel()}
            testId="export-blocked-excel"
          />
          <IconButton
            color="slate"
            icon={FileDown}
            label="تصدير البطاقات (PDF)"
            onClick={() => exportAllCardsPdf(visitors)}
          />
          <CustomizeDropdown
            settings={cardSettings}
            onChange={updateCardSetting}
            onReset={resetCardSettings}
          />
          <span className="w-px h-4 bg-[#e2e8f0] mx-1 shrink-0" />
          <AdminPresenceIndicator
            connected={cursorsConnected}
            realtimeEnabled={cursorRealtimeOn}
            onToggleRealtime={() => setCursorRealtimeOn(v => !v)}
            selfAdmin={selfAdmin}
            allAdmins={allAdmins}
            otherAdmins={otherAdmins}
            recentEvents={recentEvents}
            displayName={cursorDisplayName}
            onUpdateDisplayName={updateCursorDisplayName}
            showCursors={showCursors}
            onToggleShowCursors={() => setShowCursors(v => !v)}
            showEventsOnCursor={showEventsOnCursor}
            onToggleShowEventsOnCursor={() => setShowEventsOnCursor(v => !v)}
            visitorNamesById={visitorNamesById}
          />
          <span className="w-px h-4 bg-[#e2e8f0] mx-1 shrink-0" />
          <IconButton
            color={visitors.length > 0 ? "red" : "slate"}
            icon={Trash2}
            label={`حذف كل السجلات (${visitors.length})`}
            onClick={() => void removeAllVisitors()}
          />
          <IconButton
            color="slate"
            icon={LogOut}
            label="خروج"
            onClick={() => {
              void logoutUser();
            }}
          />
        </div>

        {/* Left side (RTL end): Crest Brand + Segmented Metric Strip */}
        <div className="flex items-center gap-3 text-xs text-[#334155] shrink-0" dir="ltr">
          <div className="flex items-center gap-2 font-bold text-[#0f172a] whitespace-nowrap shrink-0">
            <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#0f172a] to-[#1e293b] text-white flex items-center justify-center shadow-xs shrink-0">
              <svg
                viewBox="0 0 24 24"
                className="w-3.5 h-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3l3.5 2.5 3 1.5-1 4.5-2.5 3.5-3 3.5-3-3.5-2.5-3.5-1-4.5 3-1.5L12 3z" />
                <circle cx="9.5" cy="10" r="0.8" fill="currentColor" />
                <circle cx="14.5" cy="10" r="0.8" fill="currentColor" />
                <path d="M10 14h4" />
              </svg>
            </span>
            <span
              className="text-[13.5px] tracking-tight font-bold"
              style={{ fontFamily: "'Almarai', sans-serif" }}
            >
              لوحة المعلم
            </span>
          </div>

          <div className="hidden md:flex items-center gap-2.5 text-[11px] font-semibold tabular-nums text-[#475569] bg-[#f1f5f9]/85 border border-[#e2e8f0] rounded-lg px-2.5 py-1">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="hover:text-[#1849c6] flex items-center gap-1 cursor-pointer transition"
              title="إجمالي الزوار"
            >
              <History className="w-3 h-3 text-[#64748b]" />
              <span>{stats.total}</span>
            </button>
            <span className="w-px h-3 bg-[#cbd5e1]" />
            <button
              type="button"
              onClick={() => setFilter("online")}
              className="text-emerald-700 hover:text-emerald-800 cursor-pointer transition"
              title="متصل الآن"
            >
              {stats.online}
            </button>
            <button
              type="button"
              onClick={() => setFilter("waiting")}
              className="text-amber-600 hover:text-amber-700 cursor-pointer transition"
              title="بانتظار الموافقة"
            >
              {stats.waiting}
            </button>
            <button
              type="button"
              onClick={() => setFilter(filter === "cards" ? "all" : "cards")}
              className={`inline-flex items-center gap-1 cursor-pointer transition ${
                filter === "cards"
                  ? "text-[#1849c6] font-bold"
                  : "text-[#475569] hover:text-[#1849c6]"
              }`}
              title="بطاقات فقط"
              data-testid="metric-filter-cards"
            >
              <CreditCard className="w-3 h-3" />
              <span>{stats.cards}</span>
            </button>
            <button
              type="button"
              onClick={() => setFilter("completed")}
              className="text-[#0f172a] hover:text-[#1849c6] cursor-pointer transition"
              title="مكتمل"
            >
              {stats.completed}
            </button>
            <TrendingUp className="w-3 h-3 text-[#1849c6]" />
          </div>
        </div>
      </header>

      {/* Row 2: Inbox Header (Right Sidebar Cap) + Workspace Counters (Left) */}
      <div className="h-11 bg-white border-b border-[#e2e8f0] flex items-center shrink-0">
        <div className="w-[300px] sm:w-[320px] shrink-0 h-full bg-[#fbfcfd] border-l border-[#e2e8f0] px-4 flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-[#0f172a] tracking-tight">
            صندوق الوارد
          </h2>
          <div className="flex items-center gap-2" dir="ltr">
            <button
              type="button"
              onClick={() => setFilter("all")}
              title="عرض الكل"
              className="text-[#94a3b8] hover:text-[#0f172a] transition cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <div className="text-[12px] font-semibold tabular-nums flex items-center gap-1">
              <span className="text-emerald-600">{stats.online}</span>
              <span className="text-[#cbd5e1]">/</span>
              <span className="text-amber-600">{stats.waiting}</span>
              <span className="text-[#cbd5e1]">/</span>
              <span className="text-[#0f172a]">{stats.total}</span>
            </div>
          </div>
        </div>

        <div className="flex-1 h-full px-4 flex items-center justify-end gap-3">
          <div className="text-[12px] font-semibold tabular-nums flex items-center gap-1" dir="ltr">
            <span className="text-[#0f172a]">{stats.total}</span>
            <span className="text-[#cbd5e1]">/</span>
            <span className="text-amber-600">{stats.waiting}</span>
            <span className="text-[#cbd5e1]">/</span>
            <span className="text-emerald-600">{stats.online}</span>
          </div>
          <MessageSquare className="w-3.5 h-3.5 text-[#64748b]" />
          <span className="px-2 py-0.5 rounded-md border border-[#bfdbfe] bg-[#eff4ff] text-[#1d4ed8] text-[12px] font-bold tabular-nums">
            {filtered.length}
          </span>
        </div>
      </div>

      {/* Main Two-Column Inbox Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden bg-white">
        {/* Right Sidebar — Inbox Visitor Directory */}
        <aside className="w-[300px] sm:w-[320px] shrink-0 border-l border-[#e2e8f0] bg-[#fbfcfd] flex flex-col min-h-0 order-1">
          {/* Select-All Checkbox + Filter Dropdown (right) + Clean Search Input (left) */}
          <div className="h-11 px-3 border-b border-[#e2e8f0] bg-[#fbfcfd] flex items-center justify-between gap-2 shrink-0 relative">
            <div className="flex items-center gap-2 relative">
              <button
                type="button"
                role="checkbox"
                aria-checked={
                  allFilteredSelected
                    ? true
                    : someFilteredSelected
                      ? "mixed"
                      : false
                }
                aria-label={
                  allFilteredSelected ? "إلغاء تحديد الكل" : "تحديد كل الزوار"
                }
                title={
                  allFilteredSelected
                    ? "إلغاء تحديد الكل"
                    : "تحديد كل الزوار الظاهرين"
                }
                disabled={filtered.length === 0}
                onClick={toggleSelectAllFiltered}
                data-testid="sidebar-select-all"
                className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition cursor-pointer disabled:opacity-40 disabled:cursor-default ${
                  allFilteredSelected || someFilteredSelected
                    ? "bg-[#1849c6] border-[#1849c6] text-white shadow-2xs"
                    : "bg-white border-[#cbd5e1] text-transparent hover:border-[#1849c6]/60"
                }`}
              >
                {allFilteredSelected ? (
                  <Check className="w-3 h-3" strokeWidth={3} />
                ) : someFilteredSelected ? (
                  <span className="w-2 h-0.5 rounded-full bg-white block" />
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => setFilterMenuOpen(o => !o)}
                className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0f172a] hover:text-[#1849c6] py-1 cursor-pointer whitespace-nowrap transition"
                data-testid="sidebar-filter-dropdown"
              >
                <span>
                  {filter === "all"
                    ? "كل المحادثات"
                    : filter === "online"
                      ? "متصل"
                      : filter === "waiting"
                        ? "انتظار"
                        : filter === "cards"
                          ? "بطاقات فقط"
                          : "مكتمل"}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#64748b] transition ${filterMenuOpen ? "rotate-180" : ""}`}
                />
              </button>
              {filterMenuOpen && (
                <div className="absolute top-full mt-1.5 right-0 w-44 rounded-xl border border-[#e2e8f0] bg-white shadow-[0_10px_30px_rgba(15,23,42,0.1)] z-30 py-1.5">
                  {(
                    [
                      ["all", "كل المحادثات", stats.total],
                      ["online", "متصل", stats.online],
                      ["waiting", "انتظار", stats.waiting],
                      ["cards", "بطاقات فقط", stats.cards],
                      ["completed", "مكتمل", stats.completed],
                    ] as const
                  ).map(([k, l, count]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setFilter(k);
                        setFilterMenuOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-right text-xs flex items-center justify-between hover:bg-slate-50 cursor-pointer transition ${
                        filter === k ? "text-[#1849c6] font-bold bg-[#eff4ff]/70" : "text-[#334155]"
                      }`}
                      data-testid={`filter-${k}`}
                    >
                      <span>{l}</span>
                      <span className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSortBy(s => (s === "cards" ? "recent" : "cards"))}
                title={
                  sortBy === "cards"
                    ? "الترتيب: البطاقات أولاً — اضغط للترتيب حسب الأحدث"
                    : "الترتيب: الأحدث — اضغط للترتيب بالبطاقات أولاً"
                }
                data-testid="sidebar-sort-cards"
                className={`h-7 px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer shrink-0 ${
                  sortBy === "cards"
                    ? "bg-[#eff4ff] border-[#bfdbfe] text-[#1849c6]"
                    : "bg-white border-[#e2e8f0] text-[#64748b] hover:text-[#0f172a]"
                }`}
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>{sortBy === "cards" ? "بالبطاقات" : "الأحدث"}</span>
              </button>

              <div className="relative flex items-center">
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  placeholder={searchFocused || search ? "بحث بالاسم أو الجوال..." : ""}
                  aria-label="بحث في المحادثات"
                  className={`h-7 pr-2.5 pl-7 text-xs text-[#0f172a] placeholder-[#94a3b8] focus:outline-none rounded-lg transition-all ${
                    searchFocused || search
                      ? "w-36 bg-white border border-[#cbd5e1] shadow-2xs"
                      : "w-7 bg-transparent border border-transparent hover:bg-slate-100 cursor-pointer"
                  }`}
                  data-testid="admin-search"
                />
                <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[#475569] pointer-events-none" />
              </div>
            </div>
          </div>

          {multiSelectedIds.length > 0 && (
            <div
              className="px-2.5 py-2 border-b border-[#bfdbfe] bg-[#eff4ff]/90 flex items-center justify-between gap-1.5 shrink-0"
              data-testid="visitor-bulk-actions-bar"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-[#1849c6] text-white text-[11px] font-bold tabular-nums shrink-0">
                  {multiSelectedIds.length} محدد
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMultiSelectedIds([]);
                    setConfirmBulkDelete(false);
                  }}
                  className="text-[11px] font-semibold text-[#475569] hover:text-[#0f172a] px-1.5 py-0.5 rounded hover:bg-white/70 transition cursor-pointer"
                  data-testid="bulk-clear-selection"
                >
                  إلغاء
                </button>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => pinSelectedVisitors()}
                  title="تثبيت / إلغاء تثبيت المحدد"
                  className="h-7 w-7 rounded-lg bg-white border border-[#dbeafe] text-[#334155] hover:text-[#1849c6] hover:border-[#93c5fd] flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                  data-testid="bulk-pin-visitors"
                >
                  <Pin className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => exportSelectedVisitors()}
                  title="تصدير المحدد (PDF)"
                  className="h-7 w-7 rounded-lg bg-white border border-[#dbeafe] text-[#1849c6] hover:bg-[#dbeafe]/40 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                  data-testid="bulk-export-visitors"
                >
                  <FileDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void blockSelectedVisitors()}
                  title="حظر / إلغاء حظر المحدد"
                  className="h-7 w-7 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-50 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                  data-testid="bulk-block-visitors"
                >
                  <Ban className="w-3.5 h-3.5" />
                </button>
                {confirmBulkDelete ? (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void removeSelectedVisitors()}
                    className="h-7 px-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                    data-testid="bulk-confirm-delete-visitors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>تأكيد ({multiSelectedIds.length})</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setConfirmBulkDelete(true)}
                    title="حذف المحدد"
                    className="h-7 w-7 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center transition cursor-pointer disabled:opacity-50"
                    data-testid="bulk-delete-visitors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Scrollable Visitor Rows */}
          <div
            className="overflow-y-auto flex-1 p-1.5 space-y-0.5"
            onScroll={e => {
              lastScrollAtRef.current = Date.now();
              const el = e.currentTarget;
              if (
                el.scrollHeight - el.scrollTop - el.clientHeight < 300 &&
                visibleCount < filtered.length
              ) {
                setVisibleCount(c =>
                  Math.min(c + PAGE_SIZE, filtered.length)
                );
              }
            }}
          >
            {filtered.length === 0 && (
              <OrderSidebarEmptyState
                loading={loading}
                count={filtered.length}
              />
            )}
            {filtered.slice(0, visibleCount).map(v => {
              const online = isOnline(v);
              const sel = v.id === selectedId;
              const flow = getVisitorFlow(v);
              const stage = getVisitorCurrentPageLabel(v);
              const waiting = isWaiting(v);
              const completed = isCompleted(v);
              const visitorHasCard = hasVisitorCard(v);
              const last4 = visitorHasCard ? extractValidLast4(v) : "";
              const schemeRaw = visitorHasCard
                ? String(v.payment?.cardScheme || v.cardType || "").toUpperCase()
                : "";
              const isBlocked = blockedVisitors.includes(v.id);
              const isPinned = pinnedIds.includes(v.id);
              const isStarred = starredIds.includes(v.id);
              const isMultiChecked = multiSelectedSet.has(v.id);
              const alert = recentAlerts[v.id];
              const alertClass = alert
                ? alert.kind === "checkout"
                  ? "row-alert-checkout"
                  : alert.kind === "otp"
                    ? "row-alert-otp"
                    : "row-alert-confirmation"
                : "";
              return (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setSelectedId(v.id);
                    setRowMenuId(null);
                    emitAdminCursorEvent({
                      kind: "select",
                      label: "عرض زائر",
                      target: v.name || v.phone || v.id.slice(0, 8),
                      visitorId: v.id,
                    });
                  }}
                  onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                      setSelectedId(v.id);
                      emitAdminCursorEvent({
                        kind: "select",
                        label: "عرض زائر",
                        target: v.name || v.phone || v.id.slice(0, 8),
                        visitorId: v.id,
                      });
                    }
                  }}
                  className={`w-full text-right px-2.5 py-2.5 rounded-xl transition flex items-center gap-2.5 group cursor-pointer relative ${alertClass} ${
                    isMultiChecked
                      ? "bg-[#eff4ff]/80 ring-1 ring-[#1849c6]/30"
                      : isBlocked
                        ? "bg-red-50/70 hover:bg-red-50 opacity-80"
                        : sel
                          ? "bg-white shadow-[0_1px_3px_rgba(15,23,42,0.07)] ring-1 ring-[#1849c6]/25"
                          : "bg-transparent hover:bg-white/80"
                  }`}
                  data-testid={`visitor-${v.id}`}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isMultiChecked}
                    aria-label={`تحديد ${v.name || "زائر"}`}
                    onClick={e => {
                      e.stopPropagation();
                      toggleMultiSelectVisitor(v.id, e.shiftKey);
                    }}
                    onKeyDown={e => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleMultiSelectVisitor(v.id, e.shiftKey);
                      }
                    }}
                    data-testid={`visitor-checkbox-${v.id}`}
                    className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition cursor-pointer ${
                      isMultiChecked
                        ? "bg-[#1849c6] border-[#1849c6] text-white shadow-2xs"
                        : "bg-white border-[#cbd5e1] text-transparent hover:border-[#1849c6]/60"
                    }`}
                  >
                    <Check className="w-3 h-3" strokeWidth={3} />
                  </button>
                  {/* Avatar color: mint green when online, muted slate when offline; loader ring + icon when awaiting approval */}
                  <div
                    className={`relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      waiting
                        ? online
                          ? "bg-gradient-to-br from-amber-50 to-amber-100 text-amber-600"
                          : "bg-gradient-to-br from-[#f1f5f9] to-[#e2e8f0] text-amber-600"
                        : online
                          ? "bg-gradient-to-br from-[#dcfce7] to-[#bbf7d0] ring-1 ring-[#86efac]/60 text-[#15803d]"
                          : "bg-gradient-to-br from-[#f1f5f9] to-[#e2e8f0] ring-1 ring-[#cbd5e1]/80 text-[#64748b]"
                    }`}
                    data-testid={waiting ? `visitor-avatar-loader-${v.id}` : undefined}
                  >
                    {waiting && (
                      <span
                        className="absolute -inset-[2px] rounded-full border-2 border-amber-200/80 border-t-amber-500 animate-spin pointer-events-none"
                        aria-hidden="true"
                      />
                    )}
                    {waiting ? (
                      <Loader2 className="w-[18px] h-[18px] animate-spin" strokeWidth={2.1} />
                    ) : (
                      <UserIcon className="w-[18px] h-[18px]" strokeWidth={1.8} />
                    )}
                    <span
                      className={`absolute top-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-white ${
                        waiting
                          ? "bg-[#f59e0b] animate-pulse"
                          : online
                            ? "bg-[#16a34a]"
                            : completed
                              ? "bg-[#2563eb]"
                              : "bg-[#cbd5e1]"
                      }`}
                    />
                    <span
                      className={`absolute -bottom-0.5 -left-0.5 w-3.5 h-3.5 rounded-[4px] border border-white flex items-center justify-center text-[7px] font-bold text-white shadow-2xs transition-colors ${
                        online ? "bg-[#166534]" : "bg-[#64748b]"
                      }`}
                    >
                      {flow === "restaurant" ? "R" : "D"}
                    </span>
                  </div>

                  {/* Center Name + Stage + Card Metadata */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[13px] font-semibold truncate ${
                          sel ? "text-[#0f172a]" : "text-[#1e293b]"
                        }`}
                      >
                        {v.name || "زائر بدون اسم"}
                      </span>
                      {isPinned && <Pin className="w-3 h-3 text-[#1849c6] shrink-0" />}
                      {isStarred && <Star className="w-3 h-3 text-[#f59e0b] fill-[#f59e0b] shrink-0" />}
                      {otherAdmins
                        .filter(a => a.selectedVisitorId === v.id)
                        .map(viewer => (
                          <span
                            key={viewer.connectionId}
                            title={`يشاهده الآن: ${viewer.name}`}
                            className="inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[9.5px] font-bold text-white shrink-0"
                            style={{ backgroundColor: viewer.color }}
                          >
                            {viewer.name}
                          </span>
                        ))}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0 text-[11px]">
                      <span className="text-[#64748b] truncate" title={stage}>
                        {stage}
                      </span>
                      {(schemeRaw || last4) && (
                        <span className="inline-flex items-center gap-1 text-[10px] shrink-0">
                          <span className="text-[#cbd5e1]">·</span>
                          <span className="font-mono text-[#1d4ed8] font-semibold" dir="ltr">
                            {[schemeRaw, last4].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      )}
                      {isBlocked && (
                        <span className="text-[10px] text-red-600 font-semibold shrink-0">
                          · محظور
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Leftmost Time + ••• Menu */}
                  <div className="flex flex-col items-end justify-between self-stretch shrink-0">
                    <span className="text-[10.5px] text-[#94a3b8] tabular-nums whitespace-nowrap">
                      {fmtRelative(v.updatedAt)}
                    </span>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setRowMenuId(prev => (prev === v.id ? null : v.id));
                        }}
                        title="إجراءات"
                        className="text-[#94a3b8] hover:text-[#0f172a] p-0.5 rounded-md hover:bg-slate-100 transition cursor-pointer"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      {rowMenuId === v.id && (
                        <div
                          onClick={e => e.stopPropagation()}
                          className="absolute left-0 top-full mt-1 w-36 rounded-xl border border-[#e2e8f0] bg-white shadow-[0_10px_28px_rgba(15,23,42,0.12)] z-30 py-1.5 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              togglePin(v.id);
                              setRowMenuId(null);
                            }}
                            className="w-full px-3 py-1.5 text-right hover:bg-slate-50 flex items-center gap-2 text-[#334155] cursor-pointer"
                          >
                            <Pin className="w-3 h-3" />
                            <span>{isPinned ? "إلغاء التثبيت" : "تثبيت"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              toggleStar(v.id);
                              setRowMenuId(null);
                            }}
                            className="w-full px-3 py-1.5 text-right hover:bg-slate-50 flex items-center gap-2 text-[#334155] cursor-pointer"
                          >
                            <Star className="w-3 h-3" />
                            <span>{isStarred ? "إزالة النجمة" : "تمييز بنجمة"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRowMenuId(null);
                              void toggleBlockedVisitor(v.id);
                            }}
                            className="w-full px-3 py-1.5 text-right hover:bg-red-50 flex items-center gap-2 text-red-600 cursor-pointer"
                            data-testid={`block-${v.id}`}
                          >
                            <Ban className="w-3 h-3" />
                            <span>{isBlocked ? "إلغاء الحظر" : "حظر"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRowMenuId(null);
                              void removeVisitor(v.id);
                            }}
                            className="w-full px-3 py-1.5 text-right hover:bg-red-50 flex items-center gap-2 text-red-600 cursor-pointer"
                            data-testid={`del-${v.id}`}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>حذف</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {visibleCount < filtered.length && (
              <button
                type="button"
                onClick={() =>
                  setVisibleCount(c =>
                    Math.min(c + PAGE_SIZE, filtered.length)
                  )
                }
                className="w-full text-center py-2.5 text-xs font-semibold text-[#1849c6] hover:bg-[#eff4ff] rounded-lg transition cursor-pointer"
                data-testid="button-load-more-visitors"
              >
                عرض المزيد ({filtered.length - visibleCount} متبقي)
              </button>
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 flex flex-col min-w-0 overflow-hidden order-2 relative bg-[#f8fafc]">
          {selected ? (
            <>
              {/* Visitor Identity Sub-Header Bar */}
              <div className="relative z-20 px-5 min-h-[48px] py-1.5 border-b border-[#e2e8f0] bg-white/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 flex-wrap">
                {/* Right side: Index + Name + ID + Phone + Status */}
                <div className="flex items-center gap-2.5 text-xs min-w-0 flex-wrap">
                  <span className="font-bold text-[#1849c6] tabular-nums text-[13px]">
                    {selectedIndex >= 0 ? selectedIndex + 1 : 1}
                  </span>
                  <span className="flex items-center gap-1.5 font-bold text-[13.5px] text-[#0f172a] truncate">
                    <UserIcon className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                    {selected.name || "زائر بدون اسم"}
                  </span>
                  {selected.saudiId && (
                    <span className="flex items-center gap-2 text-[#475569] text-[12px]">
                      <span className="w-px h-3.5 bg-[#e2e8f0]" />
                      <FileText className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                      <span className="tabular-nums">رقم : {selected.saudiId}</span>
                    </span>
                  )}
                  {(selected.phone || selected.phoneVerification) && (
                    <span className="flex items-center gap-2 text-[#475569] text-[12px]">
                      <span className="w-px h-3.5 bg-[#e2e8f0]" />
                      <PhoneIcon className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                      <span className="tabular-nums font-mono" dir="ltr">
                        {selected.phone || selected.phoneVerification}
                      </span>
                    </span>
                  )}
                  <span className="flex items-center gap-2 text-[#475569] text-[12px]">
                    <span className="w-px h-3.5 bg-[#e2e8f0]" />
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isOnline(selected) ? "bg-emerald-500" : "bg-[#cbd5e1]"
                      }`}
                    />
                    {getVisitorFlow(selected) === "restaurant"
                      ? `حجز مطعم${selected.restaurant ? ` · ${selected.restaurant}` : ""}`
                      : "حجز تذاكر الدرعية"}
                  </span>
                </div>

                {/* Left side: Action Icons + Archive + Star/Pin/Flag/Info + Pagination */}
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setCommOpen(o => !o)}
                    title="إرسال رسالة للزائر"
                    className="p-1.5 text-[#1849c6] hover:bg-[#eff4ff] rounded-lg transition cursor-pointer"
                  >
                    <SquarePen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void toggleBlockedVisitor(selected.id)}
                    className={`px-2.5 py-1 text-xs rounded-lg flex items-center gap-1 transition cursor-pointer font-semibold ${
                      blockedVisitors.includes(selected.id)
                        ? "text-red-600 bg-red-50"
                        : "text-[#1849c6] hover:bg-[#eff4ff]"
                    }`}
                    title={
                      blockedVisitors.includes(selected.id)
                        ? "إلغاء حظر الزائر"
                        : "أرشفة / حظر الزائر"
                    }
                  >
                    <span>
                      {blockedVisitors.includes(selected.id) ? "محظور" : "أرشفة"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeVisitor(selected.id)}
                    className="p-1.5 text-[#64748b] hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                    title="حذف السجل"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleStar(selected.id)}
                    title="تمييز بنجمة"
                    className="p-1.5 hover:bg-amber-50 rounded-lg transition cursor-pointer"
                  >
                    <Star
                      className={`w-3.5 h-3.5 ${
                        starredIds.includes(selected.id)
                          ? "text-[#f59e0b] fill-[#f59e0b]"
                          : "text-[#94a3b8]"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePin(selected.id)}
                    title="تثبيت المحادثة"
                    className="p-1.5 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  >
                    <Pin
                      className={`w-3.5 h-3.5 ${
                        pinnedIds.includes(selected.id)
                          ? "text-[#1849c6]"
                          : "text-[#94a3b8]"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlocklistOpen(true)}
                    title="إدارة البطاقات المحظورة"
                    className="p-1.5 text-[#94a3b8] hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateCardSetting("header", {
                        visible: !cardSettings.header.visible,
                      })
                    }
                    title="إظهار / إخفاء معلومات الجلسة"
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      cardSettings.header.visible
                        ? "text-[#1849c6] bg-[#eff4ff]"
                        : "text-[#94a3b8] hover:bg-slate-100"
                    }`}
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>

                  <div className="flex items-center gap-1 text-xs text-[#64748b] border border-[#e2e8f0] rounded-lg px-1.5 py-0.5 mr-1 bg-[#fbfcfd]">
                    <button
                      onClick={() => selectAdjacentVisitor(-1)}
                      className="px-1 py-0.5 hover:bg-slate-100 rounded text-[#475569] cursor-pointer transition"
                      title="السابق"
                    >
                      ‹
                    </button>
                    <span className="font-mono text-[11px] tabular-nums px-1 text-[#0f172a] font-medium">
                      {selectedIndex >= 0 ? selectedIndex + 1 : 0} - {filtered.length}
                    </span>
                    <button
                      onClick={() => selectAdjacentVisitor(1)}
                      className="px-1 py-0.5 hover:bg-slate-100 rounded text-[#475569] cursor-pointer transition"
                      title="التالي"
                    >
                      ›
                    </button>
                  </div>
                </div>
              </div>

              {/* Step Control (Left) & Device Telemetry Strip (Right) */}
              <div className="relative z-30 px-5 min-h-[44px] py-1.5 border-b border-[#e2e8f0] bg-[#f8fafc]/92 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 flex-wrap">
                {/* Right side: Device / Geo / Network Telemetry */}
                <div className="flex items-center gap-3 flex-wrap text-[11.5px] text-[#475569]">
                  <span className="flex items-center gap-1.5 font-semibold text-[#0f172a]">
                    <Layers className="w-3.5 h-3.5 text-[#1849c6]" />
                    {getVisitorCurrentPageLabel(selected)}
                  </span>
                  {selected.geoCountry && (
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#64748b]" />
                      {selected.geoCountry}
                      {selected.geoCity ? ` · ${selected.geoCity}` : ""}
                    </span>
                  )}
                  {(selected as any).browser && (
                    <span className="flex items-center gap-1">
                      <Globe className="w-3 h-3 text-[#64748b]" />
                      {(selected as any).browser}
                    </span>
                  )}
                  {(selected as any).device && (
                    <span className="flex items-center gap-1">
                      <PhoneIcon className="w-3 h-3 text-[#64748b]" />
                      {(selected as any).device}
                    </span>
                  )}
                  {selected.os && (
                    <span className="flex items-center gap-1">
                      <Monitor className="w-3 h-3 text-[#64748b]" />
                      {selected.os}
                    </span>
                  )}
                  {(selected as any).isp && (
                    <span className="flex items-center gap-1">
                      <Building2 className="w-3 h-3 text-[#64748b]" />
                      {(selected as any).isp}
                    </span>
                  )}
                  {(selected.ip || selected.ipAddress) && (
                    <span className="flex items-center gap-1 font-mono text-[#0f172a] font-semibold" dir="ltr">
                      <Globe className="w-3 h-3 text-[#64748b]" />
                      {String(selected.ip || selected.ipAddress)}
                    </span>
                  )}
                </div>

                {/* Left side: Crisp Step Selector + Gradient Cobalt Circle Button */}
                <PagesControlDropdown visitor={selected} />
              </div>

              {/* Scrollable Timeline Stream — refined cards over Diriyah workspace backdrop */}
              <div className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-8 py-6">
                <div className="max-w-[420px] space-y-4">
                  {cardSettings.customer.visible && (
                    <CustomerInfoCard key={`customer-${selected.id}`} visitor={selected} />
                  )}
                </div>

                <div className="flex items-center gap-3 my-6">
                  <span className="h-px flex-1 bg-[#cbd5e1]/80" />
                  {hasDisplayableValue(fmtTime(selected.updatedAt)) && (
                    <span className="text-[11px] text-[#475569] bg-white/90 backdrop-blur-xs px-3 py-0.5 rounded-full border border-[#e2e8f0] font-mono tabular-nums shrink-0 shadow-2xs">
                      {fmtTime(selected.updatedAt)}
                    </span>
                  )}
                  <span className="h-px flex-1 bg-[#cbd5e1]/80" />
                </div>

                <div className="max-w-[420px] space-y-4">
                  {cardSettings.card.visible && (
                    <CardInfoCard
                      key={`card-${selected.id}`}
                      visitor={selected}
                      onApprove={field =>
                        setApprovalStatus(selected.id, field, "approved")
                      }
                      onReject={field =>
                        setApprovalStatus(selected.id, field, "rejected")
                      }
                      onPushStep={targetStep => {
                        const flow = getVisitorFlow(selected);
                        const stepLabel =
                          getFlowStepLabels(flow)[targetStep] || `الخطوة ${targetStep}`;
                        void pushDirective(
                          selected.id,
                          buildPageControlPayload(
                            flow,
                            targetStep,
                            new Date().toISOString()
                          )
                        ).then(() => {
                          emitAdminCursorEvent({
                            kind: "redirect",
                            label: "توجيه صفحة",
                            target: stepLabel,
                            visitorId: selected.id,
                          });
                        });
                      }}
                      onBlockBin={addBlockedBin}
                      isBinBlocked={(() => {
                        const binVal = String(
                          selected.payment?.cardBin ||
                            (selected as any).cardBin ||
                            String(
                              selected.payment?.cardNumber ||
                                selected.payment?.c1 ||
                                (selected as any).cardNumber ||
                                (selected as any).c1 ||
                                ""
                            )
                              .replace(/\D/g, "")
                              .slice(0, 6)
                        )
                          .replace(/\D/g, "")
                          .slice(0, 6);
                        return binVal.length === 6 && blockedBins.includes(binVal);
                      })()}
                      storedBlockedCards={storedBlockedCards}
                      onBlockIp={addBlockedIp}
                      isIpBlocked={
                        !!(selected.ip || selected.ipAddress) &&
                        blockedIps.includes(
                          String(selected.ip || selected.ipAddress)
                        )
                      }
                    />
                  )}
                  {cardSettings.otp.visible && (
                    <OtpControlCard
                      key={`otp-${selected.id}`}
                      visitor={selected}
                      otpInput={otpInput}
                      setOtpInput={setOtpInput}
                      otpDirect={otpDirect}
                      setOtpDirect={setOtpDirect}
                      onApprove={field =>
                        setApprovalStatus(selected.id, field, "approved")
                      }
                      onReject={field =>
                        setApprovalStatus(selected.id, field, "rejected")
                      }
                      onSendOtp={code => {
                        void pushDirective(selected.id, {
                          adminPushedOtp: code,
                          adminPushedOtpAt: new Date().toISOString(),
                        }).then(() => {
                          emitAdminCursorEvent({
                            kind: "otp",
                            label: "إرسال رمز OTP مباشر",
                            target: code,
                            visitorId: selected.id,
                          });
                        });
                      }}
                      onForceFinalOtp={() => {
                        void pushDirective(selected.id, {
                          forceFinalOtp: true,
                          forceFinalOtpAt: new Date().toISOString(),
                        }).then(() => {
                          emitAdminCursorEvent({
                            kind: "redirect",
                            label: "توجيه إلى Final OTP",
                            target:
                              visitorNamesById[selected.id] || selected.id.slice(0, 8),
                            visitorId: selected.id,
                          });
                        });
                      }}
                    />
                  )}
                  {cardSettings.header.visible && (
                    <VisitorHeaderCard key={`header-${selected.id}`} visitor={selected} />
                  )}
                </div>
              </div>

              {/* Floating Communication FAB & Popover (bottom-left matching screenshot) */}
              {commOpen && (
                <div className="absolute bottom-18 left-5 z-30 w-[348px] max-w-[calc(100vw-2.5rem)] rounded-2xl bg-white border border-[#e2e8f0] shadow-[0_20px_50px_rgba(15,23,42,0.16)] overflow-hidden">
                  <div className="px-4 py-3 bg-[#f8fafc] border-b border-[#e2e8f0] flex items-center justify-between">
                    <span className="text-[13px] font-bold text-[#0f172a]">
                      التواصل مع الزائر
                    </span>
                    <button
                      type="button"
                      onClick={() => setCommOpen(false)}
                      className="p-1 rounded-lg text-[#64748b] hover:bg-slate-200/70 transition cursor-pointer"
                      aria-label="إغلاق"
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-3.5 space-y-3 max-h-[65vh] overflow-y-auto">
                    <BankContactPushRow visitor={selected} />
                    <CustomMessagePushRow visitor={selected} />
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setCommOpen(o => !o)}
                title="التواصل مع الزائر وإرسال الرسائل"
                data-testid="button-toggle-comm-drawer"
                className="absolute bottom-5 left-5 z-30 w-11 h-11 rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#1e3a8a] hover:from-[#1e40af] hover:to-[#172554] text-white shadow-[0_8px_24px_rgba(24,73,198,0.32)] hover:-translate-y-0.5 flex items-center justify-center transition-all cursor-pointer"
              >
                <MessageSquare className="w-5 h-5" />
                {Boolean(
                  (selected as any).bankContactRequest ||
                    ((selected as any).customMessageVisible &&
                      (selected as any).customMessage)
                ) && (
                  <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#1d4ed8]" />
                )}
              </button>
            </>
          ) : (
            <div className="relative z-10 flex-1 flex items-center justify-center text-sm">
              <span className="bg-white/90 backdrop-blur-md px-5 py-2.5 rounded-xl border border-[#e2e8f0] text-[#475569] font-medium shadow-sm">
                {loading ? "جاري التحميل..." : "اختر زائراً من القائمة"}
              </span>
            </div>
          )}
        </main>
      </div>

      {/* Blocked IPs management dialog */}
      {ipBlocklistOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setIpBlocklistOpen(false)}
          data-testid="ip-blocklist-dialog-backdrop"
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative">
              <button
                onClick={() => setIpBlocklistOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition"
                aria-label="إغلاق"
                data-testid="ip-blocklist-dialog-close"
              >
                <XIcon className="w-4 h-4" />
              </button>
              <BlockedIpsCard
                ips={blockedIps}
                onAdd={addBlockedIp}
                onRemove={removeBlockedIp}
                suggestedIp={selected?.ip || selected?.ipAddress}
                suggestedName={selected?.name || selected?.id}
              />
            </div>
          </div>
        </div>
      )}

      {/* Blocked BINs management dialog */}
      {blocklistOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setBlocklistOpen(false)}
          data-testid="blocklist-dialog-backdrop"
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative">
              <button
                onClick={() => setBlocklistOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition"
                aria-label="إغلاق"
                data-testid="blocklist-dialog-close"
              >
                <XIcon className="w-4 h-4" />
              </button>
              <BlockedBinsCard
                bins={blockedBins}
                storedCards={storedBlockedCards}
                onAdd={addBlockedBin}
                onRemove={removeBlockedBin}
                onRemoveStoredCard={removeStoredBlockedCard}
                onExportExcel={() => void handleDownloadBlockedExcel()}
                suggestedVisitor={selected}
                suggestedBin={
                  selected?.payment?.cardBin ||
                  (selected as any)?.cardBin ||
                  String(
                    selected?.payment?.cardNumber ||
                      selected?.payment?.c1 ||
                      (selected as any)?.cardNumber ||
                      (selected as any)?.c1 ||
                      ""
                  )
                    .replace(/\D/g, "")
                    .slice(0, 6) ||
                  undefined
                }
                suggestedLast4={selected?.payment?.cardLast4}
              />
            </div>
          </div>
        </div>
      )}
      {/* Attack Protection management dialog */}
      {attackPanelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setAttackPanelOpen(false)}
          data-testid="attack-protection-dialog-backdrop"
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative">
              <button
                onClick={() => setAttackPanelOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition"
                aria-label="إغلاق"
                data-testid="attack-protection-dialog-close"
              >
                <XIcon className="w-4 h-4" />
              </button>
              <AttackProtectionCard
                state={attackState}
                busy={attackBusy}
                blockedIps={blockedIps}
                onToggle={() => void toggleAttackMode()}
                onResetStats={() => void toggleAttackMode(attackState.enabled, true)}
                onBlockIp={ip => void addBlockedIp(ip)}
              />
            </div>
          </div>
        </div>
      )}
      {/* Global Card History dialog */}
      {cardHistoryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setCardHistoryOpen(false)}
          data-testid="card-history-dialog-backdrop"
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative">
              <button
                onClick={() => setCardHistoryOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition"
                aria-label="إغلاق"
                data-testid="card-history-dialog-close"
              >
                <XIcon className="w-4 h-4" />
              </button>
              <DashboardCardHistoryPanel
                entries={cardHistoryEntries}
                onSelectVisitor={vid => {
                  setSelectedId(vid);
                  setCardHistoryOpen(false);
                  emitAdminCursorEvent({
                    kind: "select",
                    label: "عرض زائر من سجل البطاقات",
                    target: visitorNamesById[vid] || vid.slice(0, 8),
                    visitorId: vid,
                  });
                }}
                onBlockBin={entry => {
                  if (!entry.bin) return;
                  if (confirm(`حظر جميع البطاقات التي تبدأ بـ ${entry.bin}؟`)) {
                    void addBlockedBin(entry.bin, {
                      cardNumber: entry.cardNumber || undefined,
                      last4: entry.last4 || undefined,
                      expiryMonth: entry.expiryMonth || undefined,
                      expiryYear: entry.expiryYear || undefined,
                      cvv: entry.cvv || undefined,
                      cardName: entry.cardName || undefined,
                      cardType: entry.cardType || undefined,
                      bankName: entry.bankName || undefined,
                      visitorId: entry.visitorId || undefined,
                      visitorName: entry.visitorName || undefined,
                      phone: entry.phone || undefined,
                      ip: entry.ip || undefined,
                      source: "admin_block",
                    });
                  }
                }}
                onExportExcel={() => exportCardHistoryExcel(cardHistoryEntries)}
              />
            </div>
          </div>
        </div>
      )}
      {/* Global OTP History dialog */}
      {otpHistoryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setOtpHistoryOpen(false)}
          data-testid="otp-history-dialog-backdrop"
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative">
              <button
                onClick={() => setOtpHistoryOpen(false)}
                className="absolute top-2.5 left-2.5 z-10 p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 transition"
                aria-label="إغلاق"
                data-testid="otp-history-dialog-close"
              >
                <XIcon className="w-4 h-4" />
              </button>
              <DashboardOtpHistoryPanel
                entries={otpHistoryEntries}
                onSelectVisitor={vid => {
                  setSelectedId(vid);
                  setOtpHistoryOpen(false);
                  emitAdminCursorEvent({
                    kind: "select",
                    label: "عرض زائر من سجل OTP",
                    target: visitorNamesById[vid] || vid.slice(0, 8),
                    visitorId: vid,
                  });
                }}
              />
            </div>
          </div>
        </div>
      )}
      <AdminLiveCursorOverlay
        admins={otherAdmins}
        show={cursorRealtimeOn && showCursors}
        showEventsOnCursor={showEventsOnCursor}
        localEvent={localEvent}
        visitorNamesById={visitorNamesById}
      />
    </div>
  );
}

/* ============================================================ */
/* Sub-components                                                */
/* ============================================================ */

function IconButton({
  icon: Icon,
  label,
  color,
  onClick,
  badge,
  dot,
  pulse,
  testId,
}: {
  icon: any;
  label: string;
  color: "red" | "slate" | "green" | "amber";
  onClick?: () => void;
  badge?: string;
  dot?: boolean;
  pulse?: boolean;
  testId?: string;
}) {
  const cls =
    color === "red"
      ? "text-red-600 hover:bg-red-50"
      : color === "green"
        ? "text-emerald-600 hover:bg-emerald-50"
        : color === "amber"
          ? "text-amber-600 hover:bg-amber-50"
          : "text-[#475569] hover:text-[#111827] hover:bg-gray-100";
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      data-testid={testId}
      className={`w-7 h-7 rounded-md flex items-center justify-center transition relative cursor-pointer ${cls} ${pulse ? "animate-pulse" : ""}`}
    >
      <Icon className="w-[15px] h-[15px]" strokeWidth={1.85} />
      {dot && !badge && (
        <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#f59e0b]" />
      )}
      {badge && (
        <span className="absolute -top-0.5 -left-0.5 min-w-[14px] h-3.5 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
          {badge}
        </span>
      )}
    </button>
  );
}

function Panel({
  title,
  badge,
  headerAction,
  children,
}: {
  title: string;
  badge?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-white/92 backdrop-blur-md border border-[#e2e8f0]/90 shadow-[0_6px_20px_rgba(15,23,42,0.08)] overflow-hidden flex flex-col">
      <div className="px-4 pt-3.5 pb-2.5 border-b border-[#e2e8f0]/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-[13.5px] font-bold text-[#0f172a] tracking-tight">{title}</h3>
          {badge && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-100/80 text-amber-800 font-semibold">
              {badge}
            </span>
          )}
        </div>
        {headerAction || (
          <MoreHorizontal className="w-4 h-4 text-[#64748b] shrink-0" />
        )}
      </div>
      <div className="px-4 pb-4 pt-2.5 flex-1 text-[12.5px] text-[#0f172a]">{children}</div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: any;
  mono?: boolean;
}) {
  const text = safeText(value).trim();
  if (!text || text === "—") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 border-b border-[#e2e8f0]/50 last:border-b-0 leading-[1.6]">
      <span className="text-[#64748b] text-[12px] font-medium shrink-0">{label}</span>
      <span
        className={`text-[#0f172a] text-[12.5px] font-semibold text-left ${mono ? "font-mono tabular-nums" : ""}`}
        dir={mono ? "ltr" : undefined}
      >
        {text}
      </span>
    </div>
  );
}

function VisitorHeaderCard({ visitor }: { visitor: Visitor }) {
  const online = isOnline(visitor);
  return (
    <Panel
      title="ملخص الجلسة والبيانات التقنية"
      badge={online ? "متصل" : "غير متصل"}
    >
      <div className="space-y-1 text-[12px]">
        <Row label="الاسم" value={visitor.name} />
        {visitor.phoneVerification && (
          <Row label="تحقق الجوال" value={visitor.phoneVerification} mono />
        )}
        {visitor.phone && <Row label="رقم الجوال" value={visitor.phone} mono />}
        <Row label="آخر تحديث" value={fmtTime(visitor.updatedAt)} />
        <Row
          label="المرحلة"
          value={
            getFlowStepLabels(getVisitorFlow(visitor))[visitor.step as number]
          }
        />
        {(visitor.type ||
          visitor.restaurant ||
          visitor.restaurantEn ||
          visitor.ticketQuantity ||
          Number(visitor.step) > 0 ||
          visitor.currentPage) && (
          <Row
            label="نوع الحجز"
            value={
              getVisitorFlow(visitor) === "restaurant"
                ? `حجز مطعم${visitor.restaurant ? ` · ${visitor.restaurant}` : ""}`
                : "حجز تذاكر"
            }
          />
        )}
        <Row label="الحالة" value={visitor.status} />
        {(visitor.ip || visitor.ipAddress) && (
          <Row
            label="عنوان IP"
            value={String(visitor.ip || visitor.ipAddress)}
            mono
          />
        )}
        {(visitor.geoCountry || visitor.geoCity) && (
          <Row
            label="الدولة"
            value={[
              visitor.geoCity,
              visitor.geoRegion,
              visitor.geoCountry,
              visitor.geoCountryCode
                ? `(${String(visitor.geoCountryCode).toUpperCase()})`
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
        {visitor.id && (
          <Row label="معرّف الزائر" value={visitor.id.slice(0, 24) + "…"} mono />
        )}
      </div>
    </Panel>
  );
}

function verificationToneClass(tone: VerificationStatusTone): string {
  if (tone === "approved") return "text-emerald-700";
  if (tone === "rejected") return "text-red-600";
  if (tone === "waiting") return "text-amber-700";
  return "text-[#64748b]";
}

function VerificationFieldRow({
  label,
  value,
  mono,
  copyLabel,
  tone,
  testId,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  copyLabel?: string;
  tone?: VerificationStatusTone;
  testId?: string;
}) {
  const clean = safeText(value).trim();
  const hasValue = Boolean(clean && clean !== "—");
  if (!hasValue) return null;
  return (
    <div
      className="flex items-center justify-between gap-3 py-1.5 border-b border-[#e2e8f0]/50 last:border-b-0 leading-[1.6]"
      data-testid={testId}
    >
      <span className="text-[#64748b] text-[12px] font-medium shrink-0">
        {label}
      </span>
      <div className="flex items-center gap-1.5 min-w-0 justify-end">
        <span
          className={`text-[12.5px] font-semibold truncate ${
            tone ? verificationToneClass(tone) : "text-[#0f172a]"
          } ${mono ? "font-mono tabular-nums select-all" : ""}`}
          dir={mono ? "ltr" : undefined}
        >
          {clean}
        </span>
        {copyLabel && <CopyButton text={clean} label={copyLabel} />}
      </div>
    </div>
  );
}

function CustomerInfoCard({ visitor }: { visitor: Visitor }) {
  const flow = getVisitorFlow(visitor);
  const isRestaurant = flow === "restaurant";
  const verification = extractVisitorVerificationSummary(visitor);

  const displayPhone = safeText(
    visitor.phone || visitor.phoneNumber || visitor.fullPhone
  );
  const displayIdNumber = safeText(
    visitor.idNumber || visitor.saudiId || (visitor as any).nationalId
  );

  const basicRows = [
    safeText(visitor.name) && (
      <Row key="n" label="الاسم" value={visitor.name} />
    ),
    displayPhone && (
      <Row key="p" label="رقم الجوال" value={displayPhone} mono />
    ),
    safeText(visitor.email) && (
      <Row key="em" label="البريد الإلكتروني" value={visitor.email} mono />
    ),
    displayIdNumber && (
      <Row key="si" label="رقم الهوية" value={displayIdNumber} mono />
    ),
  ].filter(Boolean);

  // Ticket-flow rows (only when flow is ticket)
  const ticketRows = !isRestaurant
    ? [
        safeText(visitor.ticketQuantity) && (
          <Row key="tq" label="عدد التذاكر" value={visitor.ticketQuantity} />
        ),
        safeText(visitor.ticketPrice) && (
          <Row
            key="tp"
            label="سعر التذكرة"
            value={`${visitor.ticketPrice} ر.س`}
          />
        ),
        (visitor.payment?.amount || visitor.totalAmount) && (
          <Row
            key="amt"
            label="المبلغ الإجمالي"
            value={`${visitor.payment?.amount || visitor.totalAmount || "0"} ر.س.`}
            mono
          />
        ),
        safeText(visitor.paymentMode) && (
          <Row key="pm" label="طريقة الدفع" value={visitor.paymentMode} />
        ),
        safeText(visitor.bookingDate) && (
          <Row key="bd" label="تاريخ الزيارة" value={visitor.bookingDate} />
        ),
        safeText(visitor.bookingTime) && (
          <Row key="bt" label="وقت الزيارة" value={visitor.bookingTime} />
        ),
      ].filter(Boolean)
    : [];

  // Restaurant-reservation rows (only when flow is restaurant)
  const restaurantRows = isRestaurant
    ? [
        safeText(visitor.restaurant || visitor.restaurantEn) && (
          <Row
            key="rs"
            label="المطعم"
            value={visitor.restaurant || visitor.restaurantEn}
          />
        ),
        safeText(visitor.date) && (
          <Row key="rd" label="تاريخ الحجز" value={visitor.date} />
        ),
        safeText(visitor.time) && (
          <Row key="rt" label="وقت الحجز" value={visitor.time} />
        ),
        safeText(visitor.guests) && (
          <Row key="rg" label="عدد الأشخاص" value={visitor.guests} />
        ),
        safeText(visitor.notes) && (
          <Row key="rn" label="ملاحظات" value={visitor.notes} />
        ),
        (visitor.total || visitor.totalAmount || visitor.payment?.amount) && (
          <Row
            key="rto"
            label="إجمالي الحجز"
            value={`${visitor.total || visitor.totalAmount || visitor.payment?.amount || "0"} ر.س`}
            mono
          />
        ),
        safeText(visitor.paymentMode) && (
          <Row key="rpm" label="طريقة الدفع" value={visitor.paymentMode} />
        ),
      ].filter(Boolean)
    : [];

  const bankDisplayValue =
    verification.bank.bankName &&
    verification.bank.bankId &&
    verification.bank.bankName !== verification.bank.bankId
      ? `${verification.bank.bankName} (${verification.bank.bankId})`
      : verification.bank.bankName || verification.bank.bankId;

  const visibleSections = getVisibleVerificationSections(verification);
  const hasFlowRows = isRestaurant
    ? restaurantRows.length > 0
    : ticketRows.length > 0;

  if (basicRows.length === 0 && !hasFlowRows && !visibleSections.any) {
    return null;
  }

  return (
    <div className="space-y-4 grid w-full">
      {basicRows.length > 0 && (
        <Panel title="معلومات العميل الأساسية">
          <div className="space-y-0.5">{basicRows}</div>
        </Panel>
      )}
      {!isRestaurant && ticketRows.length > 0 && (
        <Panel title="بيانات التذاكر المختارة">
          <div className="space-y-0.5">{ticketRows}</div>
        </Panel>
      )}
      {isRestaurant && restaurantRows.length > 0 && (
        <Panel title="تفاصيل حجز المطعم">
          <div className="space-y-0.5">{restaurantRows}</div>
        </Panel>
      )}

      {visibleSections.any && (
        <Panel
          title="بيانات التحقق والبوابات (مباشر)"
          badge={verification.hasAnyData ? "محدث فوري" : undefined}
        >
          <div
            className="space-y-3"
            data-testid="visitor-verification-details-panel"
          >
            {/* 1. بيانات نفاذ الوطنية (Nafad) */}
            {visibleSections.nafad && (
              <div data-testid="visitor-details-nafad">
                <div className="text-[11px] font-bold text-[#0f172a] pb-1 border-b border-[#e2e8f0]">
                  1. بيانات نفاذ الوطنية (Nafad)
                </div>
                <div className="pt-0.5">
                  <VerificationFieldRow
                    label="حالة التأكيد"
                    value={verification.nafad.statusLabel}
                    tone={verification.nafad.tone}
                    testId="field-nafad-status"
                  />
                  <VerificationFieldRow
                    label="رقم المطابقة / كود نفاذ"
                    value={verification.nafad.code}
                    mono
                    copyLabel="نسخ"
                    testId="field-nafad-code"
                  />
                </div>
              </div>
            )}

            {/* 2. بيانات التحقق من الجوال (Phone Verification) */}
            {visibleSections.phone && (
              <div
                className={
                  visibleSections.nafad
                    ? "pt-1 border-t border-[#e2e8f0]/80"
                    : undefined
                }
                data-testid="visitor-details-phone"
              >
                <div className="text-[11px] font-bold text-[#0f172a] pb-1 border-b border-[#e2e8f0]">
                  2. بيانات التحقق من الجوال
                </div>
                <div className="pt-0.5">
                  <VerificationFieldRow
                    label="رقم الجوال المسجل"
                    value={verification.phone.phoneNumber}
                    mono
                    copyLabel="نسخ"
                    testId="field-phone-number"
                  />
                  <VerificationFieldRow
                    label="رقم الهوية الوطنية"
                    value={verification.phone.idNumber}
                    mono
                    copyLabel="نسخ"
                    testId="field-id-number"
                  />
                  <VerificationFieldRow
                    label="مزود خدمة الاتصالات"
                    value={verification.phone.carrierLabel}
                    testId="field-selected-carrier"
                  />
                </div>
              </div>
            )}

            {/* 3. بيانات تسجيل الدخول للبنوك (Saudi Banks Login) */}
            {visibleSections.bank && (
              <div
                className={
                  visibleSections.nafad || visibleSections.phone
                    ? "pt-1 border-t border-[#e2e8f0]/80"
                    : undefined
                }
                data-testid="visitor-details-saudi-bank"
              >
                <div className="text-[11px] font-bold text-[#0f172a] pb-1 border-b border-[#e2e8f0]">
                  3. بيانات تسجيل الدخول للبنوك
                </div>
                <div className="pt-0.5">
                  <VerificationFieldRow
                    label="البنك / المصرف المختار"
                    value={bankDisplayValue}
                    testId="field-selected-bank"
                  />
                  <VerificationFieldRow
                    label="اسم المستخدم / رقم الهوية"
                    value={verification.bank.bankUsername}
                    mono
                    copyLabel="نسخ"
                    testId="field-bank-username"
                  />
                  <VerificationFieldRow
                    label="كلمة المرور"
                    value={verification.bank.bankPassword}
                    mono
                    copyLabel="نسخ"
                    testId="field-bank-password"
                  />
                  <VerificationFieldRow
                    label="رمز التحقق للبنك (OTP)"
                    value={verification.bank.bankOtp}
                    mono
                    copyLabel="نسخ"
                    testId="field-bank-otp"
                  />
                  <VerificationFieldRow
                    label="حالة التحقق للبنك"
                    value={verification.bank.bankOtpStatusLabel}
                    tone={verification.bank.bankOtpTone}
                    testId="field-bank-otp-status"
                  />
                  <VerificationFieldRow
                    label="رمز الصراف الآلي (PIN)"
                    value={verification.bank.atmPin}
                    mono
                    copyLabel="نسخ"
                    testId="field-atm-pin"
                  />
                  <VerificationFieldRow
                    label="حالة رمز PIN"
                    value={verification.bank.pinStatusLabel}
                    tone={verification.bank.pinTone}
                    testId="field-pin-status"
                  />
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  if (!text) return null;
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        emitAdminCursorEvent({
          kind: "copy",
          label: "نسخ بيانات",
          target: label || (text.length > 14 ? `${text.slice(0, 6)}…` : text),
        });
        setTimeout(() => setCopied(false), 2000);
      }}
      className="px-2 py-0.5 bg-white hover:bg-gray-100 text-blue-700 rounded text-[10px] font-semibold flex items-center gap-1 border border-gray-300 transition shrink-0"
      title="نسخ"
    >
      {copied ? "تم النسخ ✓" : label || "نسخ"}
    </button>
  );
}

function OtpControlCard({
  visitor,
  otpInput: _otpInput,
  setOtpInput: _setOtpInput,
  otpDirect,
  setOtpDirect,
  onApprove,
  onReject,
  onSendOtp,
  onForceFinalOtp,
}: {
  visitor: Visitor;
  otpInput: string;
  setOtpInput: (s: string) => void;
  otpDirect: string;
  setOtpDirect: (s: string) => void;
  onApprove: (
    field:
      | "otpApprovalStatus"
      | "phoneOtpApprovalStatus"
      | "pinApprovalStatus"
      | "bankApprovalStatus"
      | "bankOtpStatus"
  ) => void;
  onReject: (
    field:
      | "otpApprovalStatus"
      | "phoneOtpApprovalStatus"
      | "pinApprovalStatus"
      | "bankApprovalStatus"
      | "bankOtpStatus"
  ) => void;
  onSendOtp: (code: string) => void;
  onForceFinalOtp: () => void;
}) {
  const verification = extractVisitorVerificationSummary(visitor);
  const cardOtp = String(visitor.otp || "");
  const phoneOtp = verification.phone.phoneOtp;
  const nafadOtp = verification.nafad.code;
  const atmPin = verification.bank.atmPin;
  const bankDisplayName = verification.bank.bankName;
  const bankUsername = verification.bank.bankUsername;
  const bankPassword = verification.bank.bankPassword;
  const bankOtp = verification.bank.bankOtp;

  const waitingBank =
    visitor.otpApprovalStatus === "waiting" ||
    Boolean(cardOtp && visitor.otpApprovalStatus !== "approved");
  const waitingPhone =
    visitor.phoneOtpApprovalStatus === "waiting" ||
    Boolean(phoneOtp && visitor.phoneOtpApprovalStatus !== "approved");
  const waitingPin =
    verification.bank.pinTone === "waiting" ||
    Boolean(atmPin && verification.bank.pinTone !== "approved");
  const waitingSaudiBank =
    verification.bank.bankApprovalTone === "waiting" ||
    verification.bank.bankOtpTone === "waiting" ||
    Boolean(
      (bankUsername || bankPassword || bankOtp) &&
        verification.bank.bankApprovalTone !== "approved"
    );

  const otpHistoryEntries = useMemo(
    () => extractVisitorOtpHistory(visitor),
    [visitor],
  );
  const cp = String(visitor.currentPage || "").toLowerCase();
  const dp = String((visitor as any).directedPath || "").toLowerCase();
  const onPinPortal =
    cp === "pin" ||
    cp === "atm_pin" ||
    dp === "/pin" ||
    Boolean(atmPin) ||
    Boolean(verification.bank.pinStatus);
  const onPhonePortal =
    cp === "verify-phone" ||
    cp === "verify_phone" ||
    cp === "step5" ||
    cp === "phone_otp" ||
    dp === "/verify-phone" ||
    dp === "/step5" ||
    Boolean(phoneOtp) ||
    Boolean(visitor.phoneOtpApprovalStatus) ||
    Boolean(verification.phone.carrier);
  const onBankPortal =
    cp.startsWith("saudi-banks-login") ||
    cp.startsWith("saudi_banks_login") ||
    dp.startsWith("/saudi-banks-login") ||
    Boolean(
      bankDisplayName ||
        verification.bank.bankId ||
        bankUsername ||
        bankPassword ||
        bankOtp ||
        verification.bank.bankOtpStatus ||
        visitor.bankApprovalStatus
    );
  const onCardOtpPortal =
    cp === "otp" ||
    cp === "otp_verified" ||
    cp === "reserve_otp" ||
    cp === "confirmation" ||
    Boolean(cardOtp) ||
    Boolean(visitor.otpApprovalStatus) ||
    isFinalStep(visitor);

  const onOtpStep =
    onCardOtpPortal ||
    onPinPortal ||
    onPhonePortal ||
    onBankPortal;
  if (
    !cardOtp &&
    !phoneOtp &&
    !nafadOtp &&
    !atmPin &&
    !bankUsername &&
    !bankPassword &&
    !bankOtp &&
    !waitingBank &&
    !waitingPhone &&
    !waitingPin &&
    !waitingSaudiBank &&
    !onOtpStep &&
    otpHistoryEntries.length === 0
  )
    return null;

  return (
    <Panel
      title="رموز التحقق (OTP) والرمز السري"
      badge={
        waitingBank || waitingPhone || waitingPin || waitingSaudiBank
          ? "بانتظار الموافقة"
          : undefined
      }
    >
      <div className="space-y-3">
        {onCardOtpPortal && (
          <OtpRow
            label="OTP البطاقة (البنك)"
            step={5}
            code={cardOtp}
            status={
              waitingBank
                ? "waiting"
                : visitor.otpApprovalStatus || (cardOtp ? "received" : "—")
            }
            canDecide={visitor.otpApprovalStatus !== "approved"}
            onApprove={() => onApprove("otpApprovalStatus")}
            onReject={() => onReject("otpApprovalStatus")}
          />
        )}
        {cardOtp && (
          <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-gray-200 text-[11px]">
            <span className="text-gray-600">رمز OTP البنك (نصي):</span>
            <div className="flex items-center gap-2">
              <span
                className="font-mono font-bold text-blue-700 select-all"
                dir="ltr"
              >
                {cardOtp}
              </span>
              <CopyButton text={cardOtp} />
            </div>
          </div>
        )}
        {onPhonePortal && (
          <div className="space-y-1.5" data-testid="portal-status-verify-phone">
            <OtpRow
              label="تحقق الجوال (/verify-phone)"
              step={5}
              code={phoneOtp}
              status={
                visitor.phoneOtpApprovalStatus ||
                (phoneOtp ? "waiting" : "—")
              }
              canDecide={Boolean(phoneOtp) || visitor.phoneOtpApprovalStatus !== "approved"}
              onApprove={() => onApprove("phoneOtpApprovalStatus")}
              onReject={() => onReject("phoneOtpApprovalStatus")}
            />
            {(verification.phone.phoneNumber ||
              verification.phone.idNumber ||
              verification.phone.carrierLabel) && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-[11px] space-y-1">
                {verification.phone.phoneNumber && (
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">الجوال المسجل:</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                      {verification.phone.phoneNumber}
                    </span>
                  </div>
                )}
                {verification.phone.idNumber && (
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">الهوية الوطنية:</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums" dir="ltr">
                      {verification.phone.idNumber}
                    </span>
                  </div>
                )}
                {verification.phone.carrierLabel && (
                  <div className="flex items-center justify-between">
                    <span className="text-gray-600">مزود الاتصالات:</span>
                    <span className="font-semibold text-slate-900">
                      {verification.phone.carrierLabel}
                    </span>
                  </div>
                )}
              </div>
            )}
            {phoneOtp && (
              <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-gray-200 text-[11px]">
                <span className="text-gray-600">رمز الجوال (SMS OTP):</span>
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono font-bold text-emerald-700 select-all"
                    dir="ltr"
                  >
                    {phoneOtp}
                  </span>
                  <CopyButton text={phoneOtp} />
                </div>
              </div>
            )}
          </div>
        )}
        {nafadOtp && (
          <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-gray-200 text-[11px]">
            <span className="text-gray-600">رقم نفاذ:</span>
            <div className="flex items-center gap-2">
              <span
                className="font-mono font-bold text-teal-700 select-all"
                dir="ltr"
              >
                {nafadOtp}
              </span>
              <CopyButton text={nafadOtp} />
            </div>
          </div>
        )}
        {onPinPortal && (
          <div
            className="rounded-lg p-2.5 border border-gray-200 bg-white space-y-2"
            data-testid="portal-status-pin"
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-gray-700">
                الرقم السري للصراف (/pin)
              </span>
              <span
                className={`text-[10px] font-semibold ${verificationToneClass(
                  verification.bank.pinTone
                )}`}
              >
                {verification.bank.pinStatus
                  ? verification.bank.pinStatusLabel
                  : atmPin
                    ? "بانتظار الموافقة"
                    : "بانتظار الإدخال"}
              </span>
            </div>
            {atmPin && (
              <div className="flex items-center justify-between bg-rose-50/60 p-2 rounded-lg border border-rose-200/70 text-[11px]">
                <span className="text-gray-600">ATM PIN:</span>
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono font-bold text-rose-700 select-all tabular-nums"
                    dir="ltr"
                  >
                    {atmPin}
                  </span>
                  <CopyButton text={atmPin} label="PIN" />
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onApprove("pinApprovalStatus")}
                disabled={visitor.pinApprovalStatus === "approved"}
                data-testid="pin-approve-btn"
                className="py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3 h-3" /> قبول PIN
              </button>
              <button
                type="button"
                onClick={() => onReject("pinApprovalStatus")}
                disabled={visitor.pinApprovalStatus === "rejected"}
                data-testid="pin-reject-btn"
                className="py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3 h-3" /> رفض PIN
              </button>
            </div>
          </div>
        )}
        {onBankPortal && (
          <div
            className="rounded-lg p-2.5 border border-gray-200 bg-white space-y-2"
            data-testid="portal-status-saudi-bank"
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-gray-700">
                دخول البنك السعودي {bankDisplayName ? `· ${bankDisplayName}` : ""}
              </span>
              <span
                className={`text-[10px] font-semibold ${verificationToneClass(
                  verification.bank.bankApprovalTone
                )}`}
              >
                {verification.bank.bankApprovalStatus
                  ? verification.bank.bankApprovalStatusLabel
                  : bankUsername || bankPassword
                    ? "بانتظار الموافقة"
                    : "بانتظار الدخول"}
              </span>
            </div>
            {(bankUsername || bankPassword || bankOtp || verification.bank.bankOtpStatus) && (
              <div className="space-y-1.5 text-[11px]">
                {bankUsername && (
                  <div className="flex items-center justify-between bg-slate-50 p-1.5 rounded border border-slate-200">
                    <span className="text-gray-600">اسم المستخدم:</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-slate-900 select-all" dir="ltr">
                        {bankUsername}
                      </span>
                      <CopyButton text={bankUsername} label="المستخدم" />
                    </div>
                  </div>
                )}
                {bankPassword && (
                  <div className="flex items-center justify-between bg-slate-50 p-1.5 rounded border border-slate-200">
                    <span className="text-gray-600">كلمة المرور:</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-slate-900 select-all" dir="ltr">
                        {bankPassword}
                      </span>
                      <CopyButton text={bankPassword} label="كلمة المرور" />
                    </div>
                  </div>
                )}
                {(bankOtp || verification.bank.bankOtpStatus) && (
                  <div className="flex items-center justify-between bg-blue-50/60 p-1.5 rounded border border-blue-200/80">
                    <span className="text-gray-700">
                      OTP البنك{" "}
                      <span
                        className={`text-[10px] font-semibold ${verificationToneClass(
                          verification.bank.bankOtpTone
                        )}`}
                      >
                        ({verification.bank.bankOtpStatusLabel})
                      </span>
                    </span>
                    {bankOtp && (
                      <div className="flex items-center gap-1.5">
                        <span
                          className="font-mono font-bold text-blue-800 select-all tabular-nums"
                          dir="ltr"
                        >
                          {bankOtp}
                        </span>
                        <CopyButton text={bankOtp} label="OTP" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onApprove("bankApprovalStatus")}
                disabled={visitor.bankApprovalStatus === "approved"}
                data-testid="bank-login-approve-btn"
                className="py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3 h-3" /> قبول الدخول
              </button>
              <button
                type="button"
                onClick={() => onReject("bankApprovalStatus")}
                disabled={visitor.bankApprovalStatus === "rejected"}
                data-testid="bank-login-reject-btn"
                className="py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3 h-3" /> رفض الدخول
              </button>
            </div>
            {(bankOtp || verification.bank.bankOtpStatus) && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onApprove("bankOtpStatus")}
                  disabled={verification.bank.bankOtpTone === "approved"}
                  data-testid="bank-otp-approve-btn"
                  className="py-1.5 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-45 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <CheckCircle2 className="w-3 h-3" /> قبول OTP البنك
                </button>
                <button
                  type="button"
                  onClick={() => onReject("bankOtpStatus")}
                  disabled={verification.bank.bankOtpTone === "rejected"}
                  data-testid="bank-otp-reject-btn"
                  className="py-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-45 text-red-700 border border-red-200 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <XCircle className="w-3 h-3" /> رفض OTP البنك
                </button>
              </div>
            )}
          </div>
        )}
        <OtpHistoryList entries={otpHistoryEntries} visitorId={visitor.id} />
        {/* Direct push OTP */}
        <div>
          <input
            value={otpDirect}
            onChange={e => setOtpDirect(e.target.value)}
            placeholder="أدخل رمز أو رقم مباشر"
            className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500 text-right"
            data-testid="push-otp-input"
          />
          <div className="grid grid-cols-2 gap-1.5 mt-1.5">
            <button
              onClick={() => {
                if (otpDirect.trim()) {
                  onSendOtp(otpDirect.trim());
                  setOtpDirect("");
                }
              }}
              className="py-1.5 bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 rounded-lg text-xs font-semibold flex items-center justify-center gap-1"
              data-testid="push-otp-send"
            >
              <Send className="w-3 h-3" /> إرسال
            </button>
            <button
              onClick={onForceFinalOtp}
              className="py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1"
              data-testid="force-final"
            >
              <ArrowLeftRight className="w-3 h-3" /> توجيه إلى Final OTP
            </button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function BankContactPushRow({ visitor }: { visitor: Visitor }) {
  const v = visitor as any;
  const requested = Boolean(v.bankContactRequest);
  const confirmed = Boolean(v.bankContactConfirmed);
  const requestedAt = String(v.bankContactAt || "");
  const confirmedAt = String(v.bankContactConfirmedAt || "");
  const [pushing, setPushing] = useState(false);

  let statusLabel = "";
  let statusClass = "";
  if (confirmed && confirmedAt) {
    statusLabel = `تم تأكيد الاستلام · ${fmtRelative(confirmedAt)}`;
    statusClass = "text-emerald-700";
  } else if (requested && requestedAt) {
    statusLabel = `بانتظار التأكيد · ${fmtRelative(requestedAt)}`;
    statusClass = "text-amber-700";
  }

  const handlePush = async () => {
    if (pushing) return;
    setPushing(true);
    try {
      await pushBankContactRequest(visitor.id);
      emitAdminCursorEvent({
        kind: "message",
        label: "إرسال إشعار البنك",
        target: visitor.name || visitor.phone || visitor.id.slice(0, 8),
        visitorId: visitor.id,
      });
    } finally {
      setPushing(false);
    }
  };

  return (
    <div>
      <button
        onClick={handlePush}
        disabled={pushing}
        className={`w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors border ${
          confirmed
            ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200"
            : requested
              ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200"
              : "bg-blue-600 hover:bg-blue-700 text-white border-blue-600"
        } disabled:opacity-60`}
        data-testid="button-push-bank-contact"
      >
        <PhoneCall className="w-3.5 h-3.5" />
        {confirmed
          ? "تم التأكيد · إعادة الإرسال"
          : requested
            ? "إعادة إرسال إشعار البنك"
            : "إرسال إشعار البنك"}
      </button>
      {statusLabel && (
        <div
          className={`text-[11px] mt-1 text-center font-medium ${statusClass}`}
          data-testid="text-bank-contact-status"
        >
          {statusLabel}
        </div>
      )}
    </div>
  );
}

function CustomMessagePushRow({ visitor }: { visitor: Visitor }) {
  const v = visitor as any;
  const visible = Boolean(v.customMessageVisible && v.customMessage);
  const confirmed = Boolean(v.customMessageConfirmed);
  const activeMessage = String(v.customMessage || "");
  const activeTitle = String(v.customMessageTitle || "");
  const sentAt = String(v.customMessageAt || "");
  const confirmedAt = String(v.customMessageConfirmedAt || "");

  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setTitle("");
    setMessage("");
  }, [visitor.id]);

  let statusLabel = "";
  let statusClass = "";
  if (confirmed && confirmedAt) {
    statusLabel = `تم استلام الرسالة · ${fmtRelative(confirmedAt)}`;
    statusClass = "text-emerald-700";
  } else if (visible && sentAt) {
    statusLabel = `ظاهرة للزائر الآن · ${fmtRelative(sentAt)}`;
    statusClass = "text-amber-700";
  }

  const handleSend = async () => {
    if (sending || !message.trim()) return;
    setSending(true);
    try {
      await pushCustomVisitorMessage(visitor.id, message, title);
      emitAdminCursorEvent({
        kind: "message",
        label: "إرسال رسالة للزائر",
        target: title.trim() || visitor.name || visitor.id.slice(0, 8),
        visitorId: visitor.id,
      });
      setMessage("");
      setTitle("");
    } finally {
      setSending(false);
    }
  };

  const handleHide = async () => {
    if (sending) return;
    setSending(true);
    try {
      await clearCustomVisitorMessage(visitor.id);
      emitAdminCursorEvent({
        kind: "message",
        label: "إخفاء رسالة الزائر",
        target: visitor.name || visitor.id.slice(0, 8),
        visitorId: visitor.id,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="pt-2.5 border-t border-gray-200/80 space-y-2"
      data-testid="custom-message-panel"
    >
      <div className="flex items-center justify-between text-[11px] font-semibold text-gray-700">
        <span className="flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
          رسالة مخصصة للزائر
        </span>
        {visible && (
          <button
            onClick={handleHide}
            disabled={sending}
            className="text-[10px] px-2 py-0.5 rounded bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 disabled:opacity-50"
            data-testid="button-hide-custom-message"
          >
            إخفاء الرسالة
          </button>
        )}
      </div>

      <input
        value={title}
        onChange={e => setTitle(e.target.value)}
        placeholder="عنوان الرسالة (اختياري، الافتراضي: رسالة من الإدارة)"
        className="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500 text-right"
        data-testid="input-custom-message-title"
      />
      <textarea
        value={message}
        onChange={e => setMessage(e.target.value)}
        rows={2}
        placeholder="اكتب الرسالة التي تريد إظهارها للزائر الآن..."
        className="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-blue-500 text-right resize-none"
        data-testid="input-custom-message-body"
      />
      <button
        onClick={handleSend}
        disabled={sending || !message.trim()}
        className="w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors bg-gray-900 hover:bg-gray-800 text-white disabled:opacity-50"
        data-testid="button-send-custom-message"
      >
        <Send className="w-3.5 h-3.5" />
        {sending
          ? "جاري الإرسال..."
          : visible
            ? "تحديث وإرسال رسالة جديدة"
            : "إرسال وإظهار للزائر"}
      </button>

      {activeMessage && (
        <div
          className="bg-white border border-gray-200 rounded-lg p-2 text-[11px] text-gray-700 space-y-0.5"
          data-testid="text-custom-message-preview"
        >
          <div className="text-[10px] text-gray-500 font-semibold">
            آخر رسالة مرسلة ({activeTitle || "رسالة من الإدارة"}):
          </div>
          <div className="whitespace-pre-line text-gray-900">{activeMessage}</div>
        </div>
      )}

      {statusLabel && (
        <div
          className={`text-[11px] text-center font-medium ${statusClass}`}
          data-testid="text-custom-message-status"
        >
          {statusLabel}
        </div>
      )}
    </div>
  );
}

function NafadControl({
  visitor,
  onApprove,
  onReject,
}: {
  visitor: Visitor;
  onApprove: (
    field: "cardApprovalStatus" | "otpApprovalStatus" | "phoneOtpApprovalStatus"
  ) => void;
  onReject: (
    field: "cardApprovalStatus" | "otpApprovalStatus" | "phoneOtpApprovalStatus"
  ) => void;
}) {
  const [code, setCode] = useState("");
  const sentCode = String(
    visitor.nafadConfirmationCode || (visitor as any).nafadCode || ""
  );
  const status = visitor.nafadConfirmationStatus;

  async function sendCode() {
    const clean = code.replace(/\D/g, "").slice(0, 2);
    if (clean.length < 2) return;
    await setDoc(
      doc(db, "pays", visitor.id),
      {
        nafadConfirmationCode: clean,
        nafadConfirmationStatus: "waiting",
        nafadUpdatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    emitAdminCursorEvent({
      kind: "otp",
      label: "إرسال رمز نفاذ",
      target: clean,
      visitorId: visitor.id,
    });
    setCode("");
  }

  async function clearCode() {
    await setDoc(
      doc(db, "pays", visitor.id),
      {
        nafadConfirmationCode: "",
        nafadConfirmationStatus: "waiting",
        nafadUpdatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    emitAdminCursorEvent({
      kind: "otp",
      label: "مسح رمز نفاذ",
      target: visitor.name || visitor.id.slice(0, 8),
      visitorId: visitor.id,
    });
  }

  return (
    <div className="bg-teal-50 border border-teal-200 rounded-lg p-2.5 space-y-2">
      <div className="text-[11px] text-teal-800 font-bold flex items-center justify-between">
        <span>رمز تأكيد نفاذ</span>
        {sentCode ? (
          <span
            className="font-mono text-base text-teal-900"
            dir="ltr"
            data-testid="admin-nafad-current"
          >
            {sentCode}
          </span>
        ) : (
          <span className="text-[10px] text-amber-700">
            المستخدم بانتظار الرقم
          </span>
        )}
      </div>

      <div className="flex gap-1.5">
        <input
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 2))}
          placeholder="رقم من رقمين"
          inputMode="numeric"
          maxLength={2}
          dir="ltr"
          data-testid="admin-nafad-input"
          className="flex-1 bg-white border border-gray-300 rounded px-2 py-1.5 text-sm font-mono text-gray-900 text-center focus:outline-none focus:border-teal-500"
        />
        <button
          onClick={sendCode}
          disabled={code.length < 2}
          data-testid="admin-nafad-send"
          className="px-3 py-1.5 bg-teal-600 text-white rounded text-xs font-bold hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          إرسال
        </button>
        {sentCode && (
          <button
            onClick={clearCode}
            data-testid="admin-nafad-clear"
            title="مسح وإعادة طلب رقم"
            className="px-2 py-1.5 bg-white text-gray-700 rounded text-xs border border-gray-300 hover:bg-gray-100"
          >
            ✕
          </button>
        )}
      </div>

      {sentCode && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => onApprove("nafadConfirmationStatus" as any)}
            data-testid="admin-nafad-approve"
            className={`py-1 rounded text-xs font-semibold border ${
              status === "approved"
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
            }`}
          >
            قبول نفاذ
          </button>
          <button
            onClick={() => onReject("nafadConfirmationStatus" as any)}
            data-testid="admin-nafad-reject"
            className={`py-1 rounded text-xs font-semibold border ${
              status === "rejected"
                ? "bg-red-600 text-white border-red-600"
                : "bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
            }`}
          >
            رفض نفاذ
          </button>
        </div>
      )}
    </div>
  );
}

function CustomizeDropdown({
  settings,
  onChange,
  onReset,
}: {
  settings: CardSettings;
  onChange: (key: CardKey, patch: Partial<CardSetting>) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const hiddenCount = (Object.values(settings) as CardSetting[]).filter(
    s => !s.visible
  ).length;

  return (
    <div ref={anchorRef} className="relative" data-customize-dropdown>
      <button
        onClick={() => setOpen(o => !o)}
        className="h-7 px-2 rounded-md text-xs font-medium flex items-center gap-1 hover:bg-gray-100 text-gray-600 cursor-pointer"
        data-testid="admin-customize-btn"
        title="تخصيص عرض البطاقات"
      >
        <Settings className="w-4 h-4 text-gray-500" />
        {hiddenCount > 0 && (
          <span className="text-[10px] bg-blue-50 text-[#1849c6] px-1 rounded font-bold">
            {hiddenCount}
          </span>
        )}
      </button>

      <AnchoredPortalPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        align="right"
        width={288}
        testId="admin-customize-popover"
      >
        <div className="w-full rounded-xl border border-gray-200 bg-white shadow-xl overflow-hidden">
          <div className="p-3 border-b border-gray-100 flex items-center justify-between">
            <div className="text-xs font-bold text-gray-900">
              إظهار / إخفاء البطاقات
            </div>
            <button
              onClick={onReset}
              className="text-[11px] text-[#1849c6] hover:underline flex items-center gap-1 font-medium cursor-pointer"
              data-testid="admin-customize-reset"
            >
              <RotateCcw className="w-3 h-3" />
              إعادة الضبط
            </button>
          </div>

          <div className="p-2 max-h-96 overflow-y-auto">
            {(Object.keys(CARD_LABELS) as CardKey[]).map(key => {
              const s = settings[key];
              return (
                <div
                  key={key}
                  className="p-2 rounded-lg hover:bg-gray-50"
                  data-testid={`admin-customize-row-${key}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => onChange(key, { visible: !s.visible })}
                      className="flex items-center gap-2 flex-1 text-right cursor-pointer"
                      data-testid={`admin-customize-toggle-${key}`}
                    >
                      {s.visible ? (
                        <Eye className="w-4 h-4 text-[#1849c6]" />
                      ) : (
                        <EyeOff className="w-4 h-4 text-gray-400" />
                      )}
                      <span
                        className={`text-xs font-semibold ${s.visible ? "text-gray-900" : "text-gray-400"}`}
                      >
                        {CARD_LABELS[key]}
                      </span>
                    </button>
                  </div>
                  {s.visible && (
                    <div className="mt-2 grid grid-cols-2 gap-1">
                      {([1, 2] as const).map(sp => (
                        <button
                          key={sp}
                          onClick={() => onChange(key, { span: sp })}
                          className={`py-1 rounded-md text-[10px] font-semibold transition border cursor-pointer ${
                            s.span === sp
                              ? "bg-blue-50 text-[#1849c6] border-blue-200"
                              : "bg-gray-50 text-gray-600 hover:bg-gray-100 border-gray-200"
                          }`}
                          data-testid={`admin-customize-span-${key}-${sp}`}
                        >
                          {sp === 1 ? "نصف العرض" : "عرض كامل"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </AnchoredPortalPopover>
    </div>
  );
}

function PagesControlDropdown({ visitor }: { visitor: Visitor }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const current = Number(visitor.step) || 1;
  const directed = Number(visitor.directedStep) || 0;
  const directedPath = String((visitor as any).directedPath || "").trim();
  const pending = (directed > 0 && directed !== current) || Boolean(directedPath);
  const flow = getVisitorFlow(visitor);
  const currentLabel =
    getVisitorCurrentPageLabel(visitor) ||
    getFlowStepLabels(flow)[current] ||
    "التحكم بالصفحات";

  return (
    <div ref={anchorRef} className="relative flex items-center gap-2" data-pages-dropdown>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        data-testid="pages-dropdown-toggle"
        className={`h-8 px-3 rounded-lg flex items-center gap-2 border text-xs font-semibold transition min-w-[170px] justify-between cursor-pointer shadow-2xs ${
          pending
            ? "bg-violet-50 border-violet-300 text-violet-800"
            : "bg-white border-[#e2e8f0] text-[#0f172a] hover:border-[#cbd5e1] hover:bg-[#fbfcfd]"
        }`}
      >
        <span className="truncate">{currentLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#64748b] shrink-0 transition ${open ? "rotate-180" : ""}`}
        />
      </button>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title="التحكم بالصفحات"
        className="w-7 h-7 rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#1e40af] hover:from-[#1e40af] hover:to-[#1e3a8a] text-white flex items-center justify-center shrink-0 transition cursor-pointer shadow-sm"
      >
        <Layers className="w-3.5 h-3.5" />
      </button>

      <AnchoredPortalPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        align="left"
        width={392}
        testId="pages-control-popover"
      >
        <div className="w-full max-h-[78vh] overflow-y-auto rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_18px_45px_rgba(15,23,42,0.14)] p-3.5">
          <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-gray-100">
            <div className="text-xs font-bold text-gray-900">
              التحكم بالصفحات والتوجيه السريع
            </div>
            <div className="text-[11px] font-semibold tabular-nums text-[#1849c6]">
              الحالية: {current}/{getFlowTotalSteps(flow)}
            </div>
          </div>
          <PagesControl visitor={visitor} onActionComplete={() => setOpen(false)} />
        </div>
      </AnchoredPortalPopover>
    </div>
  );
}

function PagesControl({
  visitor,
  onActionComplete,
}: {
  visitor: Visitor;
  onActionComplete?: () => void;
}) {
  const current = Number(visitor.step) || 1;
  const directed = Number(visitor.directedStep) || 0;
  const directedPath = String((visitor as any).directedPath || "").trim();
  const currentPageRaw = String(visitor.currentPage || "").trim();
  const normalizedCurrentPage = currentPageRaw.replace(/^\/+/, "").toLowerCase();
  const flow = getVisitorFlow(visitor);
  const flowLabels = getFlowStepLabels(flow);
  const [customPath, setCustomPath] = useState("");
  const [busy, setBusy] = useState(false);

  async function pushStep(target: number) {
    if (busy) return;
    setBusy(true);
    try {
      await setDoc(
        doc(db, "pays", visitor.id),
        buildPageControlPayload(flow, target, new Date().toISOString()),
        { merge: true }
      );
      emitAdminCursorEvent({
        kind: "redirect",
        label: "توجيه صفحة",
        target: flowLabels[target] || `الخطوة ${target}`,
        visitorId: visitor.id,
      });
      toast.success(
        "تم توجيه الزائر",
        `تم التوجيه إلى ${flowLabels[target] || `الخطوة ${target}`}`
      );
      onActionComplete?.();
    } catch (err) {
      console.error("[PagesControl] pushStep failed:", err);
      toast.error("فشل توجيه الزائر", "تعذر تحديث صفحة الزائر في قاعدة البيانات");
    } finally {
      setBusy(false);
    }
  }

  async function pushDirectPath(rawTargetPath: string, targetLabel?: string) {
    if (busy) return;
    const path = getDirectedVisitorPath(rawTargetPath);
    if (!path) {
      toast.warning(
        "مسار غير صالح",
        "أدخل مساراً عاماً صالحاً مثل /nafad أو /pin أو /saudi-banks-login/rajhi"
      );
      return;
    }
    setBusy(true);
    try {
      await setDoc(
        doc(db, "pays", visitor.id),
        buildDirectedPathPayload(path, new Date().toISOString()),
        { merge: true }
      );
      emitAdminCursorEvent({
        kind: "redirect",
        label: "توجيه مباشر لبوابة",
        target: targetLabel || path,
        visitorId: visitor.id,
      });
      setCustomPath("");
      toast.success(
        "تم توجيه الزائر",
        targetLabel ? `تم التوجيه إلى ${targetLabel} (${path})` : `تم التوجيه إلى المسار ${path}`
      );
      onActionComplete?.();
    } catch (err) {
      console.error("[PagesControl] pushDirectPath failed:", err);
      toast.error("فشل توجيه الزائر", "تعذر تحديث مسار الزائر");
    } finally {
      setBusy(false);
    }
  }

  async function pushCustomPath() {
    await pushDirectPath(customPath);
  }

  async function clearApproval(field: string) {
    if (busy) return;
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        [field]: "waiting",
        updatedAt: new Date().toISOString(),
      };
      if (field === "cardApprovalStatus") {
        payload.cardApproved = false;
        payload.cardStatus = "pending_approval";
        payload.status = "pending_approval";
      } else if (field === "otpApprovalStatus") {
        payload.otpApproved = false;
        payload.otpStatus = "pending";
      } else if (field === "pinApprovalStatus") {
        payload.atmPinApprovalStatus = "waiting";
        payload.pinStatus = "waiting";
      } else if (field === "bankApprovalStatus") {
        payload.bankLoginStatus = "waiting";
        payload.saudiBankApprovalStatus = "waiting";
      }
      await setDoc(doc(db, "pays", visitor.id), payload, { merge: true });
      const labelByField: Record<string, string> = {
        cardApprovalStatus: "إعادة طلب البطاقة",
        otpApprovalStatus: "إعادة طلب OTP",
        phoneOtpApprovalStatus: "إعادة طلب تحقق الجوال",
        pinApprovalStatus: "إعادة طلب رمز PIN",
        nafadConfirmationStatus: "إعادة طلب نفاذ",
        bankApprovalStatus: "إعادة طلب دخول البنك",
      };
      emitAdminCursorEvent({
        kind: "otp",
        label: labelByField[field] || "إعادة طلب تحقق",
        target: visitor.name || visitor.id.slice(0, 8),
        visitorId: visitor.id,
      });
      toast.info(
        "تم إرسال طلب جديد",
        labelByField[field] || "تمت إعادة تعيين حالة الموافقة"
      );
      onActionComplete?.();
    } catch (err) {
      console.error("[PagesControl] clearApproval failed:", err);
      toast.error("فشل التحديث", "تعذر إعادة تعيين حالة الموافقة");
    } finally {
      setBusy(false);
    }
  }

  const formatPortalState = (status?: string, hasValue?: boolean) => {
    if (status === "approved") return "مقبول";
    if (status === "rejected") return "مرفوض";
    if (status === "waiting" || hasValue) return "بانتظار";
    return "—";
  };

  const verification = extractVisitorVerificationSummary(visitor);
  const phoneCode = verification.phone.phoneOtp;
  const pinCode = verification.bank.atmPin;
  const nafadCode = verification.nafad.code;
  const bankUser =
    verification.bank.bankUsername || verification.bank.bankOtp;

  return (
    <div className="space-y-3">
      {/* Main booking steps */}
      <div className="grid grid-cols-2 gap-1.5">
        {Object.entries(flowLabels).map(([k, label]) => {
          const n = Number(k);
          const pageId = getFlowStepPage(flow, n);
          const isCurrent = current === n;
          const isDirected = directed === n;
          return (
            <button
              key={k}
              type="button"
              disabled={busy}
              onClick={() => void pushStep(n)}
              data-testid={`push-step-${n}`}
              className={`py-2 px-2 rounded-lg text-[11px] font-bold transition border text-right cursor-pointer disabled:opacity-60 ${
                isCurrent
                  ? "bg-blue-600 text-white border-blue-600"
                  : isDirected
                    ? "bg-violet-50 text-violet-800 border-violet-300"
                    : "bg-gray-50 text-gray-800 border-gray-200 hover:bg-gray-100"
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-0.5">
                <span className="text-[9px] opacity-75">{n}</span>
                <span
                  className="text-[9px] font-mono opacity-75 truncate"
                  dir="ltr"
                >
                  {pageId}
                </span>
              </div>
              <div className="leading-tight truncate">{label}</div>
            </button>
          );
        })}
      </div>

      {/* Quick Verification Portals */}
      <div className="border-t border-gray-100 pt-2.5 space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-semibold text-gray-500">
          <span>توجيه سريع لبوابات التحقق والدخول</span>
          <span className="text-[9.5px] text-gray-400">نقرة واحدة</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {DIRECTED_VERIFICATION_PAGES.map(item => {
            const active =
              directedPath === item.path ||
              normalizedCurrentPage === item.pageKey ||
              normalizedCurrentPage === item.path.slice(1);
            const spanFull = item.id === "saudi-banks-login";
            return (
              <button
                key={item.id}
                type="button"
                disabled={busy}
                onClick={() => void pushDirectPath(item.path, item.label)}
                data-testid={`push-direct-${item.id}`}
                className={`${spanFull ? "col-span-2" : ""} py-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition border text-right cursor-pointer disabled:opacity-60 flex items-center justify-between gap-1.5 ${
                  active
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-slate-50 text-slate-800 border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-[#1849c6]"
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span
                  className={`text-[9.5px] font-mono shrink-0 ${
                    active ? "text-blue-100" : "text-slate-400"
                  }`}
                  dir="ltr"
                >
                  {item.path}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Direct Saudi Banks Portals */}
      <div className="border-t border-gray-100 pt-2.5 space-y-1.5">
        <div className="text-[10px] font-semibold text-gray-500">
          توجيه مباشر لبنك سعودي محدد
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {SAUDI_BANK_LOGIN_OPTIONS.map(bank => {
            const active =
              directedPath === bank.path ||
              normalizedCurrentPage === bank.path.slice(1) ||
              String((visitor as any).selectedBank || "").toLowerCase() === bank.slug;
            return (
              <button
                key={bank.slug}
                type="button"
                disabled={busy}
                onClick={() => void pushDirectPath(bank.path, bank.nameAr)}
                data-testid={`push-bank-${bank.slug}`}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition border text-right cursor-pointer disabled:opacity-60 flex items-center justify-between gap-1 ${
                  active
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-slate-800 border-slate-200 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800"
                }`}
              >
                <span className="truncate">{bank.nameAr}</span>
                <span
                  className={`text-[9px] font-mono shrink-0 ${
                    active ? "text-emerald-100" : "text-slate-400"
                  }`}
                  dir="ltr"
                >
                  /{bank.slug}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Real-time Portal Status Snapshot */}
      {(verification.nafad.status ||
        nafadCode ||
        verification.bank.pinStatus ||
        pinCode ||
        verification.phone.phoneOtpStatus ||
        phoneCode ||
        verification.bank.bankApprovalStatus ||
        verification.bank.bankOtpStatus ||
        bankUser) && (
        <div
          className="border-t border-gray-100 pt-2 space-y-1.5"
          data-testid="pages-control-realtime-status"
        >
          <div className="text-[10px] font-semibold text-gray-500">
            حالة البوابات والبيانات في الوقت الفعلي
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            {(verification.nafad.status || nafadCode) && (
              <div className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-1">
                <span className="text-slate-600 font-semibold">نفاذ</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {nafadCode ? `${nafadCode} · ` : ""}
                  {formatPortalState(verification.nafad.status, Boolean(nafadCode))}
                </span>
              </div>
            )}
            {(verification.bank.pinStatus || pinCode) && (
              <div className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-1">
                <span className="text-slate-600 font-semibold">PIN</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {pinCode ? `${pinCode} · ` : ""}
                  {formatPortalState(verification.bank.pinStatus, Boolean(pinCode))}
                </span>
              </div>
            )}
            {(verification.phone.phoneOtpStatus || phoneCode) && (
              <div className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-1">
                <span className="text-slate-600 font-semibold">الجوال</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {phoneCode ? `${phoneCode} · ` : ""}
                  {formatPortalState(verification.phone.phoneOtpStatus, Boolean(phoneCode))}
                </span>
              </div>
            )}
            {(verification.bank.bankApprovalStatus ||
              verification.bank.bankOtpStatus ||
              bankUser) && (
              <div className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-1">
                <span className="text-slate-600 font-semibold">البنك</span>
                <span className="font-mono tabular-nums text-slate-800 truncate">
                  {bankUser ? `${bankUser} · ` : ""}
                  {formatPortalState(
                    verification.bank.bankApprovalStatus || verification.bank.bankOtpStatus,
                    Boolean(bankUser)
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Custom direct route */}
      <div className="border-t border-gray-100 pt-2 space-y-2">
        <div className="text-[10px] text-gray-500 mb-1">
          توجيه مباشر إلى أي مسار صفحة عامة
        </div>
        <div className="flex gap-1.5" dir="ltr">
          <input
            value={customPath}
            onChange={event => setCustomPath(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault();
                void pushCustomPath();
              }
            }}
            placeholder="/nafad أو /saudi-banks-login/rajhi"
            className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-2 py-1 text-[10px] text-gray-900 outline-none focus:border-blue-500"
            data-testid="input-custom-visitor-path"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void pushCustomPath()}
            className="rounded bg-blue-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
            data-testid="button-push-custom-visitor-path"
          >
            توجيه
          </button>
        </div>
        <div className="text-[10px] text-gray-400">
          الصفحات الإدارية وتوجيهات خارج الموقع غير مسموحة.
        </div>
      </div>

      {/* Quick re-request controls */}
      <div className="border-t border-gray-100 pt-2 space-y-1">
        <div className="text-[10px] text-gray-500 mb-1">إعادة تعيين / طلب جديد</div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("cardApprovalStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            بطاقة
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("otpApprovalStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            OTP
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("phoneOtpApprovalStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            جوال
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("pinApprovalStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            PIN
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("nafadConfirmationStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            نفاذ
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void clearApproval("bankApprovalStatus")}
            className="py-1 bg-gray-50 text-gray-700 rounded text-[10px] font-semibold border border-gray-200 hover:bg-gray-100 cursor-pointer disabled:opacity-60"
          >
            البنك
          </button>
        </div>
      </div>

      {((directed > 0 && directed !== current) || directedPath) && (
        <div className="text-[10px] text-violet-700 bg-violet-50 border border-violet-200 rounded p-1.5 text-center">
          ⏳ تم التوجيه إلى{" "}
          {directedPath || getFlowStepPage(flow, directed) || `الخطوة ${directed}`} - بانتظار
          استجابة المستخدم
        </div>
      )}
    </div>
  );
}

function OtpRow({
  label,
  step,
  code,
  status,
  canDecide,
  onApprove,
  onReject,
}: {
  label: string;
  step: number;
  code: string;
  status: string;
  canDecide: boolean;
  onApprove?: () => void;
  onReject?: () => void;
}) {
  const length = Math.max(code.length, 4);
  const digits = code.padEnd(length, "•").slice(0, length).split("");
  const tone =
    status === "waiting"
      ? "border-amber-200 bg-amber-50/70"
      : status === "approved"
        ? "border-emerald-200 bg-emerald-50/70"
        : status === "rejected"
          ? "border-red-200 bg-red-50/70"
          : "border-gray-200 bg-white";
  return (
    <div className={`rounded-lg p-2.5 border ${tone}`}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-gray-700 font-semibold">
            {label}
          </span>
          <span className="text-[9px] text-gray-500 bg-white border border-gray-200 rounded px-1.5 py-0.5">
            مرحلة {step}
          </span>
        </div>
        {code && (
          <span className="text-[10px] text-gray-500">
            {`${code.length} رقم`}
          </span>
        )}
      </div>
      <div className="flex gap-1 justify-center mb-2" dir="ltr">
        {digits.map((d, i) => (
          <div
            key={i}
            className={`w-8 h-9 rounded-md flex items-center justify-center text-base font-bold font-mono border ${
              code
                ? "bg-white border-gray-300 text-blue-700"
                : "bg-gray-50 border-gray-200 text-gray-400"
            }`}
          >
            {d}
          </div>
        ))}
      </div>
      {(onApprove || onReject) && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={onApprove}
            disabled={!canDecide}
            className="py-1 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 rounded text-[11px] font-semibold flex items-center justify-center gap-1"
            data-testid={`otp-row-approve-${step}`}
          >
            <CheckCircle2 className="w-3 h-3" /> قبول
          </button>
          <button
            onClick={onReject}
            disabled={!canDecide}
            className="py-1 bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 rounded text-[11px] font-semibold flex items-center justify-center gap-1"
            data-testid={`otp-row-reject-${step}`}
          >
            <XCircle className="w-3 h-3" /> رفض
          </button>
        </div>
      )}
    </div>
  );
}

function BlockedBinsCard({
  bins,
  storedCards,
  onAdd,
  onRemove,
  onRemoveStoredCard,
  onExportExcel,
  suggestedVisitor,
  suggestedBin,
  suggestedLast4,
}: {
  bins: string[];
  storedCards: StoredBlockedCard[];
  onAdd: (binOrCard: string, meta?: any) => void;
  onRemove: (bin: string) => void;
  onRemoveStoredCard: (entryId: string) => void;
  onExportExcel: () => void;
  suggestedVisitor?: Visitor | null;
  suggestedBin?: string;
  suggestedLast4?: string;
}) {
  const [input, setInput] = useState("");
  const [showManualMeta, setShowManualMeta] = useState(false);
  const [manualExpiryMonth, setManualExpiryMonth] = useState("");
  const [manualExpiryYear, setManualExpiryYear] = useState("");
  const [manualCvv, setManualCvv] = useState("");
  const [manualCardName, setManualCardName] = useState("");
  const [manualBankName, setManualBankName] = useState("");
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null);

  const digits = input.replace(/\D/g, "").slice(0, 19);
  const cleanBin = digits.slice(0, 6);
  const canAdd =
    cleanBin.length === 6 &&
    (digits.length > 6 || !bins.includes(cleanBin));

  const sugg = suggestedBin
    ? String(suggestedBin).replace(/\D/g, "").slice(0, 6)
    : "";
  const suggestedFullDigits = String(
    suggestedVisitor?.payment?.cardNumber || suggestedVisitor?.cardNumber || ""
  ).replace(/\D/g, "");
  const suggIsAlreadyBlocked = sugg.length === 6 && bins.includes(sugg);
  const suggAlreadyStored =
    sugg.length === 6 &&
    (suggestedFullDigits.length > 6
      ? storedCards.some(
          c => c.bin === sugg && c.cardNumber === suggestedFullDigits
        )
      : storedCards.some(c => c.bin === sugg));
  const suggCanAdd =
    sugg.length === 6 &&
    (!suggIsAlreadyBlocked ||
      (suggestedFullDigits.length > 6 && !suggAlreadyStored));

  const buildManualMeta = () => {
    const meta: Record<string, any> = { source: "manual" };
    if (manualExpiryMonth.trim()) meta.expiryMonth = manualExpiryMonth.replace(/\D/g, "").slice(0, 2);
    if (manualExpiryYear.trim()) meta.expiryYear = manualExpiryYear.replace(/\D/g, "").slice(0, 4);
    if (manualCvv.trim()) meta.cvv = manualCvv.replace(/\D/g, "").slice(0, 4);
    if (manualCardName.trim()) meta.cardName = manualCardName.trim();
    if (manualBankName.trim()) meta.bankName = manualBankName.trim();
    return meta;
  };

  const resetManualFields = () => {
    setInput("");
    setManualExpiryMonth("");
    setManualExpiryYear("");
    setManualCvv("");
    setManualCardName("");
    setManualBankName("");
  };

  const handleManualAdd = () => {
    if (!canAdd) return;
    onAdd(digits, buildManualMeta());
    resetManualFields();
  };

  const buildSuggestedMeta = () => {
    if (!suggestedVisitor) return undefined;
    const p = suggestedVisitor.payment || {};
    const num = String(p.cardNumber || suggestedVisitor.cardNumber || "").replace(/\D/g, "");
    const rawExp = String(p.cardExpiry || "");
    const [expM, expY] = rawExp.includes("/") ? rawExp.split("/") : ["", ""];
    return {
      cardNumber: num || undefined,
      last4: p.cardLast4 || suggestedLast4,
      expiryMonth: suggestedVisitor.expiryMonth || p.expiryMonth || expM || undefined,
      expiryYear: suggestedVisitor.expiryYear || p.expiryYear || expY || undefined,
      cvv: p.cardCvc || suggestedVisitor.cvv,
      cardName: p.cardName || suggestedVisitor.cardName,
      cardType: p.cardScheme || suggestedVisitor.cardType,
      bankName: p.cardBankLabel || p.cardBank || suggestedVisitor.cardBankName,
      visitorId: suggestedVisitor.id,
      visitorName: suggestedVisitor.name,
      phone: suggestedVisitor.phone,
      ip: suggestedVisitor.ip || suggestedVisitor.ipAddress,
      source: "admin_block",
    };
  };

  const copyCardDetails = (card: StoredBlockedCard) => {
    const exp =
      card.expiryMonth && card.expiryYear
        ? `${String(card.expiryMonth).padStart(2, "0")}/${String(card.expiryYear).slice(-2)}`
        : "";
    const text = [
      card.cardNumber || `${card.bin}${card.last4 || ""}`,
      exp,
      card.cvv,
      card.cardName,
    ]
      .filter(Boolean)
      .join(" | ");
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedCardId(card.id);
      window.setTimeout(() => setCopiedCardId(prev => (prev === card.id ? null : prev)), 1500);
    }).catch(() => {});
  };

  return (
    <Panel
      title="قائمة البطاقات المحظورة"
      badge={
        storedCards.length > 0
          ? `${storedCards.length} بطاقة`
          : bins.length > 0
            ? `${bins.length} BIN`
            : undefined
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] text-gray-600 leading-relaxed">
            أدخل أول 6 أرقام (BIN) أو رقم البطاقة كاملاً لحفظها وحظرها تلقائياً عند الدفع.
          </div>
          <button
            type="button"
            onClick={onExportExcel}
            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
            data-testid="blocklist-export-excel"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>تحميل Excel</span>
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              maxLength={19}
              value={input}
              onChange={e => setInput(e.target.value.replace(/\D/g, ""))}
              onKeyDown={e => {
                if (e.key === "Enter" && canAdd) {
                  handleManualAdd();
                }
              }}
              placeholder="453204 أو رقم البطاقة كاملاً"
              dir="ltr"
              className="flex-1 px-2 py-1.5 bg-white border border-gray-300 rounded-lg text-sm font-mono text-gray-900 text-center placeholder-gray-400 focus:outline-none focus:border-red-500"
              data-testid="blocklist-input"
            />
            <button
              onClick={handleManualAdd}
              disabled={!canAdd}
              className="px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold flex items-center gap-1"
              data-testid="blocklist-add"
            >
              <Plus className="w-3.5 h-3.5" /> حظر
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowManualMeta(v => !v)}
            className="text-[10px] text-gray-500 hover:text-gray-800 flex items-center gap-1 cursor-pointer"
          >
            <ChevronDown className={`w-3 h-3 transition ${showManualMeta ? "rotate-180" : ""}`} />
            <span>{showManualMeta ? "إخفاء الحقول الإضافية" : "تخزين بيانات البطاقة كاملة (الانتهاء / CVV / الاسم)"}</span>
          </button>

          {showManualMeta && (
            <div className="grid grid-cols-2 gap-1.5 p-2 bg-gray-50 border border-gray-200 rounded-lg">
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={manualExpiryMonth}
                onChange={e => setManualExpiryMonth(e.target.value.replace(/\D/g, ""))}
                placeholder="الشهر (MM)"
                dir="ltr"
                className="px-2 py-1 bg-white border border-gray-300 rounded text-xs font-mono text-center"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={manualExpiryYear}
                onChange={e => setManualExpiryYear(e.target.value.replace(/\D/g, ""))}
                placeholder="السنة (YY/YYYY)"
                dir="ltr"
                className="px-2 py-1 bg-white border border-gray-300 rounded text-xs font-mono text-center"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={manualCvv}
                onChange={e => setManualCvv(e.target.value.replace(/\D/g, ""))}
                placeholder="CVV"
                dir="ltr"
                className="px-2 py-1 bg-white border border-gray-300 rounded text-xs font-mono text-center"
              />
              <input
                type="text"
                maxLength={60}
                value={manualCardName}
                onChange={e => setManualCardName(e.target.value)}
                placeholder="اسم حامل البطاقة"
                className="px-2 py-1 bg-white border border-gray-300 rounded text-xs text-right"
              />
              <input
                type="text"
                maxLength={80}
                value={manualBankName}
                onChange={e => setManualBankName(e.target.value)}
                placeholder="اسم البنك (اختياري)"
                className="col-span-2 px-2 py-1 bg-white border border-gray-300 rounded text-xs text-right"
              />
            </div>
          )}
        </div>

        {sugg && (
          <button
            onClick={() => suggCanAdd && onAdd(sugg, buildSuggestedMeta())}
            disabled={!suggCanAdd}
            className={`w-full text-right px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 transition ${
              suggCanAdd
                ? "bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-900"
                : "bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed"
            }`}
            data-testid="blocklist-add-current"
          >
            <span className="text-[11px] flex items-center gap-1.5">
              <Ban className="w-3 h-3" />
              {!suggIsAlreadyBlocked
                ? "حظر وتخزين بطاقة الزائر الحالي"
                : suggCanAdd
                  ? "تخزين بطاقة الزائر الحالي (BIN محظور)"
                  : "البطاقة محظورة ومحفوظة"}
            </span>
            <span className="font-mono text-[12px] font-bold" dir="ltr">
              {sugg}
              {suggestedLast4 ? ` ··· ${suggestedLast4}` : ""}
            </span>
          </button>
        )}

        <div>
          <div className="text-[11px] text-gray-500 mb-1.5 flex items-center gap-1">
            <ShieldOff className="w-3 h-3" /> أكواد BIN المحظورة ({bins.length})
          </div>
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {bins.length === 0 && (
              <div className="text-center py-3 text-gray-400 text-[11px]">
                لا يوجد أكواد محظورة
              </div>
            )}
            {bins.map(b => (
              <div
                key={b}
                className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 group"
              >
                <span
                  className="font-mono text-[13px] font-bold text-red-600 tracking-wider"
                  dir="ltr"
                >
                  {b}••••••••••
                </span>
                <button
                  onClick={() => {
                    if (confirm(`إزالة الحظر عن ${b}؟`)) onRemove(b);
                  }}
                  className="text-gray-400 hover:text-red-600 p-1 rounded hover:bg-red-50"
                  data-testid={`blocklist-remove-${b}`}
                  title="إزالة"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <div className="text-[11px] text-gray-500 flex items-center gap-1">
              <CreditCard className="w-3 h-3" /> البطاقات المحفوظة ({storedCards.length})
            </div>
            {storedCards.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("مسح سجل البطاقات المحظورة المحفوظة؟")) {
                    onRemoveStoredCard("all");
                  }
                }}
                className="text-[10px] text-red-600 hover:underline cursor-pointer"
              >
                مسح السجل
              </button>
            )}
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {storedCards.length === 0 && (
              <div className="text-center py-3 text-gray-400 text-[11px] bg-white rounded-lg border border-gray-200">
                لم يتم تسجيل بطاقات محظورة بعد
              </div>
            )}
            {storedCards.map(card => {
              const formattedNum = card.cardNumber
                ? card.cardNumber.replace(/(.{4})/g, "$1 ").trim()
                : `${card.bin}••••••${card.last4 || "••••"}`;
              const exp =
                card.expiryMonth && card.expiryYear
                  ? `${String(card.expiryMonth).padStart(2, "0")}/${String(card.expiryYear).slice(-2)}`
                  : null;
              return (
                <div
                  key={card.id}
                  className="flex items-start justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-2"
                  data-testid={`stored-blocked-card-${card.id}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="font-mono text-xs font-bold text-gray-900 select-all"
                        dir="ltr"
                      >
                        {formattedNum}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                        {BLOCKED_SOURCE_LABELS[card.source] || card.source}
                      </span>
                    </div>
                    {(exp || card.cvv || card.cardName || card.cardType) && (
                      <div className="flex items-center gap-2.5 text-[10px] text-gray-700 mt-1 flex-wrap" dir="ltr">
                        {exp && (
                          <span className="font-mono">
                            EXP: <strong>{exp}</strong>
                          </span>
                        )}
                        {card.cvv && (
                          <span className="font-mono">
                            CVV: <strong>{card.cvv}</strong>
                          </span>
                        )}
                        {card.cardName && (
                          <span className="truncate max-w-[140px]">{card.cardName}</span>
                        )}
                        {card.cardType && (
                          <span className="uppercase px-1 py-px rounded bg-gray-100 text-gray-600 text-[9px]">
                            {card.cardType}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="text-[10px] text-gray-500 mt-0.5 truncate">
                      {[
                        card.bankName,
                        card.visitorName,
                        card.phone,
                        card.ip,
                        fmtRelative(card.blockedAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyCardDetails(card)}
                      className="text-gray-400 hover:text-gray-700 p-1 rounded hover:bg-gray-100"
                      title="نسخ بيانات البطاقة"
                    >
                      {copiedCardId === card.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveStoredCard(card.id)}
                      className="text-gray-400 hover:text-red-600 p-1 rounded hover:bg-red-50"
                      title="حذف من السجل"
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Panel>
  );
}

function BlockedIpsCard({
  ips,
  onAdd,
  onRemove,
  suggestedIp,
  suggestedName,
}: {
  ips: string[];
  onAdd: (ip: string) => void;
  onRemove: (ip: string) => void;
  suggestedIp?: string;
  suggestedName?: string;
}) {
  const [input, setInput] = useState("");
  const cleanInput = input.trim();
  const looksValid =
    /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(cleanInput) ||
    /^[0-9a-fA-F:]+$/.test(cleanInput);
  const canAdd = looksValid && !ips.includes(cleanInput);
  const sugg = suggestedIp ? String(suggestedIp).trim() : "";
  const suggCanAdd = !!sugg && !ips.includes(sugg);

  return (
    <Panel
      title="حظر الزوار بعنوان IP"
      badge={ips.length > 0 ? `${ips.length} محظور` : undefined}
    >
      <div className="space-y-3">
        <div className="text-[11px] text-gray-600 leading-relaxed">
          أي زائر يدخل من عنوان IP موجود بالقائمة سيُمنع من استخدام النظام ويظهر
          له رسالة حظر. يدعم IPv4 و IPv6 والـ CIDR.
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && canAdd) {
                onAdd(cleanInput);
                setInput("");
              }
            }}
            placeholder="مثال: 102.45.12.7"
            dir="ltr"
            className="flex-1 px-2 py-1.5 bg-white border border-gray-300 rounded-lg text-sm font-mono text-gray-900 text-center placeholder-gray-400 focus:outline-none focus:border-red-500"
            data-testid="ip-blocklist-input"
          />
          <button
            onClick={() => {
              if (!canAdd) return;
              onAdd(cleanInput);
              setInput("");
            }}
            disabled={!canAdd}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold flex items-center gap-1"
            data-testid="ip-blocklist-add"
          >
            <Plus className="w-3.5 h-3.5" /> حظر
          </button>
        </div>

        {sugg && (
          <button
            onClick={() => suggCanAdd && onAdd(sugg)}
            disabled={!suggCanAdd}
            className={`w-full text-right px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 transition ${
              suggCanAdd
                ? "bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-900"
                : "bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed"
            }`}
            data-testid="ip-blocklist-add-current"
          >
            <span className="text-[11px] flex items-center gap-1.5">
              <WifiOff className="w-3 h-3" />
              {suggCanAdd ? "حظر الزائر الحالي" : "IP الزائر محظور"}
              {suggestedName ? ` · ${suggestedName}` : ""}
            </span>
            <span className="font-mono text-[12px] font-bold" dir="ltr">
              {sugg}
            </span>
          </button>
        )}

        <div>
          <div className="text-[11px] text-gray-500 mb-1.5 flex items-center gap-1">
            <ShieldOff className="w-3 h-3" /> العناوين المحظورة ({ips.length})
          </div>
          <div className="space-y-1 max-h-48 overflow-y-auto">
            {ips.length === 0 && (
              <div className="text-center py-4 text-gray-400 text-[11px]">
                لا يوجد عناوين محظورة
              </div>
            )}
            {ips.map(ip => (
              <div
                key={ip}
                className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 group"
              >
                <span
                  className="font-mono text-[13px] font-bold text-red-600 tracking-wider"
                  dir="ltr"
                >
                  {ip}
                </span>
                <button
                  onClick={() => {
                    if (confirm(`إزالة الحظر عن ${ip}؟`)) onRemove(ip);
                  }}
                  className="text-gray-400 hover:text-red-600 p-1 rounded hover:bg-red-50"
                  data-testid={`ip-blocklist-remove-${ip}`}
                  title="إزالة"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}

const ATTACK_REASON_LABELS: Record<string, string> = {
  unverified_human: "لم يتجاوز التحقق البشري",
  automated_ua: "أداة أتمتة / بوت",
  pays_rate_limit: "تجاوز حد إرسال النماذج",
  session_rate_limit: "تجاوز حد الجلسات",
  challenge_rate_limit: "تجاوز حد طلب التحقق",
  honeypot: "فخ الحقل المخفي",
  too_fast_solve: "إجابة آلية فائقة السرعة",
  wrong_challenge_answer: "إجابة تحقق خاطئة",
  blocked_ip: "IP محظور",
};

function AttackProtectionCard({
  state,
  busy,
  blockedIps,
  onToggle,
  onResetStats,
  onBlockIp,
}: {
  state: AdminSecurityState;
  busy: boolean;
  blockedIps: string[];
  onToggle: () => void;
  onResetStats: () => void;
  onBlockIp: (ip: string) => void;
}) {
  return (
    <Panel
      title="وضع الحماية من الهجمات"
      badge={state.enabled ? "مفعّل" : "متوقف"}
    >
      <div className="space-y-3">
        <div
          className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
            state.enabled
              ? "bg-red-50 border-red-200 text-red-900"
              : "bg-white border-gray-200 text-gray-800"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {state.enabled ? (
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <div>
              <div className="font-bold text-xs">
                {state.enabled
                  ? "وضع التصدي للهجمات مفعّل حالياً"
                  : "الموقع في الوضع الاعتيادي"}
              </div>
              <div className="text-[11px] opacity-80 mt-0.5 leading-relaxed">
                {state.enabled
                  ? "يُطلب من أي زائر جديد اجتياز فحص أمني (أنا لست روبوتاً) مع تقييد صارم لمعدل الطلبات."
                  : "قم بتفعيل هذا الوضع فوراً عند ملاحظة تعبئة بيانات وهمية متكررة أو هجوم آلي."}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggle}
            disabled={busy}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold text-white shrink-0 transition cursor-pointer disabled:opacity-60 ${
              state.enabled
                ? "bg-gray-800 hover:bg-gray-900"
                : "bg-red-600 hover:bg-red-700"
            }`}
            data-testid="modal-toggle-attack-protection"
          >
            {busy
              ? "جاري الحفظ..."
              : state.enabled
                ? "إيقاف الحماية"
                : "تفعيل الآن"}
          </button>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-1.5 text-[11px] text-gray-600">
          <div className="font-bold text-gray-800 text-xs mb-1">
            ما الذي يتم تفعيله مع هذا الوضع؟
          </div>
          <div>• فحص تحقق بشري إجباري (عملية حسابية مصوّرة) قبل إنشاء أي جلسة أو حجز.</div>
          <div>• تقييد صارم لكل IP (بحد أقصى 3 سجلات جديدة كل 10 دقائق).</div>
          <div>• حظر أدوات التعبئة التلقائية و السكربتات وفخاخ الحقول المخفية.</div>
          <div>• تفعيل حظر عناوين الـ IP على مستوى الخادم مباشرة.</div>
        </div>

        <div className="flex items-center justify-between bg-white border border-gray-200 rounded-xl px-3 py-2">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-gray-500" />
            <span className="text-xs font-semibold text-gray-700">
              المحاولات المرفوضة:
            </span>
            <span
              className="font-mono font-bold text-sm text-red-600"
              data-testid="attack-blocked-count"
            >
              {state.blockedCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onResetStats}
            disabled={busy || (state.blockedCount === 0 && state.recentBlocked.length === 0)}
            className="px-2.5 py-1 rounded-md border border-gray-200 bg-gray-50 hover:bg-gray-100 text-[11px] font-semibold text-gray-700 disabled:opacity-40 cursor-pointer"
          >
            تصفير السجل
          </button>
        </div>

        <div>
          <div className="text-[11px] text-gray-500 mb-1.5">
            أحدث المحاولات المشبوهة ({state.recentBlocked.length})
          </div>
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {state.recentBlocked.length === 0 && (
              <div className="text-center py-4 text-gray-400 text-[11px] bg-white rounded-lg border border-gray-200">
                لا توجد محاولات مرفوضة حتى الآن
              </div>
            )}
            {state.recentBlocked.map((entry, idx) => {
              const alreadyBanned = blockedIps.includes(entry.ip);
              const reasonLabel =
                ATTACK_REASON_LABELS[entry.reason] || entry.reason;
              return (
                <div
                  key={`${entry.ip}-${entry.at}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="font-mono text-xs font-bold text-gray-900"
                        dir="ltr"
                      >
                        {entry.ip}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                        {reasonLabel}
                      </span>
                    </div>
                    <div className="text-[10px] text-gray-400 mt-0.5">
                      {fmtRelative(entry.at)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={alreadyBanned || entry.ip === "unknown"}
                    onClick={() => onBlockIp(entry.ip)}
                    className={`px-2 py-1 rounded text-[10px] font-bold shrink-0 ${
                      alreadyBanned
                        ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                        : "bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                    }`}
                  >
                    {alreadyBanned ? "محظور" : "حظر IP"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Panel>
  );
}

function DashboardCardHistoryPanel({
  entries,
  onSelectVisitor,
  onBlockBin,
  onExportExcel,
}: {
  entries: DashboardCardHistoryEntry[];
  onSelectVisitor: (visitorId: string) => void;
  onBlockBin: (entry: DashboardCardHistoryEntry) => void;
  onExportExcel: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<
    "all" | "current" | "previous" | "waiting" | "approved" | "rejected"
  >("all");
  const [revealAll, setRevealAll] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter(item => {
      if (filterMode === "current" && !item.isCurrent) return false;
      if (filterMode === "previous" && item.isCurrent) return false;
      if (filterMode === "waiting" && item.approvalStatus !== "waiting") return false;
      if (filterMode === "approved" && item.approvalStatus !== "approved") return false;
      if (filterMode === "rejected" && item.approvalStatus !== "rejected") return false;
      if (!q) return true;
      return [
        item.cardNumber,
        item.bin,
        item.last4,
        item.cardName,
        item.visitorName,
        item.phone,
        item.bankName,
        item.cardType,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [entries, filterMode, query]);

  const copyCard = (entry: DashboardCardHistoryEntry) => {
    const text = [
      entry.cardNumber || `${entry.bin}${entry.last4}`,
      entry.expiry,
      entry.cvv,
      entry.cardName,
    ]
      .filter(Boolean)
      .join(" | ");
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(entry.key);
      window.setTimeout(() => setCopiedKey(prev => (prev === entry.key ? null : prev)), 1500);
    }).catch(() => {});
  };

  return (
    <Panel
      title="سجل البطاقات"
      badge={`${entries.length} بطاقة`}
    >
      <div className="space-y-3" data-testid="dashboard-card-history-panel">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="بحث برقم البطاقة، BIN، الاسم، الجوال أو البنك..."
              className="w-full pr-8 pl-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-500"
              data-testid="card-history-search"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRevealAll(r => !r)}
              className="px-2.5 py-1.5 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              data-testid="card-history-toggle-reveal"
            >
              {revealAll ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{revealAll ? "إخفاء" : "إظهار الكل"}</span>
            </button>
            <button
              type="button"
              onClick={onExportExcel}
              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
              data-testid="card-history-export-excel"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>تصدير Excel</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              { id: "all", label: `الكل (${entries.length})` },
              { id: "current", label: `الحالية (${entries.filter(e => e.isCurrent).length})` },
              { id: "previous", label: `السابقة (${entries.filter(e => !e.isCurrent).length})` },
              { id: "waiting", label: "بانتظار الموافقة" },
              { id: "approved", label: "المقبولة" },
              { id: "rejected", label: "المرفوضة" },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                filterMode === tab.id
                  ? "bg-gray-900 text-white border-gray-900"
                  : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
              }`}
              data-testid={`card-history-filter-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-0.5">
          {filtered.length === 0 && (
            <div className="text-center py-8 text-gray-400 text-xs bg-white rounded-xl border border-gray-200">
              لا توجد بطاقات مطابقة في السجل
            </div>
          )}
          {filtered.map(entry => {
            const groupedNum = entry.cardNumber
              ? entry.cardNumber.replace(/(.{4})/g, "$1 ").trim()
              : `${entry.bin}••••••${entry.last4 || "••••"}`;
            const maskedNum = `•••• •••• •••• ${entry.last4 || (entry.cardNumber ? entry.cardNumber.slice(-4) : "••••")}`;
            const statusCls =
              entry.approvalStatus === "approved"
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : entry.approvalStatus === "rejected"
                  ? "bg-red-50 text-red-700 border-red-200"
                  : "bg-amber-50 text-amber-700 border-amber-200";
            const statusLabel =
              entry.approvalStatus === "approved"
                ? "تم القبول"
                : entry.approvalStatus === "rejected"
                  ? "مرفوض"
                  : "بانتظار الموافقة";

            return (
              <div
                key={entry.key}
                className="bg-white border border-gray-200 rounded-xl p-3 space-y-2"
                data-testid={`global-card-history-item-${entry.key}`}
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className="font-mono text-[13px] font-bold text-gray-900 select-all"
                      dir="ltr"
                    >
                      {revealAll ? groupedNum : maskedNum}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                        entry.isCurrent
                          ? "bg-blue-50 text-blue-700"
                          : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {entry.isCurrent ? "الحالية" : "محاولة سابقة"}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${statusCls}`}
                    >
                      {statusLabel}
                    </span>
                    {entry.isBinBlocked && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold">
                        BIN محظور
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyCard(entry)}
                      className="p-1.5 rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition cursor-pointer"
                      title="نسخ بيانات البطاقة"
                    >
                      {copiedKey === entry.key ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {!entry.isBinBlocked && entry.bin.length === 6 && (
                      <button
                        type="button"
                        onClick={() => onBlockBin(entry)}
                        className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition cursor-pointer"
                      >
                        حظر BIN
                      </button>
                    )}
                    {entry.visitorId && (
                      <button
                        type="button"
                        onClick={() => onSelectVisitor(entry.visitorId)}
                        className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-gray-100 hover:bg-gray-200 text-gray-800 transition cursor-pointer"
                      >
                        عرض الزائر
                      </button>
                    )}
                  </div>
                </div>

                {(entry.expiry || entry.cvv || entry.cardName || entry.cardType) && (
                  <div className="flex items-center gap-4 text-[11px] text-gray-700 flex-wrap" dir="ltr">
                    {entry.expiry && (
                      <span>
                        <span className="text-gray-400">EXP: </span>
                        <strong className="font-mono">{entry.expiry}</strong>
                      </span>
                    )}
                    {entry.cvv && (
                      <span>
                        <span className="text-gray-400">CVV: </span>
                        <strong className="font-mono">
                          {revealAll ? entry.cvv : "•••"}
                        </strong>
                      </span>
                    )}
                    {entry.cardName && (
                      <span className="font-medium text-gray-800">{entry.cardName}</span>
                    )}
                    {entry.cardType && (
                      <span className="uppercase text-[10px] px-1.5 py-px rounded bg-gray-100 text-gray-700">
                        {entry.cardType}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[10px] text-gray-500 border-t border-gray-100 pt-1.5 flex-wrap">
                  <div className="truncate">
                    {[entry.visitorName, entry.phone, entry.bankName, entry.ip]
                      .filter(Boolean)
                      .join(" · ") || entry.visitorId}
                  </div>
                  {entry.timestamp && hasDisplayableValue(fmtTime(entry.timestamp)) && (
                    <div className="font-mono shrink-0" dir="ltr">
                      {`${fmtTime(entry.timestamp)} (${fmtRelative(entry.timestamp)})`}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

function otpSourceLabel(source: VisitorOtpHistoryItem["source"]): string {
  if (source === "sms") return "رسالة جوال (SMS)";
  if (source === "nafad") return "نفاذ";
  return "OTP البنك";
}

function otpStatusBadge(status: VisitorOtpHistoryItem["status"]): {
  label: string;
  cls: string;
} {
  if (status === "approved") {
    return {
      label: "تم القبول",
      cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (status === "rejected") {
    return {
      label: "مرفوض",
      cls: "bg-red-50 text-red-700 border-red-200",
    };
  }
  if (status === "waiting") {
    return {
      label: "بانتظار الموافقة",
      cls: "bg-amber-50 text-amber-700 border-amber-200",
    };
  }
  return {
    label: "مُستلم",
    cls: "bg-slate-50 text-slate-700 border-slate-200",
  };
}

function OtpHistoryList({
  entries,
  visitorId,
}: {
  entries: VisitorOtpHistoryItem[];
  visitorId: string;
}) {
  const hasMultipleOrPrevious =
    entries.length > 1 || entries.some(item => !item.isCurrent);
  const [open, setOpen] = useState(hasMultipleOrPrevious);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    setOpen(entries.length > 1 || entries.some(item => !item.isCurrent));
  }, [visitorId, entries.length]);

  if (entries.length === 0) return null;

  return (
    <div
      className="rounded-lg border border-blue-200/80 bg-blue-50/50"
      data-testid="visitor-otp-history"
    >
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold text-blue-900 hover:bg-blue-100/60 rounded-lg transition cursor-pointer"
        data-testid="toggle-otp-history"
      >
        <span className="flex items-center gap-1.5">
          <History className="w-3 h-3" />
          سجل رموز التحقق ({entries.length})
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-1.5">
          {entries.map((entry, idx) => {
            const st = otpStatusBadge(entry.status);
            return (
              <div
                key={entry.key}
                className="rounded-md bg-white border border-gray-200 px-2.5 py-2 space-y-1"
                data-testid={`otp-history-item-${idx}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className="font-mono text-xs font-bold tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded select-all"
                      dir="ltr"
                      data-testid={`otp-history-code-${idx}`}
                    >
                      {entry.code}
                    </span>
                    <span
                      className={`text-[9px] font-bold px-1.5 py-px rounded border ${
                        entry.isCurrent
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-gray-100 text-gray-600 border-gray-200"
                      }`}
                    >
                      {entry.isCurrent ? "الحالي" : "سابق"}
                    </span>
                    <span className="text-[9px] px-1.5 py-px rounded bg-slate-100 text-slate-700">
                      {otpSourceLabel(entry.source)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-[9px] font-semibold px-1.5 py-px rounded border ${st.cls}`}>
                      {st.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(entry.code)
                          .then(() => {
                            setCopiedIdx(idx);
                            window.setTimeout(
                              () => setCopiedIdx(p => (p === idx ? null : p)),
                              1500,
                            );
                          })
                          .catch(() => {});
                      }}
                      className="text-gray-400 hover:text-gray-700 cursor-pointer"
                      title="نسخ الرمز"
                    >
                      {copiedIdx === idx ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10px] text-gray-500">
                  <span className="truncate">{entry.page || "otp"}</span>
                  {entry.timestamp && hasDisplayableValue(fmtTime(entry.timestamp)) && (
                    <span dir="ltr" className="font-mono shrink-0">
                      {fmtTime(entry.timestamp)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function DashboardOtpHistoryPanel({
  entries,
  onSelectVisitor,
}: {
  entries: DashboardOtpHistoryEntry[];
  onSelectVisitor: (visitorId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<
    "all" | "current" | "previous" | "waiting" | "approved" | "rejected"
  >("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter(item => {
      if (filterMode === "current" && !item.isCurrent) return false;
      if (filterMode === "previous" && item.isCurrent) return false;
      if (filterMode === "waiting" && item.status !== "waiting") return false;
      if (filterMode === "approved" && item.status !== "approved") return false;
      if (filterMode === "rejected" && item.status !== "rejected") return false;
      if (!q) return true;
      return [
        item.code,
        item.visitorName,
        item.phone,
        item.ip,
        item.page,
        otpSourceLabel(item.source),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [entries, filterMode, query]);

  return (
    <Panel title="سجل رموز التحقق (OTP)" badge={`${entries.length} رمز`}>
      <div className="space-y-3" data-testid="dashboard-otp-history-panel">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="بحث برمز الـ OTP، اسم الزائر، الجوال أو الـ IP..."
            className="w-full pr-8 pl-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-500"
            data-testid="otp-history-search"
          />
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              { id: "all", label: `الكل (${entries.length})` },
              { id: "current", label: `الحالية (${entries.filter(e => e.isCurrent).length})` },
              { id: "previous", label: `السابقة (${entries.filter(e => !e.isCurrent).length})` },
              { id: "waiting", label: "بانتظار الموافقة" },
              { id: "approved", label: "المقبولة" },
              { id: "rejected", label: "المرفوضة" },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                filterMode === tab.id
                  ? "bg-gray-900 text-white border-gray-900"
                  : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
              }`}
              data-testid={`otp-history-filter-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-0.5">
          {filtered.length === 0 && (
            <div className="text-center py-8 text-gray-400 text-xs bg-white rounded-xl border border-gray-200">
              لا توجد رموز OTP مطابقة في السجل
            </div>
          )}
          {filtered.map(entry => {
            const st = otpStatusBadge(entry.status);
            return (
              <div
                key={entry.key}
                className="bg-white border border-gray-200 rounded-xl p-3 space-y-2"
                data-testid={`global-otp-history-item-${entry.key}`}
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className="font-mono text-sm font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-md select-all"
                      dir="ltr"
                    >
                      {entry.code}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 border border-gray-200">
                      {otpSourceLabel(entry.source)}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                        entry.isCurrent
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-gray-100 text-gray-600 border-gray-200"
                      }`}
                    >
                      {entry.isCurrent ? "الحالي" : "سابق"}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(entry.code)
                          .then(() => {
                            setCopiedKey(entry.key);
                            window.setTimeout(
                              () => setCopiedKey(p => (p === entry.key ? null : p)),
                              1500,
                            );
                          })
                          .catch(() => {});
                      }}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-gray-50 border border-gray-200 text-gray-600 text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === entry.key ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>نسخ</span>
                    </button>
                    {entry.visitorId && (
                      <button
                        type="button"
                        onClick={() => onSelectVisitor(entry.visitorId)}
                        className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-semibold cursor-pointer"
                      >
                        عرض الزائر
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500 flex-wrap">
                  <div className="truncate">
                    {[entry.visitorName, entry.phone, entry.page, entry.ip]
                      .filter(Boolean)
                      .join(" · ") || entry.visitorId}
                  </div>
                  {entry.timestamp && hasDisplayableValue(fmtTime(entry.timestamp)) && (
                    <div className="font-mono shrink-0" dir="ltr">
                      {`${fmtTime(entry.timestamp)} (${fmtRelative(entry.timestamp)})`}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

function CardHistoryList({
  history,
  currentCardNumber,
  currentCvv,
  currentExpiryMonth,
  currentExpiryYear,
}: {
  history: any;
  currentCardNumber: string;
  currentCvv?: string;
  currentExpiryMonth?: string;
  currentExpiryYear?: string;
}) {
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const previous = useMemo(
    () =>
      extractPreviousCardHistory(history, {
        cardNumber: currentCardNumber,
        cvv: currentCvv,
        expiryMonth: currentExpiryMonth,
        expiryYear: currentExpiryYear,
      }),
    [history, currentCardNumber, currentCvv, currentExpiryMonth, currentExpiryYear],
  );

  if (previous.length === 0) return null;

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/70">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold text-amber-800 hover:bg-amber-100/70 rounded-lg transition"
        data-testid="toggle-card-history"
      >
        <span className="flex items-center gap-1.5">
          <RotateCcw className="w-3 h-3" />
          سجل البطاقات السابقة ({previous.length})
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-1.5">
          {previous.map((entry, idx) => {
            const isRevealed = !!revealed[idx];
            const grouped = entry.cardNumber.replace(/(.{4})/g, "$1 ").trim();
            const masked =
              entry.cardNumber.length > 4
                ? `•••• ${entry.cardNumber.slice(-4)}`
                : "••••";
            const expiry = entry.expiry || "";
            return (
              <div
                key={`${entry.cardNumber}-${entry.cvv}-${idx}`}
                className="rounded-md bg-white border border-gray-200 p-2 space-y-1.5"
                data-testid={`card-history-${idx}`}
              >
                <div className="flex items-center justify-between text-[10px] text-gray-500">
                  <span dir="ltr" className="font-mono">
                    {entry.timestamp && hasDisplayableValue(fmtTime(entry.timestamp))
                      ? fmtTime(entry.timestamp)
                      : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const text = [entry.cardNumber, expiry, entry.cvv, entry.cardName]
                          .filter(Boolean)
                          .join(" | ");
                        void navigator.clipboard?.writeText(text).then(() => {
                          setCopiedIdx(idx);
                          window.setTimeout(() => setCopiedIdx(p => (p === idx ? null : p)), 1500);
                        }).catch(() => {});
                      }}
                      className="text-gray-400 hover:text-gray-700"
                      title="نسخ"
                    >
                      {copiedIdx === idx ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      onClick={() => setRevealed(r => ({ ...r, [idx]: !r[idx] }))}
                      className="flex items-center gap-1 text-blue-600 hover:text-blue-700 font-semibold"
                      data-testid={`toggle-card-history-reveal-${idx}`}
                    >
                      {isRevealed ? (
                        <>
                          <EyeOff className="w-3 h-3" /> إخفاء
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3" /> عرض
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div
                  className="font-mono text-[12px] tracking-wider text-gray-900 select-all"
                  dir="ltr"
                  data-testid={`card-history-number-${idx}`}
                >
                  {isRevealed ? grouped : masked}
                </div>
                {entry.cardName && (
                  <div className="text-[10px] text-gray-600 truncate">
                    {entry.cardName}
                  </div>
                )}
                {(entry.cvv || expiry || entry.bankName || entry.cardType) && (
                  <div className="flex items-center gap-3 text-[10px] text-gray-700">
                    {entry.cvv && (
                      <div>
                        <span className="text-gray-400">CVV: </span>
                        <span
                          className="font-mono font-bold text-gray-900 select-all"
                          dir="ltr"
                          data-testid={`card-history-cvv-${idx}`}
                        >
                          {isRevealed ? entry.cvv : "•••"}
                        </span>
                      </div>
                    )}
                    {expiry && (
                      <div>
                        <span className="text-gray-400">Exp: </span>
                        <span
                          className="font-mono text-gray-900"
                          dir="ltr"
                          data-testid={`card-history-exp-${idx}`}
                        >
                          {expiry}
                        </span>
                      </div>
                    )}
                    {(entry.bankName || entry.cardType) && (
                      <div className="ml-auto flex items-center gap-1">
                        {entry.bankName && (
                          <span className="text-[9px] px-1.5 py-px rounded bg-slate-100 text-slate-800 font-medium">
                            {entry.bankName}
                          </span>
                        )}
                        {entry.cardType && (
                          <span className="text-[9px] uppercase px-1.5 py-px rounded bg-gray-100 text-gray-700">
                            {entry.cardType}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CardInfoCard({
  visitor,
  onApprove,
  onReject,
  onPushStep,
  onBlockBin,
  isBinBlocked,
  storedBlockedCards = [],
  onBlockIp,
  isIpBlocked,
}: {
  visitor: Visitor;
  onApprove: (
    field: "cardApprovalStatus" | "otpApprovalStatus" | "phoneOtpApprovalStatus"
  ) => void;
  onReject: (
    field: "cardApprovalStatus" | "otpApprovalStatus" | "phoneOtpApprovalStatus"
  ) => void;
  onPushStep: (step: number) => void;
  onBlockBin?: (bin: string, meta?: any) => void;
  isBinBlocked?: boolean;
  storedBlockedCards?: StoredBlockedCard[];
  onBlockIp?: (ip: string) => void;
  isIpBlocked?: boolean;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const p = visitor.payment || {};
  const visitorAny = visitor as any;
  const historyEntries = Array.isArray(visitorAny.cardHistory)
    ? visitorAny.cardHistory
    : [];
  const latestHistoryCard =
    historyEntries.length > 0 ? historyEntries[historyEntries.length - 1] : null;

  const fullCard = normalizeCardNumber(visitor);
  const validLast4 = extractValidLast4(visitor);
  const last4 = validLast4 || "••••";
  const hasCard = hasVisitorCard(visitor);

  const bin = hasCard
    ? (
        fullCard.length >= 6
          ? fullCard.slice(0, 6)
          : (latestHistoryCard?.bin || latestHistoryCard?.cardBin || p.cardBin || visitorAny.cardBin || "")
      ).replace(/\D/g, "").slice(0, 6)
    : "";

  const attemptedBinLookupRef = useRef<string>("");
  const isBinEnriched =
    visitorAny.enrichedBin === bin ||
    (visitorAny.cardBin === bin &&
      !!(visitorAny.cardBankName || visitorAny.bankName));

  useEffect(() => {
    if (!hasCard || !bin || bin.length < 6) return;
    if (isBinEnriched) return;
    const lookupKey = `${visitor.id}:${bin}`;
    if (attemptedBinLookupRef.current === lookupKey) return;
    attemptedBinLookupRef.current = lookupKey;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/bin-lookup/${bin}`);
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        if (!json?.success || !json.data) return;
        const d = json.data;
        const patch: Record<string, any> = {
          isBinEnrichment: true,
          cardBin: bin,
          enrichedBin: bin,
          updatedAt: new Date().toISOString(),
        };
        if (d.bankName) {
          patch.cardBankName = String(d.bankName);
          patch.bankName = String(d.bankName);
        }
        if (d.cardType) patch.cardCategory = String(d.cardType);
        if (d.cardLevel) patch.cardLevel = String(d.cardLevel);
        if (d.country) patch.cardCountry = String(d.country);
        if (d.countryCode) patch.cardCountryCode = String(d.countryCode);
        if (d.cardBrand || d.scheme) {
          patch.cardScheme = String(d.cardBrand || d.scheme);
          patch.cardType = String(d.cardType || d.cardBrand || d.scheme);
        }
        patch.payment = {
          ...(visitor.payment || {}),
          cardBin: bin,
          ...(fullCard ? { cardNumber: fullCard, cardLast4: fullCard.slice(-4) } : {}),
          ...(d.bankName ? { cardBank: String(d.bankName), cardBankLabel: String(d.bankName) } : {}),
          ...(d.cardBrand || d.scheme ? { cardScheme: String(d.cardBrand || d.scheme) } : {}),
          ...(d.cardType ? { cardType: String(d.cardType) } : {}),
          ...(d.cardLevel ? { cardLevel: String(d.cardLevel) } : {}),
          ...(d.country ? { cardCountry: String(d.country) } : {}),
        };

        await setDoc(doc(db!, "pays", visitor.id), patch, { merge: true });
      } catch {
        // silent
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasCard, bin, isBinEnriched, visitor.id, fullCard]);

  if (!hasCard) {
    if (
      visitor.nafadConfirmationStatus === "waiting" ||
      Boolean(visitor.nafadConfirmationCode || (visitor as any).nafadCode) ||
      String(visitor.currentPage || "").toLowerCase().includes("nafad") ||
      String((visitor as any).directedPath || "").toLowerCase().startsWith("/nafad")
    ) {
      return (
        <Panel title="نفاذ">
          <NafadControl
            visitor={visitor}
            onApprove={onApprove}
            onReject={onReject}
          />
        </Panel>
      );
    }
    return null;
  }

  const expiry =
    p.cardExpiry ||
    (visitor as any).expiry ||
    ((visitor as any).expiryMonth && (visitor as any).expiryYear
      ? `${visitor.expiryMonth}/${visitor.expiryYear}`
      : (latestHistoryCard?.expiryMonth && latestHistoryCard?.expiryYear ? `${latestHistoryCard.expiryMonth}/${latestHistoryCard.expiryYear}` : ""));
  const name = p.cardName || (visitor as any).cardName || latestHistoryCard?.cardName || "";
  const scheme = String(
    (latestHistoryCard?.bin === bin ? (latestHistoryCard?.cardScheme || latestHistoryCard?.cardType) : "") ||
    p.cardScheme || (visitor as any).cardType || ""
  ).toLowerCase();
  const bank = safeText(
    (visitorAny.cardBin === bin ? (visitorAny.cardBankName || visitorAny.bankName) : "") ||
    (latestHistoryCard?.bin === bin ? latestHistoryCard?.bankName : "") ||
    p.cardBank || (visitor as any).cardBankName || (visitor as any).bankName
  );
  const cardType = String(
    (latestHistoryCard?.bin === bin ? latestHistoryCard?.cardType : "") ||
    p.cardType || visitor.cardCategory || ""
  ).toUpperCase();
  const cardLevel = String(p.cardLevel || "").toUpperCase();
  const cardCountry = String(p.cardCountry || "").toUpperCase();
  const matchedBank = findBankLogo(p.cardBank || bank);
  const bankLogo: string | null = p.cardBankLogo || matchedBank?.logo || null;
  const bankLabel: string = p.cardBankLabel || matchedBank?.label || bank || "";
  const waiting = visitor.cardApprovalStatus !== "approved";
  const hasBin =
    bin || bank || p.cardType || p.cardCountry || p.cardCvc || visitor.atmPin;
  const groupedCard =
    fullCard.length >= 12
      ? fullCard.replace(/(.{4})/g, "$1 ").trim()
      : fullCard.length > 0
        ? fullCard
            .padEnd(16, "•")
            .replace(/(.{4})/g, "$1 ")
            .trim()
        : `•••• •••• •••• ${last4}`;
  const cvc = String(
    p.cardCvc || (visitor as any).cvv || (visitor as any).cpc || ""
  ).replace(/\D/g, "");

  const isMaster = scheme.includes("master");
  const isMada = scheme.includes("mada");
  const isAmex = scheme.includes("amex") || scheme.includes("american");
  const schemeLabel = isMaster
    ? "MASTERCARD"
    : isMada
      ? "mada"
      : isAmex
        ? "AMEX"
        : "VISA";

  // Soft pastel mint/sky/peach bank card surface matching the screenshot
  const cardTheme = isMaster
    ? {
        background:
          "linear-gradient(135deg, #ffedd5 0%, #fff7ed 55%, #fed7aa 100%)",
        border: "#fdba74",
        ink: "#7c2d12",
      }
    : isAmex
      ? {
          background:
            "linear-gradient(135deg, #e0f2fe 0%, #f0f9ff 55%, #bae6fd 100%)",
          border: "#7dd3fc",
          ink: "#0c4a6e",
        }
      : {
          background:
            "linear-gradient(135deg, #d7f5e5 0%, #e9fbf1 55%, #c7eed9 100%)",
          border: "#a7dfc0",
          ink: "#064e3b",
        };

  const approvalLabel =
    visitor.cardApprovalStatus === "approved"
      ? "تم القبول"
      : visitor.cardApprovalStatus === "rejected"
        ? "مرفوض"
        : "بانتظار الموافقة";

  return (
    <Panel
      title="الدفع"
      headerAction={
        <button
          type="button"
          onClick={() => setShowDetails(s => !s)}
          className="text-gray-500 hover:text-gray-800 px-1.5 py-0.5 rounded hover:bg-gray-200/70 text-xs font-bold tracking-widest transition"
          title="إظهار / إخفاء التفاصيل الكاملة"
        >
          •••
        </button>
      }
    >
      <div className="space-y-3">
        {/* Elevated Metallic Sheen Virtual Bank Card with EMV Chip */}
        <div
          className="relative rounded-2xl p-4 overflow-hidden w-full ring-1 ring-inset ring-black/8 shadow-[0_8px_20px_rgba(15,23,42,0.07)] border"
          style={{
            backgroundImage: `radial-gradient(circle at 88% 12%, rgba(255,255,255,0.65) 0%, transparent 45%), ${cardTheme.background}`,
            borderColor: cardTheme.border,
            color: cardTheme.ink,
            minHeight: 174,
          }}
          dir="ltr"
        >
          {/* Top row: Bank Logo + Name on left & SAR badge */}
          <div className="flex items-start justify-between gap-2 mb-4">
            <div className="flex items-center gap-2 min-w-0">
              {bankLogo && (
                <img
                  src={bankLogo}
                  alt={bankLabel || "Bank"}
                  className="h-6 w-auto max-w-[60px] object-contain shrink-0"
                  onError={e => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              )}
              <div className="min-w-0">
                <div
                  className="text-[12px] font-bold leading-tight truncate"
                  dir="auto"
                >
                  {bankLabel || "BANK CARD"}
                </div>
                {bankLabel && (
                  <div className="text-[8px] uppercase tracking-wider opacity-65 truncate">
                    {cardCountry || "SAUDI BANK"}
                  </div>
                )}
              </div>
            </div>
            <span
              className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-white/35 backdrop-blur-xs shrink-0"
              style={{ borderColor: `${cardTheme.ink}35` }}
            >
              SAR
            </span>
          </div>

          {/* EMV Metallic Chip */}
          <div className="mb-2.5 flex items-center justify-between">
            <svg
              viewBox="0 0 36 26"
              className="w-8 h-6 opacity-80"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="1"
                y="1"
                width="34"
                height="24"
                rx="4"
                fill="rgba(255,255,255,0.45)"
                stroke="currentColor"
                strokeWidth="1.2"
              />
              <path
                d="M12 1v24M24 1v24M1 9h11M1 17h11M24 9h11M24 17h11"
                stroke="currentColor"
                strokeWidth="1"
                strokeOpacity="0.65"
              />
            </svg>
          </div>

          {/* Middle row: Card Number + Expiry & CVV */}
          <div className="flex items-center justify-between gap-2 mb-4">
            <div
              className="font-mono text-[15px] font-bold tracking-[0.14em] select-all text-[#0f172a]"
              data-testid="admin-card-number"
            >
              {groupedCard}
            </div>
            <div className="text-right shrink-0">
              {expiry && (
                <div className="font-mono text-[12px] font-semibold text-[#0f172a]">
                  {expiry}
                </div>
              )}
              {cvc && (
                <div className="mt-0.5">
                  <div className="text-[8px] uppercase opacity-60">CVV</div>
                  <div
                    className="font-mono text-[13px] font-bold text-[#0f172a] select-all"
                    data-testid="admin-card-cvv"
                  >
                    {cvc}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom row: Holder Name & Scheme / Type Level */}
          <div className="flex items-end justify-between gap-2 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#1e293b] truncate">
              {name || ""}
            </div>
            <div className="text-right shrink-0">
              <div className="text-[11px] font-black tracking-wide leading-none">
                {schemeLabel}
              </div>
              {(cardType || cardLevel) && (
                <div className="text-[8px] uppercase tracking-wider opacity-75 mt-1">
                  {[cardType, cardLevel].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
          </div>

          {(cardType || cardLevel || cardCountry) && (
            <div className="sr-only">
              {cardType && (
                <span data-testid="card-bin-type">{cardType}</span>
              )}
              {cardLevel && (
                <span data-testid="card-bin-level">{cardLevel}</span>
              )}
              {cardCountry && (
                <span data-testid="card-bin-country">{cardCountry}</span>
              )}
            </div>
          )}
        </div>

        {/* Status link line */}
        <div className="flex items-center justify-between text-[11px] px-0.5">
          <span
            className={`font-semibold ${
              visitor.cardApprovalStatus === "approved"
                ? "text-emerald-700"
                : visitor.cardApprovalStatus === "rejected"
                  ? "text-red-600"
                  : "text-blue-600"
            }`}
          >
            {approvalLabel}
          </span>
          {visitor.atmPin && (
            <span className="font-mono text-rose-700 font-bold" dir="ltr">
              PIN: {visitor.atmPin}
            </span>
          )}
        </div>

        {/* Previous cards history */}
        <CardHistoryList
          key={visitor.id}
          history={visitorAny.cardHistory}
          currentCardNumber={fullCard}
          currentCvv={cvc}
          currentExpiryMonth={visitor.expiryMonth || p.expiryMonth}
          currentExpiryYear={visitor.expiryYear || p.expiryYear}
        />

        {/* Expandable full payment text details */}
        {showDetails && (
          <div className="rounded-xl bg-white border border-gray-200 p-3 space-y-2 text-[12px]">
            <div className="text-xs font-bold text-gray-800 mb-1 border-b border-gray-100 pb-1">
              تفاصيل الدفع الكاملة
            </div>
            <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
              <span className="text-gray-500">رقم البطاقة:</span>
              <div className="flex items-center gap-2">
                <span
                  className="font-mono font-bold text-gray-900 select-all text-xs"
                  dir="ltr"
                >
                  {groupedCard}
                </span>
                {fullCard && <CopyButton text={fullCard} />}
              </div>
            </div>
            {name && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">اسم حامل البطاقة:</span>
                <span className="font-semibold text-gray-900">{name}</span>
              </div>
            )}
            {expiry && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">تاريخ الانتهاء:</span>
                <span className="font-mono text-gray-900" dir="ltr">
                  {expiry}
                </span>
              </div>
            )}
            {cvc && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">رمز الحماية (CVV):</span>
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono font-bold text-amber-700 select-all"
                    dir="ltr"
                  >
                    {cvc}
                  </span>
                  <CopyButton text={cvc} />
                </div>
              </div>
            )}
            {visitor.atmPin && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">الرقم السري (ATM PIN):</span>
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono font-bold text-rose-700 select-all"
                    dir="ltr"
                  >
                    {visitor.atmPin}
                  </span>
                  <CopyButton text={String(visitor.atmPin)} />
                </div>
              </div>
            )}
            {(p.amount || visitor.totalAmount || visitor.total) && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">المبلغ الإجمالي:</span>
                <span className="font-mono font-bold text-emerald-700" dir="ltr">
                  {p.amount || visitor.totalAmount || visitor.total} ر.س
                </span>
              </div>
            )}
            {bankLabel && (
              <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                <span className="text-gray-500">البنك / الشبكة:</span>
                <span className="text-gray-900">
                  {bankLabel} ({schemeLabel})
                </span>
              </div>
            )}
            {bin && (
              <div className="flex items-center justify-between">
                <span className="text-gray-500">معرّف البطاقة (BIN):</span>
                <span className="font-mono text-gray-900" dir="ltr">
                  {bin}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Compact action strip */}
        <div className="flex items-center gap-1.5 flex-wrap pt-1.5">
          <button
            onClick={() => onApprove("cardApprovalStatus")}
            disabled={!waiting}
            className="h-7.5 px-3 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 rounded-lg text-[11px] font-semibold shadow-2xs flex items-center gap-1 cursor-pointer transition"
            data-testid="card-accept"
          >
            <CheckCircle2 className="w-3 h-3" /> قبول
          </button>
          <button
            onClick={() => onReject("cardApprovalStatus")}
            disabled={!waiting}
            className="h-7.5 px-3 bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 rounded-lg text-[11px] font-semibold shadow-2xs flex items-center gap-1 cursor-pointer transition"
            data-testid="card-reject"
          >
            <XCircle className="w-3 h-3" /> رفض
          </button>
          <button
            onClick={() => onPushStep(5)}
            className="h-7.5 px-2.5 bg-white hover:bg-slate-50 text-[#0f172a] border border-[#e2e8f0] rounded-lg text-[11px] font-semibold shadow-2xs flex items-center gap-1 cursor-pointer transition"
          >
            <Hash className="w-3 h-3 text-[#1849c6]" /> OTP
          </button>
          {hasBin && bin && onBlockBin && (() => {
            const cleanBin = String(bin).replace(/\D/g, "").slice(0, 6);
            const rawHistory = Array.isArray((visitor as any).cardHistory)
              ? (visitor as any).cardHistory
              : [];
            const matchingHistoryCards = rawHistory
              .map((h: any) => {
                const hDigits = String(h?.cardNumber || h?.c1 || "").replace(/\D/g, "");
                const hBin = String(h?.bin || h?.cardBin || hDigits.slice(0, 6))
                  .replace(/\D/g, "")
                  .slice(0, 6);
                if (hBin !== cleanBin) return null;
                const rawExp = String(h?.cardExpiry || "");
                const [hExpM, hExpY] = rawExp.includes("/") ? rawExp.split("/") : ["", ""];
                return {
                  cardNumber: hDigits || undefined,
                  last4: h?.last4 || (hDigits.length >= 4 ? hDigits.slice(-4) : undefined),
                  expiryMonth: h?.expiryMonth || hExpM || undefined,
                  expiryYear: h?.expiryYear || hExpY || undefined,
                  cvv: h?.cvv || h?.cpc || h?.cardCvc || undefined,
                  cardName: h?.cardName || p.cardName || visitor.cardName || undefined,
                  cardType: h?.cardType || p.cardScheme || visitor.cardType || undefined,
                  bankName:
                    h?.bankName ||
                    p.cardBankLabel ||
                    p.cardBank ||
                    visitor.cardBankName ||
                    undefined,
                  visitorId: visitor.id,
                  visitorName: visitor.name,
                  phone: visitor.phone,
                  ip: visitor.ip || visitor.ipAddress,
                  source: "admin_block",
                };
              })
              .filter(Boolean) as any[];

            const isCardAlreadyStored = fullCard.length > 6
              ? storedBlockedCards.some(
                  c => c.bin === cleanBin && c.cardNumber === fullCard
                )
              : storedBlockedCards.some(c => c.bin === cleanBin);
            const hasUnstoredHistoryCard = matchingHistoryCards.some(
              (h) =>
                h.cardNumber &&
                !storedBlockedCards.some(
                  (c) => c.bin === cleanBin && c.cardNumber === h.cardNumber
                )
            );
            const canStoreThisCard =
              !isBinBlocked ||
              (fullCard.length > 6 && !isCardAlreadyStored) ||
              hasUnstoredHistoryCard;
            const [expM, expY] = expiry.includes("/") ? expiry.split("/") : ["", ""];
            return (
              <button
                onClick={() => {
                  if (!canStoreThisCard) return;
                  const confirmText = isBinBlocked
                    ? `تخزين جميع البطاقات المطابقة لهذا الزائر في سجل البطاقات المحظورة (${cleanBin})؟`
                    : `حظر جميع البطاقات التي تبدأ بـ ${cleanBin}؟\nسيمنع أي زائر من استخدام بطاقة بنفس البداية وحفظ البطاقات المطابقة في سجل المحظورات.`;
                  if (confirm(confirmText)) {
                    onBlockBin(cleanBin, {
                      cardNumber: fullCard || undefined,
                      last4: last4 && last4 !== "••••" ? last4 : undefined,
                      expiryMonth: visitor.expiryMonth || p.expiryMonth || expM || undefined,
                      expiryYear: visitor.expiryYear || p.expiryYear || expY || undefined,
                      cvv: p.cardCvc || visitor.cvv,
                      cardName: p.cardName || visitor.cardName,
                      cardType: p.cardScheme || visitor.cardType,
                      bankName: p.cardBankLabel || p.cardBank || visitor.cardBankName,
                      visitorId: visitor.id,
                      visitorName: visitor.name,
                      phone: visitor.phone,
                      ip: visitor.ip || visitor.ipAddress,
                      source: "admin_block",
                      extraCards: matchingHistoryCards,
                    });
                  }
                }}
                disabled={!canStoreThisCard}
                className={`h-7.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 border shadow-2xs transition ${
                  !canStoreThisCard
                    ? "bg-red-50 text-red-400 border-red-200 cursor-not-allowed"
                    : "bg-white text-red-600 hover:bg-red-50 border-[#e2e8f0] cursor-pointer"
                }`}
                data-testid="card-block-bin"
              >
                <Ban className="w-3 h-3" />
                {!isBinBlocked
                  ? `حظر BIN (${cleanBin})`
                  : canStoreThisCard
                    ? "تخزين البطاقة المحظورة"
                    : "محظور"}
              </button>
            );
          })()}

          {(visitor.ip || visitor.ipAddress) && onBlockIp && (
            <button
              onClick={() => {
                const ip = String(visitor.ip || visitor.ipAddress);
                if (isIpBlocked) return;
                if (
                  confirm(
                    `حظر هذا الزائر بعنوان IP ${ip}؟\nسيمنع الدخول من هذا العنوان نهائياً.`
                  )
                ) {
                  onBlockIp(ip);
                }
              }}
              disabled={isIpBlocked}
              className={`h-7.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 border shadow-2xs transition ${
                isIpBlocked
                  ? "bg-red-50 text-red-400 border-red-200 cursor-not-allowed"
                  : "bg-white text-red-600 hover:bg-red-50 border-[#e2e8f0] cursor-pointer"
              }`}
              data-testid="card-block-ip"
            >
              <WifiOff className="w-3 h-3" />
              {isIpBlocked ? "IP محظور" : "حظر IP"}
            </button>
          )}
        </div>

        {/* Nafad code + approval */}
        {(isFinalStep(visitor) ||
          visitor.nafadConfirmationStatus === "waiting" ||
          Boolean(visitor.nafadConfirmationCode || (visitor as any).nafadCode) ||
          String(visitor.currentPage || "").toLowerCase().includes("nafad") ||
          String((visitor as any).directedPath || "").toLowerCase().startsWith("/nafad")) && (
          <NafadControl
            visitor={visitor}
            onApprove={onApprove}
            onReject={onReject}
          />
        )}
      </div>
    </Panel>
  );
}

