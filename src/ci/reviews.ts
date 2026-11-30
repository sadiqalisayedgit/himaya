/**
 * Human approval for `himaya ci` (ARCHITECTURE: Deployment gate). An approval counts only when it
 * is a review in the "approved" state, on the pull request's latest commit, by a code owner of the
 * path, whose account isn't a bot and who didn't open the pull request. A later "changes requested"
 * or a dismissal by the same person replaces their approval. The reviews come from a file the
 * workflow fetched with `gh api` (Himaya itself never uses the network).
 */
import { isRecord } from "../engine/configs.js";
import { CI_TEXT } from "../copy/ci.js";

export type Review = { login: string; type: string; state: string; commit: string };

/** The GitHub API's review list, or `gh api --paginate --slurp`'s list of pages. */
export function parseReviews(value: unknown): Review[] | null {
  if (!Array.isArray(value)) return null;
  const flat: unknown[] = value.every(Array.isArray) ? (value as unknown[][]).flat() : value;
  const out: Review[] = [];
  for (const r of flat) {
    if (!isRecord(r) || !isRecord(r.user)) return null;
    const { login, type } = r.user;
    if (typeof login !== "string" || typeof r.state !== "string") return null;
    out.push({
      login: login.toLowerCase(),
      type: typeof type === "string" ? type : "",
      state: r.state.toUpperCase(),
      commit: typeof r.commit_id === "string" ? r.commit_id : "",
    });
  }
  return out;
}

/** Each person's standing review: their latest that isn't a plain comment. */
export function standing(reviews: readonly Review[]): Map<string, Review> {
  const out = new Map<string, Review>();
  for (const r of reviews)
    if (r.state !== "COMMENTED" && r.state !== "PENDING") out.set(r.login, r);
  return out;
}

export type Approval = { approvedBy: string[]; why: string[] };

/** Which of `owners` approved `head`, and why each other review doesn't count. */
export function approvals(
  reviews: readonly Review[],
  owners: readonly string[],
  head: string,
  author: string,
): Approval {
  const approvedBy: string[] = [];
  const why: string[] = [];
  const own = new Set(owners);
  for (const r of standing(reviews).values()) {
    if (r.state !== "APPROVED") continue;
    const type = r.type.toLowerCase();
    if (type === "bot") why.push(CI_TEXT.isBot(r.login));
    else if (type !== "user") why.push(CI_TEXT.unknownType(r.login));
    else if (r.login === author.toLowerCase()) why.push(CI_TEXT.isAuthor(r.login));
    else if (r.commit !== head) why.push(CI_TEXT.olderCommit(r.login));
    else if (!own.has(r.login)) why.push(CI_TEXT.notOwner(r.login));
    else approvedBy.push(r.login);
  }
  return { approvedBy, why };
}
