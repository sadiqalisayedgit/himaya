// Look-alike, must NOT be flagged: the bio is cleaned by a project helper before it's shown.
import { clean } from "@/lib/clean";
import { createClient } from "@/lib/supabase/server";

export default async function CleanBio({ id }: { id: string }) {
  const supabase = createClient();
  const { data: profile } = await supabase.from("profiles").select("bio").eq("id", id).single();
  return <div dangerouslySetInnerHTML={{ __html: clean(profile?.bio ?? "") }} />;
}
