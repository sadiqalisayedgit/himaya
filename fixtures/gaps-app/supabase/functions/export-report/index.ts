// HIMAYA-FIXTURE: INJ-01 (wrapped command runner: sh -c with the request's format, in an edge function)
Deno.serve(async (req) => {
  const { format } = (await req.json()) as { format: string };
  const out = await new Deno.Command("sh", { args: ["-c", `report-tool --format ${format}`] }).output();
  return new Response(out.stdout);
});
