import { requireAdmin } from "@/lib/auth/require-admin";

// Server-side admin check for every page under /admin.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return <section>{children}</section>;
}
