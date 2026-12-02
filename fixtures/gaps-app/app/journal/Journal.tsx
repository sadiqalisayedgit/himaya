// Look-alike, must NOT be flagged: only the writer can read their own journal.
import { createClient } from "@/lib/supabase/server";

export default async function Journal() {
  const supabase = createClient();
  const { data } = await supabase.from("journal").select("id, entry_html");
  return <div>{(data ?? []).map((e) => <div key={e.id} dangerouslySetInnerHTML={{ __html: e.entry_html }} />)}</div>;
}
