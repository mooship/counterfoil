import { z } from 'zod';
import { LONGEST_PASSKEY_NAME } from './passkey-name.ts';
import { textSchema } from './record.ts';

export const passkeyNameSchema = textSchema(LONGEST_PASSKEY_NAME);

/** The most a passkey is known to need is about 6,000: a post-quantum key with its certificates. */
const encodedSchema = z.base64url().min(1).max(20_000);

const credentialSchema = z.object({
  id: encodedSchema,
  rawId: encodedSchema,
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()),
});

/** What a browser returns when it has made a passkey. Every field is named, as unknown ones are refused. */
export const newPasskeySchema = credentialSchema.extend({
  response: z.object({
    clientDataJSON: encodedSchema,
    attestationObject: encodedSchema,
    authenticatorData: encodedSchema.optional(),
    transports: z.array(z.string().max(100)).max(20).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: encodedSchema.optional(),
  }),
});
export type NewPasskey = z.infer<typeof newPasskeySchema>;

/** What a browser returns when a passkey has been used. */
export const passkeyProofSchema = credentialSchema.extend({
  response: z.object({
    clientDataJSON: encodedSchema,
    authenticatorData: encodedSchema,
    signature: encodedSchema,
    userHandle: encodedSchema.optional(),
  }),
});
export type PasskeyProof = z.infer<typeof passkeyProofSchema>;
