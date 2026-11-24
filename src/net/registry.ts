/**
 * The only module in Himaya allowed to use the network (CLAUDE.md product rule 4). Used only when
 * the user passes --online. It contacts only the npm registry and sends only package names and
 * versions: never code, file names or secrets.
 */

export const REGISTRY_HOST = "registry.npmjs.org";
const REGISTRY = `https://${REGISTRY_HOST}`;
const TIMEOUT_MS = 15_000;

export type PackageRef = { name: string; version: string };

export type Advisory = {
  id: string;
  package: string;
  title: string;
  severity: "critical" | "high" | "moderate" | "low";
  vulnerableVersions: string;
  url?: string;
};

export type PackageFacts = {
  name: string;
  exists: boolean;
  firstPublished?: string;
  weeklyDownloads?: number;
  hasInstallScripts?: boolean;
  maintainersChangedRecently?: boolean;
};

/** A request Himaya is about to send, recorded so tests (and M12's audit) can inspect it. */
export type OutgoingRequest = { method: "GET" | "POST"; url: string; body?: string };

/** The transport is injectable so tests never touch the network. */
export type Transport = (req: OutgoingRequest) => Promise<{ status: number; body: string }>;

const NAME = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;

const MAX_RESPONSE_BYTES = 5_000_000;

function safeJson(body: string): unknown {
  if (body.length > MAX_RESPONSE_BYTES) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

export function validRef(ref: PackageRef): boolean {
  return ref.name.length <= 214 && NAME.test(ref.name) && VERSION.test(ref.version);
}

export const defaultTransport: Transport = async (req) => {
  const url = new URL(req.url);
  if (url.protocol !== "https:" || url.hostname !== REGISTRY_HOST) {
    throw new Error("Himaya only ever contacts the npm registry.");
  }
  const res = await fetch(url, {
    method: req.method,
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "himaya",
    },
    ...(req.body !== undefined ? { body: req.body } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, body: await res.text() };
};

/** Bulk advisory lookup: sends { name: [versions] } and nothing else. */
export async function fetchAdvisories(
  refs: readonly PackageRef[],
  transport: Transport = defaultTransport,
): Promise<Advisory[]> {
  const payload: Record<string, string[]> = {};
  for (const ref of refs.filter(validRef)) (payload[ref.name] ??= []).push(ref.version);
  if (Object.keys(payload).length === 0) return [];
  const res = await transport({
    method: "POST",
    url: `${REGISTRY}/-/npm/v1/security/advisories/bulk`,
    body: JSON.stringify(payload),
  });
  if (res.status !== 200) return [];
  const parsed = safeJson(res.body);
  const out: Advisory[] = [];
  if (typeof parsed !== "object" || parsed === null) return out;
  for (const [pkg, list] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    for (const a of list as unknown[]) {
      if (typeof a !== "object" || a === null) continue;
      const r = a as Record<string, unknown>;
      const sev = r.severity;
      out.push({
        id: typeof r.id === "number" || typeof r.id === "string" ? String(r.id) : "unknown",
        package: pkg,
        title: typeof r.title === "string" ? r.title : "Known vulnerability",
        severity:
          sev === "critical" || sev === "high" || sev === "moderate" || sev === "low"
            ? sev
            : "moderate",
        vulnerableVersions: typeof r.vulnerable_versions === "string" ? r.vulnerable_versions : "",
        ...(typeof r.url === "string" ? { url: r.url } : {}),
      });
    }
  }
  return out;
}

/** Registry facts for DEPS-04's online part: sends only the package name. */
export async function fetchPackageFacts(
  name: string,
  transport: Transport = defaultTransport,
): Promise<PackageFacts> {
  if (!NAME.test(name)) return { name, exists: false };
  const res = await transport({ method: "GET", url: `${REGISTRY}/${name.replace("/", "%2f")}` });
  if (res.status === 404) return { name, exists: false };
  if (res.status !== 200) return { name, exists: true };
  const doc = safeJson(res.body);
  if (typeof doc !== "object" || doc === null) return { name, exists: true };
  const d = doc as Record<string, unknown>;
  const time =
    typeof d.time === "object" && d.time !== null ? (d.time as Record<string, unknown>) : {};
  const latest =
    typeof d["dist-tags"] === "object" && d["dist-tags"] !== null
      ? (d["dist-tags"] as Record<string, unknown>).latest
      : undefined;
  const versions =
    typeof d.versions === "object" && d.versions !== null
      ? (d.versions as Record<string, unknown>)
      : {};
  const latestDoc = typeof latest === "string" ? versions[latest] : undefined;
  const scripts =
    typeof latestDoc === "object" && latestDoc !== null
      ? (latestDoc as Record<string, unknown>).scripts
      : undefined;
  const hasInstallScripts =
    typeof scripts === "object" &&
    scripts !== null &&
    ["preinstall", "install", "postinstall"].some((k) => k in scripts);
  return {
    name,
    exists: true,
    ...(typeof time.created === "string" ? { firstPublished: time.created } : {}),
    hasInstallScripts,
  };
}
