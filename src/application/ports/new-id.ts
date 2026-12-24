/** Makes a UUIDv7. Those made later sort later, which is how the audit trail is ordered. */
export type NewId = () => string;
