import { describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer } from "node:http";
import { WebSocket } from "ws";

const fake = vi.hoisted(() => {
  const rows = new Map<string, { id: string; data: any }>();
  const key = (table: string, id: string) => `${table}:${id}`;
  const from = (table: string) => {
    const query: any = {
      select: () => query,
      eq: (_column: string, id: string) => {
        query.id = id;
        return query;
      },
      maybeSingle: async () => ({
        data: query.id ? rows.get(key(table, query.id)) ?? null : null,
        error: null,
      }),
      limit: async () => ({ data: [], error: null }),
      upsert: async (row: { id: string; data: any }) => {
        rows.set(key(table, row.id), row);
        return { error: null };
      },
      delete: () => query,
      then: (resolve: (value: any) => void) => {
        resolve({
          data: Array.from(rows.values()).filter((row) =>
            key(table, row.id).startsWith(`${table}:`)
          ),
          error: null,
        });
      },
    };
    return query;
  };
  return {
    from,
    auth: {
      signInWithPassword: vi.fn(),
      getUser: vi.fn(),
    },
  };
});

vi.mock("./supabase", () => ({
  serverSupabase: fake,
  createSupabaseAuthClient: () => fake,
}));

import { registerRoutes } from "./routes";

function nextMatchingMessage(
  ws: WebSocket,
  predicate: (msg: any) => boolean,
  timeoutMs = 3000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);

    const onMessage = (raw: any) => {
      try {
        const parsed = JSON.parse(String(raw || ""));
        if (predicate(parsed)) {
          cleanup();
          resolve(parsed);
        }
      } catch {
        // ignore parse errors
      }
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.off("message", onMessage);
      ws.off("error", onError);
    };

    ws.on("message", onMessage);
    ws.on("error", onError);
  });
}

describe("Admin real-time cursor events", () => {
  it("records, returns, and broadcasts admin cursor events over HTTP and WebSocket", async () => {
    fake.auth.getUser.mockImplementation(async (token: string) => {
      if (token === "token-a") {
        return {
          data: {
            user: {
              id: "admin-a",
              email: "ahmed@example.com",
              app_metadata: { role: "admin" },
            },
          },
          error: null,
        };
      }
      if (token === "token-b") {
        return {
          data: {
            user: {
              id: "admin-b",
              email: "sara@example.com",
              app_metadata: { role: "admin" },
            },
          },
          error: null,
        };
      }
      return { data: { user: null }, error: { message: "invalid" } };
    });

    const app = express();
    app.use(express.json());
    const server = createServer(app);
    await registerRoutes(server, app);
    await new Promise<void>((resolve) => server.listen(0, resolve));

    try {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;

      // 1. HTTP fallback path stores event on presence + recent events ring buffer
      const postRes = await fetch(`http://127.0.0.1:${port}/api/admin/cursors`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer token-a",
        },
        body: JSON.stringify({
          connectionId: "http_admin_a",
          name: "أحمد",
          x: 0.42,
          y: 0.36,
          visible: true,
          selectedVisitorId: "vis-101",
          event: {
            id: "evt-http-1",
            kind: "approve",
            label: "قبول البطاقة",
            target: "عميل تجريبي",
            visitorId: "vis-101",
          },
        }),
      });
      expect(postRes.status).toBe(200);
      const postBody: any = await postRes.json();
      expect(postBody.data.selfId).toBe("http_admin_a");
      expect(postBody.data.events?.[0]).toMatchObject({
        id: "evt-http-1",
        kind: "approve",
        label: "قبول البطاقة",
        target: "عميل تجريبي",
        visitorId: "vis-101",
        adminName: "أحمد",
      });

      const getRes = await fetch(`http://127.0.0.1:${port}/api/admin/cursors`, {
        headers: { authorization: "Bearer token-b" },
      });
      expect(getRes.status).toBe(200);
      const getBody: any = await getRes.json();
      expect(getBody.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            connectionId: "http_admin_a",
            lastEvent: expect.objectContaining({
              id: "evt-http-1",
              label: "قبول البطاقة",
            }),
          }),
        ])
      );
      expect(getBody.events?.[0]?.id).toBe("evt-http-1");

      // 2. WebSocket live broadcast of cursor:event between two admins
      const wsA = new WebSocket(
        `ws://127.0.0.1:${port}/ws/admin-cursors?token=token-a&name=${encodeURIComponent("أحمد")}`
      );
      const wsB = new WebSocket(
        `ws://127.0.0.1:${port}/ws/admin-cursors?token=token-b&name=${encodeURIComponent("سارة")}`
      );

      const initA = await nextMatchingMessage(wsA, (m) => m.type === "presence:init");
      const initB = await nextMatchingMessage(wsB, (m) => m.type === "presence:init");
      expect(initA.events.some((e: any) => e.id === "evt-http-1")).toBe(true);
      expect(initB.events.some((e: any) => e.id === "evt-http-1")).toBe(true);

      const receivedOnBPromise = nextMatchingMessage(
        wsB,
        (m) => m.type === "cursor:event" && m.event?.id === "evt-ws-1"
      );

      wsA.send(
        JSON.stringify({
          type: "cursor:event",
          event: {
            id: "evt-ws-1",
            kind: "otp",
            label: "إرسال رمز نفاذ",
            target: "42",
            visitorId: "vis-202",
            x: 0.61,
            y: 0.72,
          },
        })
      );

      const receivedOnB = await receivedOnBPromise;
      expect(receivedOnB.connectionId).toBe(initA.selfId);
      expect(receivedOnB.event).toMatchObject({
        id: "evt-ws-1",
        kind: "otp",
        label: "إرسال رمز نفاذ",
        target: "42",
        visitorId: "vis-202",
        x: 0.61,
        y: 0.72,
        adminName: "أحمد",
      });

      wsA.close();
      wsB.close();
    } finally {
      server.close();
    }
  });
});
