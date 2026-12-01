/** Himaya Guard's sentences (docs/ARCHITECTURE.md: Himaya Guard). One plain sentence per block. */
export const GUARD_COPY = {
  rlsOff: (table: string) =>
    `Himaya Guard blocked this: it would switch off row security on \`${table}\`, so anyone could read and change every row. Keep row security on and add a rule that limits rows to their owner instead.`,
  openPolicy: (table: string, action: "read" | "change", anyone: boolean) =>
    `Himaya Guard blocked this: it would let ${anyone ? "anyone" : "any signed-in user"} ${action} every row of the \`${table}\` table. Add a row-security rule that limits rows to their owner instead.`,
  publicSecret: (name: string) =>
    `Himaya Guard blocked this: it would put \`${name}\` in the browser, where anyone can read it. Keep the name without the public prefix and read it only in server code instead.`,
  unsignedWebhook: (file: string) =>
    `Himaya Guard blocked this: ${file} would act on payment messages without checking they really came from the payment provider, so anyone could mark an order paid. Verify the signature on the raw body first (Stripe: \`stripe.webhooks.constructEvent\`; Razorpay: \`validateWebhookSignature\`).`,
  hiddenCharacters: (file: string) =>
    `Himaya Guard blocked this: it would hide invisible characters in ${file}, which AI tools read as instructions but people can't see. Write the instructions as plain visible text instead.`,
  adminClientInBrowser: (file: string) =>
    `Himaya Guard blocked this: it would put the database admin client, which skips every row-security rule, into browser code (${file}). Keep it in server-only code and call it from a server route instead.`,
  promisedColumn: (column: string, promise: string) =>
    `Himaya Guard blocked this: it would let signed-in users change \`${column}\` themselves, which breaks your promise ${promise}. Change that column only from server code instead.`,
  proofFile: (file: string) =>
    `Himaya Guard blocked this: ${file} is one of Himaya's own tests, which only \`himaya fix\` and \`himaya verify\` may write. Change the app code so the test passes as it is.`,
  knownBadPackage: (name: string) =>
    `Himaya Guard blocked this: \`${name}\` is on Himaya's list of known harmful packages. Remove it and use the package you meant instead.`,
  lookalikePackage: (name: string, real: string) =>
    `Himaya Guard blocked this: \`${name}\` looks like a fake copy of \`${real}\`. Use \`${real}\` if that's what you meant.`,
  profileByShell:
    "Himaya Guard blocked this: a shell command would change himaya.md, and Guard can't see what it changes there. Edit himaya.md with your editor instead, so Guard can check that no red line is switched off (only the owner may do that).",
  guardIgnoreAdded: (rule: string) =>
    `Himaya Guard blocked this: it would switch off the Guard red line ${rule}, which only the app's owner may do. Ask the owner to edit himaya.md themselves if they want that.`,
  stopBroken: (line: string) =>
    `You can't finish yet: ${line.replace(/^This breaks/, "this change breaks").replace(/\.$/, "")}. Change the code so the promise holds again, then finish.`,
  stopWider: (lines: readonly string[]) =>
    `Before you finish, show the owner what this change opens up (or what Himaya couldn't check) and ask them to approve it:\n${lines.map((l) => `🔓 ${l}`).join("\n")}`,
  stopNoHistory:
    "Himaya Guard's done check needs at least one git commit to compare with, so it didn't check this work. Run npx himaya scan before you ship.",
  stopGaveUp: (lines: readonly string[]) =>
    `⚠️ Himaya Guard let the agent stop after three tries, but this change still breaks a promise: ${lines.join(" ")} Review it before merging.`,
  failedOpen: (why: string) =>
    `Himaya Guard had a problem and let this through without checking it (${why}). Run "npx himaya scan" to check the project.`,
} as const;
