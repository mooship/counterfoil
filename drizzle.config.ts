// Used by `drizzle-kit generate`, which writes a migration for a change to the schema.
export default {
  dialect: 'sqlite',
  schema: './src/infrastructure/d1/schema.ts',
  out: './migrations',
  // Wrangler splits the statements itself.
  breakpoints: false,
};
