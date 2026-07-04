"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { DeviceProvider } from "@/lib/device-context";
import { WebSocketProvider } from "@/lib/websocket-context";
import { FoldersProvider } from "@/lib/folders-context";
import { TransferProvider } from "@/lib/transfer-context";
import Sidebar from "./_components/sidebar";
import TransferBar from "./_components/transfer-bar";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.push("/login");
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <p className="text-xs text-[#525252]">loading...</p>
      </div>
    );
  }

  if (!user) return null;

  return (
    <DeviceProvider>
      <WebSocketProvider>
        <FoldersProvider>
          <TransferProvider>
            <div className="fixed inset-0 flex">
              <Sidebar user={user} onLogout={logout} />
              <main className="flex-1 p-6 overflow-y-auto">
                {children}
              </main>
            </div>
            <TransferBar />
          </TransferProvider>
        </FoldersProvider>
      </WebSocketProvider>
    </DeviceProvider>
  );
}
