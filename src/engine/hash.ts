import { createHash } from "node:crypto";

export function sha256(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

export function shortHash(text: string, length = 10): string {
  return sha256(text).slice(0, length);
}
