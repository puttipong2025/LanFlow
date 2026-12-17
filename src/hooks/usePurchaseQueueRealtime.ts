"use client";
import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { PurchaseProduct } from "@/lib/purchase-product";

export function usePurchaseQueueRealtime(owner: string, location: string, product: PurchaseProduct,
  enabled: boolean, refresh: () => void) {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!enabled || !owner || !location) return;
    const client = createSupabaseBrowserClient();
    let channel: ReturnType<typeof client.channel> | undefined;
    let disposed = false;
    let listening = false;
    let generation = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const requestRefresh = () => {
      if (disposed || !listening || document.hidden || pending) return;
      pending = setTimeout(() => { pending = undefined; if (!disposed) refresh(); }, 150);
    };
    const stop = () => {
      generation++;
      listening = false;
      setConnected(false);
      if (pending) clearTimeout(pending);
      pending = undefined;
      if (channel) void client.removeChannel(channel);
      channel = undefined;
    };
    const start = async () => {
      stop();
      if (disposed || document.hidden) return;
      const attempt = generation;
      const { data } = await client.auth.getSession();
      if (disposed || attempt !== generation || data.session?.user.id !== owner) return;
      await client.realtime.setAuth(data.session.access_token);
      if (disposed || attempt !== generation) return;
      listening = true;
      channel = client.channel(`purchase-queue:${location}:${product}`, { config: { private: true } })
        .on("broadcast", { event: "changed" }, requestRefresh)
        .subscribe(status => {
          if (disposed || attempt !== generation) return;
          setConnected(status === "SUBSCRIBED");
          if (status === "SUBSCRIBED") requestRefresh();
        });
      requestRefresh();
    };
    const resume = () => {
      const starting = start();
      const attempt = generation;
      void starting.catch(() => { if (!disposed && attempt === generation) setConnected(false); });
    };
    const { data: auth } = client.auth.onAuthStateChange((_event, session) => {
      if (!session || session.user.id !== owner) stop();
    });
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    resume();
    return () => {
      disposed = true;
      stop();
      auth.subscription.unsubscribe();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [owner, location, product, enabled, refresh]);
  return enabled && connected;
}
