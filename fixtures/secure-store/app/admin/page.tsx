import { updateProductPrice } from "./actions";

export default function AdminPage() {
  return (
    <form action={async (fd) => { "use server"; await updateProductPrice(String(fd.get("id")), Number(fd.get("price"))); }}>
      <input name="id" />
      <input name="price" type="number" />
      <button>Save</button>
    </form>
  );
}
