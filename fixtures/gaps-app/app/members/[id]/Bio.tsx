// HIMAYA-FIXTURE: INJ-01 (stored XSS: a bio any member can edit, shown to every visitor as raw HTML)
import { createClient } from "@/lib/supabase/server";

export default async function Bio({ id }: { id: string }) {
  const supabase = createClient();
  const { data: profile } = await supabase.from("profiles").select("display_name, bio").eq("id", id).single();
  return (
    <section>
      <h2>{profile?.display_name}</h2>
      <div dangerouslySetInnerHTML={{ __html: profile?.bio ?? "" }} />
    </section>
  );
}
