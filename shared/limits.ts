/** One place for the sizes the app, the server and the connector agree on. */
export const LIMITS = {
  title: 2_000,
  text: 50_000, // descriptions and comments
  input: 20_000, // one Quick Add box, which may hold a pasted list
  name: 120,
} as const;

export const MAX_CYCLES = 20;
