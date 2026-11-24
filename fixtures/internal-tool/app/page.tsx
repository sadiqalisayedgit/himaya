import { supabaseAdmin } from "@/lib/supabase/admin";

// HIMAYA-FIXTURE: ACCESS-05 (customer data on a page with no login anywhere in the app)
export default async function Dashboard() {
  const { data: deals } = await supabaseAdmin.from("deals").select("id, stage, value_paise");
  const total = (deals ?? []).reduce((sum, d) => sum + d.value_paise, 0);
  return (
    <main>
      <h1>Pipeline</h1>
      <p>₹{total / 100} across {(deals ?? []).length} deals</p>
      <a href="/customers">Customers</a>
    </main>
  );
}
