"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { api } from "@/lib/api";
import { useWebSocket } from "@/lib/websocket-context";
import { useTransfers, useTransferMeta } from "@/lib/transfer-context";
import { Request } from "@/lib/types";

export default function RequestsPage() {
  const [outgoing, setOutgoing] = useState<Request[]>([]);
  const [incoming, setIncoming] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const { subscribe } = useWebSocket();
  const { transfers, startSend, provideFile } = useTransfers();
  const { registerReceiveExpectation } = useTransferMeta();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingAcceptId, setPendingAcceptId] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    const res = await api("/api/requests");
    if (res.ok) {
      const data = await res.json();
      setOutgoing(data.outgoing || []);
      setIncoming(data.incoming || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    const unsub1 = subscribe("job:new", () => loadRequests());
    const unsub2 = subscribe("catalog:updated", () => loadRequests());
    return () => { unsub1(); unsub2(); };
  }, [subscribe, loadRequests]);

  // Register expectations for outgoing requests so transfer context can track them
  useEffect(() => {
    for (const r of outgoing) {
      if (r.status === "pending" || r.status === "matched") {
        registerReceiveExpectation(r.id, r.file_name || r.hash.slice(0, 12), r.hash);
      }
    }
  }, [outgoing, registerReceiveExpectation]);

  async function handleCancel(id: string) {
    await api(`/api/requests/${id}`, { method: "DELETE" });
    await loadRequests();
  }

  async function handleReset(id: string) {
    await api("/api/transfers/reset", {
      method: "POST",
      body: JSON.stringify({ request_id: id }),
    });
    await loadRequests();
  }

  async function handleAccept(id: string) {
    const res = await api("/api/transfers/accept", {
      method: "POST",
      body: JSON.stringify({ request_id: id }),
    });
    if (res.ok) {
      // Find the request to get file info
      const req = incoming.find((r) => r.id === id);
      const fileName = req?.file_name || req?.hash.slice(0, 12) || "file";
      const hash = req?.hash || "";

      // Start the send transfer — user needs to select file
      startSend(id, fileName, hash);
      setPendingAcceptId(id);

      // Prompt file selection
      if (fileInputRef.current) {
        fileInputRef.current.click();
      }
    }
    await loadRequests();
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file && pendingAcceptId) {
      provideFile(pendingAcceptId, file);
      setPendingAcceptId(null);
    }
    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleReupload(id: string, fileName: string, hash: string) {
    startSend(id, fileName, hash);
    setPendingAcceptId(id);
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  }

  function getTransfer(requestId: string) {
    return transfers.find((tr) => tr.requestId === requestId) || null;
  }

  function getTransferLabel(requestId: string): string | null {
    const t = getTransfer(requestId);
    if (!t) return null;
    if (t.status === "transferring" && t.progress >= 0) return `${t.progress}%`;
    if (t.status === "awaiting-file") return "waiting for file...";
    if (t.status === "connecting") return "connecting...";
    if (t.status === "relay") return "relay...";
    if (t.status === "hashing") return "verifying...";
    if (t.status === "done") return "done";
    if (t.status === "failed") return t.error || "failed";
    return t.status;
  }

  return (
    <div>
      <h2 className="text-sm font-semibold mb-4">requests</h2>

      {/* Hidden file input for source file selection */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileSelected}
      />

      {loading ? (
        <p className="text-xs text-[#525252]">loading...</p>
      ) : (<>
      <div className="mb-6">
        <h3 className="text-xs text-[#737373] mb-2">incoming — your other sessions need these files</h3>
        {incoming.length === 0 ? (
          <p className="text-xs text-[#525252]">no incoming requests</p>
        ) : (
          <div className="space-y-1">
            {incoming.map((r) => {
              const t = getTransfer(r.id);
              const label = getTransferLabel(r.id);
              return (
                <div key={r.id} className="flex items-center justify-between px-3 py-2 border border-[#222]">
                  <div className="text-xs">
                    <span>{r.file_name || r.hash.slice(0, 12)}</span>
                    <span className="text-[#525252] ml-2">{label || r.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === "pending" && !t && (
                      <button onClick={() => handleAccept(r.id)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                        accept
                      </button>
                    )}
                    {r.status === "matched" && !t && (
                      <button onClick={() => handleReupload(r.id, r.file_name || r.hash.slice(0, 12), r.hash)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                        retry
                      </button>
                    )}
                    {t?.status === "failed" && (
                      <button onClick={() => handleReupload(r.id, r.file_name || r.hash.slice(0, 12), r.hash)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                        reupload
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-xs text-[#737373] mb-2">outgoing — files you requested from other sessions</h3>
        {outgoing.filter((r) => r.status !== "completed").length === 0 ? (
          <p className="text-xs text-[#525252]">no outgoing requests</p>
        ) : (
          <div className="space-y-1">
            {outgoing.filter((r) => r.status !== "completed").map((r) => {
              const label = getTransferLabel(r.id);
              const t = getTransfer(r.id);
              return (
                <div key={r.id} className="flex items-center justify-between px-3 py-2 border border-[#222]">
                  <div className="text-xs">
                    <span>{r.file_name || r.hash.slice(0, 12)}</span>
                    <span className="text-[#525252] ml-2">{label || r.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === "matched" && !t && (
                      <button onClick={() => handleReset(r.id)} className="text-xs text-[#737373] hover:text-[#fafafa]">
                        reset
                      </button>
                    )}
                    {(r.status === "pending" || r.status === "matched") && !t && (
                      <button onClick={() => handleCancel(r.id)} className="text-xs text-[#525252] hover:text-red-400">
                        cancel
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      </>)}
    </div>
  );
}
