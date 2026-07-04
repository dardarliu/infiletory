"use client";

import { useState } from "react";
import { useDevices } from "@/lib/device-context";
import { formatDate } from "@/lib/format";

export default function SessionsPage() {
  const { deviceId, devices, renameDevice, removeDevice } = useDevices();
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const loading = devices.length === 0;

  function startEdit(id: string, name: string) {
    setEditing(id);
    setEditName(name);
  }

  async function saveEdit(id: string) {
    if (editName.trim()) await renameDevice(id, editName.trim());
    setEditing(null);
  }

  return (
    <div>
      <h2 className="text-sm font-semibold mb-4">sessions</h2>
      {loading ? (
        <p className="text-xs text-[#525252]">loading...</p>
      ) : (
      <div className="space-y-1">
        {[...devices].sort((a, b) => (a.id === deviceId ? -1 : b.id === deviceId ? 1 : 0)).map((d) => (
          <div key={d.id} className="flex items-center justify-between px-3 py-2 border border-[#222]">
            <div className="flex items-center gap-2">
              <span className={`w-1.5 h-1.5 rounded-full ${d.online ? "bg-green-500" : "bg-[#525252]"}`} />
              {editing === d.id ? (
                <form onSubmit={(e) => { e.preventDefault(); saveEdit(d.id); }} className="flex items-center gap-2">
                  <input
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onBlur={() => saveEdit(d.id)}
                    className="bg-transparent border border-[#333] px-2 py-0.5 text-xs focus:outline-none focus:border-[#555]"
                  />
                </form>
              ) : (
                <span className="text-xs">
                  {d.name}
                  {d.id === deviceId && <span className="text-[#525252] ml-1">(current)</span>}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-[#525252]">{formatDate(d.created_at)}</span>
              {editing !== d.id && (
                <>
                  <button onClick={() => startEdit(d.id, d.name)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                    rename
                  </button>
                  {d.id !== deviceId && (
                    <button onClick={() => removeDevice(d.id)} className="text-xs text-[#525252] hover:text-red-400">
                      remove
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}
