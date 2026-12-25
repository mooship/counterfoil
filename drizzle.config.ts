// Used by `drizzle-kit generate`, which writes a migration for a change to the schema.
export default {
  dialect: 'sqlite',
  schema: './src/infrastructure/d1/schema.ts',
  out: './migrations',
  // cf and D1 split the statements themselves.
  breakpoints: false,
};
