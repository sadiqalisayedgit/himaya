"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { suggestGiftNote } from "@/lib/ai-client";

export default function Account() {
  const [count, setCount] = useState(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    supabase.from("orders").select("id").then(({ data }) => setCount(data?.length ?? 0));
  }, []);
  return (
    <section>
      <p>{count} orders</p>
      <button onClick={() => void suggestGiftNote("birthday").then(setNote)}>Suggest a note</button>
      <p>{note}</p>
    </section>
  );
}
