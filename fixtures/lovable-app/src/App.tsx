import { useState } from "react";
import { Orders } from "@/components/Orders";
import { askPlantDoctor } from "@/lib/plantDoctor";

export default function App() {
  const [answer, setAnswer] = useState("");
  return (
    <main>
      <h1>Plant Swap</h1>
      <Orders />
      <button onClick={() => void askPlantDoctor("Why are my monstera leaves yellow?").then(setAnswer)}>
        Ask the plant doctor
      </button>
      <p>{answer}</p>
    </main>
  );
}
