export type CardHistoryApprovalStatus = "approved" | "rejected" | "waiting";

export interface DashboardCardHistoryEntry {
  key: string;
  visitorId: string;
  visitorName: string;
  phone: string;
  ip: string;
  cardNumber: string;
  bin: string;
  last4: string;
  expiryMonth: string;
  expiryYear: string;
  expiry: string;
  cvv: string;
  cardName: string;
  cardType: string;
  bankName: string;
  isCurrent: boolean;
  approvalStatus: CardHistoryApprovalStatus;
  isBinBlocked: boolean;
  timestamp: string;
}

function cleanDigits(value: unknown, maxLen: number): string {
  return String(value ?? "").replace(/\D/g, "").slice(0, maxLen);
}

function formatExpiry(mmRaw: unknown, yyRaw: unknown): {
  expiryMonth: string;
  expiryYear: string;
  expiry: string;
} {
  const mm = cleanDigits(mmRaw, 2);
  const yy = cleanDigits(yyRaw, 4);
  if (!mm || !yy) {
    return { expiryMonth: mm, expiryYear: yy, expiry: "" };
  }
  const paddedMm = mm.padStart(2, "0");
  const shortYy = yy.slice(-2).padStart(2, "0");
  return {
    expiryMonth: paddedMm,
    expiryYear: shortYy,
    expiry: `${paddedMm}/${shortYy}`,
  };
}

function resolveVisitorApproval(visitor: any): CardHistoryApprovalStatus {
  if (
    visitor?.cardApprovalStatus === "approved" ||
    visitor?.cardApproved === true ||
    visitor?.cardStatus === "approved"
  ) {
    return "approved";
  }
  if (
    visitor?.cardApprovalStatus === "rejected" ||
    visitor?.cardStatus === "rejected"
  ) {
    return "rejected";
  }
  return "waiting";
}

function isSameCardAttempt(
  a: { cardNumber: string; cvv: string; expiry: string },
  b: { cardNumber: string; cvv: string; expiry: string },
): boolean {
  if (!a.cardNumber || !b.cardNumber) return false;
  const sameNumber =
    a.cardNumber === b.cardNumber ||
    (a.cardNumber.length >= 6 &&
      b.cardNumber.length > a.cardNumber.length &&
      b.cardNumber.startsWith(a.cardNumber)) ||
    (b.cardNumber.length >= 6 &&
      a.cardNumber.length > b.cardNumber.length &&
      a.cardNumber.startsWith(b.cardNumber));
  if (!sameNumber) return false;
  const cvvCompatible = !a.cvv || !b.cvv || a.cvv === b.cvv;
  const expCompatible = !a.expiry || !b.expiry || a.expiry === b.expiry;
  return cvvCompatible && expCompatible;
}

export function extractPreviousCardHistory(
  history: unknown,
  currentCard: {
    cardNumber?: string;
    cvv?: string;
    expiryMonth?: string;
    expiryYear?: string;
  },
): Array<{
  cardNumber: string;
  bin: string;
  cvv: string;
  expiryMonth: string;
  expiryYear: string;
  expiry: string;
  cardName: string;
  cardType: string;
  bankName: string;
  timestamp: string;
}> {
  const entries = Array.isArray(history) ? history : [];
  const curNum = cleanDigits(currentCard.cardNumber, 19);
  const curCvv = cleanDigits(currentCard.cvv, 4);
  const curExpObj = formatExpiry(currentCard.expiryMonth, currentCard.expiryYear);
  const curSig = curNum ? { cardNumber: curNum, cvv: curCvv, expiry: curExpObj.expiry } : null;

  const normalized = entries
    .map((e: any) => {
      const cardNumber = cleanDigits(e?.cardNumber || e?.c1, 19);
      const cvv = cleanDigits(e?.cvv || e?.cpc || e?.cardCvc, 4);
      let expM = e?.expiryMonth;
      let expY = e?.expiryYear;
      if ((!expM || !expY) && typeof e?.cardExpiry === "string" && e.cardExpiry.includes("/")) {
        const [m, y] = e.cardExpiry.split("/");
        expM = expM || m;
        expY = expY || y;
      }
      const { expiryMonth, expiryYear, expiry } = formatExpiry(expM, expY);
      const bin = String(e?.bin || e?.cardBin || cardNumber.slice(0, 6)).slice(0, 6);
      return {
        cardNumber,
        bin,
        cvv,
        expiryMonth,
        expiryYear,
        expiry,
        cardName: String(e?.cardName || "").trim(),
        cardType: String(e?.cardType || e?.cardScheme || "").trim(),
        bankName: String(e?.bankName || e?.cardBankName || "").trim(),
        timestamp: typeof e?.timestamp === "string" ? e.timestamp : "",
      };
    })
    .filter((e) => e.cardNumber.length >= 6);

  // Drop exact or incomplete back-to-back duplicates and drop the final entry if it equals the active card
  const deduped: typeof normalized = [];
  for (const item of normalized) {
    const prev = deduped[deduped.length - 1];
    if (prev && isSameCardAttempt(prev, item)) {
      const preferItemCard = item.cardNumber.length >= prev.cardNumber.length;
      deduped[deduped.length - 1] = {
        ...prev,
        ...item,
        cardNumber: preferItemCard ? item.cardNumber : prev.cardNumber,
        bin: (preferItemCard ? item.bin : prev.bin) || prev.bin || item.bin,
        cvv: item.cvv || prev.cvv,
        expiryMonth: item.expiryMonth || prev.expiryMonth,
        expiryYear: item.expiryYear || prev.expiryYear,
        expiry: item.expiry || prev.expiry,
        cardName: item.cardName || prev.cardName,
        cardType: item.cardType || prev.cardType,
        bankName: item.bankName || prev.bankName,
        timestamp: item.timestamp || prev.timestamp,
      };
      continue;
    }
    deduped.push(item);
  }

  while (curSig && deduped.length > 0) {
    const last = deduped[deduped.length - 1];
    if (isSameCardAttempt(last, curSig)) {
      deduped.pop();
    } else {
      break;
    }
  }

  return deduped.reverse();
}

export function buildDashboardCardHistory(
  visitors: any[],
  blockedBins: string[] = [],
): DashboardCardHistoryEntry[] {
  const blockedSet = new Set(
    (blockedBins || []).map((b) => cleanDigits(b, 6)).filter((b) => b.length === 6),
  );
  const result: DashboardCardHistoryEntry[] = [];

  for (const v of visitors || []) {
    if (!v || typeof v !== "object") continue;
    const p = v.payment && typeof v.payment === "object" ? v.payment : {};
    const visitorId = String(v.id || "");
    const visitorName = String(v.name || v.visitorName || "").trim();
    const phone = String(v.phone || "").trim();
    const ip = String(v.ip || v.ipAddress || "").trim();
    const fallbackTs = String(v.updatedAt || v.createdDate || v.timestamp || "");
    const approvalStatus = resolveVisitorApproval(v);

    const historyEntries = Array.isArray(v.cardHistory) ? v.cardHistory : [];
    const latestHist = historyEntries.length > 0 ? historyEntries[historyEntries.length - 1] : null;

    const curNum = cleanDigits(
      p.cardNumber || p.c1 || v.cardNumber || v.c1 || latestHist?.cardNumber || latestHist?.c1,
      19
    );
    const curCvv = cleanDigits(p.cardCvc || p.cvv || p.cpc || v.cvv || v.cpc || latestHist?.cvv || latestHist?.cpc, 4);
    let curExpM = v.expiryMonth || p.expiryMonth || latestHist?.expiryMonth;
    let curExpY = v.expiryYear || p.expiryYear || latestHist?.expiryYear;
    if ((!curExpM || !curExpY) && typeof p.cardExpiry === "string" && p.cardExpiry.includes("/")) {
      const [m, y] = p.cardExpiry.split("/");
      curExpM = curExpM || m;
      curExpY = curExpY || y;
    }
    const curExpObj = formatExpiry(curExpM, curExpY);
    const curLast4 = (curNum.length >= 4 ? curNum.slice(-4) : "") || cleanDigits(p.cardLast4 || v.cardLast4 || v.last4, 4);
    const curBin = cleanDigits(curNum.length >= 6 ? curNum.slice(0, 6) : (p.cardBin || v.cardBin), 6);
    const curBank = String(
      p.cardBankLabel || p.cardBank || v.cardBankName || v.bankName ||
      (curBin && latestHist?.bin === curBin ? latestHist?.bankName : "") || ""
    ).trim();
    const curType = String(
      p.cardScheme || v.cardType ||
      (curBin && latestHist?.bin === curBin ? (latestHist?.cardType || latestHist?.cardScheme) : "") || ""
    ).trim();
    const curName = String(p.cardName || v.cardName || latestHist?.cardName || "").trim();

    const normalizedHistory: DashboardCardHistoryEntry[] = [];

    for (let idx = 0; idx < historyEntries.length; idx++) {
      const raw = historyEntries[idx];
      if (!raw || typeof raw !== "object") continue;
      const cardNumber = cleanDigits(raw.cardNumber || raw.c1, 19);
      if (cardNumber.length < 6) continue;
      const cvv = cleanDigits(raw.cvv || raw.cpc || raw.cardCvc, 4);
      let expM = raw.expiryMonth;
      let expY = raw.expiryYear;
      if ((!expM || !expY) && typeof raw.cardExpiry === "string" && raw.cardExpiry.includes("/")) {
        const [m, y] = raw.cardExpiry.split("/");
        expM = expM || m;
        expY = expY || y;
      }
      const expObj = formatExpiry(expM, expY);
      const bin = cardNumber.slice(0, 6);
      const last4 = cardNumber.length >= 4 ? cardNumber.slice(-4) : "";
      const ts = typeof raw.timestamp === "string" && raw.timestamp ? raw.timestamp : fallbackTs;

      const prev = normalizedHistory[normalizedHistory.length - 1];
      if (
        prev &&
        isSameCardAttempt(prev, { cardNumber, cvv, expiry: expObj.expiry })
      ) {
        const preferNewCard = cardNumber.length >= prev.cardNumber.length;
        normalizedHistory[normalizedHistory.length - 1] = {
          ...prev,
          cardNumber: preferNewCard ? cardNumber : prev.cardNumber,
          bin: (preferNewCard ? bin : prev.bin) || prev.bin,
          last4: (preferNewCard ? last4 : prev.last4) || prev.last4,
          cvv: cvv || prev.cvv,
          expiryMonth: expObj.expiryMonth || prev.expiryMonth,
          expiryYear: expObj.expiryYear || prev.expiryYear,
          expiry: expObj.expiry || prev.expiry,
          cardName: String(raw.cardName || prev.cardName || "").trim(),
          cardType: String(raw.cardType || raw.cardScheme || prev.cardType || "").trim(),
          bankName: String(raw.bankName || raw.cardBankName || prev.bankName || "").trim(),
          timestamp: ts || prev.timestamp,
        };
        continue;
      }

      normalizedHistory.push({
        key: `${visitorId}:hist:${idx}:${bin}:${last4}`,
        visitorId,
        visitorName,
        phone,
        ip,
        cardNumber,
        bin,
        last4,
        expiryMonth: expObj.expiryMonth,
        expiryYear: expObj.expiryYear,
        expiry: expObj.expiry,
        cvv,
        cardName: String(raw.cardName || curName || "").trim(),
        cardType: String(raw.cardType || raw.cardScheme || curType || "").trim(),
        bankName: String(raw.bankName || raw.cardBankName || (bin === curBin ? curBank : "") || "").trim(),
        isCurrent: false,
        approvalStatus: "rejected",
        isBinBlocked: blockedSet.has(bin),
        timestamp: ts,
      });
    }

    const hasCurCard = curNum.length >= 6 || (curBin.length === 6 && curLast4.length === 4);
    if (hasCurCard) {
      const lastHist = normalizedHistory[normalizedHistory.length - 1];
      if (
        lastHist &&
        curNum &&
        isSameCardAttempt(lastHist, {
          cardNumber: curNum,
          cvv: curCvv,
          expiry: curExpObj.expiry,
        })
      ) {
        lastHist.isCurrent = true;
        lastHist.approvalStatus = approvalStatus;
        lastHist.cardNumber = curNum.length >= lastHist.cardNumber.length ? curNum : lastHist.cardNumber;
        lastHist.cvv = curCvv || lastHist.cvv;
        lastHist.expiryMonth = curExpObj.expiryMonth || lastHist.expiryMonth;
        lastHist.expiryYear = curExpObj.expiryYear || lastHist.expiryYear;
        lastHist.expiry = curExpObj.expiry || lastHist.expiry;
        lastHist.bankName = curBank || lastHist.bankName;
        lastHist.cardType = curType || lastHist.cardType;
        lastHist.cardName = curName || lastHist.cardName;
        lastHist.timestamp = lastHist.timestamp || fallbackTs;
      } else {
        normalizedHistory.push({
          key: `${visitorId}:cur:${curBin}:${curLast4}`,
          visitorId,
          visitorName,
          phone,
          ip,
          cardNumber: curNum,
          bin: curBin,
          last4: curLast4,
          expiryMonth: curExpObj.expiryMonth,
          expiryYear: curExpObj.expiryYear,
          expiry: curExpObj.expiry,
          cvv: curCvv,
          cardName: curName,
          cardType: curType,
          bankName: curBank,
          isCurrent: true,
          approvalStatus,
          isBinBlocked: curBin.length === 6 && blockedSet.has(curBin),
          timestamp: fallbackTs,
        });
      }
    } else if (normalizedHistory.length > 0) {
      normalizedHistory[normalizedHistory.length - 1].isCurrent = true;
      normalizedHistory[normalizedHistory.length - 1].approvalStatus = approvalStatus;
    }

    result.push(...normalizedHistory);
  }

  return result.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) || 0 : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) || 0 : 0;
    if (tb !== ta) return tb - ta;
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return 0;
  });
}
