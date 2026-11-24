import "server-only";
import { logSafe } from "@/lib/log-safe";

export type SecurityEventType =
  | "login.failed"
  | "login.code_requested"
  | "permission.denied"
  | "admin.action"
  | "webhook.bad_signature";

// Records security events with IDs only, never secrets or personal details.
export function securityEvent(type: SecurityEventType, details: Record<string, string | number> = {}): void {
  logSafe(`security:${type}`, details);
}
