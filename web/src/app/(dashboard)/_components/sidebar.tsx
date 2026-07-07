"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useWebSocket } from "@/lib/websocket-context";
import { useDevices } from "@/lib/device-context";
import { useFolders } from "@/lib/folders-context";
import { api } from "@/lib/api";

type Props = {
  user: { email: string };
  onLogout: () => void;
};

const NAV = [
  { href: "/", label: "files" },
  { href: "/sessions", label: "sessions" },
  { href: "/requests", label: "requests" },
  { href: "/trash", label: "trash" },
];

export default function Sidebar({ user, onLogout }: Props) {
  const pathname = usePathname();
  const { connected, subscribe } = useWebSocket();
  const { deviceId, devices } = useDevices();
  const { folders, currentFolderId, setCurrentFolder } = useFolders();
  const [open, setOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const loadPendingCount = useCallback(async () => {
    const res = await api("/api/requests").catch(() => null);
    if (res?.ok) {
      const data = await res.json();
      const incoming = data.incoming || [];
      setPendingCount(incoming.filter((r: any) => r.status === "pending").length);
    }
  }, []);

  useEffect(() => {
    loadPendingCount();
  }, [loadPendingCount]);

  useEffect(() => {
    const unsub1 = subscribe("job:new", () => loadPendingCount());
    const unsub2 = subscribe("catalog:updated", () => loadPendingCount());
    return () => { unsub1(); unsub2(); };
  }, [subscribe, loadPendingCount]);

  const currentDevice = devices.find((d) => d.id === deviceId);
  const rootFolders = folders.filter((f) => f.parent_id === null);

  return (
    <>
    {/* mobile toggle */}
    <button
      onClick={() => setOpen(!open)}
      className="md:hidden fixed top-4 right-4 z-50 text-xs border border-[#333] px-2 py-1 bg-[#0a0a0a]"
    >
      {open ? "close" : "menu"}
    </button>

    <aside className={`w-48 border-r border-[#222] flex flex-col p-4 shrink-0 fixed md:relative inset-y-0 left-0 z-40 bg-[#0a0a0a] transition-transform md:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="mb-6">
        <h1 className="text-sm font-semibold">infiletory</h1>
        <p className="text-xs text-[#525252] mt-0.5 truncate">{user.email}</p>
        {currentDevice && (
          <p className="text-xs text-[#525252] truncate">{currentDevice.name}</p>
        )}
      </div>

      <nav className="space-y-1 mb-6">
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center justify-between px-2 py-1 text-xs ${
              pathname === item.href ? "bg-[#111] text-[#fafafa]" : "text-[#737373] hover:text-[#fafafa]"
            }`}
          >
            {item.label}
            {item.label === "requests" && pendingCount > 0 && (
              <span className="bg-[#fafafa] text-[#0a0a0a] text-[10px] font-medium px-1.5 py-0.5 rounded-full leading-none">
                {pendingCount}
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="flex-1 overflow-auto">
        <p className="text-xs text-[#525252] mb-2">folders</p>
        <button
          onClick={() => setCurrentFolder(null)}
          className={`block w-full text-left px-2 py-1 text-xs ${
            currentFolderId === null ? "text-[#fafafa]" : "text-[#737373] hover:text-[#fafafa]"
          }`}
        >
          /
        </button>
        {rootFolders.map((f) => (
          <FolderItem key={f.id} folder={f} folders={folders} currentFolderId={currentFolderId} setCurrentFolder={setCurrentFolder} depth={1} />
        ))}
      </div>

      <div className="mt-4 pt-4 border-t border-[#222]">
        <div className="flex items-center gap-1.5 mb-2">
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? "bg-green-500" : "bg-[#525252]"}`} />
          <span className="text-xs text-[#525252]">{connected ? "connected" : "reconnecting..."}</span>
        </div>
        <button onClick={onLogout} className="text-xs text-[#737373] hover:text-[#fafafa]">
          sign out
        </button>
      </div>
    </aside>
    </>
  );
}

function FolderItem({ folder, folders, currentFolderId, setCurrentFolder, depth }: {
  folder: { id: string; name: string; parent_id: string | null };
  folders: { id: string; name: string; parent_id: string | null }[];
  currentFolderId: string | null;
  setCurrentFolder: (id: string | null) => void;
  depth: number;
}) {
  const children = folders.filter((f) => f.parent_id === folder.id);

  return (
    <div>
      <button
        onClick={() => setCurrentFolder(folder.id)}
        className={`block w-full text-left py-1 text-xs truncate ${
          currentFolderId === folder.id ? "text-[#fafafa]" : "text-[#737373] hover:text-[#fafafa]"
        }`}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
      >
        {folder.name}
      </button>
      {children.map((c) => (
        <FolderItem key={c.id} folder={c} folders={folders} currentFolderId={currentFolderId} setCurrentFolder={setCurrentFolder} depth={depth + 1} />
      ))}
    </div>
  );
}
