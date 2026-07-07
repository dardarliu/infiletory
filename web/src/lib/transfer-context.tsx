"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from "react";
import { useWebSocket } from "./websocket-context";
import { api, getAccessToken } from "./api";

export type TransferState = {
  requestId: string;
  fileName: string;
  hash: string;
  direction: "send" | "receive";
  status: "awaiting-file" | "connecting" | "transferring" | "relay" | "hashing" | "done" | "failed";
  progress: number; // 0-100
  error?: string;
  _lastActivity?: number;
  _settledAt?: number;
};

type TransferContextType = {
  transfers: TransferState[];
  startSend: (requestId: string, fileName: string, hash: string) => void;
  provideFile: (requestId: string, file: File) => void;
  dismissTransfer: (requestId: string) => void;
};

const TransferContext = createContext<TransferContextType | null>(null);

const CHUNK_SIZE = 64 * 1024; // 64KB
const ICE_TIMEOUT = 10_000; // 10 seconds

export function TransferProvider({ children }: { children: ReactNode }) {
  const { subscribe, send: wsSend } = useWebSocket();
  const [transfers, setTransfers] = useState<TransferState[]>([]);
  const transfersRef = useRef<TransferState[]>([]);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const filesRef = useRef<Map<string, File>>(new Map());
  const metaRef = useRef<Map<string, { fileName: string; hash: string; sourceDevice?: string }>>(new Map());

  // Keep ref in sync with state for use in callbacks
  useEffect(() => { transfersRef.current = transfers; }, [transfers]);

  const updateTransfer = useCallback((requestId: string, update: Partial<TransferState>) => {
    const now = Date.now();
    setTransfers((prev) =>
      prev.map((t) => {
        if (t.requestId !== requestId) return t;
        const merged = { ...t, ...update, _lastActivity: now };
        if (update.status === "done" || update.status === "failed") {
          merged._settledAt = now;
        }
        return merged;
      })
    );
  }, []);

  const addTransfer = useCallback((t: TransferState) => {
    setTransfers((prev) => {
      if (prev.find((x) => x.requestId === t.requestId)) return prev;
      return [...prev, { ...t, _lastActivity: Date.now() }];
    });
  }, []);

  const removeTransfer = useCallback((requestId: string) => {
    setTransfers((prev) => prev.filter((t) => t.requestId !== requestId));
  }, []);

  // --- Auto-cleanup for terminal states ---
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setTransfers((prev) => prev.filter((t) => {
        if (!t._settledAt) return true;
        if (t.status === "done" && now - t._settledAt > 3000) return false;
        if (t.status === "failed" && now - t._settledAt > 8000) return false;
        return true;
      }));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // --- Stall detection: remove entries stuck in non-terminal states ---
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setTransfers((prev) => prev.map((t) => {
        if (!t._lastActivity) return t;
        const stalled = now - t._lastActivity;
        if (t.status === "awaiting-file" && stalled > 60_000) {
          return { ...t, status: "failed" as const, error: "timed out", _settledAt: now };
        }
        if (t.status === "connecting" && t.direction === "send" && stalled > 30_000) {
          return { ...t, status: "failed" as const, error: "connection timed out", _settledAt: now };
        }
        if ((t.status === "relay" || t.status === "transferring") && stalled > 60_000) {
          return { ...t, status: "failed" as const, error: "transfer stalled", _settledAt: now };
        }
        return t;
      }));
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  // --- SOURCE SIDE: Accept was called, now we wait for user to pick file ---
  const startSend = useCallback((requestId: string, fileName: string, hash: string) => {
    const now = Date.now();
    setTransfers((prev) => {
      const existing = prev.find((x) => x.requestId === requestId);
      if (existing) {
        return prev.map((t) => t.requestId === requestId
          ? { ...t, status: "awaiting-file" as const, progress: 0, error: undefined, _lastActivity: now, _settledAt: undefined }
          : t
        );
      }
      return [...prev, { requestId, fileName, hash, direction: "send" as const, status: "awaiting-file" as const, progress: 0, _lastActivity: now }];
    });
  }, []);

  // --- SOURCE SIDE: User selected the file, initiate WebRTC ---
  const provideFile = useCallback((requestId: string, file: File) => {
    filesRef.current.set(requestId, file);
    updateTransfer(requestId, { status: "connecting" });
    initiateSendWebRTC(requestId);
  }, [updateTransfer]);

  function initiateSendWebRTC(requestId: string) {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    pcsRef.current.set(requestId, pc);

    const dc = pc.createDataChannel("file", { ordered: true });
    let iceTimeout: ReturnType<typeof setTimeout> | null = null;

    // ICE timeout fallback
    iceTimeout = setTimeout(() => {
      if (dc.readyState !== "open") {
        pc.close();
        pcsRef.current.delete(requestId);
        wsSend({ type: "relay:request", data: { request_id: requestId } });
      }
    }, ICE_TIMEOUT);

    dc.onopen = () => {
      if (iceTimeout) clearTimeout(iceTimeout);
      updateTransfer(requestId, { status: "transferring" });
      sendFileOverChannel(requestId, dc);
    };

    dc.onerror = () => {
      if (iceTimeout) clearTimeout(iceTimeout);
      updateTransfer(requestId, { status: "failed", error: "data channel error" });
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        wsSend({
          type: "signal:ice",
          data: { request_id: requestId, candidate: e.candidate.toJSON() },
        });
      }
    };

    pc.createOffer().then((offer) => {
      pc.setLocalDescription(offer);
      wsSend({
        type: "signal:offer",
        data: { request_id: requestId, sdp: offer.sdp },
      });
    });
  }

  async function sendFileOverChannel(requestId: string, dc: RTCDataChannel) {
    const file = filesRef.current.get(requestId);
    if (!file) return;

    const total = file.size;
    let sent = 0;

    const reader = file.stream().getReader();

    const sendChunk = async () => {
      while (true) {
        // Backpressure: wait if buffered amount is too high
        if (dc.bufferedAmount > CHUNK_SIZE * 16) {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }

        const { done, value } = await reader.read();
        if (done) break;

        // Split into CHUNK_SIZE pieces
        let offset = 0;
        while (offset < value.length) {
          const chunk = value.slice(offset, offset + CHUNK_SIZE);
          dc.send(chunk);
          offset += chunk.length;
          sent += chunk.length;
          updateTransfer(requestId, { progress: Math.round((sent / total) * 100) });
        }
      }

      // Signal end of file
      dc.send(new ArrayBuffer(0));
      updateTransfer(requestId, { status: "done", progress: 100 });
      setTimeout(() => {
        dc.close();
        const pc = pcsRef.current.get(requestId);
        if (pc) pc.close();
        pcsRef.current.delete(requestId);
        filesRef.current.delete(requestId);
      }, 1000);
    };

    sendChunk().catch(() => {
      updateTransfer(requestId, { status: "failed", error: "send error" });
    });
  }

  // --- RECEIVE SIDE: handle signal:offer, create answer ---
  function handleOffer(requestId: string, sdp: string) {
    let transfer = transfersRef.current.find((t) => t.requestId === requestId && t.direction === "receive");
    if (!transfer) {
      // Offer arrived before transfer:matched — create the receive entry from metadata
      const meta = metaRef.current.get(requestId);
      if (!meta) return;
      addTransfer({
        requestId,
        fileName: meta.fileName,
        hash: meta.hash,
        direction: "receive",
        status: "connecting",
        progress: 0,
      });
    } else {
      updateTransfer(requestId, { status: "connecting" });
    }

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    pcsRef.current.set(requestId, pc);

    let iceTimeout: ReturnType<typeof setTimeout> | null = null;
    iceTimeout = setTimeout(() => {
      if (!receivedAnyData) {
        pc.close();
        pcsRef.current.delete(requestId);
        wsSend({ type: "relay:request", data: { request_id: requestId } });
      }
    }, ICE_TIMEOUT);

    let receivedAnyData = false;
    const chunks: ArrayBuffer[] = [];
    let receivedBytes = 0;

    pc.ondatachannel = (e) => {
      const dc = e.channel;
      dc.binaryType = "arraybuffer";

      dc.onmessage = (evt) => {
        if (iceTimeout) { clearTimeout(iceTimeout); iceTimeout = null; }
        const data = evt.data as ArrayBuffer;

        if (data.byteLength === 0) {
          // End of file signal
          updateTransfer(requestId, { status: "hashing", progress: 100 });
          finalizeReceive(requestId, chunks);
          dc.close();
          pc.close();
          pcsRef.current.delete(requestId);
          return;
        }

        receivedAnyData = true;
        chunks.push(data);
        receivedBytes += data.byteLength;
        // We don't know total size from sender via WebRTC, so show bytes received
        updateTransfer(requestId, { status: "transferring", progress: -1 });
      };

      dc.onopen = () => {
        updateTransfer(requestId, { status: "transferring" });
      };
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        wsSend({
          type: "signal:ice",
          data: { request_id: requestId, candidate: e.candidate.toJSON() },
        });
      }
    };

    pc.setRemoteDescription({ type: "offer", sdp }).then(() => {
      flushIceCandidates(requestId);
      return pc.createAnswer();
    }).then((answer) => {
      pc.setLocalDescription(answer);
      wsSend({
        type: "signal:answer",
        data: { request_id: requestId, sdp: answer.sdp },
      });
    });
  }

  function handleAnswer(requestId: string, sdp: string) {
    const pc = pcsRef.current.get(requestId);
    if (!pc) return;
    pc.setRemoteDescription({ type: "answer", sdp }).then(() => {
      flushIceCandidates(requestId);
    });
  }

  const iceBufRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());

  function handleIce(requestId: string, candidate: RTCIceCandidateInit) {
    const pc = pcsRef.current.get(requestId);
    if (!pc) {
      // Buffer until PC exists
      if (!iceBufRef.current.has(requestId)) iceBufRef.current.set(requestId, []);
      iceBufRef.current.get(requestId)!.push(candidate);
      return;
    }
    if (!pc.remoteDescription) {
      if (!iceBufRef.current.has(requestId)) iceBufRef.current.set(requestId, []);
      iceBufRef.current.get(requestId)!.push(candidate);
      return;
    }
    pc.addIceCandidate(new RTCIceCandidate(candidate));
  }

  function flushIceCandidates(requestId: string) {
    const pc = pcsRef.current.get(requestId);
    const buf = iceBufRef.current.get(requestId);
    if (!pc || !buf) return;
    for (const c of buf) {
      pc.addIceCandidate(new RTCIceCandidate(c));
    }
    iceBufRef.current.delete(requestId);
  }

  // --- Hash and complete ---
  async function finalizeReceive(requestId: string, chunks: ArrayBuffer[]) {
    try {
      const blob = new Blob(chunks);
      const arrayBuf = await blob.arrayBuffer();
      const hashBuf = await crypto.subtle.digest("SHA-256", arrayBuf);
      const hashArr = Array.from(new Uint8Array(hashBuf));
      const computedHash = hashArr.map((b) => b.toString(16).padStart(2, "0")).join("");

      const meta = metaRef.current.get(requestId);
      const expectedHash = meta?.hash || "";

      // Call complete endpoint — server will verify hash
      const res = await api("/api/transfers/complete", {
        method: "POST",
        body: JSON.stringify({ request_id: requestId, hash: computedHash }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.error === "hash_mismatch") {
          // Source will be notified to re-upload, requester just waits
          updateTransfer(requestId, { status: "connecting", progress: 0 });
        } else {
          updateTransfer(requestId, { status: "failed", error: "complete failed" });
        }
        return;
      }

      // Trigger download
      const fileName = meta?.fileName || "download";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      updateTransfer(requestId, { status: "done", progress: 100 });
      metaRef.current.delete(requestId);
    } catch {
      updateTransfer(requestId, { status: "failed", error: "hash computation failed" });
    }
  }

  // --- RELAY FALLBACK ---
  async function handleRelayStart(requestId: string) {
    let transfer = transfersRef.current.find((t) => t.requestId === requestId);

    if (!transfer) {
      // Might be receiver side that never got WebRTC going — create from metadata
      const meta = metaRef.current.get(requestId);
      if (meta) {
        addTransfer({
          requestId,
          fileName: meta.fileName,
          hash: meta.hash,
          direction: "receive",
          status: "relay",
          progress: 0,
        });
        // Give state time to update
        await new Promise((r) => setTimeout(r, 100));
        await relayDownload(requestId);
        return;
      }
      return;
    }

    if (transfer.status === "done") return;

    updateTransfer(requestId, { status: "relay" });

    if (transfer.direction === "send") {
      // Small delay to let download side connect first
      await new Promise((r) => setTimeout(r, 1000));
      await relayUpload(requestId);
    } else {
      await relayDownload(requestId);
    }
  }

  async function relayUpload(requestId: string) {
    const file = filesRef.current.get(requestId);
    if (!file) {
      updateTransfer(requestId, { status: "failed", error: "no file for relay" });
      return;
    }

    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL!;
      const token = getAccessToken();
      const deviceId = localStorage.getItem("device_id") || "";

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${apiUrl}/api/transfers/upload?request_id=${requestId}`);
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.setRequestHeader("X-Device-ID", deviceId);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");

        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            updateTransfer(requestId, { progress: Math.round((e.loaded / e.total) * 100) });
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`upload status ${xhr.status}`));
        };
        xhr.onerror = () => reject(new Error("network error"));

        xhr.send(file);
      });

      updateTransfer(requestId, { status: "done", progress: 100 });
      filesRef.current.delete(requestId);
    } catch {
      updateTransfer(requestId, { status: "failed", error: "relay upload error" });
    }
  }

  async function relayDownload(requestId: string) {
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL!;
      const token = getAccessToken();
      const deviceId = localStorage.getItem("device_id") || "";

      const res = await fetch(`${apiUrl}/api/transfers/download?request_id=${requestId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Device-ID": deviceId,
        },
      });

      if (!res.ok || !res.body) {
        updateTransfer(requestId, { status: "failed", error: "relay download failed" });
        return;
      }

      updateTransfer(requestId, { status: "transferring" });

      const reader = res.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }

      updateTransfer(requestId, { status: "hashing" });

      // Hash and verify
      const blob = new Blob(chunks as unknown as BlobPart[]);
      const arrayBuf = await blob.arrayBuffer();
      const hashBuf = await crypto.subtle.digest("SHA-256", arrayBuf);
      const hashArr = Array.from(new Uint8Array(hashBuf));
      const computedHash = hashArr.map((b) => b.toString(16).padStart(2, "0")).join("");

      const meta = metaRef.current.get(requestId);
      const expectedHash = meta?.hash || "";

      if (computedHash !== expectedHash) {
        updateTransfer(requestId, { status: "failed", error: "hash mismatch" });
        return;
      }

      const completeRes = await api("/api/transfers/complete", {
        method: "POST",
        body: JSON.stringify({ request_id: requestId, hash: computedHash }),
      });

      if (!completeRes.ok) {
        updateTransfer(requestId, { status: "failed", error: "complete failed" });
        return;
      }

      // Trigger download
      const fileName = meta?.fileName || "download";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      updateTransfer(requestId, { status: "done", progress: 100 });
      metaRef.current.delete(requestId);
    } catch {
      updateTransfer(requestId, { status: "failed", error: "relay download error" });
    }
  }

  // --- WebSocket event subscriptions ---
  useEffect(() => {
    const unsubs: (() => void)[] = [];

    unsubs.push(subscribe("transfer:matched", (msg: any) => {
      const { request_id } = msg.data;
      // Look up metadata from existing outgoing requests
      const meta = metaRef.current.get(request_id);
      if (meta) {
        addTransfer({
          requestId: request_id,
          fileName: meta.fileName,
          hash: meta.hash,
          direction: "receive",
          status: "connecting",
          progress: 0,
        });
        // Requester-side timeout: if no data within 10s, request relay
        setTimeout(() => {
          const t = transfersRef.current.find((x) => x.requestId === request_id);
          if (t && t.status === "connecting") {
            wsSend({ type: "relay:request", data: { request_id } });
          }
        }, ICE_TIMEOUT);
        // Cleanup timeout: if still connecting/relay after 30s, remove transfer entry
        // so the UI falls back to showing DB status with retry button
        setTimeout(() => {
          const t = transfersRef.current.find((x) => x.requestId === request_id);
          if (t && (t.status === "connecting" || t.status === "relay")) {
            removeTransfer(request_id);
          }
        }, 30_000);
      }
    }));

    unsubs.push(subscribe("signal:offer", (msg: any) => {
      const { request_id, sdp } = msg.data;
      handleOffer(request_id, sdp);
    }));

    unsubs.push(subscribe("signal:answer", (msg: any) => {
      const { request_id, sdp } = msg.data;
      handleAnswer(request_id, sdp);
    }));

    unsubs.push(subscribe("signal:ice", (msg: any) => {
      const { request_id, candidate } = msg.data;
      handleIce(request_id, candidate);
    }));

    unsubs.push(subscribe("relay:start", (msg: any) => {
      const { request_id } = msg.data;
      handleRelayStart(request_id);
    }));

    unsubs.push(subscribe("transfer:failed", (msg: any) => {
      const { request_id, reason, target } = msg.data;
      if (target === "source") {
        // Show error on the source side
        updateTransfer(request_id, { status: "failed", error: reason });
      }
    }));

    return () => unsubs.forEach((u) => u());
  }, [subscribe, addTransfer, updateTransfer]);

  // Method to pre-register metadata for an outgoing request (so we can track it when matched)
  const registerReceiveExpectation = useCallback((requestId: string, fileName: string, hash: string) => {
    metaRef.current.set(requestId, { fileName, hash });
  }, []);

  return (
    <TransferContext.Provider value={{ transfers, startSend, provideFile, dismissTransfer: removeTransfer }}>
      <TransferMetaContext.Provider value={{ registerReceiveExpectation }}>
        {children}
      </TransferMetaContext.Provider>
    </TransferContext.Provider>
  );
}

// Separate context for meta registration to avoid circular dependency
type TransferMetaContextType = {
  registerReceiveExpectation: (requestId: string, fileName: string, hash: string) => void;
};

const TransferMetaContext = createContext<TransferMetaContextType | null>(null);

export function useTransfers() {
  const ctx = useContext(TransferContext);
  if (!ctx) throw new Error("useTransfers must be used within TransferProvider");
  return ctx;
}

export function useTransferMeta() {
  const ctx = useContext(TransferMetaContext);
  if (!ctx) throw new Error("useTransferMeta must be used within TransferProvider");
  return ctx;
}
