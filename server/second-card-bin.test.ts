import { describe, expect, it } from "vitest";
import { adaptVisitor } from "../client/src/pages/dashboard";
import { buildDashboardCardHistory } from "../client/src/lib/card-history";
import {
  extractValidLast4,
  hasVisitorCard,
  normalizeCardNumber,
} from "../client/src/lib/card-normalization";

describe("Second card BIN and enrichment updates", () => {
  it("normalizes to the second card number when cardHistory contains subsequent attempt", () => {
    const visitor = {
      id: "vis_123",
      cardNumber: "4111111111111111",
      cardBin: "411111",
      cardBankName: "VISA BANK",
      cardHistory: [
        {
          cardNumber: "4111111111111111",
          bin: "411111",
          bankName: "VISA BANK",
          cvv: "111",
        },
        {
          cardNumber: "5294150011223344",
          bin: "529415",
          bankName: "SNB ALAHLI",
          cvv: "222",
        },
      ],
    };

    const normalized = normalizeCardNumber(visitor);
    expect(normalized).toBe("5294150011223344");
  });

  it("adaptVisitor updates BIN, bank, scheme, and payment when second card is in cardHistory", () => {
    const rawVisitor = {
      id: "visitor_abc",
      name: "Khalid",
      cardNumber: "4111111111111111",
      cardBin: "411111",
      cardBankName: "VISA OLD BANK",
      cardType: "visa",
      cardHistory: [
        {
          cardNumber: "4111111111111111",
          bin: "411111",
          bankName: "VISA OLD BANK",
          cardScheme: "visa",
          cardType: "credit",
          cvv: "111",
          timestamp: "2026-12-01T10:00:00.000Z",
        },
        {
          cardNumber: "5294150099887766",
          bin: "529415",
          bankName: "Al Rajhi Bank",
          cardScheme: "mada",
          cardType: "debit",
          cvv: "999",
          expiryMonth: "08",
          expiryYear: "2029",
          timestamp: "2026-12-01T10:05:00.000Z",
        },
      ],
    };

    const adapted = adaptVisitor(rawVisitor);
    expect(adapted.payment.cardNumber).toBe("5294150099887766");
    expect(adapted.payment.cardBin).toBe("529415");
    expect(adapted.payment.cardLast4).toBe("7766");
    expect(adapted.payment.cardBank).toBe("Al Rajhi Bank");
    expect(adapted.payment.cardScheme).toBe("mada");
    expect(adapted.payment.cardCvc).toBe("999");
  });

  it("buildDashboardCardHistory presents both cards with their respective BINs and bank names", () => {
    const visitor = {
      id: "visitor_1",
      name: "Sarah",
      payment: {
        cardNumber: "5294150099887766",
        cardBin: "529415",
        cardBank: "Al Rajhi Bank",
        cardScheme: "mada",
      },
      cardHistory: [
        {
          cardNumber: "4111111111111111",
          bin: "411111",
          bankName: "First Bank",
          cvv: "123",
          expiryMonth: "01",
          expiryYear: "2027",
          timestamp: "2026-12-01T09:00:00.000Z",
        },
        {
          cardNumber: "5294150099887766",
          bin: "529415",
          bankName: "Al Rajhi Bank",
          cvv: "456",
          expiryMonth: "08",
          expiryYear: "2029",
          timestamp: "2026-12-01T09:10:00.000Z",
        },
      ],
    };

    const history = buildDashboardCardHistory([visitor]);
    expect(history.length).toBe(2);

    const activeCard = history.find((h) => h.isCurrent);
    const oldCard = history.find((h) => !h.isCurrent);

    expect(activeCard?.bin).toBe("529415");
    expect(activeCard?.bankName).toBe("Al Rajhi Bank");
    expect(oldCard?.bin).toBe("411111");
    expect(oldCard?.bankName).toBe("First Bank");
  });

  it("does not treat non-card visitors (number, placeholders, cardName, or nafad waiting) as having a card", () => {
    const nonCardVisitors = [
      {
        id: "vis_no_card_1",
        name: "Ali",
        phone: "0551234567",
        number: "0551234567",
        digits: "1234",
        card: "pending",
        cardName: "Ali",
        cardNumber: "•••• •••• •••• ••••",
        cardLast4: "••••",
        cardType: "visa",
        nafadConfirmationStatus: "waiting",
        currentPage: "booking",
      },
      {
        id: "vis_no_card_2",
        name: "Mona",
        number: 2,
        payment: { amount: 150, cardLast4: "----", cardNumber: "" },
        currentPage: "registration",
      },
    ];

    for (const raw of nonCardVisitors) {
      expect(normalizeCardNumber(raw)).toBe("");
      expect(extractValidLast4(raw)).toBe("");
      expect(hasVisitorCard(raw)).toBe(false);

      const adapted = adaptVisitor(raw);
      expect(hasVisitorCard(adapted)).toBe(false);
      expect(adapted.payment.cardNumber).toBeUndefined();
      expect(adapted.payment.cardLast4).toBeUndefined();
      expect(adapted.payment.cardBin).toBeUndefined();
      expect(adapted.payment.cardScheme).toBe("");
    }

    expect(buildDashboardCardHistory(nonCardVisitors)).toEqual([]);
  });
});

