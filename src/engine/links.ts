/** Writing into a user's project never goes through a link (a hostile repo could point it anywhere). */
import { lstatSync } from "node:fs";
import { join } from "node:path";

/** No part of `rel` under `root` may be a link. */
export function noLinks(root: string, rel: string): boolean {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return false;
    } catch {
      return true;
    }
  }
  return true;
}
