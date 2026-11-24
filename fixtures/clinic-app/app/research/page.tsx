import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";

// Appointment statistics for the research team.
export default async function ResearchPage() {
  const session = await requireUser();
  if (!session) notFound();
  const { data } = await session.supabase.from("appointment_stats").select("specialty, starts_at");
  return <pre>{JSON.stringify(data ?? [], null, 2)}</pre>;
}
