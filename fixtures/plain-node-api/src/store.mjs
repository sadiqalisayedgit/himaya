// In-memory users for the files API. Himaya fixture: never deploy this.
export function createStore() {
  return {
    users: new Map([
      ["token-mina", { id: 1, name: "Mina", role: "member" }],
      ["token-omar", { id: 2, name: "Omar", role: "member" }],
      ["token-admin", { id: 3, name: "Admin", role: "admin" }],
    ]),
  };
}
