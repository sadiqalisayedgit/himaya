/**
 * Runner safety (docs/UNIVERSAL.md, safety rule 1; SELF-DEFENCE §8): before anything an agent wrote
 * runs, reject it if it names a host other than localhost, an IP address, a cloud metadata address
 * or a domain. This static rule is the real control; proxy settings for child processes are a
 * second, best-effort layer.
 */

/** Host names a reproduction may use. */
export function isLocalHost(host: string): boolean {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "::1" ||
    /^127(\.\d{1,3}){3}$/.test(h) ||
    h === "0.0.0.0"
  );
}

const METADATA =
  /169\.254\.169\.254|metadata\.google\.internal|metadata\.azure\.com|fd00:ec2::254|100\.100\.100\.200/i;
const URLISH = /\b([a-z][a-z0-9+.-]{1,20}):\/\/([^\s"'`<>()\\]+)/gi;
const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g;
const IPV6 = /\[([0-9a-f:.]{2,45})\]/gi;
/**
 * Top-level domains that mark a bare domain. File extensions that are also country codes
 * (.py, .md, .sh, .rs, .ps, .pl) are left out, so file names in tests aren't mistaken for hosts.
 */
const TLDS = [
  "com",
  "net",
  "org",
  "io",
  "dev",
  "app",
  "ai",
  "co",
  "uk",
  "in",
  "us",
  "de",
  "fr",
  "nl",
  "eu",
  "ca",
  "au",
  "jp",
  "cn",
  "ru",
  "br",
  "info",
  "biz",
  "xyz",
  "me",
  "cloud",
  "site",
  "online",
  "tech",
  "store",
  "shop",
  "live",
  "internal",
  "local",
  "lan",
  "corp",
  "home",
  "invalid",
  "example",
  "onion",
  "gov",
  "edu",
  "mil",
  "int",
  "tv",
  "gg",
  "so",
  "sh",
];
const DOMAIN = new RegExp(
  `(?<![\\w.@/-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${TLDS.join("|")}))(?![\\w-])`,
  "gi",
);

/** Problems with one piece of agent-written code; empty when it only ever names localhost. */
export function egressProblems(code: string): string[] {
  const problems = new Set<string>();
  if (METADATA.test(code)) problems.add("names a cloud metadata address");
  for (const m of code.matchAll(URLISH)) {
    const scheme = (m[1] ?? "").toLowerCase();
    if (scheme === "file") {
      problems.add("names a file:// URL");
      continue;
    }
    let host: string;
    try {
      host = new URL(`${scheme}://${m[2] ?? ""}`).hostname;
    } catch {
      problems.add(`names an address Himaya can't read (${scheme}://…)`);
      continue;
    }
    if (!isLocalHost(host)) problems.add(`names the host ${host}`);
  }
  for (const m of code.matchAll(IPV4)) {
    const ip = m[0];
    if ([m[1], m[2], m[3], m[4]].some((p) => Number(p) > 255)) continue;
    if (!isLocalHost(ip)) problems.add(`names the IP address ${ip}`);
  }
  for (const m of code.matchAll(IPV6)) {
    const ip = m[1] ?? "";
    if (ip.includes(":") && !isLocalHost(ip)) problems.add(`names the IP address [${ip}]`);
  }
  for (const m of code.matchAll(DOMAIN)) {
    const d = (m[1] ?? "").toLowerCase();
    if (!isLocalHost(d)) problems.add(`names the domain ${d}`);
  }
  return [...problems];
}

/**
 * Hosts a fix adds that weren't in the file before. Existing calls (a payment provider the app
 * already uses) are fine; a fix that introduces a new outside host is refused.
 */
export function newHostsInFix(before: string, after: string): string[] {
  const had = new Set(egressProblems(before));
  return egressProblems(after).filter((p) => !had.has(p));
}

/** Environment for child processes: proxies that refuse outside connections, offline package managers. */
export function egressEnv(): Record<string, string> {
  const nowhere = "http://127.0.0.1:9";
  return {
    HTTP_PROXY: nowhere,
    HTTPS_PROXY: nowhere,
    ALL_PROXY: nowhere,
    http_proxy: nowhere,
    https_proxy: nowhere,
    all_proxy: nowhere,
    NO_PROXY: "localhost,127.0.0.1,::1",
    no_proxy: "localhost,127.0.0.1,::1",
    NODE_USE_ENV_PROXY: "1",
    npm_config_offline: "true",
    PIP_NO_INDEX: "1",
    GOPROXY: "off",
    GOFLAGS: "-mod=mod",
  };
}
