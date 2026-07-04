"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useWebSocket } from "@/lib/websocket-context";
import { formatSize, timeRemaining } from "@/lib/format";

type TrashSource = {
  device_id: string;
  device_name: string;
  revoked_at: string;
  expires_at: string;
};

type TrashFile = {
  hash: string;
  name: string;
  size: number;
  sources: TrashSource[];
};

export default function TrashPage() {
  const [files, setFiles] = useState<TrashFile[]>([]);
  const [loading, setLoading] = useState(true);
  const { subscribe } = useWebSocket();

  useEffect(() => {
    loadTrash();
  }, []);

  useEffect(() => {
    return subscribe("catalog:updated", () => loadTrash());
  }, [subscribe]);

  async function loadTrash() {
    const res = await api("/api/trash");
    if (res.ok) setFiles(await res.json());
    setLoading(false);
  }

  async function handleRestore(hash: string, deviceId?: string) {
    await api("/api/trash/restore", {
      method: "POST",
      body: JSON.stringify({ hash, device_id: deviceId }),
    });
    await loadTrash();
  }

  async function handleDelete(hash: string, deviceId?: string) {
    await api("/api/trash/delete", {
      method: "POST",
      body: JSON.stringify({ hash, device_id: deviceId }),
    });
    await loadTrash();
  }

  return (
    <div>
      <h2 className="text-sm font-semibold mb-4">trash</h2>
      <p className="text-xs text-[#525252] mb-4">revoked sources are permanently deleted after 7 days.</p>

      {loading ? (
        <p className="text-xs text-[#525252]">loading...</p>
      ) : files.length === 0 ? (
        <p className="text-xs text-[#525252]">trash is empty</p>
      ) : (
        <div className="space-y-2">
          {files.map((f) => (
            <div key={f.hash} className="border border-[#222] px-3 py-2">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs truncate min-w-0">{f.name}</span>
                <div className="flex items-center gap-3 shrink-0 ml-3">
                  <span className="text-xs text-[#525252]">{formatSize(f.size)}</span>
                  <button onClick={() => handleRestore(f.hash)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                    restore all
                  </button>
                  <button onClick={() => handleDelete(f.hash)} className="text-xs text-[#525252] hover:text-red-400">
                    delete all
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                {f.sources.map((s) => (
                  <div key={s.device_id} className="flex items-center justify-between pl-3">
                    <span className="text-xs text-[#525252]">
                      {s.device_name} — {timeRemaining(s.expires_at)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button onClick={() => handleRestore(f.hash, s.device_id)} className="text-xs text-[#525252] hover:text-[#fafafa]">
                        restore
                      </button>
                      <button onClick={() => handleDelete(f.hash, s.device_id)} className="text-xs text-[#525252] hover:text-red-400">
                        delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
