import {
  createHash,
  createSign,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
} from 'node:crypto';
import type { NewPasskey, PasskeyProof } from '#domain/passkey.ts';

type Asked = { challenge: string };

/** What an answer says, which a test can make wrong one part at a time. */
type Claims = {
  origin: string;
  rpId: string;
  type: string;
  challenge: string;
  isVerified: boolean;
  counter: number;
  crossOrigin: boolean;
};

/** Just enough CBOR for a new passkey: whole numbers, text, bytes and maps. */
function cbor(value: number | string | Buffer | Map<number | string, unknown>): Buffer {
  const head = (type: number, size: number) => {
    if (size < 24) return Buffer.from([(type << 5) | size]);
    if (size < 256) return Buffer.from([(type << 5) | 24, size]);
    return Buffer.from([(type << 5) | 25, size >> 8, size & 0xff]);
  };
  if (typeof value === 'number') return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === 'string') return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const entries = [...value].flatMap(([key, item]) => [cbor(key), cbor(item as Buffer)]);
  return Buffer.concat([head(5, value.size), ...entries]);
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

/** A device with one passkey, invented for a test. */
export function createAuthenticator(site: { origin: string; rpId: string }) {
  const id = randomBytes(16);
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  let counter = 0;

  const claimsFor = (type: string, asked: Asked, wrong: Partial<Claims>): Claims => ({
    ...site,
    type,
    challenge: asked.challenge,
    isVerified: true,
    counter,
    crossOrigin: false,
    ...wrong,
  });
  const clientData = ({ type, challenge, origin, crossOrigin }: Claims) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin }));
  const authenticatorData = (claims: Claims, credential?: Buffer) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(claims.counter);
    const flags = 0x01 | (claims.isVerified ? 0x04 : 0) | (credential ? 0x40 : 0);
    return Buffer.concat([
      sha256(claims.rpId),
      Buffer.from([flags]),
      count,
      credential ?? Buffer.alloc(0),
    ]);
  };
  const envelope = {
    id: id.toString('base64url'),
    rawId: id.toString('base64url'),
    type: 'public-key',
    clientExtensionResults: {},
  } as const;

  return {
    make(asked: Asked, wrong: Partial<Claims> = {}): NewPasskey {
      const claims = claimsFor('webauthn.create', asked, wrong);
      const { x = '', y = '' } = publicKey.export({ format: 'jwk' });
      const key = new Map<number, number | Buffer>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(x, 'base64url')],
        [-3, Buffer.from(y, 'base64url')],
      ]);
      const credential = Buffer.concat([
        Buffer.alloc(16),
        Buffer.from([0, id.length]),
        id,
        cbor(key),
      ]);
      const attestation = new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authenticatorData(claims, credential)],
      ]);
      return {
        ...envelope,
        response: {
          clientDataJSON: clientData(claims).toString('base64url'),
          attestationObject: cbor(attestation).toString('base64url'),
          transports: ['internal'],
        },
      };
    },

    prove(asked: Asked, wrong: Partial<Claims> & { key?: KeyObject } = {}): PasskeyProof {
      counter += 1;
      const claims = claimsFor('webauthn.get', asked, wrong);
      const client = clientData(claims);
      const data = authenticatorData(claims);
      const signature = createSign('sha256')
        .update(Buffer.concat([data, sha256(client)]))
        .sign(wrong.key ?? privateKey);
      return {
        ...envelope,
        response: {
          clientDataJSON: client.toString('base64url'),
          authenticatorData: data.toString('base64url'),
          signature: signature.toString('base64url'),
        },
      };
    },
  };
}

export type Authenticator = ReturnType<typeof createAuthenticator>;
