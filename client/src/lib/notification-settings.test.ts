import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  getNotificationSettings,
  resetNotificationSettings,
  sanitizeNotificationSettings,
  shouldDisplayToastNotification,
  updateNotificationSettings,
} from "./notification-settings";
import { toast } from "@/hooks/use-toast";
import { Toaster } from "@/components/ui/toaster";
import {
  NotificationCustomizeDropdown,
  NotificationCustomizePanel,
} from "@/components/NotificationCustomizeDropdown";

describe("Notification enable / show / hide / customize settings", () => {
  beforeEach(() => {
    resetNotificationSettings();
  });

  it("sanitizes invalid or partial settings safely", () => {
    const clean = sanitizeNotificationSettings({
      enabled: false,
      showPopups: true,
      position: "invalid-corner",
      durationMs: 99999,
      compact: true,
      categories: { newCard: false },
    });

    expect(clean.enabled).toBe(false);
    expect(clean.showPopups).toBe(true);
    expect(clean.position).toBe(DEFAULT_NOTIFICATION_SETTINGS.position);
    expect(clean.durationMs).toBe(DEFAULT_NOTIFICATION_SETTINGS.durationMs);
    expect(clean.compact).toBe(true);
    expect(clean.categories.newCard).toBe(false);
    expect(clean.categories.newOtp).toBe(true);
  });

  it("suppresses toast creation when disabled, hidden, or category is turned off", () => {
    expect(shouldDisplayToastNotification("newCard")).toBe(true);

    updateNotificationSettings({ enabled: false });
    const disabledResult = toast.info("عنوان", "وصف", { category: "newCard" });
    expect(disabledResult.id).toBe("suppressed");

    updateNotificationSettings({ enabled: true, showPopups: false });
    const hiddenResult = toast.warning("تحذير", "وصف", { category: "newOtp" });
    expect(hiddenResult.id).toBe("suppressed");

    updateNotificationSettings({
      enabled: true,
      showPopups: true,
      categories: { newCard: false },
    });
    const catResult = toast.info("بطاقة", "تفاصيل", { category: "newCard" });
    expect(catResult.id).toBe("suppressed");

    const allowedResult = toast.info("نفاذ", "تفاصيل", { category: "newOtp" });
    expect(allowedResult.id).not.toBe("suppressed");
    allowedResult.dismiss();
  });

  it("renders Toaster with custom position/compact classes and hides immediately when disabled or hidden", () => {
    updateNotificationSettings({
      enabled: true,
      showPopups: true,
      position: "top-right",
      compact: true,
    });

    const created = toast.info("إشعار مخصص", "تجربة الموضع والحجم", {
      category: "adminActions",
    });

    const visibleHtml = renderToStaticMarkup(React.createElement(Toaster));
    expect(visibleHtml).toContain('data-testid="toast-container"');
    expect(visibleHtml).toContain("toast-pos-top-right");
    expect(visibleHtml).toContain("toast--compact");
    expect(visibleHtml).toContain("إشعار مخصص");

    updateNotificationSettings({ showPopups: false });
    const hiddenHtml = renderToStaticMarkup(React.createElement(Toaster));
    expect(hiddenHtml).toBe("");

    updateNotificationSettings({ showPopups: true, enabled: false });
    const disabledHtml = renderToStaticMarkup(React.createElement(Toaster));
    expect(disabledHtml).toBe("");

    created.dismiss();
  });

  it("renders quick toolbar toggles and full notification customize panel controls", () => {
    const settings = updateNotificationSettings({
      enabled: true,
      showPopups: false,
      position: "top-left",
      durationMs: 7000,
      compact: true,
      categories: { visitorActivity: false },
    });

    const triggerHtml = renderToStaticMarkup(
      React.createElement(NotificationCustomizeDropdown, {
        settings,
        onUpdate: () => {},
        onReset: () => {},
      })
    );
    expect(triggerHtml).toContain('data-testid="toggle-notifications-enabled"');
    expect(triggerHtml).toContain('data-testid="toggle-notifications-show-hide"');
    expect(triggerHtml).toContain('data-testid="open-notifications-customize"');
    expect(triggerHtml).toContain("4/5");

    const panelHtml = renderToStaticMarkup(
      React.createElement(NotificationCustomizePanel, {
        settings: getNotificationSettings(),
        onUpdate: () => {},
        onReset: () => {},
        onDismissAll: () => {},
      })
    );
    expect(panelHtml).toContain('data-testid="notifications-customize-popover"');
    expect(panelHtml).toContain('data-testid="notif-switch-enabled"');
    expect(panelHtml).toContain('data-testid="notif-switch-show-popups"');
    expect(panelHtml).toContain('data-testid="notif-cat-newCard"');
    expect(panelHtml).toContain('data-testid="notif-pos-top-left"');
    expect(panelHtml).toContain('data-testid="notif-dur-7000"');
    expect(panelHtml).toContain('data-testid="notif-compact-dense"');
    expect(panelHtml).toContain('data-testid="notif-test-toast-btn"');
    expect(panelHtml).toContain('data-testid="notif-dismiss-all-btn"');
  });
});
