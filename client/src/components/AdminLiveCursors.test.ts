import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AdminLiveCursorOverlay,
  AdminPresenceIndicator,
  type AdminRealtimeEvent,
  type RemoteAdminCursor,
} from "./AdminLiveCursors";

describe("AdminLiveCursors real-time event rendering", () => {
  const now = Date.now();

  const remoteEvent: AdminRealtimeEvent = {
    id: "evt-remote-1",
    kind: "approve",
    label: "قبول البطاقة",
    target: "سالم العتيبي",
    visitorId: "vis-1",
    at: now - 500,
    x: 0.45,
    y: 0.35,
    connectionId: "ws-remote-1",
    adminName: "أحمد",
    adminColor: "#2563eb",
  };

  const localEvent: AdminRealtimeEvent = {
    id: "evt-local-1",
    kind: "otp",
    label: "إرسال رمز نفاذ",
    target: "42",
    visitorId: "vis-2",
    at: now - 200,
    x: 0.5,
    y: 0.5,
  };

  const remoteAdmin: RemoteAdminCursor = {
    connectionId: "ws-remote-1",
    userId: "user-1",
    email: "ahmed@example.com",
    name: "أحمد",
    color: "#2563eb",
    x: 0.45,
    y: 0.35,
    visible: true,
    selectedVisitorId: "vis-1",
    hovering: null,
    updatedAt: now,
    lastEvent: remoteEvent,
    recentEvents: [remoteEvent],
  };

  it("renders remote admin event callout, visitor name, and local cursor event badge when enabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminLiveCursorOverlay, {
        admins: [remoteAdmin],
        show: true,
        showEventsOnCursor: true,
        localEvent,
        visitorNamesById: {
          "vis-1": "سالم العتيبي",
          "vis-2": "نورة القحطاني",
        },
      })
    );

    expect(html).toContain("أحمد");
    expect(html).toContain("سالم العتيبي");
    expect(html).toContain("قبول البطاقة");
    expect(html).toContain('data-testid="local-cursor-realtime-event"');
    expect(html).toContain("إرسال رمز نفاذ");
  });

  it("hides cursor event callouts when showEventsOnCursor is disabled", () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminLiveCursorOverlay, {
        admins: [remoteAdmin],
        show: true,
        showEventsOnCursor: false,
        localEvent,
        visitorNamesById: { "vis-1": "سالم العتيبي" },
      })
    );

    expect(html).toContain("أحمد");
    expect(html).not.toContain("قبول البطاقة");
    expect(html).not.toContain('data-testid="local-cursor-realtime-event"');
  });

  it("renders presence trigger tooltip with latest admin realtime event", () => {
    const html = renderToStaticMarkup(
      React.createElement(AdminPresenceIndicator, {
        connected: true,
        realtimeEnabled: true,
        selfAdmin: null,
        allAdmins: [remoteAdmin],
        otherAdmins: [remoteAdmin],
        recentEvents: [remoteEvent],
        displayName: "مشرف",
        onUpdateDisplayName: () => {},
        showCursors: true,
        onToggleShowCursors: () => {},
        showEventsOnCursor: true,
        onToggleShowEventsOnCursor: () => {},
      })
    );

    expect(html).toContain('data-testid="admin-live-presence-btn"');
    expect(html).toContain("آخر حدث: قبول البطاقة");
  });
});
