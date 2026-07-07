"use client";

import { useTransfers, TransferState } from "@/lib/transfer-context";

export default function TransferBar() {
  const { transfers, dismissTransfer } = useTransfers();

  if (transfers.length === 0) return null;

  return (
    <div className="fixed bottom-0 right-0 left-0 md:left-48 border-t border-[#333] bg-[#0a0a0a] z-50">
      <div className="px-4 py-2 space-y-1">
        {transfers.map((t) => (
          <TransferRow key={t.requestId} transfer={t} onDismiss={() => dismissTransfer(t.requestId)} />
        ))}
      </div>
    </div>
  );
}

function TransferRow({ transfer, onDismiss }: { transfer: TransferState; onDismiss: () => void }) {
  const { fileName, direction, status, progress, error } = transfer;

  const statusText = () => {
    switch (status) {
      case "awaiting-file":
        return "waiting for file...";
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
      <span className="text-[#525252] shrink-0">{direction === "send" ? "↑" : "↓"}</span>
      <span className="truncate flex-1">{fileName}</span>
      <span className={`shrink-0 ${status === "failed" ? "text-red-400" : "text-[#737373]"}`}>{statusText()}</span>
      {status === "transferring" && progress >= 0 && (
        <div className="w-24 h-1 bg-[#222] shrink-0">
          <div className="h-full bg-[#fafafa]" style={{ width: `${progress}%` }} />
        </div>
      )}
      <button onClick={onDismiss} className="text-[#525252] hover:text-[#fafafa] shrink-0">x</button>
    </div>
  );
}
