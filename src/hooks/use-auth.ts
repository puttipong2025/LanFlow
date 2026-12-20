"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Profile } from "@/types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isDeviceOnline } from "@/lib/connectivity";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { authFetch, setAuthRecoveryPending } from "@/lib/auth-fetch";
import { bootstrapBrowserApproval } from "@/lib/browser-bootstrap";
import { BOOTSTRAP_CACHE_PREFIX, invalidateBootstrapSnapshot } from "@/lib/lanflow/bootstrap-snapshot";
import { OFFLINE_AUTH_MAX_AGE_MS } from "@/lib/offline-auth-policy";
import { normalizePhoneToE164, type PhoneCountry } from "@/lib/phone";

const LAST_USER_KEY = "lanflow:last-auth-user";
const PROFILE_CACHE_PREFIX = "lanflow:auth-profile:";
const AUTH_UNAVAILABLE_MESSAGE = "ระบบยืนยันสิทธิ์ชั่วคราวไม่พร้อมใช้งาน กรุณาลองใหม่";

type CachedProfile = {
  profile: Profile;
  validatedAt: string;
};

export type AuthMode = "online" | "offline" | "reconnecting" | "signed_out";

export type AuthState = {
  profile: Profile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  mode: AuthMode;
  otpRequired: boolean;
  login: (phone: string, password: string, country?: PhoneCountry) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<boolean>;
};

function profileCacheKey(userId: string) {
  return PROFILE_CACHE_PREFIX + userId;
}

function readCachedProfile(): CachedProfile | null {
  if (typeof window === "undefined") return null;

  try {
    const userId = window.localStorage.getItem(LAST_USER_KEY);
    if (!userId) return null;
    const raw = window.localStorage.getItem(profileCacheKey(userId));
    const cached = raw ? JSON.parse(raw) as CachedProfile | null : null;
    return cached?.profile?.id === userId ? cached : null;
  } catch {
    return null;
  }
}

function cacheProfile(profile: Profile, validatedAt = new Date().toISOString()) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      profileCacheKey(profile.id),
      JSON.stringify({ profile, validatedAt } satisfies CachedProfile)
    );
    window.localStorage.setItem(LAST_USER_KEY, profile.id);
  } catch { /* Browser storage is optional while online. */ }
}

function clearOfflineAuthCache(ownerId: string | null) {
  if (typeof window === "undefined") return;
  const owners = new Set([ownerId]);
  try {
    owners.add(localStorage.getItem(LAST_USER_KEY));
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(PROFILE_CACHE_PREFIX)) {
        owners.add(key.slice(PROFILE_CACHE_PREFIX.length));
        localStorage.removeItem(key);
      } else if (key?.startsWith(BOOTSTRAP_CACHE_PREFIX)) {
        owners.add(key.slice(BOOTSTRAP_CACHE_PREFIX.length));
      }
    }
    localStorage.removeItem(LAST_USER_KEY);
  } catch { /* skip */ }
  for (const owner of owners) if (owner) invalidateBootstrapSnapshot(owner);
}

function isOfflineCacheValid(cache: CachedProfile | null) {
  if (!cache) return false;
  const validatedAt = new Date(cache.validatedAt).getTime();
  return Number.isFinite(validatedAt) && Date.now() - validatedAt <= OFFLINE_AUTH_MAX_AGE_MS;
}

function fetchAuthProfile(signal: AbortSignal) {
  return authFetch("/api/auth/me", {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
}

export function useAuth(): AuthState {
  const online = useOnlineStatus();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mode, setMode] = useState<AuthMode>("signed_out");
  const [otpRequired, setOtpRequired] = useState(false);
  const connectivityTransitionReady = useRef(false);
  const currentProfile = useRef<Profile | null>(null);
  const browserUserId = useRef<string | null>(null);
  const waitingForAuth = useRef(false);
  const loginAttempt = useRef<AbortController | null>(null);
  const refresh = useRef<{ controller: AbortController; promise: Promise<boolean> } | null>(null);
  const setCurrentProfile = useCallback((value: Profile | null) => {
    currentProfile.current = value;
    setProfile(value);
  }, []);
  const resetSession = useCallback(() => {
    loginAttempt.current?.abort();
    refresh.current?.controller.abort();
    refresh.current = null;
    waitingForAuth.current = false;
    setAuthRecoveryPending(false);
    clearOfflineAuthCache(currentProfile.current?.id ?? browserUserId.current);
    setCurrentProfile(null);
    setMode("signed_out");
  }, [setCurrentProfile]);

  const applyOfflineCache = useCallback(() => {
    const owner = currentProfile.current?.id ?? browserUserId.current;
    if (!owner && isDeviceOnline()) return false;
    const cached = readCachedProfile();
    if (!cached || !isOfflineCacheValid(cached) || (owner && cached.profile.id !== owner)) return false;

    setCurrentProfile(cached.profile);
    setMode("offline");
    return true;
  }, [setCurrentProfile]);

  const pauseAuth = useCallback(() => {
    if (!currentProfile.current || (!isDeviceOnline() && !waitingForAuth.current)) return false;
    waitingForAuth.current = true;
    setAuthRecoveryPending(true);
    setMode("reconnecting");
    return true;
  }, []);

  const checkProfile = useCallback((manual = false): Promise<boolean> => {
    if (refresh.current) return refresh.current.promise;
    if (waitingForAuth.current && !manual) return Promise.resolve(true);
    const controller = new AbortController();
    const handleUnavailable = () => {
      if (controller.signal.aborted) return false;
      if (pauseAuth()) return true;
      if (applyOfflineCache()) return true;
      resetSession();
      return false;
    };

    const promise = (async () => {
      try {
        await bootstrapBrowserApproval("bootstrap", controller.signal);
        controller.signal.throwIfAborted();
        const response = await fetchAuthProfile(controller.signal);
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            const failure = await response.json().catch(() => ({}));
            if (controller.signal.aborted) return false;
            setOtpRequired(failure?.errorCode === "OTP_REQUIRED");
            resetSession();
            return false;
          }
          return handleUnavailable();
        }
        const data = (await response.json()) as { profile: Profile };
        if (controller.signal.aborted) return false;
        if (!data?.profile?.id || (browserUserId.current && data.profile.id !== browserUserId.current)) {
          resetSession();
          return false;
        }
        waitingForAuth.current = false;
        setAuthRecoveryPending(false);
        setOtpRequired(false);
        cacheProfile(data.profile);
        setCurrentProfile(data.profile);
        setMode("online");
        return true;
      } catch {
        return handleUnavailable();
      } finally {
        if (refresh.current?.controller === controller) refresh.current = null;
      }
    })();
    refresh.current = { controller, promise };
    return promise;
  }, [applyOfflineCache, pauseAuth, resetSession, setCurrentProfile]);
  const refreshProfile = useCallback(() => checkProfile(true), [checkProfile]);

  useEffect(() => {
    const handleAuthRequired = (event: Event) => {
      resetSession();
      setOtpRequired((event as CustomEvent<string>).detail === "OTP_REQUIRED");
    };
    const handleAuthUnavailable = (event: Event) => {
      if ((event as CustomEvent<string>).detail === currentProfile.current?.id) pauseAuth();
    };
    window.addEventListener("lanflow:auth-required", handleAuthRequired);
    window.addEventListener("lanflow:auth-unavailable", handleAuthUnavailable);
    return () => {
      window.removeEventListener("lanflow:auth-required", handleAuthRequired);
      window.removeEventListener("lanflow:auth-unavailable", handleAuthUnavailable);
    };
  }, [pauseAuth, resetSession]);

  useEffect(() => {
    let active = true;
    const supabase = createSupabaseBrowserClient();

    async function initialize() {
      if (!isDeviceOnline()) {
        if (active) {
          if (!applyOfflineCache()) resetSession();
          setIsLoading(false);
        }
        return;
      }

      // Always revalidate when online; the API is the source of truth.
      await checkProfile();
      while (active && refresh.current) await refresh.current.promise;
      if (active) {
        setIsLoading(false);
      }
    }

    void initialize();

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        resetSession();
        browserUserId.current = null;
        return;
      }
      const nextUser = session?.user.id;
      const previousUser = currentProfile.current?.id ?? browserUserId.current;
      const switched = Boolean(nextUser && previousUser && nextUser !== previousUser);
      if (nextUser) browserUserId.current = nextUser;
      if (switched) {
        resetSession();
        if (isDeviceOnline()) {
          setIsLoading(true);
          void initialize();
          return;
        }
      }
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        void checkProfile();
      }
    });

    return () => {
      active = false;
      loginAttempt.current?.abort();
      refresh.current?.controller.abort();
      refresh.current = null;
      setAuthRecoveryPending(false);
      listener.subscription.unsubscribe();
    };
  }, [applyOfflineCache, checkProfile, resetSession]);

  useEffect(() => {
    if (!connectivityTransitionReady.current) {
      connectivityTransitionReady.current = true;
      return;
    }
    if (online) {
      void checkProfile();
      return;
    }
    if (!waitingForAuth.current && !applyOfflineCache()) resetSession();
  }, [applyOfflineCache, checkProfile, online, resetSession]);

  const login = useCallback(async (rawPhone: string, password: string, country: PhoneCountry = "TH") => {
    loginAttempt.current?.abort();
    const controller = new AbortController();
    loginAttempt.current = controller;
    const { signal } = controller;
    try {
      const supabase = createSupabaseBrowserClient();
      
      const phoneE164 = normalizePhoneToE164(rawPhone, country);

      const { error: authError } = await supabase.auth.signInWithPassword({
        phone: phoneE164,
        password,
      });
      signal.throwIfAborted();

      if (authError) {
        return {
          success: false,
          error: authError.message.includes("Invalid login") ? "เบอร์โทรหรือรหัสผ่านไม่ถูกต้อง" : authError.message
        };
      }

      await bootstrapBrowserApproval("bootstrap", signal);
      signal.throwIfAborted();
      const response = await fetchAuthProfile(signal);
      const data = await response.json().catch(() => null);
      signal.throwIfAborted();

      if (!response.ok) {
        if (data?.errorCode === "OTP_REQUIRED") {
          resetSession();
          setOtpRequired(true);
          return { success: false };
        }
        if (response.status === 401 || response.status === 403) {
          await supabase.auth.signOut();
        }
        return {
          success: false,
          error: data?.error || (
            response.status >= 500
              ? AUTH_UNAVAILABLE_MESSAGE
              : "บัญชีไม่มีสิทธิ์เข้าใช้งาน"
          )
        };
      }

      if (!data?.profile?.id) return { success: false, error: AUTH_UNAVAILABLE_MESSAGE };
      cacheProfile(data.profile);
      setOtpRequired(false);
      waitingForAuth.current = false;
      setAuthRecoveryPending(false);
      setCurrentProfile(data.profile);
      setMode("online");
      return { success: true };
    } catch (error) {
      if (signal.aborted) return { success: false };
      return {
        success: false,
        error: error instanceof Error && error.name !== "TimeoutError" ? error.message : AUTH_UNAVAILABLE_MESSAGE,
      };
    } finally {
      if (loginAttempt.current === controller) loginAttempt.current = null;
    }
  }, [resetSession, setCurrentProfile]);

  const logout = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const { error } = await supabase.auth.signOut();
    if (error) throw error;

    resetSession();
    window.location.href = "/login";
  }, [resetSession]);

  return {
    profile,
    isLoading,
    isAuthenticated: profile !== null && mode !== "signed_out",
    mode,
    otpRequired,
    login,
    logout,
    refreshProfile
  };
}
