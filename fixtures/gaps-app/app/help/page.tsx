import { draftAnswer } from "@/lib/ai";
import SafeAnswer from "./SafeAnswer";

// HIMAYA-FIXTURE: AI-02 (a helper returns model output; this page shows it as raw HTML)
export default async function HelpPage() {
  const answer = await draftAnswer("Write today's opening hours as HTML.");
  return (
    <main>
      <div dangerouslySetInnerHTML={{ __html: answer }} />
      <SafeAnswer />
    </main>
  );
}
