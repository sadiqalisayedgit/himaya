// Look-alike, must NOT be flagged: only staff can write CMS pages (an EXISTS check on their role).
import { createClient } from "@/lib/supabase/server";

export default async function CmsPage({ slug }: { slug: string }) {
  const supabase = createClient();
  const { data } = await supabase.from("cms_pages").select("html").eq("slug", slug).single();
  return <article dangerouslySetInnerHTML={{ __html: data?.html ?? "" }} />;
}
