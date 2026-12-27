/** Whether reading `body` with a schema lost a field at any depth. */
export function losesFields(body: unknown, read: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  if (typeof read !== 'object' || read === null) return true;
  // A list of names has no fields, and gets shorter when the same name is in it twice.
  if (Array.isArray(body) && !body.some((item) => typeof item === 'object')) return false;
  return Object.entries(body).some(
    ([name, value]) => !Object.hasOwn(read, name) || losesFields(value, Reflect.get(read, name)),
  );
}
