import { describe, expect, it } from "vitest";
import { filterDashboardSidebarVisitors } from "./order-sidebar";
import { hasVisitorCard } from "./card-normalization";

describe("filterDashboardSidebarVisitors cards-only filter", () => {
  const visitors = [
    {
      id: "v-no-card",
      name: "No Card",
      updatedAt: "2026-01-01T10:00:00.000Z",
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
});
