import DOMPurify from "isomorphic-dompurify";
import { draftAnswer } from "@/lib/ai";

// Look-alike, must NOT be flagged: the same model output, cleaned before it's shown as HTML.
export default async function SafeAnswer() {
  const answer = await draftAnswer("Write the holiday notice as HTML.");
  return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(answer) }} />;
}
