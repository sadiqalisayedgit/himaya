// HIMAYA-FIXTURE: SEC-01 (an OpenAI key with a VITE_ name, read in browser code: it ships to every visitor)
const OPENAI_KEY = import.meta.env.VITE_OPENAI_API_KEY;

/** Asks the model what's wrong with a plant, straight from the browser. */
export async function askPlantDoctor(question: string): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${OPENAI_KEY}` },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      max_tokens: 200,
      messages: [{ role: "user", content: question.slice(0, 500) }],
    }),
  });
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? "";
}
