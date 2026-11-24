"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

// Look-alike (must not be flagged): a public live-score channel, listed under public_channels.
export function LiveScore({ matchId }: { matchId: string }) {
  const [score, setScore] = useState("0 - 0");
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`scores:${matchId}`)
      .on("broadcast", { event: "score" }, ({ payload }) => setScore(String((payload as { score: string }).score)))
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [matchId]);
  return <p>{score}</p>;
}
