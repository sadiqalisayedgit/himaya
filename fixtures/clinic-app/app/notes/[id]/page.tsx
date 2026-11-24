import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";

// Reads with the signed-in user's own client: row security decides what they see.
export default async function NotePage({ params }: { params: { id: string } }) {
  const session = await requireUser();
  if (!session) notFound();
  const { data: note } = await session.supabase
    .from("medical_notes")
    .select("id, body, created_at")
    .eq("id", params.id)
    .single();
  if (!note) notFound();
  return (
    <article>
      <time>{note.created_at}</time>
      <p>{note.body}</p>
    </article>
  );
}
