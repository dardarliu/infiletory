"use client";

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { api } from "./api";
import { Device } from "./types";

type DeviceContextType = {
  deviceId: string | null;
  devices: Device[];
  refreshDevices: () => Promise<void>;
  renameDevice: (id: string, name: string) => Promise<void>;
  removeDevice: (id: string) => Promise<void>;
  updateDeviceOnline: (deviceId: string, online: boolean) => void;
};

const DeviceContext = createContext<DeviceContextType | null>(null);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);

  useEffect(() => {
    ensureDevice();
  }, []);

  async function ensureDevice() {
    const stored = localStorage.getItem("device_id");
    if (stored) {
      const res = await api("/api/devices");
      if (res.ok) {
        const list: Device[] = await res.json();
        setDevices(list);
        if (list.find((d) => d.id === stored)) {
          setDeviceId(stored);
          return;
        }
      }
    }
    const name = `${navigator.platform} - ${new Date().toLocaleDateString()}`;
    const res = await api("/api/devices", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      const d: Device = await res.json();
      localStorage.setItem("device_id", d.id);
      setDeviceId(d.id);
      setDevices((prev) => [...prev, d]);
    }
  }

  const refreshDevices = useCallback(async () => {
    const res = await api("/api/devices");
    if (res.ok) setDevices(await res.json());
  }, []);

  const renameDevice = useCallback(async (id: string, name: string) => {
    const res = await api(`/api/devices/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, name } : d)));
    }
  }, []);

  const removeDevice = useCallback(async (id: string) => {
    const res = await api(`/api/devices/${id}`, { method: "DELETE" });
    if (res.ok) {
      setDevices((prev) => prev.filter((d) => d.id !== id));
      if (id === deviceId) {
        localStorage.removeItem("device_id");
        setDeviceId(null);
      }
    }
  }, [deviceId]);

  const updateDeviceOnline = useCallback((id: string, online: boolean) => {
    setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, online } : d)));
  }, []);

  return (
    <DeviceContext.Provider value={{ deviceId, devices, refreshDevices, renameDevice, removeDevice, updateDeviceOnline }}>
      {children}
    </DeviceContext.Provider>
  );
}

export function useDevices() {
  const ctx = useContext(DeviceContext);
  if (!ctx) throw new Error("useDevices must be used within DeviceProvider");
  return ctx;
}
