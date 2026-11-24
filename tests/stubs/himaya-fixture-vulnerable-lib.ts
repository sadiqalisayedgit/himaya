/** Local stand-in for the never-installed sentinel package used by fixtures/shield-store. */
export function renderCard(input: { name: string }): string {
  return `Happy birthday, ${input.name}!`;
}
