import { z } from 'zod';

/** What an app may be allowed to do. Each tool of the MCP server needs one of these. */
export const scopeSchema = z.enum(['library:read', 'library:write']);
export type Scope = z.infer<typeof scopeSchema>;

/** The owner's choice when an app asks to connect. */
export const accessSchema = z.enum(['read', 'write']);
export type Access = z.infer<typeof accessSchema>;

/** An app that writes also reads, because it has to find what it is to change. */
export const scopesOf: Record<Access, Scope[]> = {
  read: ['library:read'],
  write: ['library:read', 'library:write'],
};
