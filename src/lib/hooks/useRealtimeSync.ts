"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type RealtimeStatus = "connecting" | "live" | "reconnecting" | "offline";

/**
 * Subscribe to Supabase Realtime updates for an admission (or entire hospital).
 * Whenever a realtime event arrives OR the connection reconnects / tab regains focus,
 * `onSync()` is called so authoritative PostgreSQL data is always re-fetched.
 */
export function useRealtimeSync(options: {
  channelName: string;
  admissionId?: string;
  hospitalId?: string;
  enabled?: boolean;
  onSync: (reason: string) => void;
}): RealtimeStatus {
  const { channelName, admissionId, hospitalId, enabled = true, onSync } = options;
  const [status, setStatus] = useState<RealtimeStatus>("connecting");

  useEffect(() => {
    if (!enabled) return;

    const supabase = createClient();
    const filter = admissionId
      ? `admission_id=eq.${admissionId}`
      : hospitalId
      ? `hospital_id=eq.${hospitalId}`
      : undefined;

    const tables = [
      "billing_events",
      "billing_queries",
      "billing_query_messages",
      "procedure_estimates",
      "procedure_acknowledgements",
    ];

    let channel = supabase.channel(channelName);
    for (const table of tables) {
      channel = channel.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table,
          ...(filter && table !== "billing_query_messages" && table !== "procedure_acknowledgements"
            ? { filter }
            : {}),
        },
        () => {
          onSync(`${table}_change`);
        }
      );
    }

    let hasConnectedOnce = false;
    channel.subscribe((subStatus) => {
      if (subStatus === "SUBSCRIBED") {
        setStatus("live");
        // Re-fetch authoritative state after reconnecting
        if (hasConnectedOnce) {
          onSync("reconnected");
        }
        hasConnectedOnce = true;
      } else if (subStatus === "CHANNEL_ERROR" || subStatus === "TIMED_OUT") {
        setStatus("reconnecting");
      } else if (subStatus === "CLOSED") {
        setStatus("offline");
      }
    });

    const handleOnline = () => {
      setStatus("reconnecting");
      onSync("browser_online");
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        onSync("tab_visible");
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
      supabase.removeChannel(channel);
    };
  }, [channelName, admissionId, hospitalId, enabled, onSync]);

  return status;
}
