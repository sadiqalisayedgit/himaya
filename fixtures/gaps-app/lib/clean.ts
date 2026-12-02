import DOMPurify from "isomorphic-dompurify";

export function clean(html: string): string {
  return DOMPurify.sanitize(html);
}
