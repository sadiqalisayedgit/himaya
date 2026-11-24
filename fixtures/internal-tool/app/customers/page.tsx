import { supabaseAdmin } from "@/lib/supabase/admin";

export default async function Customers() {
  const { data } = await supabaseAdmin.from("customers").select("company, contact_name, email, phone");
  return (
    <table>
      <tbody>
        {(data ?? []).map((c) => (
          <tr key={c.email}>
            <td>{c.company}</td>
            <td>{c.contact_name}</td>
            <td>{c.email}</td>
            <td>{c.phone}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
