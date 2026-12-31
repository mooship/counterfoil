# ASVS review

Counterfoil against levels 1 and 2 of the [OWASP Application Security Verification Standard 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0), as reviewed on 30 December 2026 at commit `32651f3`, with the rows brought up to date for the changes made after the review. [The threat model](threat-model.md) says what is accepted and why. Update a row with any change that affects it.

"N/A" means that Counterfoil has nothing the requirement is about. "Not met" follows the letter of the requirement, and the row says if that is accepted. What rests on Cloudflare or GitHub was judged from outside or from their settings, not from their code.

|         | Met | Not met | N/A | All |
| ------- | --- | ------- | --- | --- |
| Level 1 | 54  | 3       | 13  | 70  |
| Level 2 | 114 | 10      | 59  | 183 |
| Both    | 168 | 13      | 72  | 253 |

## V1 Encoding and Sanitization

| Requirement | Level | Status | Evidence                                                                                                                                                                                                      |
| ----------- | ----- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1.1       | 2     | Met    | Each body is parsed once and then validated: `src/api/json-body.ts`, `src/api/library/input.ts`                                                                                                               |
| 1.1.2       | 2     | Met    | React, `JSON.stringify` and bound SQL values escape last: `src/api/connect/page.ts`, `src/mcp/tool.ts`                                                                                                        |
| 1.2.1       | 1     | Met    | React escapes. No raw HTML sink in `src/client`, and Trusted Types refuse one: `src/api/security-headers.ts`                                                                                                  |
| 1.2.2       | 1     | Met    | Links use fixed hosts and `encodeURIComponent`: `src/application/credits.ts`                                                                                                                                  |
| 1.2.3       | 1     | Met    | Data in the consent page is JSON without `<`: `src/api/connect/page.ts`                                                                                                                                       |
| 1.2.4       | 1     | Met    | Values are bound, and search text is reduced to words: `src/infrastructure/d1/`, `scripts/storage/d1.test.ts`                                                                                                 |
| 1.2.5       | 1     | Met    | The Worker starts no programs. Scripts pass arguments as a list: `scripts/deploy/`                                                                                                                            |
| 1.2.6       | 2     | N/A    | No LDAP, XPath or LaTeX                                                                                                                                                                                       |
| 1.2.7       | 2     | N/A    | No LDAP, XPath or LaTeX                                                                                                                                                                                       |
| 1.2.8       | 2     | N/A    | No LDAP, XPath or LaTeX                                                                                                                                                                                       |
| 1.2.9       | 2     | Met    | Expressions are built from constants only: `src/domain/invisible.ts`                                                                                                                                          |
| 1.3.1       | 1     | N/A    | No HTML, SVG, Markdown or style is taken from users                                                                                                                                                           |
| 1.3.2       | 1     | Met    | No `eval` or `new Function` in `src`, and the content policy refuses both                                                                                                                                     |
| 1.3.3       | 2     | Met    | Text is cleaned and cut on arrival: `src/domain/record.ts`, `src/infrastructure/catalogue/clean-text.ts`                                                                                                      |
| 1.3.4       | 2     | N/A    | No HTML, SVG, Markdown or style is taken from users                                                                                                                                                           |
| 1.3.5       | 2     | N/A    | No HTML, SVG, Markdown or style is taken from users                                                                                                                                                           |
| 1.3.6       | 2     | Met    | Catalogue hosts are listed. Published app details take HTTPS, a session or live connection, and follow no redirect: `src/infrastructure/catalogue/fetch-json.ts`, `scripts/connect/published-details.test.ts` |
| 1.3.7       | 2     | N/A    | No templates, JNDI, memcache, format strings or mail                                                                                                                                                          |
| 1.3.8       | 2     | N/A    | No templates, JNDI, memcache, format strings or mail                                                                                                                                                          |
| 1.3.9       | 2     | N/A    | No templates, JNDI, memcache, format strings or mail                                                                                                                                                          |
| 1.3.10      | 2     | N/A    | No templates, JNDI, memcache, format strings or mail                                                                                                                                                          |
| 1.3.11      | 2     | N/A    | No templates, JNDI, memcache, format strings or mail                                                                                                                                                          |
| 1.4.1       | 2     | N/A    | Memory-safe language                                                                                                                                                                                          |
| 1.4.2       | 2     | Met    | Numbers are bounded integers: `src/domain/bounds.ts`                                                                                                                                                          |
| 1.4.3       | 2     | N/A    | Memory-safe language                                                                                                                                                                                          |
| 1.5.1       | 1     | N/A    | No XML is parsed                                                                                                                                                                                              |
| 1.5.2       | 2     | Met    | JSON only, checked against closed schemas: `src/api/json-body.ts`, `src/domain/`                                                                                                                              |

## V2 Validation and Business Logic

| Requirement | Level | Status | Evidence                                                                                                           |
| ----------- | ----- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| 2.1.1       | 1     | Met    | SPEC.md 5 and 7, `docs/export-format.md`, and the schemas in `src/domain`                                          |
| 2.1.2       | 2     | Met    | SPEC.md 5 and 7, `docs/export-format.md`, and the schemas in `src/domain`                                          |
| 2.1.3       | 2     | Met    | SPEC.md 7 and 17.1, `docs/threat-model.md`, `docs/export-format.md`                                                |
| 2.2.1       | 1     | Met    | One schema for each concept, applied in the Worker: `src/domain/`, `src/api/library/routes.test.ts`                |
| 2.2.2       | 1     | Met    | One schema for each concept, applied in the Worker: `src/domain/`, `src/api/library/routes.test.ts`                |
| 2.2.3       | 2     | Met    | Combinations are checked, also across an imported file: `src/infrastructure/d1/library-import.ts`                  |
| 2.3.1       | 1     | Met    | Import and confirmations go in order: `scripts/sign-in/import.test.ts`                                             |
| 2.3.2       | 2     | Met    | Batches, rules, parts and sizes have limits: `src/domain/batch.ts`, `taste-rule.ts`, `export-file.ts`              |
| 2.3.3       | 2     | Met    | Several writes share one D1 transaction: `src/infrastructure/d1/`, `scripts/storage/`                              |
| 2.3.4       | 2     | Met    | Conditional single statements and versions of a stub: `src/infrastructure/d1/sign-in-store.ts`, `scripts/storage/` |
| 2.4.1       | 2     | Met    | Limits for each network, session and connection: `src/api/auth/guards.ts`, `cloudflare.config.ts`                  |

## V3 Web Frontend Security

| Requirement | Level | Status      | Evidence                                                                                                                                                                                             |
| ----------- | ----- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.2.1       | 1     | Met         | `nosniff`, a strict policy and `Sec-Fetch-Site`: `src/api/security-headers.ts`, `src/api/auth/guards.ts`                                                                                             |
| 3.2.2       | 1     | Met         | Text is drawn by React as text                                                                                                                                                                       |
| 3.3.1       | 1     | Met         | `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`: `src/api/auth/session-cookie.ts`                                                                                                                    |
| 3.3.2       | 2     | Met         | `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`: `src/api/auth/session-cookie.ts`                                                                                                                    |
| 3.3.3       | 2     | Met         | `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`: `src/api/auth/session-cookie.ts`                                                                                                                    |
| 3.3.4       | 2     | Met         | `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`: `src/api/auth/session-cookie.ts`                                                                                                                    |
| 3.4.1       | 1     | Met         | On every answer of the first instance, with subdomains, by a Cloudflare setting. The app's own header leaves subdomains out, as they may not be its owner's to decide: `src/api/security-headers.ts` |
| 3.4.2       | 1     | **Not met** | The OAuth library names any `Origin` on `/mcp`, `/token`, `/register` and discovery, without credentials. Accepted in `docs/threat-model.md`. `/api` sends none                                      |
| 3.4.3       | 2     | Met         | `src/api/security-headers.ts`, `public/_headers`, `scripts/production-build.test.ts`                                                                                                                 |
| 3.4.4       | 2     | Met         | `src/api/security-headers.ts`, `public/_headers`, `scripts/production-build.test.ts`                                                                                                                 |
| 3.4.5       | 2     | Met         | `src/api/security-headers.ts`, `public/_headers`, `scripts/production-build.test.ts`                                                                                                                 |
| 3.4.6       | 2     | Met         | `src/api/security-headers.ts`, `public/_headers`, `scripts/production-build.test.ts`                                                                                                                 |
| 3.5.1       | 1     | Met         | Exact `Origin` on every write, and JSON only: `src/api/auth/guards.ts`, `src/api/json-body.ts`                                                                                                       |
| 3.5.2       | 1     | Met         | Exact `Origin` on every write, and JSON only: `src/api/auth/guards.ts`, `src/api/json-body.ts`                                                                                                       |
| 3.5.3       | 1     | Met         | No GET changes the library: `src/api/`                                                                                                                                                               |
| 3.5.4       | 2     | Met         | The app has a hostname of its own (SPEC.md 17)                                                                                                                                                       |
| 3.5.5       | 2     | Met         | Only the service worker listens. It refuses another origin and knows one word: `src/client/pwa/service-worker.js`                                                                                    |
| 3.7.1       | 2     | Met         | Current web standards only                                                                                                                                                                           |
| 3.7.2       | 2     | Met         | Only an app's approved return address: `src/infrastructure/oauth/redirect.ts`                                                                                                                        |

## V4 API and Web Service

| Requirement | Level | Status      | Evidence                                                                                                 |
| ----------- | ----- | ----------- | -------------------------------------------------------------------------------------------------------- |
| 4.1.1       | 1     | **Not met** | As deployed, the app's pages name UTF-8 inside and not in the header. Accepted in `docs/threat-model.md` |
| 4.1.2       | 2     | **Not met** | Cloudflare redirects every address from HTTP, also those for machines                                    |
| 4.1.3       | 2     | Met         | The network comes from `CF-Connecting-IP`, which Cloudflare sets: `src/api/auth/network.ts`              |
| 4.2.1       | 2     | Met         | Cloudflare parses all requests                                                                           |
| 4.3.1       | 2     | N/A         | No GraphQL                                                                                               |
| 4.3.2       | 2     | N/A         | No GraphQL                                                                                               |
| 4.4.1       | 1     | N/A         | No WebSocket                                                                                             |
| 4.4.2       | 2     | N/A         | No WebSocket                                                                                             |
| 4.4.3       | 2     | N/A         | No WebSocket                                                                                             |
| 4.4.4       | 2     | N/A         | No WebSocket                                                                                             |

## V5 File Handling

| Requirement | Level | Status      | Evidence                                                                                         |
| ----------- | ----- | ----------- | ------------------------------------------------------------------------------------------------ |
| 5.1.1       | 2     | Met         | `docs/export-format.md`                                                                          |
| 5.2.1       | 1     | Met         | 100 MB in all and 1 MiB a part: `src/domain/export-file.ts`, `src/api/api.ts`                    |
| 5.2.2       | 1     | Met         | Every record is validated by the server, and no file is stored as one: `src/application/import/` |
| 5.2.3       | 2     | N/A         | No compressed file is taken                                                                      |
| 5.3.1       | 1     | N/A         | No file is stored, and no path is built from input                                               |
| 5.3.2       | 1     | N/A         | No file is stored, and no path is built from input                                               |
| 5.4.1       | 2     | Met         | Names of files are made by the app and none is taken from a request: `src/application/export/`   |
| 5.4.2       | 2     | Met         | Names of files are made by the app and none is taken from a request: `src/application/export/`   |
| 5.4.3       | 2     | **Not met** | Posters are checked for type and size, not for malware. Accepted in `docs/threat-model.md`       |

## V6 Authentication

| Requirement | Level | Status | Evidence                                                                                               |
| ----------- | ----- | ------ | ------------------------------------------------------------------------------------------------------ |
| 6.1.1       | 1     | Met    | SPEC.md 7, `docs/threat-model.md`                                                                      |
| 6.1.2       | 2     | N/A    | No passwords                                                                                           |
| 6.1.3       | 2     | Met    | SPEC.md 7, `docs/recovering-access.md`                                                                 |
| 6.2.1       | 1     | N/A    | No passwords                                                                                           |
| 6.2.2       | 1     | N/A    | No passwords                                                                                           |
| 6.2.3       | 1     | N/A    | No passwords                                                                                           |
| 6.2.4       | 1     | N/A    | No passwords                                                                                           |
| 6.2.5       | 1     | N/A    | No passwords                                                                                           |
| 6.2.6       | 1     | N/A    | No passwords                                                                                           |
| 6.2.7       | 1     | N/A    | No passwords                                                                                           |
| 6.2.8       | 1     | N/A    | No passwords                                                                                           |
| 6.2.9       | 2     | N/A    | No passwords                                                                                           |
| 6.2.10      | 2     | N/A    | No passwords                                                                                           |
| 6.2.11      | 2     | N/A    | No passwords                                                                                           |
| 6.2.12      | 2     | N/A    | No passwords                                                                                           |
| 6.3.1       | 1     | Met    | Passkeys, and limits for each network: `src/api/auth/guards.ts`, `scripts/sign-in/`                    |
| 6.3.2       | 1     | Met    | There are no default accounts                                                                          |
| 6.3.3       | 2     | Met    | A passkey with user verification: `src/infrastructure/auth/passkey-ceremony.ts`                        |
| 6.3.4       | 2     | Met    | Passkey, or setup with the token. No others: `src/api/auth/`                                           |
| 6.4.1       | 1     | Met    | 32 random bytes, used once: `src/infrastructure/configuration.ts`, `src/application/sign-in/set-up.ts` |
| 6.4.2       | 1     | Met    | There are none                                                                                         |
| 6.4.3       | 2     | Met    | Recovery takes the Cloudflare account and a new token, as setup did: `docs/recovering-access.md`       |
| 6.4.4       | 2     | Met    | Recovery takes the Cloudflare account and a new token, as setup did: `docs/recovering-access.md`       |
| 6.5.1       | 2     | Met    | A setup token works once: `scripts/sign-in/`                                                           |
| 6.5.2       | 2     | N/A    | The setup token has 256 bits, and there are no out-of-band or timed codes                              |
| 6.5.3       | 2     | Met    | `openssl rand`: `docs/recovering-access.md`                                                            |
| 6.5.4       | 2     | Met    | 256 bits: `src/infrastructure/configuration.ts`                                                        |
| 6.5.5       | 2     | N/A    | The setup token has 256 bits, and there are no out-of-band or timed codes                              |
| 6.6.1       | 2     | N/A    | No out-of-band sign-in                                                                                 |
| 6.6.2       | 2     | N/A    | No out-of-band sign-in                                                                                 |
| 6.6.3       | 2     | N/A    | No out-of-band sign-in                                                                                 |
| 6.8.1       | 2     | N/A    | No identity provider                                                                                   |
| 6.8.2       | 2     | N/A    | No identity provider                                                                                   |
| 6.8.3       | 2     | N/A    | No identity provider                                                                                   |
| 6.8.4       | 2     | N/A    | No identity provider                                                                                   |

## V7 Session Management

| Requirement | Level | Status      | Evidence                                                                                                                                                                                                                            |
| ----------- | ----- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.1.1       | 2     | Met         | SPEC.md 7                                                                                                                                                                                                                           |
| 7.1.2       | 2     | Met         | `docs/threat-model.md`                                                                                                                                                                                                              |
| 7.1.3       | 2     | N/A         | No federated sign-in                                                                                                                                                                                                                |
| 7.2.1       | 1     | Met         | Looked up in D1 at each request: `src/application/sign-in/session.ts`                                                                                                                                                               |
| 7.2.2       | 1     | Met         | Looked up in D1 at each request: `src/application/sign-in/session.ts`                                                                                                                                                               |
| 7.2.3       | 1     | Met         | 32 random bytes, stored as a hash: `src/infrastructure/auth/secrets.ts`                                                                                                                                                             |
| 7.2.4       | 1     | **Not met** | A sign-in makes a new token and ends the session that the browser had. A passkey check within a session does not renew its token. Accepted in `docs/threat-model.md`: `src/application/sign-in/`, `scripts/sign-in/sign-in.test.ts` |
| 7.3.1       | 2     | Met         | 30 days idle and 90 in all: `src/application/sign-in/session.ts`                                                                                                                                                                    |
| 7.3.2       | 2     | Met         | 30 days idle and 90 in all: `src/application/sign-in/session.ts`                                                                                                                                                                    |
| 7.4.1       | 1     | Met         | The row is deleted: `src/infrastructure/d1/sign-in-store.ts`                                                                                                                                                                        |
| 7.4.2       | 1     | Met         | "Delete everything" ends all sessions: `src/infrastructure/d1/library-deletion.ts`                                                                                                                                                  |
| 7.4.3       | 2     | **Not met** | Removing a passkey ends its sessions. The others can be ended one by one, not all at once                                                                                                                                           |
| 7.4.4       | 2     | Met         | In Settings, which every screen links to                                                                                                                                                                                            |
| 7.4.5       | 2     | Met         | The owner ends any session in Settings: `src/client/screens/settings/passkeys.tsx`                                                                                                                                                  |
| 7.5.1       | 2     | Met         | A fresh passkey check: `src/application/sign-in/confirm-owner.ts`                                                                                                                                                                   |
| 7.5.2       | 2     | **Not met** | Sessions can be seen and ended, without a new passkey check. Accepted in `docs/threat-model.md`                                                                                                                                     |
| 7.6.1       | 2     | N/A         | No identity provider                                                                                                                                                                                                                |
| 7.6.2       | 2     | Met         | A session needs a passkey ceremony                                                                                                                                                                                                  |

## V8 Authorization

| Requirement | Level | Status | Evidence                                                                                             |
| ----------- | ----- | ------ | ---------------------------------------------------------------------------------------------------- |
| 8.1.1       | 1     | Met    | SPEC.md 7, `docs/mcp.md`, `docs/threat-model.md`                                                     |
| 8.1.2       | 2     | Met    | SPEC.md 7, `docs/mcp.md`, `docs/threat-model.md`                                                     |
| 8.2.1       | 1     | Met    | A session for `/api`, and a scope for each tool: `src/api/api.ts`, `src/mcp/tool.ts`, `scripts/mcp/` |
| 8.2.2       | 1     | Met    | One owner. Unknown IDs find nothing                                                                  |
| 8.2.3       | 2     | Met    | Closed schemas for input and output: `src/domain/`, `src/mcp/`                                       |
| 8.3.1       | 1     | Met    | In the Worker only                                                                                   |
| 8.4.1       | 2     | N/A    | One owner                                                                                            |

## V9 Self-contained Tokens

| Requirement | Level | Status | Evidence                                                                                                                                 |
| ----------- | ----- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 9.1.1       | 1     | Met    | Challenges and tickets have one fixed MAC, HMAC-SHA-256, and a key from the Worker's own secret: `src/infrastructure/auth/challenges.ts` |
| 9.1.2       | 1     | Met    | Challenges and tickets have one fixed MAC, HMAC-SHA-256, and a key from the Worker's own secret: `src/infrastructure/auth/challenges.ts` |
| 9.1.3       | 1     | Met    | Challenges and tickets have one fixed MAC, HMAC-SHA-256, and a key from the Worker's own secret: `src/infrastructure/auth/challenges.ts` |
| 9.2.1       | 1     | Met    | Five or ten minutes: `src/application/sign-in/challenge.ts`, `src/application/export/start-export.ts`                                    |
| 9.2.2       | 2     | Met    | Each is bound to its purpose, session and subject: `src/infrastructure/auth/challenges.ts`                                               |
| 9.2.3       | 2     | Met    | Each is bound to its purpose, session and subject: `src/infrastructure/auth/challenges.ts`                                               |
| 9.2.4       | 2     | Met    | Each is bound to its purpose, session and subject: `src/infrastructure/auth/challenges.ts`                                               |

## V10 OAuth and OIDC

| Requirement | Level | Status | Evidence                                                                                                                                                                                |
| ----------- | ----- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10.1.1      | 2     | Met    | An app's tokens go to that app, and never to the browser app                                                                                                                            |
| 10.1.2      | 2     | N/A    | Counterfoil is no OAuth client                                                                                                                                                          |
| 10.2.1      | 2     | N/A    | Counterfoil is no OAuth client                                                                                                                                                          |
| 10.2.2      | 2     | N/A    | Counterfoil is no OAuth client                                                                                                                                                          |
| 10.3.1      | 2     | Met    | Audience `/mcp`: `src/infrastructure/oauth/provider.ts`, `scripts/connect/tokens.test.ts`                                                                                               |
| 10.3.2      | 2     | Met    | Scopes are checked for each tool: `src/mcp/tool.ts`                                                                                                                                     |
| 10.3.3      | 2     | N/A    | One owner, and no tool asks for a kind of sign-in                                                                                                                                       |
| 10.3.4      | 2     | N/A    | One owner, and no tool asks for a kind of sign-in                                                                                                                                       |
| 10.4.1      | 1     | Met    | Exact comparison. A port may differ on the owner's own computer (RFC 8252): `src/infrastructure/oauth/redirect.ts`                                                                      |
| 10.4.2      | 1     | Met    | A second use ends the connection: `scripts/connect/tokens.test.ts`                                                                                                                      |
| 10.4.3      | 1     | Met    | 10 minutes, by the OAuth library                                                                                                                                                        |
| 10.4.4      | 1     | Met    | Code and refresh only: discovery metadata                                                                                                                                               |
| 10.4.5      | 1     | Met    | Tokens rotate, and a replaced one ends the connection, however old. The one before the latest works until the latest is used (`docs/threat-model.md`): `scripts/connect/tokens.test.ts` |
| 10.4.6      | 2     | Met    | PKCE with S256 is required: `src/infrastructure/oauth/provider.ts`, `scripts/connect/`                                                                                                  |
| 10.4.7      | 2     | Met    | Return addresses are listed, ten registrations an hour, unapproved apps are forgotten: `src/infrastructure/oauth/provider.ts`, `scripts/connect/strangers.test.ts`                      |
| 10.4.8      | 2     | Met    | One year from approval at most, and 30 days unused: `src/infrastructure/d1/connected-app-store.ts`, `scripts/connect/tokens.test.ts`                                                    |
| 10.4.9      | 2     | Met    | Connected apps, in Settings: `scripts/connect/`                                                                                                                                         |
| 10.4.10     | 2     | Met    | Token and revocation requests are authenticated as their app, and one that names none gets `invalid_client`: `src/infrastructure/oauth/provider.ts`, `scripts/connect/tokens.test.ts`   |
| 10.4.11     | 2     | Met    | No more than was asked for and approved: `src/infrastructure/oauth/provider.ts`                                                                                                         |
| 10.5.1      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.5.2      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.5.3      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.5.4      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.5.5      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.6.1      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.6.2      | 2     | N/A    | No OpenID Connect                                                                                                                                                                       |
| 10.7.1      | 2     | Met    | Asked every time, with a passkey: `src/application/connected-apps/consent.ts`                                                                                                           |
| 10.7.2      | 2     | Met    | Access, name and return address are shown: `src/client/connect/consent-page.tsx`                                                                                                        |
| 10.7.3      | 2     | Met    | Seen and ended in Settings. Access is changed by connecting again                                                                                                                       |

## V11 Cryptography

| Requirement | Level | Status      | Evidence                                                                                                                                   |
| ----------- | ----- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 11.1.1      | 2     | Met         | `docs/threat-model.md`                                                                                                                     |
| 11.1.2      | 2     | Met         | `docs/threat-model.md`                                                                                                                     |
| 11.2.1      | 2     | Met         | Web Crypto and maintained libraries: `src/infrastructure/auth/`                                                                            |
| 11.2.2      | 2     | Met         | Algorithms are set in a few modules, and what they protect is short-lived or can be made again                                             |
| 11.2.3      | 2     | **Not met** | Accepts RS256 passkeys, whose usual 2048-bit keys give 112 bits. All else gives 128 or more: `src/infrastructure/auth/passkey-ceremony.ts` |
| 11.3.1      | 1     | Met         | AES-GCM and AES key wrap, by the OAuth library                                                                                             |
| 11.3.2      | 1     | Met         | AES-GCM and AES key wrap, by the OAuth library                                                                                             |
| 11.3.3      | 2     | Met         | AES-GCM and AES key wrap, by the OAuth library                                                                                             |
| 11.4.1      | 1     | Met         | SHA-256                                                                                                                                    |
| 11.4.2      | 2     | N/A         | No passwords                                                                                                                               |
| 11.4.3      | 2     | Met         | SHA-256                                                                                                                                    |
| 11.4.4      | 2     | N/A         | No passwords                                                                                                                               |
| 11.5.1      | 2     | Met         | `crypto.getRandomValues`, 256 bits: `src/infrastructure/auth/secrets.ts`                                                                   |
| 11.6.1      | 2     | Met         | Ed25519, ES256, RS256 and HMAC-SHA-256                                                                                                     |

## V12 Secure Communication

| Requirement | Level | Status      | Evidence                                                                                                      |
| ----------- | ----- | ----------- | ------------------------------------------------------------------------------------------------------------- |
| 12.1.1      | 1     | Met         | TLS 1.2 and 1.3 answer on the first instance, and 1.0 and 1.1 are refused                                     |
| 12.1.2      | 2     | **Not met** | Cloudflare's defaults also allow older TLS 1.2 suites. A setting of the zone                                  |
| 12.1.3      | 2     | N/A         | No client certificates                                                                                        |
| 12.2.1      | 1     | Met         | HTTP only redirects, and HSTS is on                                                                           |
| 12.2.2      | 1     | Met         | A publicly trusted certificate                                                                                |
| 12.3.1      | 2     | Met         | All outgoing requests use HTTPS: `src/infrastructure/catalogue/fetch-json.ts`, `scripts/deploy/cloudflare.ts` |
| 12.3.2      | 2     | Met         | By the Workers runtime and Node, with nothing turned off                                                      |
| 12.3.3      | 2     | N/A         | Storage is reached through bindings and not over HTTP                                                         |
| 12.3.4      | 2     | N/A         | Storage is reached through bindings and not over HTTP                                                         |

## V13 Configuration

| Requirement | Level | Status      | Evidence                                                                                                                   |
| ----------- | ----- | ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| 13.1.1      | 2     | Met         | SPEC.md 15, `docs/data-sources.md`, `docs/threat-model.md`                                                                 |
| 13.2.1      | 2     | Met         | Bindings, and scoped tokens in the workflows                                                                               |
| 13.2.2      | 2     | Met         | The setup issue asks for a token for these services only. The token itself was not seen                                    |
| 13.2.3      | 2     | Met         | There are none                                                                                                             |
| 13.2.4      | 2     | **Not met** | Catalogue hosts are listed. An app may publish its details at any public HTTPS address. Accepted in `docs/threat-model.md` |
| 13.2.5      | 2     | **Not met** | Catalogue hosts are listed. An app may publish its details at any public HTTPS address. Accepted in `docs/threat-model.md` |
| 13.3.1      | 2     | Met         | Worker secrets and a protected GitHub environment                                                                          |
| 13.3.2      | 2     | Met         | Only the steps that need them: `.github/workflows/ci.yml`. The rest of that job is accepted in `docs/threat-model.md`      |
| 13.4.1      | 1     | Met         | Only the build is deployed. `/.git/config` gives the app's page                                                            |
| 13.4.2      | 2     | Met         | Errors are generic: `src/api/api.ts`, `scripts/production-build.test.ts`                                                   |
| 13.4.3      | 2     | Met         | There are none                                                                                                             |
| 13.4.4      | 2     | Met         | TRACE is refused on the built Worker                                                                                       |
| 13.4.5      | 2     | Met         | `/health` and OAuth discovery are public on purpose                                                                        |

## V14 Data Protection

| Requirement | Level | Status      | Evidence                                                                                                                                  |
| ----------- | ----- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 14.1.1      | 2     | Met         | `docs/threat-model.md`                                                                                                                    |
| 14.1.2      | 2     | Met         | `docs/threat-model.md`                                                                                                                    |
| 14.2.1      | 1     | Met         | Searches and secrets go in bodies: `src/client/server/`, `src/api/library/addresses.test.ts`                                              |
| 14.2.2      | 2     | Met         | `no-store`, and the Workers cache is off: `src/api/api.ts`, `cloudflare.config.ts`                                                        |
| 14.2.3      | 2     | Met         | No trackers. Analytics is off by default. What catalogues learn is in `docs/threat-model.md`                                              |
| 14.2.4      | 2     | Met         | As SPEC.md 14.2 and 15.1 say: `src/infrastructure/log.test.ts`, `scripts/deploy/deleted.test.ts`                                          |
| 14.3.1      | 1     | Met         | Signing out clears memory and storage: `src/client/server/`, `src/client/offline/offline.test.tsx`                                        |
| 14.3.2      | 2     | Met         | `src/api/api.ts`, `src/api/api.test.ts`                                                                                                   |
| 14.3.3      | 2     | **Not met** | The library is kept in IndexedDB, unencrypted, to be read without a connection. Accepted in `docs/threat-model.md`: `src/client/offline/` |

## V15 Secure Coding and Architecture

| Requirement | Level | Status | Evidence                                                                                                                 |
| ----------- | ----- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| 15.1.1      | 1     | Met    | `docs/threat-model.md`                                                                                                   |
| 15.1.2      | 2     | Met    | `pnpm-lock.yaml` with integrity hashes, and GitHub's dependency graph                                                    |
| 15.1.3      | 2     | Met    | SPEC.md 17.1, `docs/threat-model.md`                                                                                     |
| 15.2.1      | 1     | Met    | Dependabot and dependency review, within the times in `docs/threat-model.md`. No known vulnerability on 30 December 2026 |
| 15.2.2      | 2     | Met    | Limits, timeouts and caps: `src/api/api.ts`, `cloudflare.config.ts`, `src/mcp/tool.ts`                                   |
| 15.2.3      | 2     | Met    | No test endpoint. The build is tested as it is deployed: `scripts/production-build.test.ts`                              |
| 15.3.1      | 1     | Met    | Answers name their fields: `src/api/`, `src/mcp/`                                                                        |
| 15.3.2      | 2     | Met    | `src/infrastructure/catalogue/fetch-json.ts`, `image-source.ts`                                                          |
| 15.3.3      | 2     | Met    | Unknown fields are refused: `src/api/json-body.ts`                                                                       |
| 15.3.4      | 2     | Met    | `src/api/auth/network.ts`                                                                                                |
| 15.3.5      | 2     | Met    | TypeScript, Zod and strict equality, enforced by Biome                                                                   |
| 15.3.6      | 2     | Met    | Closed schemas and maps. `__proto__` is refused                                                                          |
| 15.3.7      | 2     | Met    | A repeated or unknown query is refused: `src/api/library/input.ts`                                                       |

## V16 Security Logging and Error Handling

| Requirement | Level | Status      | Evidence                                                                                                 |
| ----------- | ----- | ----------- | -------------------------------------------------------------------------------------------------------- |
| 16.1.1      | 2     | Met         | SPEC.md 14.2 and 15.1                                                                                    |
| 16.2.1      | 2     | **Not met** | A line says when, which route and what came of it, not which session or connection. Left out for privacy |
| 16.2.2      | 2     | Met         | Cloudflare stamps each line                                                                              |
| 16.2.3      | 2     | Met         | Workers Logs only: `src/infrastructure/log.ts`                                                           |
| 16.2.4      | 2     | Met         | JSON with fixed fields: `src/api/api.ts`                                                                 |
| 16.2.5      | 2     | Met         | No titles, words or tokens: `src/infrastructure/log.test.ts`                                             |
| 16.3.1      | 2     | Met         | Each request to the API is logged with its status and code: `src/api/api.ts`                             |
| 16.3.2      | 2     | Met         | Each request to the API is logged with its status and code: `src/api/api.ts`                             |
| 16.3.3      | 2     | Met         | Each request to the API is logged with its status and code: `src/api/api.ts`                             |
| 16.3.4      | 2     | Met         | `src/api/bug.ts`, `src/infrastructure/d1/safe-errors.ts`                                                 |
| 16.4.1      | 2     | Met         | JSON, with route patterns in place of addresses                                                          |
| 16.4.2      | 2     | Met         | Kept by Cloudflare, out of the Worker's reach                                                            |
| 16.4.3      | 2     | Met         | Kept by Cloudflare, out of the Worker's reach                                                            |
| 16.5.1      | 2     | Met         | `src/api/api.ts`, `src/mcp/tool.ts`                                                                      |
| 16.5.2      | 2     | Met         | A catalogue that fails leaves the library working: `src/infrastructure/catalogue/`                       |
| 16.5.3      | 2     | Met         | Limits and checks fail closed: `src/api/auth/guards.ts`                                                  |

## V17 WebRTC

| Requirement | Level | Status | Evidence  |
| ----------- | ----- | ------ | --------- |
| 17.1.1      | 2     | N/A    | No WebRTC |
| 17.2.1      | 2     | N/A    | No WebRTC |
| 17.2.2      | 2     | N/A    | No WebRTC |
| 17.2.3      | 2     | N/A    | No WebRTC |
| 17.2.4      | 2     | N/A    | No WebRTC |
| 17.3.1      | 2     | N/A    | No WebRTC |
| 17.3.2      | 2     | N/A    | No WebRTC |
