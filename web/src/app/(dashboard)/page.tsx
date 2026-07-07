"use client";

import { useEffect, useState, useRef } from "react";
import { api } from "@/lib/api";
import { useFolders } from "@/lib/folders-context";
import { useWebSocket } from "@/lib/websocket-context";
import { useTransferMeta } from "@/lib/transfer-context";
import { useDevices } from "@/lib/device-context";
import { FileEntry, Source } from "@/lib/types";
import { formatSize } from "@/lib/format";
import { createSHA256 } from "hash-wasm";

export default function FilesPage() {
  const { currentFolderId, breadcrumb, childFolders, setCurrentFolder, createFolder, deleteFolder } = useFolders();
  const { subscribe } = useWebSocket();
  const { registerReceiveExpectation } = useTransferMeta();
  const { deviceId } = useDevices();
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [fileSources, setFileSources] = useState<Source[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [declaring, setDeclaring] = useState(false);
  const [hashProgress, setHashProgress] = useState<{ name: string; progress: number } | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [showNewFolder, setShowNewFolder] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadFiles();
  }, [currentFolderId]);

  useEffect(() => {
    return subscribe("catalog:updated", () => {
      loadFiles();
      if (expandedFile) loadFileSources(expandedFile);
    });
  }, [subscribe, currentFolderId, expandedFile]);

  async function loadFiles() {
    setLoading(true);
    const query = currentFolderId ? `?folder_id=${currentFolderId}` : "?folder_id=root";
    const res = await api(`/api/files${query}`);
    if (res.ok) setFiles(await res.json());
    setLoading(false);
  }

  async function handleDeclare(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setDeclaring(true);

    for (const file of Array.from(fileList)) {
      setHashProgress({ name: file.name, progress: 0 });
      const hash = await hashFileStreaming(file, (p) => setHashProgress({ name: file.name, progress: p }));
      setHashProgress(null);

      await api("/api/files/declare", {
        method: "POST",
        body: JSON.stringify({ hash, size: file.size, name: file.name, folder_id: currentFolderId }),
      });
    }

    await loadFiles();
    setDeclaring(false);
  }

  async function handleRevoke(hash: string, revokeDeviceId?: string) {
    await api("/api/files/revoke", {
      method: "POST",
      body: JSON.stringify({ hash, device_id: revokeDeviceId || deviceId }),
    });
    await loadFiles();
    if (expandedFile === hash) {
      loadFileSources(hash);
    }
  }

  async function loadFileSources(hash: string) {
    const res = await api(`/api/files/${hash}`);
    if (res.ok) {
      const data = await res.json();
      setFileSources(data.sources || []);
    }
  }

  function toggleExpand(hash: string) {
    if (expandedFile === hash) {
      setExpandedFile(null);
      setFileSources([]);
    } else {
      setExpandedFile(hash);
      loadFileSources(hash);
    }
  }

  async function handleRequest(hash: string) {
    const file = files.find((f) => f.hash === hash);
    const res = await api("/api/requests", {
      method: "POST",
      body: JSON.stringify({ hash }),
    });
    if (res.ok) {
      const data = await res.json();
      registerReceiveExpectation(data.id, file?.name || hash.slice(0, 12), hash);
    }
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await createFolder(newFolderName.trim());
    setNewFolderName("");
    setShowNewFolder(false);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    handleDeclare(e.dataTransfer.files);
  }


  return (
    <div
      ref={containerRef}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <div className="flex items-center gap-1 mb-4 text-xs">
        <button onClick={() => setCurrentFolder(null)} className="text-[#737373] hover:text-[#fafafa]">/</button>
        {breadcrumb.map((f, i) => (
          <span key={f.id} className="flex items-center gap-1">
            {i > 0 && <span className="text-[#525252]">/</span>}
            <button onClick={() => setCurrentFolder(f.id)} className="text-[#737373] hover:text-[#fafafa]">{f.name}</button>
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2 mb-4">
        <label className="inline-flex items-center border border-[#333] px-3 py-1.5 text-xs cursor-pointer hover:bg-[#111]">
          {declaring ? (hashProgress ? `hashing ${hashProgress.name} (${Math.round(hashProgress.progress * 100)}%)` : "infiling...") : "infile"}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleDeclare(e.target.files)}
            disabled={declaring}
          />
        </label>
        <button
          onClick={() => setShowNewFolder(true)}
          className="border border-[#333] px-3 py-1.5 text-xs hover:bg-[#111]"
        >
          new folder
        </button>
      </div>

      {showNewFolder && (
        <form onSubmit={handleCreateFolder} className="flex items-center gap-2 mb-4">
          <input
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="folder name"
            className="bg-transparent border border-[#333] px-2 py-1 text-xs placeholder:text-[#525252] focus:outline-none focus:border-[#555]"
          />
          <button type="submit" className="text-xs text-[#737373] hover:text-[#fafafa]">create</button>
          <button type="button" onClick={() => setShowNewFolder(false)} className="text-xs text-[#525252]">cancel</button>
        </form>
      )}

      {childFolders.length > 0 && (
        <div className="space-y-1 mb-4">
          {childFolders.map((f) => (
            <div key={f.id} className="flex items-center justify-between px-3 py-2 border border-[#222]" onDoubleClick={() => setCurrentFolder(f.id)}>
              <button onClick={() => setCurrentFolder(f.id)} className="text-xs hover:text-[#fafafa] text-[#737373]">
                {f.name}/
              </button>
              <button onClick={() => deleteFolder(f.id)} className="text-xs text-[#525252] hover:text-red-400">
                delete
              </button>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[#525252]">loading...</p>
      ) : files.length === 0 && childFolders.length === 0 ? (
        <p className="text-xs text-[#525252]">
          no files here. declare files or drag and drop.
        </p>
      ) : (
        <div className="space-y-1">
          {files.map((f) => (
            <div key={f.hash} className="border border-[#222]">
              <div className="flex items-center justify-between px-3 py-2">
                <button onClick={() => toggleExpand(f.hash)} className="text-xs truncate flex-1 text-left hover:text-[#fafafa]">
                  {f.name}
                </button>
                <div className="flex items-center gap-3 ml-4 shrink-0">
                  <span className="text-xs text-[#525252]">{formatSize(f.size)}</span>
                  {!f.is_source && (
                    <button onClick={() => handleRequest(f.hash)} className="text-xs text-[#737373] hover:text-[#fafafa]">request</button>
                  )}
                  {f.is_source && (
                    <button onClick={() => handleRevoke(f.hash)} className="text-xs text-[#525252] hover:text-red-400">revoke</button>
                  )}
                </div>
              </div>
              {expandedFile === f.hash && (
                <div className="px-3 pb-2 border-t border-[#222]">
                  <p className="text-xs text-[#525252] mt-2 mb-1">sources</p>
                  {fileSources.filter((s) => !s.revoked_at).map((s) => (
                    <div key={s.device_id} className="flex items-center justify-between py-1">
                      <span className="text-xs text-[#737373]">
                        {s.device_name}
                        {s.device_id === deviceId && <span className="text-[#525252]"> (current)</span>}
                      </span>
                      <button
                        onClick={() => handleRevoke(f.hash, s.device_id)}
                        className="text-xs text-[#525252] hover:text-red-400"
                      >
                        revoke
                      </button>
                    </div>
                  ))}
                  {fileSources.filter((s) => !s.revoked_at).length === 0 && (
                    <p className="text-xs text-[#525252]">no active sources</p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

    </div>
  );
}

async function hashFileStreaming(file: File, onProgress: (p: number) => void): Promise<string> {
  const hasher = await createSHA256();
  hasher.init();
  const reader = file.stream().getReader();
  let processed = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
    processed += value.length;
    onProgress(processed / file.size);
  }

  return hasher.digest("hex");
}
