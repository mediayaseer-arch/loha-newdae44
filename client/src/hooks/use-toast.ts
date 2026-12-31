import * as React from "react"

import type {
  ToastActionElement,
  ToastProps,
} from "@/components/ui/toast"
import {
  getNotificationSettings,
  shouldDisplayToastNotification,
  type NotificationCategory,
} from "@/lib/notification-settings"

const TOAST_LIMIT = 4
const TOAST_REMOVE_DELAY = 350
const DEFAULT_TOAST_DURATION = 4500

export type ToastSemanticType = "success" | "info" | "warning" | "error"

type ToasterToast = Omit<ToastProps, "title" | "type"> & {
  id: string
  title?: React.ReactNode
  description?: React.ReactNode
  action?: ToastActionElement
  type?: ToastSemanticType
  duration?: number
  category?: NotificationCategory
  forceShow?: boolean
}

const actionTypes = {
  ADD_TOAST: "ADD_TOAST",
  UPDATE_TOAST: "UPDATE_TOAST",
  DISMISS_TOAST: "DISMISS_TOAST",
  REMOVE_TOAST: "REMOVE_TOAST",
} as const

let count = 0

function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER
  return count.toString()
}

type ActionType = typeof actionTypes

type Action =
  | {
      type: ActionType["ADD_TOAST"]
      toast: ToasterToast
    }
  | {
      type: ActionType["UPDATE_TOAST"]
      toast: Partial<ToasterToast>
    }
  | {
      type: ActionType["DISMISS_TOAST"]
      toastId?: ToasterToast["id"]
    }
  | {
      type: ActionType["REMOVE_TOAST"]
      toastId?: ToasterToast["id"]
    }

interface State {
  toasts: ToasterToast[]
}

const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>()
const autoDismissTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

const clearAutoDismiss = (toastId: string) => {
  const timer = autoDismissTimeouts.get(toastId)
  if (timer) {
    clearTimeout(timer)
    autoDismissTimeouts.delete(toastId)
  }
}

const addToRemoveQueue = (toastId: string) => {
  clearAutoDismiss(toastId)
  if (toastTimeouts.has(toastId)) {
    return
  }

  const timeout = setTimeout(() => {
    toastTimeouts.delete(toastId)
    dispatch({
      type: "REMOVE_TOAST",
      toastId: toastId,
    })
  }, TOAST_REMOVE_DELAY)

  toastTimeouts.set(toastId, timeout)
}

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case "ADD_TOAST":
      return {
        ...state,
        toasts: [action.toast, ...state.toasts].slice(0, TOAST_LIMIT),
      }

    case "UPDATE_TOAST":
      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === action.toast.id ? { ...t, ...action.toast } : t
        ),
      }

    case "DISMISS_TOAST": {
      const { toastId } = action

      if (toastId) {
        addToRemoveQueue(toastId)
      } else {
        state.toasts.forEach((toast) => {
          addToRemoveQueue(toast.id)
        })
      }

      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === toastId || toastId === undefined
            ? {
                ...t,
                open: false,
              }
            : t
        ),
      }
    }
    case "REMOVE_TOAST":
      if (action.toastId === undefined) {
        return {
          ...state,
          toasts: [],
        }
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== action.toastId),
      }
  }
}

const listeners: Array<(state: State) => void> = []

let memoryState: State = { toasts: [] }

function dispatch(action: Action) {
  memoryState = reducer(memoryState, action)
  listeners.forEach((listener) => {
    listener(memoryState)
  })
}

type ToastInput = Omit<ToasterToast, "id">

function createToast({ duration, ...props }: ToastInput) {
  const settings = getNotificationSettings()
  const category = props.category ?? "adminActions"
  if (!props.forceShow && !shouldDisplayToastNotification(category, settings)) {
    return {
      id: "suppressed",
      dismiss: () => {},
      update: () => {},
    }
  }

  const effectiveDuration = duration ?? settings.durationMs ?? DEFAULT_TOAST_DURATION
  const id = genId()

  const update = (nextProps: ToasterToast) =>
    dispatch({
      type: "UPDATE_TOAST",
      toast: { ...nextProps, id },
    })
  const dismiss = () => dispatch({ type: "DISMISS_TOAST", toastId: id })

  dispatch({
    type: "ADD_TOAST",
    toast: {
      ...props,
      category,
      duration: effectiveDuration,
      id,
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss()
      },
    },
  })

  if (effectiveDuration > 0 && Number.isFinite(effectiveDuration)) {
    const timer = setTimeout(() => {
      autoDismissTimeouts.delete(id)
      dismiss()
    }, effectiveDuration)
    autoDismissTimeouts.set(id, timer)
  }

  return {
    id,
    dismiss,
    update,
  }
}

type ToastHelper = typeof createToast & {
  success: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) => ReturnType<typeof createToast>
  info: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) => ReturnType<typeof createToast>
  warning: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) => ReturnType<typeof createToast>
  error: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) => ReturnType<typeof createToast>
}

const toast: ToastHelper = Object.assign(createToast, {
  success: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) =>
    createToast({ title, description, type: "success", ...opts }),
  info: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) =>
    createToast({ title, description, type: "info", ...opts }),
  warning: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) =>
    createToast({ title, description, type: "warning", ...opts }),
  error: (title: React.ReactNode, description?: React.ReactNode, opts?: Partial<ToastInput>) =>
    createToast({ title, description, type: "error", ...opts }),
})

function useToast() {
  const [state, setState] = React.useState<State>(memoryState)

  React.useEffect(() => {
    listeners.push(setState)
    return () => {
      const index = listeners.indexOf(setState)
      if (index > -1) {
        listeners.splice(index, 1)
      }
    }
  }, [state])

  return {
    ...state,
    toast,
    dismiss: (toastId?: string) => dispatch({ type: "DISMISS_TOAST", toastId }),
  }
}

export { useToast, toast }
