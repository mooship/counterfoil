/** As much of JSON Schema as the tools publish. A keyword that is not here is refused, not passed over. */
export interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  enum?: unknown[];
  const?: unknown;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

const KNOWN = new Set([
  ...['type', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'oneOf'],
  ...['enum', 'const', 'format', 'minLength', 'maxLength', 'minimum', 'maximum'],
  ...['minItems', 'maxItems'],
  // Words for the reader, which no client checks an answer with.
  ...['$schema', 'title', 'description', 'default', 'examples'],
]);

const LEAST = ['minLength', 'minimum', 'minItems'] as const;
const MOST = ['maxLength', 'maximum', 'maxItems'] as const;

const typesOf = ({ type }: Schema) => (type === undefined ? null : [type].flat());

function valuesOf(schema: Schema): unknown[] | null {
  if ('const' in schema) return [schema.const];
  return schema.enum ?? null;
}

/**
 * What an answer that fits `now` can hold and a client that knows only `older` would refuse. An
 * assistant checks answers against the schemas that it read when it connected.
 */
export function misfits(now: Schema, older: Schema, at = 'answer'): string[] {
  const unknown = [...Object.keys(now), ...Object.keys(older)].filter((key) => !KNOWN.has(key));
  if (unknown.length > 0) return [`${at}: this check does not know ${unknown.join(', ')}`];

  const choices = now.anyOf ?? now.oneOf;
  if (choices) return choices.flatMap((choice) => misfits(choice, older, at));
  const olderChoices = older.anyOf ?? older.oneOf;
  if (olderChoices) {
    const tried = olderChoices.map((choice) => misfits(now, choice, at));
    // The nearest of them says best what is wrong.
    return tried.reduce((least, one) => (one.length < least.length ? one : least));
  }

  const found: string[] = [];
  const types = typesOf(now);
  const olderTypes = typesOf(older);
  if (olderTypes) {
    const fits = (type: string) =>
      olderTypes.includes(type) || (type === 'integer' && olderTypes.includes('number'));
    const others = types ? types.filter((type) => !fits(type)) : ['any type'];
    if (others.length > 0) return [`${at}: can be ${others.join(', ')}`];
  }

  const olderValues = valuesOf(older);
  if (olderValues) {
    const values = valuesOf(now) ?? ['any value'];
    const others = values.filter((value) => !olderValues.includes(value));
    if (others.length > 0) found.push(`${at}: can be ${JSON.stringify(others)}`);
  }
  if (older.format && now.format !== older.format)
    found.push(`${at}: is no longer ${older.format}`);
  // Limits say nothing more of values that are listed.
  if (!valuesOf(now)) {
    for (const limit of LEAST) {
      if (older[limit] !== undefined && (now[limit] ?? -Infinity) < older[limit]) {
        found.push(`${at}: ${limit} is lower`);
      }
    }
    for (const limit of MOST) {
      if (older[limit] !== undefined && (now[limit] ?? Infinity) > older[limit]) {
        found.push(`${at}: ${limit} is higher`);
      }
    }
  }

  for (const name of older.required ?? []) {
    if (!now.required?.includes(name)) found.push(`${at}.${name}: can be left out`);
  }
  for (const [name, field] of Object.entries(now.properties ?? {})) {
    const known = older.properties?.[name] ?? older.additionalProperties ?? true;
    if (known === false) found.push(`${at}.${name}: is new, and no others were allowed`);
    else if (known !== true) found.push(...misfits(field, known, `${at}.${name}`));
  }
  if (older.items) found.push(...misfits(now.items ?? {}, older.items, `${at}[]`));
  return found;
}
