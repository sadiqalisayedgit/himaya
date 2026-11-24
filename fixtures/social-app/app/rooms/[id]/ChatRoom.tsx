"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

type Line = { from: string; text: string };

export function ChatRoom({ roomId }: { roomId: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    const supabase = createClient();
    // HIMAYA-FIXTURE: DATA-07 (a private room on a public Broadcast channel: anyone signed in can join)
    const channel = supabase
      .channel(`room:${roomId}`)
      .on("broadcast", { event: "message" }, ({ payload }) => setLines((l) => [...l, payload as Line]))
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [roomId]);
  return (
    <ul>
      {lines.map((l, i) => (
        <li key={i}>
          <b>{l.from}</b> {l.text}
        </li>
      ))}
    </ul>
  );
}
