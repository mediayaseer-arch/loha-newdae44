import * as XLSX from "xlsx";
import { toast } from "@/hooks/use-toast";

const BLOCKED_SOURCE_LABELS: Record<string, string> = {
  admin_block: "حظر من لوحة التحكم",
  visitor_attempt: "محاولة دفع ببطاقة محظورة",
  manual: "إدخال يدوي",
};

export function exportBlockedCardsExcel(
  storedCards: any[],
  blockedBins: string[],
  visitors: any[]
) {
  const merged: any[] = [...storedCards];
  const seenKey = new Set(
    storedCards.map(c => `${c.bin}|${c.cardNumber || ""}|${c.visitorId || ""}`)
  );

  for (const v of visitors) {
    const p = v.payment || {};
    const num = String(
      p.cardNumber || p.c1 || v.cardNumber || v.c1 || ""
    ).replace(/\D/g, "");
    const bin = String(
      p.cardBin || v.cardBin || (num.length >= 6 ? num.slice(0, 6) : "")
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

    const hist = Array.isArray(v.cardHistory) ? v.cardHistory : [];
    for (let i = 0; i < hist.length; i++) {
      const h = hist[i];
      const hNum = String(h?.cardNumber || h?.c1 || "").replace(/\D/g, "");
      const hBin = String(
        h?.bin || h?.cardBin || (hNum.length >= 6 ? hNum.slice(0, 6) : "")
      )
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
        bankName:
          h?.bankName || p.cardBankLabel || p.cardBank || v.cardBankName || undefined,
        visitorId: v.id,
        visitorName: v.name || undefined,
        phone: v.phone || undefined,
        ip: v.ip || v.ipAddress || undefined,
        source: "admin_block",
        blockedAt: String(h?.timestamp || v.updatedAt || new Date().toISOString()),
      });
    }
  }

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
      "آخر 4 أرقام":
        c.last4 || (c.cardNumber && c.cardNumber.length >= 4 ? c.cardNumber.slice(-4) : "—"),
      "تاريخ الانتهاء": exp,
      CVV: c.cvv || "—",
      "اسم حامل البطاقة": c.cardName || "—",
      "نوع البطاقة": c.cardType || "—",
      البنك: c.bankName || "—",
      "اسم الزائر": c.visitorName || "—",
      "رقم الهاتف": c.phone || "—",
      "عنوان IP": c.ip || "—",
      المصدر: BLOCKED_SOURCE_LABELS[c.source] || c.source || "—",
      "تاريخ الحظر": new Date(c.blockedAt).toLocaleString("ar-SA"),
    };
  });

  const binRows = blockedBins.map((bin, idx) => ({
    "#": idx + 1,
    BIN: bin,
    "عدد السجلات المرتبطة": merged.filter(c => c.bin === bin).length,
  }));

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const ws = XLSX.utils.json_to_sheet(cardRows);
  XLSX.utils.book_append_sheet(wb, ws, "البطاقات المحظورة");
  if (binRows.length > 0) {
    const wsBins = XLSX.utils.json_to_sheet(binRows);
    XLSX.utils.book_append_sheet(wb, wsBins, "أكواد BIN");
  }
  XLSX.writeFile(wb, `blocked-cards-${new Date().toISOString().slice(0, 10)}.xlsx`);
  toast.success("تحميل البطاقات المحظورة", `تم تحميل ${merged.length} سجل في ملف Excel.`);
}
