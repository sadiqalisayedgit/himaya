"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";

// Supabase Auth sends the login code and applies its own rate limits.
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  async function send() {
    await createClient().auth.signInWithOtp({ email });
    setSent(true);
  }
  return sent ? (
    <p>Check your email for a login link.</p>
  ) : (
    <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" />
      <button>Send link</button>
    </form>
  );
}
