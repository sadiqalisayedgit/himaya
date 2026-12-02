// Look-alike, must NOT be flagged: comments shown as plain text, which React escapes.
import { createClient } from "@/lib/supabase/server";

export default async function PlainComments({ postId }: { postId: string }) {
  const supabase = createClient();
  const { data } = await supabase.from("comments").select("id, body").eq("post_id", postId);
  return <ul>{(data ?? []).map((c) => <li key={c.id}>{c.body}</li>)}</ul>;
}
