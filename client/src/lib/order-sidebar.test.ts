import { describe, expect, it } from "vitest";
import { filterDashboardSidebarVisitors } from "./order-sidebar";
import { hasVisitorCard } from "./card-normalization";

describe("filterDashboardSidebarVisitors cards filter and ordering", () => {
  const visitors = [
    {
      id: "v-no-card-newest",
      name: "No Card",
      updatedAt: "2026-01-01T12:00:00.000Z",
    },
    {
      id: "v-with-card",
      name: "Has Card",
      cardNumber: "4111111111111111",
      updatedAt: "2026-01-01T11:00:00.000Z",
    },
    {
      id: "v-last4-card",
      name: "Last4 Card",
      payment: { cardLast4: "4242" },
      updatedAt: "2026-01-01T09:00:00.000Z",
    },
  ];

  const predicates = {
    isOnline: () => false,
    isWaiting: () => false,
    isCompleted: () => false,
    hasCard: hasVisitorCard,
  };

  it("filters to only visitors who submitted card details when filter is cards", () => {
    const result = filterDashboardSidebarVisitors(visitors, "cards", "", predicates);
    expect(result.map((v) => v.id)).toEqual(["v-with-card", "v-last4-card"]);
  });

  it("combines cards filter with search query", () => {
    const result = filterDashboardSidebarVisitors(visitors, "cards", "4242", predicates);
    expect(result.map((v) => v.id)).toEqual(["v-last4-card"]);
  });

  it("orders visitors with cards first while preserving recency within each group when sortBy is cards", () => {
    const result = filterDashboardSidebarVisitors(
      visitors,
      "all",
      "",
      predicates,
      "cards",
    );
    expect(result.map((v) => v.id)).toEqual([
      "v-with-card",
      "v-last4-card",
      "v-no-card-newest",
    ]);
  });

  it("orders strictly by updatedAt descending when sortBy is recent", () => {
    const result = filterDashboardSidebarVisitors(
      visitors,
      "all",
      "",
      predicates,
      "recent",
    );
    expect(result.map((v) => v.id)).toEqual([
      "v-no-card-newest",
      "v-with-card",
      "v-last4-card",
    ]);
  });
});
