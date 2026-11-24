import { createClient } from "@/lib/supabase/server";
import { CheckoutButton } from "@/components/CheckoutButton";

// Look-alike (must not be flagged): Math.random only shuffles the product grid.
function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export default async function ShopPage() {
  const supabase = createClient();
  const { data: products } = await supabase.from("products").select("id, name, price_paise").eq("active", true);
  return (
    <main>
      {shuffle(products ?? []).map((p) => (
        <section key={p.id}>
          <h2>{p.name}</h2>
          <p>₹{p.price_paise / 100}</p>
          <CheckoutButton items={[{ productId: p.id, quantity: 1 }]} total={p.price_paise} />
        </section>
      ))}
    </main>
  );
}
