// Look-alike, must NOT be flagged as stored XSS: only staff can write announcements.
import { createClient } from "@/lib/supabase/server";

export default async function Announcement() {
  const supabase = createClient();
  const { data } = await supabase.from("announcements").select("html").order("published_at", { ascending: false }).limit(1).maybeSingle();
  return <section dangerouslySetInnerHTML={{ __html: data?.html ?? "" }} />;
}
