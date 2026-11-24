"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

export default function Account() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    supabase.from("orders").select("id").then(({ data }) => setCount(data?.length ?? 0));
  }, []);
  return <p>{count} orders</p>;
}
