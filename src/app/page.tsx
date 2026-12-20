"use client";

import { useAuthContext } from "@/components/AuthProvider";
import { LanFlowApp } from "@/components/LanFlowApp";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { StartupScreen } from "@/components/lanflow/StartupScreen";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { profileAccessKey } from "@/lib/permissions";
import { cacheAuthenticatedAppShell } from "@/lib/pwa-app-shell";

const AuthRecoveryDialog = dynamic(() => import("@/components/AuthRecoveryDialog"), { ssr: false });

export default function Home() {
  const { isAuthenticated, isLoading, mode, refreshProfile, profile } = useAuthContext();
  const router = useRouter();
  const online = useOnlineStatus();
  const identity = profileAccessKey(profile);
  const [readyIdentity, setReadyIdentity] = useState<string | null>(null);
  const appReady = identity !== null && readyIdentity === identity;
  const handleReadyChange = useCallback((ready: boolean) => {
    setReadyIdentity(ready ? identity : null);
  }, [identity]);

  useEffect(() => {
    if (isLoading || !isAuthenticated) {
      setReadyIdentity(null);
      return;
    }
    void cacheAuthenticatedAppShell();
  }, [isLoading, isAuthenticated]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated && online) router.replace("/login");
  }, [isLoading, isAuthenticated, online, router]);

  const signedOutOffline = !isLoading && !isAuthenticated && !online;
  const starting = isLoading || (!isAuthenticated && !signedOutOffline) || (isAuthenticated && !appReady);

  return (
    <>
      <StartupScreen active={starting} />
      {signedOutOffline && (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4 text-center">
          <h1 className="mb-4 text-2xl font-bold text-gray-800">ออฟไลน์และออกจากระบบแล้ว</h1>
          <p className="text-gray-600">กรุณาเชื่อมต่ออินเทอร์เน็ตเพื่อเข้าสู่ระบบใหม่</p>
        </div>
      )}
      {!isLoading && isAuthenticated && <div inert={!appReady} aria-hidden={!appReady || undefined}>
        <LanFlowApp key={identity} onReadyChange={handleReadyChange} />
      </div>}
      {isAuthenticated && mode === "reconnecting" && (
        <AuthRecoveryDialog onReconnect={refreshProfile} />
      )}
    </>
  );
}
