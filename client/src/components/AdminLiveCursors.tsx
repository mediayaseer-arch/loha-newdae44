import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  MessageSquare,
  MousePointer2,
  Power,
  ShieldAlert,
  Sparkles,
  Trash2,
  User as UserIcon,
  Users,
  XCircle,
} from "lucide-react";
import {
  authRequestInit,
  getStoredAccessToken,
  getStoredAdminUser,
} from "@/lib/auth-transport";
import { AnchoredPortalPopover } from "@/components/AnchoredPortalPopover";

export type AdminCursorEventKind =
  | "select"
  | "approve"
  | "reject"
  | "redirect"
  | "block"
  | "delete"
  | "message"
  | "otp"
  | "copy"
  | "security"
  | "system"
  | "click";

export type AdminRealtimeEvent = {
  id: string;
  kind: AdminCursorEventKind;
  label: string;
  target?: string;
  visitorId?: string | null;
  at: number;
  x?: number;
  y?: number;
  connectionId?: string;
  adminName?: string;
  adminColor?: string;
};

export type EmitAdminCursorEventInput = {
  kind: AdminCursorEventKind;
  label: string;
  target?: string;
  visitorId?: string | null;
};

export type RemoteAdminCursor = {
  connectionId: string;
  userId: string;
  email: string;
  name: string;
  color: string;
  x: number;
  y: number;
  visible: boolean;
  selectedVisitorId: string | null;
  hovering: string | null;
  updatedAt: number;
  lastClickAt?: number;
  clickX?: number;
  clickY?: number;
  clickLabel?: string | null;
  lastEvent?: AdminRealtimeEvent | null;
  recentEvents?: AdminRealtimeEvent[];
};

const CURSOR_NAME_STORAGE_KEY = "admin.cursorDisplayName";
const SHOW_CURSORS_STORAGE_KEY = "admin.showLiveCursors";
const SHOW_CURSOR_EVENTS_STORAGE_KEY = "admin.showCursorEvents";
const ADMIN_CURSOR_EVENT_DOM_NAME = "diriyah:admin-cursor-event";
const WS_MOVE_THROTTLE_MS = 33;
const HTTP_MOVE_THROTTLE_MS = 150;
const HTTP_POLL_INTERVAL_MS = 450;
const CLICK_RIPPLE_MS = 750;
const REMOTE_EVENT_TTL_MS = 5000;
const LOCAL_EVENT_TTL_MS = 3200;
const MAX_LOCAL_RECENT_EVENTS = 25;

export function emitAdminCursorEvent(input: EmitAdminCursorEventInput) {
  if (typeof window === "undefined") return;
  if (!input?.label) return;
  window.dispatchEvent(
    new CustomEvent<EmitAdminCursorEventInput>(ADMIN_CURSOR_EVENT_DOM_NAME, {
      detail: input,
    })
  );
}

function getCursorEventMeta(kind: AdminCursorEventKind) {
  switch (kind) {
    case "approve":
      return {
        Icon: CheckCircle2,
        iconClass: "text-emerald-600",
        accentBorder: "border-emerald-200",
        dotClass: "bg-emerald-500",
      };
    case "reject":
      return {
        Icon: XCircle,
        iconClass: "text-red-600",
        accentBorder: "border-red-200",
        dotClass: "bg-red-500",
      };
    case "block":
      return {
        Icon: Ban,
        iconClass: "text-red-600",
        accentBorder: "border-red-200",
        dotClass: "bg-red-500",
      };
    case "delete":
      return {
        Icon: Trash2,
        iconClass: "text-red-600",
        accentBorder: "border-red-200",
        dotClass: "bg-red-500",
      };
    case "redirect":
      return {
        Icon: ArrowLeftRight,
        iconClass: "text-blue-600",
        accentBorder: "border-blue-200",
        dotClass: "bg-blue-600",
      };
    case "otp":
      return {
        Icon: KeyRound,
        iconClass: "text-amber-600",
        accentBorder: "border-amber-200",
        dotClass: "bg-amber-500",
      };
    case "message":
      return {
        Icon: MessageSquare,
        iconClass: "text-sky-600",
        accentBorder: "border-sky-200",
        dotClass: "bg-sky-500",
      };
    case "copy":
      return {
        Icon: Copy,
        iconClass: "text-violet-600",
        accentBorder: "border-violet-200",
        dotClass: "bg-violet-500",
      };
    case "select":
      return {
        Icon: UserIcon,
        iconClass: "text-slate-700",
        accentBorder: "border-slate-200",
        dotClass: "bg-slate-600",
      };
    case "security":
      return {
        Icon: ShieldAlert,
        iconClass: "text-amber-600",
        accentBorder: "border-amber-200",
        dotClass: "bg-amber-500",
      };
    case "click":
      return {
        Icon: MousePointer2,
        iconClass: "text-slate-600",
        accentBorder: "border-slate-200",
        dotClass: "bg-slate-500",
      };
    default:
      return {
        Icon: Sparkles,
        iconClass: "text-blue-600",
        accentBorder: "border-slate-200",
        dotClass: "bg-blue-500",
      };
  }
}

function formatEventAge(at: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec <= 1) return "الآن";
  if (sec < 60) return `منذ ${sec}ث`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `منذ ${min}د`;
  const hr = Math.floor(min / 60);
  return `منذ ${hr}س`;
}

function readInitialDisplayName(): string {
  if (typeof window === "undefined") return "Admin";
  try {
    const saved = localStorage.getItem(CURSOR_NAME_STORAGE_KEY)?.trim();
    if (saved) return saved.slice(0, 36);
  } catch {
    // ignore storage read error
  }
  const user = getStoredAdminUser();
  const localPart = String(user?.email || "").split("@")[0]?.trim();
  return localPart ? localPart.slice(0, 36) : "Admin";
}

function readElementInteractionLabel(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  const el = target.closest(
    "[data-cursor-label], button, [role='button'], a, input, select, textarea"
  ) as HTMLElement | null;
  if (!el) return null;
  const explicit = el.getAttribute("data-cursor-label")?.trim();
  if (explicit) return explicit.slice(0, 40);
  const title = el.getAttribute("title")?.trim() || el.getAttribute("aria-label")?.trim();
  if (title) return title.slice(0, 40);
  const text = el.innerText?.replace(/\s+/g, " ").trim();
  if (text && text.length <= 32) return text;
  return null;
}

function createTabConnectionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `tab_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `tab_${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
}

export function useAdminLiveCursors({
  selectedVisitorId,
  enabled = true,
}: {
  selectedVisitorId: string | null;
  enabled?: boolean;
}) {
  const [connected, setConnected] = useState(false);
  const [useHttpFallback, setUseHttpFallback] = useState(false);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [adminsById, setAdminsById] = useState<Record<string, RemoteAdminCursor>>({});
  const [recentEvents, setRecentEvents] = useState<AdminRealtimeEvent[]>([]);
  const [localEvent, setLocalEvent] = useState<AdminRealtimeEvent | null>(null);
  const [displayName, setDisplayName] = useState<string>(readInitialDisplayName);
  const [showCursors, setShowCursors] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const raw = localStorage.getItem(SHOW_CURSORS_STORAGE_KEY);
      return raw === null ? true : raw === "true";
    } catch {
      return true;
    }
  });
  const [showEventsOnCursor, setShowEventsOnCursor] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const raw = localStorage.getItem(SHOW_CURSOR_EVENTS_STORAGE_KEY);
      return raw === null ? true : raw === "true";
    } catch {
      return true;
    }
  });

  const clientTabIdRef = useRef<string>(createTabConnectionId());
  const wsRef = useRef<WebSocket | null>(null);
  const useHttpFallbackRef = useRef(false);
  const enabledRef = useRef(enabled);
  const selfIdRef = useRef<string | null>(selfId);
  const selfColorRef = useRef<string>("#1849c6");
  const displayNameRef = useRef(displayName);
  const selectedVisitorRef = useRef(selectedVisitorId);
  const localEventTimerRef = useRef<number | null>(null);
  const lastCoordsRef = useRef({
    x: 0.5,
    y: 0.5,
    visible: false,
    hovering: null as string | null,
  });
  const lastSentAtRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const pendingCoordsRef = useRef<{
    x: number;
    y: number;
    visible: boolean;
    hovering: string | null;
  } | null>(null);
  const httpPostInFlightRef = useRef(false);
  const httpPendingPayloadRef = useRef<Record<string, unknown> | null>(null);

  useEffect(() => {
    useHttpFallbackRef.current = useHttpFallback;
  }, [useHttpFallback]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    selfIdRef.current = selfId;
    if (selfId && adminsById[selfId]?.color) {
      selfColorRef.current = adminsById[selfId].color;
    }
  }, [selfId, adminsById]);

  useEffect(() => {
    displayNameRef.current = displayName;
    try {
      localStorage.setItem(CURSOR_NAME_STORAGE_KEY, displayName);
    } catch {
      // ignore
    }
  }, [displayName]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_CURSORS_STORAGE_KEY, String(showCursors));
    } catch {
      // ignore
    }
  }, [showCursors]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_CURSOR_EVENTS_STORAGE_KEY, String(showEventsOnCursor));
    } catch {
      // ignore
    }
  }, [showEventsOnCursor]);

  const mergeIncomingEvents = useCallback((incoming: unknown) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    setRecentEvents((prev) => {
      const byId = new Map<string, AdminRealtimeEvent>();
      for (const e of prev) {
        if (e?.id) byId.set(e.id, e);
      }
      for (const item of incoming) {
        if (item && typeof item === "object" && typeof (item as any).id === "string") {
          byId.set((item as any).id, item as AdminRealtimeEvent);
        }
      }
      return Array.from(byId.values())
        .sort((a, b) => (b.at || 0) - (a.at || 0))
        .slice(0, MAX_LOCAL_RECENT_EVENTS);
    });
  }, []);

  const applyCursorList = useCallback((list: unknown, nextSelfId?: string | null) => {
    if (nextSelfId) {
      setSelfId(nextSelfId);
    }
    if (!Array.isArray(list)) return;
    setAdminsById((prev) => {
      const nextMap: Record<string, RemoteAdminCursor> = {};
      for (const item of list) {
        if (item && typeof item === "object" && typeof (item as any).connectionId === "string") {
          const cid = (item as any).connectionId as string;
          const prevAdmin = prev[cid];
          const incomingAdmin = item as RemoteAdminCursor;
          const keepPrevEvent =
            prevAdmin?.lastEvent &&
            (!incomingAdmin.lastEvent ||
              (prevAdmin.lastEvent.at || 0) > (incomingAdmin.lastEvent.at || 0));
          nextMap[cid] = keepPrevEvent
            ? {
                ...incomingAdmin,
                lastEvent: prevAdmin.lastEvent,
                recentEvents: prevAdmin.recentEvents || incomingAdmin.recentEvents,
              }
            : incomingAdmin;
        }
      }
      return nextMap;
    });
  }, []);

  const postHttpCursor = useCallback(
    async (extra: Record<string, unknown> = {}) => {
      if (!enabled || typeof window === "undefined") return;
      if (!getStoredAccessToken()) return;

      const cur = lastCoordsRef.current;
      const payload = {
        connectionId: clientTabIdRef.current,
        name: displayNameRef.current,
        x: cur.x,
        y: cur.y,
        visible: cur.visible,
        selectedVisitorId: selectedVisitorRef.current,
        hovering: cur.hovering,
        ...extra,
      };

      if (httpPostInFlightRef.current) {
        httpPendingPayloadRef.current = {
          ...(httpPendingPayloadRef.current || {}),
          ...payload,
        };
        return;
      }

      httpPostInFlightRef.current = true;
      try {
        const res = await fetch(
          "/api/admin/cursors",
          authRequestInit({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        );
        if (res.ok) {
          const json = await res.json().catch(() => null);
          const data = json?.data;
          if (data) {
            setConnected(true);
            applyCursorList(
              data.cursors,
              typeof data.selfId === "string" ? data.selfId : clientTabIdRef.current
            );
            if (Array.isArray(data.events)) {
              mergeIncomingEvents(data.events);
            }
          }
        }
      } catch {
        // ignore transient network errors
      } finally {
        httpPostInFlightRef.current = false;
        const queued = httpPendingPayloadRef.current;
        if (queued) {
          httpPendingPayloadRef.current = null;
          void postHttpCursor(queued);
        }
      }
    },
    [applyCursorList, enabled, mergeIncomingEvents]
  );

  const sendWsJson = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  const emitEvent = useCallback(
    (input: EmitAdminCursorEventInput) => {
      if (!enabledRef.current || typeof window === "undefined") return;
      const label = String(input?.label || "").trim().slice(0, 64);
      if (!label) return;
      const target = input?.target ? String(input.target).trim().slice(0, 64) : undefined;
      const now = Date.now();
      const cur = lastCoordsRef.current;
      const connId = selfIdRef.current || clientTabIdRef.current;

      const evt: AdminRealtimeEvent = {
        id: `evt_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        kind: input.kind || "system",
        label,
        ...(target ? { target } : {}),
        visitorId: input.visitorId !== undefined ? input.visitorId : selectedVisitorRef.current,
        at: now,
        x: cur.x,
        y: cur.y,
        connectionId: connId,
        adminName: displayNameRef.current,
        adminColor: selfColorRef.current,
      };

      setLocalEvent(evt);
      if (localEventTimerRef.current !== null) {
        window.clearTimeout(localEventTimerRef.current);
      }
      localEventTimerRef.current = window.setTimeout(() => {
        setLocalEvent((prev) => (prev?.id === evt.id ? null : prev));
      }, LOCAL_EVENT_TTL_MS);

      mergeIncomingEvents([evt]);
      setAdminsById((prev) => {
        const currentSelf = prev[connId];
        if (!currentSelf) return prev;
        return {
          ...prev,
          [connId]: {
            ...currentSelf,
            lastEvent: evt,
            recentEvents: [
              evt,
              ...(currentSelf.recentEvents || []).filter((item) => item.id !== evt.id),
            ].slice(0, 5),
            updatedAt: now,
          },
        };
      });

      if (useHttpFallbackRef.current) {
        void postHttpCursor({ event: evt });
      } else {
        sendWsJson({ type: "cursor:event", event: evt });
      }
    },
    [mergeIncomingEvents, postHttpCursor, sendWsJson]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onDomCursorEvent = (event: Event) => {
      const custom = event as CustomEvent<EmitAdminCursorEventInput>;
      if (custom?.detail) {
        emitEvent(custom.detail);
      }
    };
    window.addEventListener(ADMIN_CURSOR_EVENT_DOM_NAME, onDomCursorEvent);
    return () => {
      window.removeEventListener(ADMIN_CURSOR_EVENT_DOM_NAME, onDomCursorEvent);
    };
  }, [emitEvent]);

  useEffect(() => {
    selectedVisitorRef.current = selectedVisitorId;
    if (!enabled) return;
    const cur = lastCoordsRef.current;
    if (useHttpFallbackRef.current) {
      void postHttpCursor({ selectedVisitorId });
      return;
    }
    sendWsJson({
      type: "cursor:move",
      x: cur.x,
      y: cur.y,
      visible: cur.visible,
      selectedVisitorId,
      hovering: cur.hovering,
    });
  }, [enabled, postHttpCursor, selectedVisitorId, sendWsJson]);

  const updateDisplayName = (nextName: string) => {
    const clean = nextName.replace(/[\r\n\t]+/g, " ").trim().slice(0, 36);
    if (!clean) return;
    displayNameRef.current = clean;
    setDisplayName(clean);
    if (!enabled) return;
    if (useHttpFallbackRef.current) {
      void postHttpCursor({ name: clean });
    } else {
      sendWsJson({ type: "presence:profile", name: clean });
    }
  };

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      setSelfId(null);
      setAdminsById({});
      setLocalEvent(null);
      if (localEventTimerRef.current !== null) {
        window.clearTimeout(localEventTimerRef.current);
        localEventTimerRef.current = null;
      }
      return;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    if (useHttpFallback) {
      let disposed = false;
      let pollInFlight = false;

      const pollOnce = async () => {
        if (disposed || pollInFlight || document.hidden) return;
        if (!getStoredAccessToken()) return;
        pollInFlight = true;
        try {
          const res = await fetch("/api/admin/cursors", authRequestInit());
          if (!disposed && res.ok) {
            const json = await res.json().catch(() => null);
            if (Array.isArray(json?.data)) {
              setConnected(true);
              applyCursorList(json.data, clientTabIdRef.current);
            }
            if (Array.isArray(json?.events)) {
              mergeIncomingEvents(json.events);
            }
          }
        } catch {
          if (!disposed) setConnected(false);
        } finally {
          pollInFlight = false;
        }
      };

      const heartbeatTimer = window.setInterval(() => {
        if (!disposed && !document.hidden) {
          void postHttpCursor();
        }
      }, 8_000);

      const pollTimer = window.setInterval(() => {
        void pollOnce();
      }, HTTP_POLL_INTERVAL_MS);

      const removeCursorKeepalive = () => {
        if (!getStoredAccessToken()) return;
        try {
          void fetch(
            `/api/admin/cursors/${encodeURIComponent(clientTabIdRef.current)}`,
            authRequestInit({
              method: "DELETE",
              keepalive: true,
            })
          );
        } catch {
          // ignore
        }
      };

      window.addEventListener("pagehide", removeCursorKeepalive);
      window.addEventListener("beforeunload", removeCursorKeepalive);
      void postHttpCursor();

      return () => {
        disposed = true;
        window.clearInterval(heartbeatTimer);
        window.clearInterval(pollTimer);
        window.removeEventListener("pagehide", removeCursorKeepalive);
        window.removeEventListener("beforeunload", removeCursorKeepalive);
        removeCursorKeepalive();
      };
    }

    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let failedBeforeOpen = 0;

    const connect = () => {
      if (disposed) return;
      const token = getStoredAccessToken();
      if (!token) {
        reconnectTimer = window.setTimeout(connect, 2000);
        return;
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${protocol}//${window.location.host}/ws/admin-cursors?token=${encodeURIComponent(
        token
      )}&name=${encodeURIComponent(displayNameRef.current)}`;

      let opened = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setUseHttpFallback(true);
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        opened = true;
        failedBeforeOpen = 0;
        setConnected(true);
        const cur = lastCoordsRef.current;
        if (cur.visible || selectedVisitorRef.current) {
          sendWsJson({
            type: "cursor:move",
            x: cur.x,
            y: cur.y,
            visible: cur.visible,
            selectedVisitorId: selectedVisitorRef.current,
            hovering: cur.hovering,
          });
        }
        pingTimer = window.setInterval(() => {
          sendWsJson({ type: "ping" });
        }, 20_000);
      };

      ws.onmessage = (event) => {
        let msg: any = null;
        try {
          msg = JSON.parse(String(event.data || ""));
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object") return;

        if (msg.type === "presence:init") {
          applyCursorList(msg.admins, typeof msg.selfId === "string" ? msg.selfId : null);
          if (Array.isArray(msg.events)) {
            mergeIncomingEvents(msg.events);
          }
          return;
        }

        if (msg.type === "presence:joined" && msg.admin?.connectionId) {
          setAdminsById((prev) => ({
            ...prev,
            [msg.admin.connectionId]: msg.admin,
          }));
          return;
        }

        if (msg.type === "presence:updated" && msg.admin?.connectionId) {
          setAdminsById((prev) => {
            const existing = prev[msg.admin.connectionId];
            return {
              ...prev,
              [msg.admin.connectionId]: {
                ...(existing || {}),
                ...msg.admin,
              },
            };
          });
          return;
        }

        if (msg.type === "presence:left" && msg.connectionId) {
          setAdminsById((prev) => {
            if (!prev[msg.connectionId]) return prev;
            const copy = { ...prev };
            delete copy[msg.connectionId];
            return copy;
          });
          return;
        }

        if (msg.type === "cursor:moved" && msg.connectionId) {
          setAdminsById((prev) => {
            const existing = prev[msg.connectionId];
            if (!existing) return prev;
            return {
              ...prev,
              [msg.connectionId]: {
                ...existing,
                x: typeof msg.x === "number" ? msg.x : existing.x,
                y: typeof msg.y === "number" ? msg.y : existing.y,
                visible: typeof msg.visible === "boolean" ? msg.visible : true,
                selectedVisitorId:
                  msg.selectedVisitorId !== undefined
                    ? msg.selectedVisitorId
                    : existing.selectedVisitorId,
                hovering:
                  msg.hovering !== undefined ? msg.hovering : existing.hovering,
                updatedAt: msg.updatedAt || Date.now(),
              },
            };
          });
          return;
        }

        if (msg.type === "cursor:clicked" && msg.connectionId) {
          const clickAt = msg.at || Date.now();
          setAdminsById((prev) => {
            const existing = prev[msg.connectionId];
            if (!existing) return prev;
            return {
              ...prev,
              [msg.connectionId]: {
                ...existing,
                x: typeof msg.x === "number" ? msg.x : existing.x,
                y: typeof msg.y === "number" ? msg.y : existing.y,
                visible: true,
                lastClickAt: clickAt,
                clickX: typeof msg.x === "number" ? msg.x : existing.x,
                clickY: typeof msg.y === "number" ? msg.y : existing.y,
                clickLabel: msg.targetLabel ?? null,
                updatedAt: clickAt,
              },
            };
          });
          return;
        }

        if (msg.type === "cursor:event" && msg.event && msg.connectionId) {
          const evt = msg.event as AdminRealtimeEvent;
          mergeIncomingEvents([evt]);
          setAdminsById((prev) => {
            const existing = prev[msg.connectionId];
            if (!existing) return prev;
            return {
              ...prev,
              [msg.connectionId]: {
                ...existing,
                x: typeof evt.x === "number" ? evt.x : existing.x,
                y: typeof evt.y === "number" ? evt.y : existing.y,
                visible: true,
                lastEvent: evt,
                recentEvents: [
                  evt,
                  ...(existing.recentEvents || []).filter((item) => item.id !== evt.id),
                ].slice(0, 5),
                updatedAt: evt.at || Date.now(),
              },
            };
          });
        }
      };

      ws.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        wsRef.current = null;
        setConnected(false);
        if (disposed) return;

        if (!opened) {
          failedBeforeOpen += 1;
          if (failedBeforeOpen >= 2) {
            setUseHttpFallback(true);
            return;
          }
        } else {
          failedBeforeOpen = 0;
        }

        const delay = opened ? 1500 : 800;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [applyCursorList, enabled, mergeIncomingEvents, postHttpCursor, sendWsJson, useHttpFallback]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    const flushMove = () => {
      rafRef.current = null;
      const pending = pendingCoordsRef.current;
      if (!pending) return;
      const now = performance.now();
      const throttleMs = useHttpFallbackRef.current
        ? HTTP_MOVE_THROTTLE_MS
        : WS_MOVE_THROTTLE_MS;
      if (now - lastSentAtRef.current < throttleMs) {
        rafRef.current = window.requestAnimationFrame(flushMove);
        return;
      }
      pendingCoordsRef.current = null;
      lastSentAtRef.current = now;
      lastCoordsRef.current = pending;

      if (useHttpFallbackRef.current) {
        void postHttpCursor({
          x: pending.x,
          y: pending.y,
          visible: pending.visible,
          hovering: pending.hovering,
        });
      } else {
        sendWsJson({
          type: "cursor:move",
          x: pending.x,
          y: pending.y,
          visible: pending.visible,
          selectedVisitorId: selectedVisitorRef.current,
          hovering: pending.hovering,
        });
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const x = Math.min(1, Math.max(0, e.clientX / w));
      const y = Math.min(1, Math.max(0, e.clientY / h));
      const hovering = readElementInteractionLabel(e.target);

      const prev = lastCoordsRef.current;
      if (
        prev.visible &&
        Math.abs(x - prev.x) < 0.002 &&
        Math.abs(y - prev.y) < 0.002 &&
        hovering === prev.hovering
      ) {
        return;
      }

      pendingCoordsRef.current = { x, y, visible: true, hovering };
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushMove);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const x = Math.min(1, Math.max(0, e.clientX / w));
      const y = Math.min(1, Math.max(0, e.clientY / h));
      const targetLabel = readElementInteractionLabel(e.target);
      lastCoordsRef.current = { x, y, visible: true, hovering: targetLabel };
      if (useHttpFallbackRef.current) {
        void postHttpCursor({
          x,
          y,
          visible: true,
          hovering: targetLabel,
          lastClickAt: Date.now(),
          clickX: x,
          clickY: y,
          clickLabel: targetLabel,
        });
      } else {
        sendWsJson({
          type: "cursor:click",
          x,
          y,
          targetLabel,
        });
      }
    };

    const onMouseLeave = () => {
      lastCoordsRef.current = { ...lastCoordsRef.current, visible: false, hovering: null };
      pendingCoordsRef.current = null;
      if (useHttpFallbackRef.current) {
        void postHttpCursor({
          x: lastCoordsRef.current.x,
          y: lastCoordsRef.current.y,
          visible: false,
          hovering: null,
        });
      } else {
        sendWsJson({
          type: "cursor:move",
          x: lastCoordsRef.current.x,
          y: lastCoordsRef.current.y,
          visible: false,
          selectedVisitorId: selectedVisitorRef.current,
          hovering: null,
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        onMouseLeave();
      }
    };

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("mouseleave", onMouseLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("mouseleave", onMouseLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [enabled, postHttpCursor, sendWsJson]);

  const allAdmins = useMemo(() => Object.values(adminsById), [adminsById]);
  const otherAdmins = useMemo(
    () => allAdmins.filter((a) => a.connectionId !== selfId),
    [allAdmins, selfId]
  );
  const selfAdmin = selfId ? adminsById[selfId] || null : null;

  return {
    connected,
    selfId,
    selfAdmin,
    allAdmins,
    otherAdmins,
    recentEvents,
    localEvent,
    emitEvent,
    displayName,
    updateDisplayName,
    showCursors,
    setShowCursors,
    showEventsOnCursor,
    setShowEventsOnCursor,
  };
}

export function AdminLiveCursorOverlay({
  admins,
  show,
  showEventsOnCursor = true,
  localEvent = null,
  visitorNamesById = {},
}: {
  admins: RemoteAdminCursor[];
  show: boolean;
  showEventsOnCursor?: boolean;
  localEvent?: AdminRealtimeEvent | null;
  visitorNamesById?: Record<string, string>;
}) {
  const [now, setNow] = useState(() => Date.now());
  const localBadgeRef = useRef<HTMLDivElement | null>(null);

  const hasRecentClick = admins.some(
    (a) => a.lastClickAt && now - a.lastClickAt < CLICK_RIPPLE_MS
  );
  const hasRecentRemoteEvent =
    showEventsOnCursor &&
    admins.some(
      (a) => a.lastEvent?.at && now - a.lastEvent.at < REMOTE_EVENT_TTL_MS
    );

  useEffect(() => {
    setNow(Date.now());
  }, [admins, localEvent]);

  useEffect(() => {
    if (!hasRecentClick && !hasRecentRemoteEvent) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [hasRecentClick, hasRecentRemoteEvent]);

  useEffect(() => {
    if (!show || !showEventsOnCursor || !localEvent || typeof window === "undefined") {
      return;
    }

    const applyPosition = (clientX: number, clientY: number) => {
      const el = localBadgeRef.current;
      if (!el) return;
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const clampedX = Math.min(w - 220, Math.max(12, clientX + 16));
      const clampedY = Math.min(h - 68, Math.max(12, clientY + 20));
      el.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
    };

    const initialX =
      typeof localEvent.x === "number"
        ? localEvent.x * Math.max(window.innerWidth, 1)
        : Math.max(window.innerWidth, 1) * 0.5;
    const initialY =
      typeof localEvent.y === "number"
        ? localEvent.y * Math.max(window.innerHeight, 1)
        : Math.max(window.innerHeight, 1) * 0.5;
    applyPosition(initialX, initialY);

    const onMove = (e: MouseEvent) => {
      applyPosition(e.clientX, e.clientY);
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
    };
  }, [localEvent, show, showEventsOnCursor]);

  const showLocalBadge =
    show &&
    showEventsOnCursor &&
    localEvent !== null &&
    now - localEvent.at < LOCAL_EVENT_TTL_MS;

  if (!show || (admins.length === 0 && !showLocalBadge)) return null;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[70] overflow-hidden"
      aria-hidden="true"
      data-testid="admin-live-cursors-overlay"
    >
      {admins.map((admin) => {
        const activeEvent =
          showEventsOnCursor &&
          admin.lastEvent &&
          now - admin.lastEvent.at < REMOTE_EVENT_TTL_MS
            ? admin.lastEvent
            : null;
        if (!admin.visible && !activeEvent) return null;

        const clickActive =
          typeof admin.lastClickAt === "number" &&
          now - admin.lastClickAt < CLICK_RIPPLE_MS;
        const eventPulseActive =
          activeEvent !== null && now - activeEvent.at < 900;
        const selectedVisitorName =
          admin.selectedVisitorId && visitorNamesById[admin.selectedVisitorId]
            ? visitorNamesById[admin.selectedVisitorId]
            : null;
        const hoverOrClickText =
          clickActive && admin.clickLabel
            ? admin.clickLabel
            : admin.hovering || null;
        const eventMeta = activeEvent ? getCursorEventMeta(activeEvent.kind) : null;
        const eventTarget =
          activeEvent?.target ||
          (activeEvent?.visitorId ? visitorNamesById[activeEvent.visitorId] : "") ||
          "";
        const cursorX = admin.visible ? admin.x : activeEvent?.x ?? admin.x;
        const cursorY = admin.visible ? admin.y : activeEvent?.y ?? admin.y;

        return (
          <div key={admin.connectionId}>
            {clickActive &&
              typeof admin.clickX === "number" &&
              typeof admin.clickY === "number" && (
                <div
                  className="fixed top-0 left-0 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    transform: `translate3d(${admin.clickX * 100}vw, ${admin.clickY * 100}vh, 0)`,
                  }}
                >
                  <span
                    className="block w-8 h-8 -ml-4 -mt-4 rounded-full border-2 animate-ping opacity-75"
                    style={{ borderColor: admin.color }}
                  />
                </div>
              )}

            {eventPulseActive && activeEvent && (
              <div
                className="fixed top-0 left-0 -translate-x-1/2 -translate-y-1/2"
                style={{
                  transform: `translate3d(${(activeEvent.x ?? cursorX) * 100}vw, ${(activeEvent.y ?? cursorY) * 100}vh, 0)`,
                }}
              >
                <span
                  className="block w-10 h-10 -ml-5 -mt-5 rounded-full border-2 animate-ping opacity-60"
                  style={{ borderColor: admin.color }}
                />
              </div>
            )}

            <div
              className="fixed top-0 left-0 will-change-transform transition-transform duration-75 ease-linear"
              style={{
                transform: `translate3d(${cursorX * 100}vw, ${cursorY * 100}vh, 0)`,
              }}
              data-testid={`remote-admin-cursor-${admin.connectionId}`}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                className="drop-shadow-[0_2px_4px_rgba(15,23,42,0.35)]"
              >
                <path
                  d="M4.5 3.5L19.5 11.2L12.6 13.4L9.8 20.2L4.5 3.5Z"
                  fill={admin.color}
                  stroke="#ffffff"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
              </svg>

              <div
                className="mt-0.5 ml-3 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-white text-[11px] font-bold shadow-md whitespace-nowrap border border-white/80"
                style={{ backgroundColor: admin.color }}
              >
                <span>{admin.name}</span>
                {selectedVisitorName && (
                  <span className="text-[9.5px] font-medium opacity-90 max-w-[115px] truncate">
                    · {selectedVisitorName}
                  </span>
                )}
              </div>

              {activeEvent && eventMeta ? (
                <div
                  dir="rtl"
                  data-testid={`remote-cursor-event-${admin.connectionId}`}
                  className={`mt-1 ml-3 rounded-lg bg-white/95 border ${eventMeta.accentBorder} shadow-[0_6px_18px_rgba(15,23,42,0.14)] px-2.5 py-1.5 max-w-[235px]`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] leading-tight">
                    <div className="flex items-center gap-1.5 min-w-0 font-bold text-slate-900">
                      <eventMeta.Icon className={`w-3.5 h-3.5 shrink-0 ${eventMeta.iconClass}`} />
                      <span className="truncate">{activeEvent.label}</span>
                    </div>
                    <span className="text-[9.5px] font-mono tabular-nums text-slate-400 shrink-0">
                      {formatEventAge(activeEvent.at, now)}
                    </span>
                  </div>
                  {eventTarget && (
                    <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                      {eventTarget}
                    </div>
                  )}
                </div>
              ) : (
                hoverOrClickText && (
                  <div
                    dir="auto"
                    className="mt-1 ml-3 inline-block text-[10px] font-medium bg-slate-900/85 text-white px-2 py-0.5 rounded-md max-w-[175px] truncate shadow-xs"
                  >
                    {hoverOrClickText}
                  </div>
                )
              )}
            </div>
          </div>
        );
      })}

      {showLocalBadge && localEvent && (() => {
        const meta = getCursorEventMeta(localEvent.kind);
        const targetText =
          localEvent.target ||
          (localEvent.visitorId ? visitorNamesById[localEvent.visitorId] : "") ||
          "";
        return (
          <div
            ref={localBadgeRef}
            dir="rtl"
            data-testid="local-cursor-realtime-event"
            className={`fixed top-0 left-0 will-change-transform rounded-lg bg-white/95 border ${meta.accentBorder} shadow-[0_8px_22px_rgba(15,23,42,0.14)] px-2.5 py-1.5 max-w-[230px]`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-900 leading-tight">
              <meta.Icon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
              <span className="truncate">{localEvent.label}</span>
              {targetText && (
                <span className="text-[10px] font-normal text-slate-500 truncate max-w-[95px]">
                  · {targetText}
                </span>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export function AdminPresenceIndicator({
  connected,
  realtimeEnabled = true,
  onToggleRealtime,
  selfAdmin,
  allAdmins,
  otherAdmins,
  recentEvents = [],
  displayName,
  onUpdateDisplayName,
  showCursors,
  onToggleShowCursors,
  showEventsOnCursor = true,
  onToggleShowEventsOnCursor,
  visitorNamesById = {},
}: {
  connected: boolean;
  realtimeEnabled?: boolean;
  onToggleRealtime?: () => void;
  selfAdmin: RemoteAdminCursor | null;
  allAdmins: RemoteAdminCursor[];
  otherAdmins: RemoteAdminCursor[];
  recentEvents?: AdminRealtimeEvent[];
  displayName: string;
  onUpdateDisplayName: (name: string) => void;
  showCursors: boolean;
  onToggleShowCursors: () => void;
  showEventsOnCursor?: boolean;
  onToggleShowEventsOnCursor?: () => void;
  visitorNamesById?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState(displayName);
  const [now, setNow] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftName(displayName);
  }, [displayName]);

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [open]);

  const activeCount = realtimeEnabled
    ? Math.max(allAdmins.length, connected ? 1 : 0)
    : 0;
  const latestEvent = recentEvents[0] || null;
  const hasFreshEvent = latestEvent && now - latestEvent.at < 4000;

  return (
    <div ref={wrapRef} className="relative shrink-0 flex items-center gap-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          realtimeEnabled
            ? latestEvent
              ? `المشرفون المتصلون (${activeCount}) · آخر حدث: ${latestEvent.label}`
              : `المشرفون المتصلون (${activeCount})`
            : "البث المباشر للمؤشر معطّل"
        }
        data-testid="admin-live-presence-btn"
        className={`h-7 px-2 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition ${
          realtimeEnabled
            ? hasFreshEvent
              ? "bg-blue-50 hover:bg-blue-100/80 border-blue-200 text-blue-800"
              : "bg-slate-100 hover:bg-slate-200/80 border-slate-200 text-slate-700"
            : "bg-slate-100/70 hover:bg-slate-200/70 border-slate-200 text-slate-400"
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            !realtimeEnabled
              ? "bg-slate-300"
              : connected
                ? "bg-emerald-500 animate-pulse"
                : "bg-slate-400"
          }`}
        />
        <MousePointer2
          className={`w-3 h-3 ${
            realtimeEnabled ? "text-slate-600" : "text-slate-400"
          }`}
        />
        {realtimeEnabled ? (
          <>
            <div className="flex items-center -space-x-1 rtl:space-x-reverse">
              {allAdmins.slice(0, 3).map((admin) => (
                <span
                  key={admin.connectionId}
                  className="w-4 h-4 rounded-full text-[9px] font-bold text-white flex items-center justify-center ring-1 ring-white"
                  style={{ backgroundColor: admin.color }}
                  title={admin.name}
                >
                  {admin.name.slice(0, 1).toUpperCase()}
                </span>
              ))}
            </div>
            <span className="tabular-nums text-[10.5px] text-slate-600">
              {activeCount}
            </span>
          </>
        ) : (
          <span className="text-[10px] text-slate-400">معطّل</span>
        )}
      </button>

      {onToggleRealtime && (
        <button
          type="button"
          onClick={onToggleRealtime}
          title={
            realtimeEnabled
              ? "تعطيل المؤشر المباشر (Realtime)"
              : "تفعيل المؤشر المباشر (Realtime)"
          }
          aria-pressed={!realtimeEnabled}
          data-testid="toggle-cursor-realtime"
          className={`h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer transition ${
            realtimeEnabled
              ? "bg-emerald-50 hover:bg-red-50 border-emerald-200 hover:border-red-200 text-emerald-600 hover:text-red-600"
              : "bg-red-50 hover:bg-emerald-50 border-red-200 hover:border-emerald-200 text-red-600 hover:text-emerald-600"
          }`}
        >
          <Power className="w-3.5 h-3.5" />
        </button>
      )}

      <AnchoredPortalPopover
        open={open}
        anchorRef={wrapRef}
        onClose={() => setOpen(false)}
        align="left"
        width={320}
      >
        <div
          dir="rtl"
          className="w-full bg-white rounded-xl border border-slate-200 shadow-xl p-3 space-y-3"
          data-testid="admin-live-presence-popover"
        >
          <div className="flex items-center justify-between gap-1.5 border-b border-slate-100 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 whitespace-nowrap">
              <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>المشرفون ({activeCount})</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {onToggleRealtime && (
                <button
                  type="button"
                  onClick={onToggleRealtime}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                    realtimeEnabled
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                      : "bg-red-50 text-red-700 border border-red-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200"
                  }`}
                  data-testid="toggle-cursor-realtime-popover"
                >
                  <Power className="w-3 h-3" />
                  <span>{realtimeEnabled ? "إيقاف" : "تشغيل"}</span>
                </button>
              )}
              {realtimeEnabled && (
                <>
                  <button
                    type="button"
                    onClick={onToggleShowCursors}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                      showCursors
                        ? "bg-blue-50 text-blue-700 border border-blue-200"
                        : "bg-slate-100 text-slate-500 border border-slate-200"
                    }`}
                    data-testid="toggle-remote-cursors"
                  >
                    {showCursors ? (
                      <>
                        <Eye className="w-3 h-3" />
                        <span>المؤشرات</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3 h-3" />
                        <span>مخفي</span>
                      </>
                    )}
                  </button>
                  {onToggleShowEventsOnCursor && (
                    <button
                      type="button"
                      onClick={onToggleShowEventsOnCursor}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                        showEventsOnCursor
                          ? "bg-blue-50 text-blue-700 border border-blue-200"
                          : "bg-slate-100 text-slate-500 border border-slate-200"
                      }`}
                      data-testid="toggle-cursor-events"
                    >
                      <span>الأحداث</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10.5px] font-semibold text-slate-500 flex items-center gap-1">
              <Edit3 className="w-3 h-3" />
              <span>اسمك الظاهر على المؤشر</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                maxLength={36}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draftName.trim()) {
                    onUpdateDisplayName(draftName);
                  }
                }}
                placeholder="اسم المشرف"
                className="flex-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500 text-slate-800"
                data-testid="admin-cursor-name-input"
              />
              <button
                type="button"
                onClick={() => onUpdateDisplayName(draftName)}
                disabled={!draftName.trim() || draftName.trim() === displayName}
                className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer"
                data-testid="admin-cursor-name-save"
              >
                <Check className="w-3 h-3" />
                <span>حفظ</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            <div className="text-[10.5px] font-semibold text-slate-500">
              المتصلون الآن
            </div>
            {!realtimeEnabled ? (
              <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-center leading-relaxed">
                تم تعطيل البث المباشر للمؤشر. اضغط على «تشغيل» لإعادة التفعيل.
              </div>
            ) : (
              <>
                {allAdmins.length === 0 && (
                  <div className="text-[11px] text-slate-400 text-center py-2">
                    {connected ? "أنت متصل الآن" : "جاري الاتصال بالبث المباشر..."}
                  </div>
                )}
                {allAdmins.map((admin) => {
                  const isSelf = selfAdmin?.connectionId === admin.connectionId;
                  const adminSelectedVisitor =
                    admin.selectedVisitorId && visitorNamesById[admin.selectedVisitorId]
                      ? visitorNamesById[admin.selectedVisitorId]
                      : null;
                  return (
                    <div
                      key={admin.connectionId}
                      className="flex items-start justify-between gap-2 px-2 py-1.5 rounded-lg border border-slate-100 bg-slate-50/70"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 mt-1"
                          style={{ backgroundColor: admin.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-bold text-slate-800 truncate flex items-center gap-1">
                            <span>{admin.name}</span>
                            {isSelf && (
                              <span className="text-[9.5px] text-blue-700 font-semibold">
                                · أنت
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {[
                              adminSelectedVisitor ? `يعرض: ${adminSelectedVisitor}` : null,
                              admin.lastEvent
                                ? `${admin.lastEvent.label} · ${formatEventAge(admin.lastEvent.at, now)}`
                                : admin.email || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                      </div>
                      <span className="text-[9.5px] text-emerald-600 font-semibold shrink-0">
                        {admin.visible ? "نشط" : "متصل"}
                      </span>
                    </div>
                  );
                })}
                {otherAdmins.length === 0 && allAdmins.length <= 1 && (
                  <div className="text-[10.5px] text-slate-400 leading-relaxed pt-0.5">
                    افتح لوحة التحكم من حساب أو نافذة أخرى لرؤية مؤشرات المشرفين وأحداثهم مباشرة.
                  </div>
                )}
              </>
            )}
          </div>

          {realtimeEnabled && (
            <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-slate-500">
                <span>أحداث المشرفين المباشرة</span>
                <span className="tabular-nums font-mono text-[10px] text-slate-400">
                  {recentEvents.length}
                </span>
              </div>
              {recentEvents.length === 0 ? (
                <div className="text-[10.5px] text-slate-400 text-center py-2">
                  ستظهر أحداث المشرفين هنا وعلى المؤشر فور حدوثها.
                </div>
              ) : (
                <div
                  className="space-y-1 max-h-40 overflow-y-auto divide-y divide-slate-100"
                  data-testid="admin-realtime-events-feed"
                >
                  {recentEvents.slice(0, 10).map((evt) => {
                    const meta = getCursorEventMeta(evt.kind);
                    const targetText =
                      evt.target ||
                      (evt.visitorId ? visitorNamesById[evt.visitorId] : "") ||
                      "";
                    return (
                      <div
                        key={evt.id}
                        className="flex items-start justify-between gap-2 pt-1.5 first:pt-0 text-[11px]"
                      >
                        <div className="flex items-start gap-1.5 min-w-0">
                          <meta.Icon className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${meta.iconClass}`} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 truncate">
                              {evt.label}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {[evt.adminName, targetText].filter(Boolean).join(" · ")}
                            </div>
                          </div>
                        </div>
                        <span className="text-[9.5px] font-mono tabular-nums text-slate-400 shrink-0">
                          {formatEventAge(evt.at, now)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </AnchoredPortalPopover>
    </div>
  );
}
