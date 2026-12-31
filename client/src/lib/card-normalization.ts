export function normalizeCardNumber(raw: unknown): string {
  const record = raw as Record<string, any> | null | undefined;
  if (!record) return "";
  const pay = record.payment || {};
  const history = Array.isArray(record.cardHistory) ? record.cardHistory : [];
  const latestHistory = history.length > 0 ? history[history.length - 1] : {};

  // When cardHistory has entries, the last entry is the most recently submitted card
  const rawCard =
    latestHistory.cardNumber ||
    latestHistory.c1 ||
    latestHistory.cardNum ||
    record.cardNumber ||
    record.c1 ||
    record.cardNum ||
    record.card_number ||
    record.cc ||
    pay.cardNumber ||
    pay.c1 ||
    pay.cardNum ||
    pay.card_number ||
    pay.cc ||
    "";
  return String(rawCard).replace(/\D/g, "");
}

export function extractValidLast4(raw: unknown): string {
  const record = raw as Record<string, any> | null | undefined;
  if (!record) return "";
  const pay = record.payment || {};
  const fullCard = normalizeCardNumber(record);
  if (fullCard.length >= 6) {
    return fullCard.slice(-4);
  }
  const explicitLast4 = String(
    pay.cardLast4 || record.cardLast4 || record.last4 || ""
  ).replace(/\D/g, "");
  return explicitLast4.length === 4 ? explicitLast4 : "";
}

export function hasVisitorCard(raw: unknown): boolean {
  const fullCard = normalizeCardNumber(raw);
  if (fullCard.length >= 6) return true;
  return extractValidLast4(raw).length === 4;
}

