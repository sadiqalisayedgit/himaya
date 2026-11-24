"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import { updateProductPrice } from "./actions";

// HIMAYA-FIXTURE: ACCESS-02 (the admin check happens only in the browser)
export default function AdminPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data }) => {
      const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", data.user?.id ?? "")
        .single();
      if (!profile?.is_admin) router.replace("/");
      else setReady(true);
    });
  }, [router]);
  if (!ready) return null;
  return (
    <form action={async (fd) => updateProductPrice(String(fd.get("id")), Number(fd.get("price")))}>
      <input name="id" />
      <input name="price" type="number" />
      <button>Save</button>
    </form>
  );
}
