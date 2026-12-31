import React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from "lucide-react"
import { useToast, type ToastSemanticType } from "@/hooks/use-toast"
import { useNotificationSettings } from "@/lib/notification-settings"

const TOAST_ICONS: Record<ToastSemanticType, typeof Info> = {
  success: CheckCircle2,
  info: Info,
  warning: AlertTriangle,
  error: XCircle,
}

export function Toaster() {
  const { toasts, dismiss } = useToast()
  const { settings } = useNotificationSettings()

  if (!settings.enabled || !settings.showPopups || toasts.length === 0) {
    return null
  }

  const isRightSide = settings.position.endsWith("right")
  const slideKeyframe = isRightSide ? "slideInRight" : "slideInLeft"

  return (
    <div
      id="toast"
      dir="rtl"
      aria-live="polite"
      aria-atomic="true"
      className={`toast-pos-${settings.position}`}
      data-testid="toast-container"
    >
      {toasts.map(({ id, title, description, action, type, variant, open, duration = 4500 }) => {
        const semanticType: ToastSemanticType =
          type || (variant === "destructive" ? "error" : "info")
        const Icon = TOAST_ICONS[semanticType]
        const delaySec = Math.max(0.5, (duration - 500) / 1000).toFixed(2)

        return (
          <div
            key={id}
            role="status"
            className={`toast toast--${semanticType}${settings.compact ? " toast--compact" : ""}`}
            style={{
              animation:
                open === false
                  ? "fadeOut linear 0.3s forwards"
                  : `${slideKeyframe} ease 0.3s, fadeOut linear 0.5s ${delaySec}s forwards`,
            }}
          >
            <div className="toast__icon" aria-hidden="true">
              <Icon className="w-6 h-6" />
            </div>
            <div className="toast__body">
              {title && <h3 className="toast__title">{title}</h3>}
              {description && <p className="toast__msg">{description}</p>}
              {action && <div className="mt-2">{action}</div>}
            </div>
            <button
              type="button"
              className="toast__close"
              onClick={() => dismiss(id)}
              aria-label="إغلاق التنبيه"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
