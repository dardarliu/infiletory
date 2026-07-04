"use client";

import { useTransfers, TransferState } from "@/lib/transfer-context";

export default function TransferBar() {
  const { transfers } = useTransfers();

  const active = transfers.filter((t) => t.status !== "done");
  if (active.length === 0) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 border-t border-[#333] bg-[#0a0a0a] z-50">
      <div className="max-w-screen-lg mx-auto px-4 py-2 space-y-1">
        {active.map((t) => (
          <TransferRow key={t.requestId} transfer={t} />
        ))}
      </div>
    </div>
  );
}

function TransferRow({ transfer }: { transfer: TransferState }) {
  const { requestId, fileName, direction, status, progress, error } = transfer;

  const statusText = () => {
    switch (status) {
      case "awaiting-file":
        return "select file...";
      case "connecting":
        return "connecting...";
      case "transferring":
        return progress >= 0 ? `${progress}%` : "receiving...";
      case "relay":
        return "relay...";
      case "hashing":
        return "verifying...";
      case "done":
        return "done";
      case "failed":
        return error || "failed";
      default:
        return status;
    }
  };

  return (
    <div className="flex items-center gap-3 text-xs">
      <span className="text-[#525252] w-12 shrink-0">{direction === "send" ? "send" : "recv"}</span>
      <span className="truncate flex-1">{fileName}</span>
      <span className="text-[#737373] shrink-0">{statusText()}</span>
      {status === "transferring" && progress >= 0 && (
        <div className="w-24 h-1 bg-[#222] shrink-0">
          <div className="h-full bg-[#fafafa]" style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  );
}
