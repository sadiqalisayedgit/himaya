/** Budgets for one universal run (docs/UNIVERSAL.md, safety rule 5), read from `budget:` in himaya.md. */
import { isRecord } from "../engine/configs.js";

export type Budget = { agents: number; rounds: number; minutes: number };
export const DEFAULT_BUDGET: Budget = { agents: 12, rounds: 3, minutes: 45 };

export function readBudget(raw: unknown): Budget {
  const b = { ...DEFAULT_BUDGET };
  if (!isRecord(raw)) return b;
  for (const k of ["agents", "rounds", "minutes"] as const) {
    const v = raw[k];
    if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 1000) b[k] = v;
  }
  return b;
}

export class BudgetTracker {
  private readonly started = Date.now();
  readonly agents = new Set<string>();
  stopped: string | null = null;
  constructor(readonly budget: Budget) {}

  /** Records an agent; false once the agent budget would be exceeded. */
  useAgent(id: string): boolean {
    if (this.agents.has(id)) return true;
    if (this.agents.size >= this.budget.agents) {
      this.stopped ??= `agent limit (${this.budget.agents}) reached`;
      return false;
    }
    this.agents.add(id);
    return true;
  }

  timeLeft(): boolean {
    if (Date.now() - this.started > this.budget.minutes * 60_000) {
      this.stopped ??= `time limit (${this.budget.minutes} minutes) reached`;
      return false;
    }
    return true;
  }

  elapsedMinutes(): number {
    return Math.round(((Date.now() - this.started) / 60_000) * 10) / 10;
  }
}
