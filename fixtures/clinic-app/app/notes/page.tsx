import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";

// Lists notes with the signed-in user's own client: row security decides what they see.
export default async function NotesPage() {
  const session = await requireUser();
  if (!session) notFound();
  const { data: notes } = await session.supabase
    .from("medical_notes")
    .select("id, body, created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  return (
    <ul>
      {(notes ?? []).map((n) => (
        <li key={n.id}>
          <time>{n.created_at}</time> {n.body}
        </li>
      ))}
    </ul>
  );
}
