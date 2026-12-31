import React, { useEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Eye,
  EyeOff,
  RotateCcw,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_DURATION_OPTIONS,
  NOTIFICATION_POSITION_LABELS,
  type NotificationCategory,
  type NotificationDurationMs,
  type NotificationPosition,
  type NotificationSettings,
} from "@/lib/notification-settings";
import { emitAdminCursorEvent } from "@/components/AdminLiveCursors";
import { AnchoredPortalPopover } from "@/components/AnchoredPortalPopover";
import { toast, useToast } from "@/hooks/use-toast";

function ToggleSwitch({
  checked,
  label,
  onChange,
  testId,
  disabled = false,
}: {
  checked: boolean;
  label: string;
  onChange: () => void;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      data-testid={testId}
      className="w-full flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg hover:bg-slate-50 transition text-right cursor-pointer disabled:opacity-50"
    >
      <span
        className={`text-xs font-medium whitespace-nowrap truncate ${
          checked ? "text-slate-900" : "text-slate-400"
        }`}
      >
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
          checked ? "bg-[#1849c6] justify-start" : "bg-slate-200 justify-end"
        }`}
      >
        <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs transition-transform" />
      </span>
    </button>
  );
}

export function NotificationCustomizePanel({
  settings,
  onUpdate,
  onReset,
  onDismissAll,
}: {
  settings: NotificationSettings;
  onUpdate: (
    patch: Partial<Omit<NotificationSettings, "categories">> & {
      categories?: Partial<Record<NotificationCategory, boolean>>;
    }
  ) => void;
  onReset: () => void;
  onDismissAll: () => void;
}) {
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const categoryKeys = Object.keys(
    NOTIFICATION_CATEGORY_LABELS
  ) as NotificationCategory[];
  const enabledCategoriesCount = categoryKeys.filter(
    (k) => settings.categories[k]
  ).length;

  const statusText = `${
    settings.enabled ? "مفعّلة" : "معطّلة"
  } · ${settings.showPopups ? "النوافذ ظاهرة" : "النوافذ مخفية"} · ${enabledCategoriesCount}/${categoryKeys.length} أنواع`;

  return (
    <div
      dir="rtl"
      className="w-80 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
      data-testid="notifications-customize-popover"
    >
      <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-slate-900 whitespace-nowrap">
            تخصيص الإشعارات
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            {statusText}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            onReset();
            setPreviewNotice(null);
            emitAdminCursorEvent({
              kind: "system",
              label: "إعادة ضبط الإشعارات",
            });
          }}
          className="text-[11px] text-[#1849c6] hover:underline flex items-center gap-1 font-medium cursor-pointer whitespace-nowrap shrink-0"
          data-testid="notifications-customize-reset"
        >
          <RotateCcw className="w-3 h-3" />
          إعادة الضبط
        </button>
      </div>

      <div className="p-2.5 max-h-[70vh] overflow-y-auto space-y-3">
        {/* Master enable & show/hide */}
        <div className="space-y-0.5 pb-2 border-b border-slate-100">
          <ToggleSwitch
            checked={settings.enabled}
            label="تفعيل الإشعارات (الكل)"
            testId="notif-switch-enabled"
            onChange={() => {
              const next = !settings.enabled;
              onUpdate({ enabled: next });
              setPreviewNotice(null);
              emitAdminCursorEvent({
                kind: "system",
                label: next ? "تفعيل الإشعارات" : "تعطيل الإشعارات",
              });
            }}
          />
          <ToggleSwitch
            checked={settings.showPopups}
            label="إظهار نوافذ التنبيه على الشاشة"
            testId="notif-switch-show-popups"
            onChange={() => {
              const next = !settings.showPopups;
              onUpdate({ showPopups: next });
              if (!next) onDismissAll();
              setPreviewNotice(null);
              emitAdminCursorEvent({
                kind: "system",
                label: next ? "إظهار نوافذ الإشعارات" : "إخفاء نوافذ الإشعارات",
              });
            }}
          />
        </div>

        {/* Categories */}
        <div className="space-y-0.5 pb-2 border-b border-slate-100">
          <div className="px-2 pb-1 text-[11px] font-semibold text-slate-500">
            أنواع الإشعارات
          </div>
          {categoryKeys.map((cat) => (
            <ToggleSwitch
              key={cat}
              checked={settings.categories[cat]}
              label={NOTIFICATION_CATEGORY_LABELS[cat]}
              testId={`notif-cat-${cat}`}
              disabled={!settings.enabled}
              onChange={() => {
                const next = !settings.categories[cat];
                onUpdate({ categories: { [cat]: next } });
                emitAdminCursorEvent({
                  kind: "system",
                  label: next ? `تفعيل: ${NOTIFICATION_CATEGORY_LABELS[cat]}` : `إخفاء: ${NOTIFICATION_CATEGORY_LABELS[cat]}`,
                });
              }}
            />
          ))}
        </div>

        {/* Extra alert channels */}
        <div className="space-y-0.5 pb-2 border-b border-slate-100">
          <div className="px-2 pb-1 text-[11px] font-semibold text-slate-500">
            قنوات التنبيه الإضافية
          </div>
          <ToggleSwitch
            checked={settings.rowGlow}
            label="إبراز صف الزائر عند التنبيه"
            testId="notif-channel-row-glow"
            disabled={!settings.enabled}
            onChange={() => onUpdate({ rowGlow: !settings.rowGlow })}
          />
          <ToggleSwitch
            checked={settings.tabTitlePulse}
            label="نبض عنوان المتصفح بالتنبيهات"
            testId="notif-channel-tab-pulse"
            disabled={!settings.enabled}
            onChange={() => onUpdate({ tabTitlePulse: !settings.tabTitlePulse })}
          />
          <ToggleSwitch
            checked={settings.soundNewCard}
            label="صوت عند تقديم بطاقة جديدة"
            testId="notif-channel-sound-card"
            disabled={!settings.enabled}
            onChange={() => onUpdate({ soundNewCard: !settings.soundNewCard })}
          />
          <ToggleSwitch
            checked={settings.soundVisitorActivity}
            label="صوت عند انتقال الزائر لصفحة حساسة"
            testId="notif-channel-sound-activity"
            disabled={!settings.enabled}
            onChange={() =>
              onUpdate({ soundVisitorActivity: !settings.soundVisitorActivity })
            }
          />
        </div>

        {/* Position, duration & density */}
        <div className="space-y-2.5 px-2 pb-1">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
              موضع نافذة الإشعار
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                Object.keys(NOTIFICATION_POSITION_LABELS) as NotificationPosition[]
              ).map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => onUpdate({ position: pos })}
                  data-testid={`notif-pos-${pos}`}
                  className={`py-1.5 px-2 rounded-md text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                    settings.position === pos
                      ? "bg-blue-50 text-[#1849c6] border-blue-200"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {NOTIFICATION_POSITION_LABELS[pos]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
              مدة الظهور
            </div>
            <div className="grid grid-cols-4 gap-1">
              {NOTIFICATION_DURATION_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    onUpdate({ durationMs: opt.value as NotificationDurationMs })
                  }
                  data-testid={`notif-dur-${opt.value}`}
                  className={`py-1.5 rounded-md text-[11px] font-semibold tabular-nums border transition cursor-pointer whitespace-nowrap ${
                    settings.durationMs === opt.value
                      ? "bg-blue-50 text-[#1849c6] border-blue-200"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
              حجم التنبيه
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => onUpdate({ compact: false })}
                data-testid="notif-compact-normal"
                className={`py-1.5 rounded-md text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                  !settings.compact
                    ? "bg-blue-50 text-[#1849c6] border-blue-200"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                عادي
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ compact: true })}
                data-testid="notif-compact-dense"
                className={`py-1.5 rounded-md text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                  settings.compact
                    ? "bg-blue-50 text-[#1849c6] border-blue-200"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                مضغوط
              </button>
            </div>
          </div>
        </div>

        {previewNotice && (
          <div className="mx-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            {previewNotice}
          </div>
        )}
      </div>

      <div className="px-3 py-2 bg-slate-50 border-t border-slate-100 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (!settings.enabled || !settings.showPopups) {
              setPreviewNotice(
                "الإشعارات معطّلة أو النوافذ مخفية حالياً — فعّلها لمعاينة الإشعار."
              );
              return;
            }
            setPreviewNotice(null);
            toast.info(
              "إشعار تجريبي",
              "تم تطبيق تخصيص الإشعارات بنجاح.",
              { forceShow: true }
            );
            emitAdminCursorEvent({
              kind: "system",
              label: "تجربة الإشعار",
            });
          }}
          data-testid="notif-test-toast-btn"
          className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#1849c6] hover:bg-[#133aa0] text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap"
        >
          <Send className="w-3 h-3" />
          إشعار تجريبي
        </button>
        <button
          type="button"
          onClick={() => {
            onDismissAll();
            setPreviewNotice(null);
          }}
          data-testid="notif-dismiss-all-btn"
          className="py-1.5 px-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
        >
          <X className="w-3 h-3" />
          إخفاء الكل
        </button>
      </div>
    </div>
  );
}

export function NotificationCustomizeDropdown({
  settings,
  onUpdate,
  onReset,
}: {
  settings: NotificationSettings;
  onUpdate: (
    patch: Partial<Omit<NotificationSettings, "categories">> & {
      categories?: Partial<Record<NotificationCategory, boolean>>;
    }
  ) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const { dismiss } = useToast();

  const categoryKeys = Object.keys(
    NOTIFICATION_CATEGORY_LABELS
  ) as NotificationCategory[];
  const disabledCount = categoryKeys.filter((k) => !settings.categories[k]).length;

  return (
    <div className="relative flex items-center gap-0.5 shrink-0">
      {/* Quick Enable / Disable */}
      <button
        type="button"
        onClick={() => {
          const next = !settings.enabled;
          onUpdate({ enabled: next });
          if (!next) dismiss();
          emitAdminCursorEvent({
            kind: "system",
            label: next ? "تفعيل الإشعارات" : "تعطيل الإشعارات",
          });
        }}
        title={settings.enabled ? "تعطيل الإشعارات" : "تفعيل الإشعارات"}
        aria-pressed={settings.enabled}
        data-testid="toggle-notifications-enabled"
        className={`w-7 h-7 rounded-lg flex items-center justify-center transition cursor-pointer ${
          settings.enabled
            ? "text-emerald-600 hover:bg-emerald-50"
            : "text-red-500 bg-red-50/70 hover:bg-red-100/70"
        }`}
      >
        {settings.enabled ? (
          <Bell className="w-4 h-4" />
        ) : (
          <BellOff className="w-4 h-4" />
        )}
      </button>

      {/* Quick Show / Hide */}
      <button
        type="button"
        onClick={() => {
          const next = !settings.showPopups;
          onUpdate({ showPopups: next });
          if (!next) dismiss();
          emitAdminCursorEvent({
            kind: "system",
            label: next ? "إظهار نوافذ الإشعارات" : "إخفاء نوافذ الإشعارات",
          });
        }}
        title={
          settings.showPopups
            ? "إخفاء نوافذ الإشعارات"
            : "إظهار نوافذ الإشعارات"
        }
        aria-pressed={settings.showPopups}
        data-testid="toggle-notifications-show-hide"
        className={`w-7 h-7 rounded-lg flex items-center justify-center transition cursor-pointer ${
          settings.showPopups && settings.enabled
            ? "text-blue-600 hover:bg-blue-50"
            : "text-slate-400 hover:bg-slate-100"
        }`}
      >
        {settings.showPopups ? (
          <Eye className="w-4 h-4" />
        ) : (
          <EyeOff className="w-4 h-4" />
        )}
      </button>

      {/* Customize Notifications Popover Trigger */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="تخصيص الإشعارات"
        data-testid="open-notifications-customize"
        className={`h-7 px-1.5 rounded-lg flex items-center gap-1 transition cursor-pointer text-[11px] font-medium ${
          open
            ? "bg-blue-50 text-[#1849c6]"
            : "text-slate-600 hover:bg-slate-100"
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
        {disabledCount > 0 && (
          <span className="text-[10px] font-mono tabular-nums text-[#1849c6] font-bold">
            {categoryKeys.length - disabledCount}/{categoryKeys.length}
          </span>
        )}
      </button>

      <AnchoredPortalPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        align="right"
        width={320}
      >
        <NotificationCustomizePanel
          settings={settings}
          onUpdate={onUpdate}
          onReset={onReset}
          onDismissAll={() => dismiss()}
        />
      </AnchoredPortalPopover>
    </div>
  );
}
