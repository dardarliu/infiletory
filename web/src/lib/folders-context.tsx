"use client";

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { api } from "./api";
import { useWebSocket } from "./websocket-context";
import { Folder } from "./types";

type FoldersContextType = {
  folders: Folder[];
  currentFolderId: string | null;
  setCurrentFolder: (id: string | null) => void;
  breadcrumb: Folder[];
  childFolders: Folder[];
  createFolder: (name: string, parentId?: string | null) => Promise<void>;
  renameFolder: (id: string, name: string) => Promise<void>;
  moveFolder: (id: string, parentId: string | null) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
  refreshFolders: () => Promise<void>;
};

const FoldersContext = createContext<FoldersContextType | null>(null);

export function FoldersProvider({ children }: { children: ReactNode }) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [currentFolderId, setCurrentFolder] = useState<string | null>(null);
  const { subscribe } = useWebSocket();

  useEffect(() => {
    refreshFolders();
  }, []);

  useEffect(() => {
    return subscribe("catalog:updated", () => refreshFolders());
  }, [subscribe]);

  const refreshFolders = useCallback(async () => {
    const res = await api("/api/folders");
    if (res.ok) setFolders(await res.json());
  }, []);

  const breadcrumb = (() => {
    const trail: Folder[] = [];
    let id = currentFolderId;
    while (id) {
      const f = folders.find((f) => f.id === id);
      if (!f) break;
      trail.unshift(f);
      id = f.parent_id;
    }
    return trail;
  })();

  const childFolders = folders.filter((f) => f.parent_id === currentFolderId);

  const createFolder = useCallback(async (name: string, parentId?: string | null) => {
    const res = await api("/api/folders", {
      method: "POST",
      body: JSON.stringify({ name, parent_id: parentId ?? currentFolderId }),
    });
    if (res.ok) {
      const f: Folder = await res.json();
      setFolders((prev) => [...prev, f]);
    }
  }, [currentFolderId]);

  const renameFolder = useCallback(async (id: string, name: string) => {
    const res = await api(`/api/folders/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
    }
  }, []);

  const moveFolder = useCallback(async (id: string, parentId: string | null) => {
    const res = await api(`/api/folders/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ parent_id: parentId }),
    });
    if (res.ok) {
      setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, parent_id: parentId } : f)));
    }
  }, []);

  const deleteFolder = useCallback(async (id: string) => {
    const res = await api(`/api/folders/${id}`, { method: "DELETE" });
    if (res.ok) {
      setFolders((prev) => prev.filter((f) => f.id !== id));
      if (currentFolderId === id) setCurrentFolder(null);
    }
  }, [currentFolderId]);

  return (
    <FoldersContext.Provider value={{
      folders, currentFolderId, setCurrentFolder, breadcrumb, childFolders,
      createFolder, renameFolder, moveFolder, deleteFolder, refreshFolders,
    }}>
      {children}
    </FoldersContext.Provider>
  );
}

export function useFolders() {
  const ctx = useContext(FoldersContext);
  if (!ctx) throw new Error("useFolders must be used within FoldersProvider");
  return ctx;
}
