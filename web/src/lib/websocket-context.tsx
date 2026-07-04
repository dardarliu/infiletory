"use client";

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from "react";
import { api } from "./api";
import { useDevices } from "./device-context";
import { WSMessage } from "./types";

type WSContextType = {
  connected: boolean;
  subscribe: (type: string, cb: (msg: WSMessage) => void) => () => void;
  send: (msg: object) => void;
};

const WSContext = createContext<WSContextType | null>(null);

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const { deviceId, updateDeviceOnline, refreshDevices } = useDevices();
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const subsRef = useRef<Map<string, Set<(msg: any) => void>>>(new Map());
  const retryRef = useRef(1000);

  const connect = useCallback(async () => {
    if (!deviceId) return;

    const res = await api("/api/ws/ticket", { method: "POST" });
    if (!res.ok) return;
    const { ticket } = await res.json();

    const apiUrl = process.env.NEXT_PUBLIC_API_URL!;
    const wsUrl = apiUrl.replace(/^http/, "ws") + `/ws?ticket=${ticket}&device=${deviceId}`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      setConnected(true);
      retryRef.current = 1000;
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        const subs = subsRef.current.get(msg.type);
        if (subs) subs.forEach((cb) => cb(msg));
      } catch {}
    };

    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
      const delay = Math.min(retryRef.current, 30000);
      retryRef.current *= 2;
      setTimeout(connect, delay);
    };

    wsRef.current = ws;
  }, [deviceId]);

  useEffect(() => {
    connect();
    return () => wsRef.current?.close();
  }, [connect]);

  // Subscribe to device presence and catalog events
  useEffect(() => {
    const unsub1 = subscribe("device:online", (msg: any) => {
      updateDeviceOnline(msg.data.device_id, true);
    });
    const unsub2 = subscribe("device:offline", (msg: any) => {
      updateDeviceOnline(msg.data.device_id, false);
    });
    const unsub3 = subscribe("catalog:updated", () => {
      refreshDevices();
    });
    return () => { unsub1(); unsub2(); unsub3(); };
  }, [updateDeviceOnline, refreshDevices]);

  function subscribe(type: string, cb: (msg: any) => void) {
    if (!subsRef.current.has(type)) subsRef.current.set(type, new Set());
    subsRef.current.get(type)!.add(cb);
    return () => { subsRef.current.get(type)?.delete(cb); };
  }

  function send(msg: object) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }

  return (
    <WSContext.Provider value={{ connected, subscribe, send }}>
      {children}
    </WSContext.Provider>
  );
}

export function useWebSocket() {
  const ctx = useContext(WSContext);
  if (!ctx) throw new Error("useWebSocket must be used within WebSocketProvider");
  return ctx;
}
