# 7. The library is kept on the device

Status: accepted, 31 December 2026

## Context

SPEC.md 10.1 asks that the library appears at once from the device, and can be read without a connection. Until now nothing of it was stored in the browser. Storing it means that signing out, a revoked session and a deletion have to reach a copy that the server cannot.

## Decision

- What was last read is kept in IndexedDB, written by hand in `src/client/offline/`. The database has two stores: `library`, one record for each answer, and `changes`, one record that says whose it is. Changes made offline will be queued in the second.
- What is kept is an allow-list by query key. Nothing gets onto the device by being forgotten.
- The server says which library a session is for: a digest of the first setup token used and the last "Delete everything". Both are kept for good, so it needs no migration, stays through any change of passkey, and differs after a deletion or on another database.
- A kept library is drawn before the server is asked, and only while its sign-in can still be open. A refusal and a run-out sign-in are noted on the device. The time left is counted from the server's clock.
- Every write is checked, in the same transaction, against the record of whose it is. Clearing gives that record a new mark, so that an answer which was asked for before cannot put anything back.
- While the device is being cleared, a mark in `localStorage` says so, and the next start finishes it before anything is drawn.
- Opening and restoring are part of the first load. Keeping is fetched with the service worker's code, after the library is drawn.
- The kept answers carry the number of their form, `KEPT_FORM`, which is raised when their shape changes. What has another is dropped.

## Consequences

- No new dependency and no migration.
- The library lies unencrypted on the device, which the threat model accepts.
- The whole library is read once a day, one request for each 50 titles. A title added since then is found offline only if a list that was loaded has it.
- Posters are not kept, and no more of a list than was loaded, apart from that daily read.
- A session that ends by itself leaves the kept library on the device, unseen, until someone signs in or clears it.

## Rejected

- **TanStack Query's persister:** it stores the whole cache as one record, keeps whatever is in it, and has no check of whose it is at the time of writing.
- **A library over IndexedDB:** what it would save is small.
- **Encrypting what is kept:** a key on the same device is in reach of whoever can use it, and one from the server would not be there offline.
- **`Clear-Site-Data: "storage"` on signing out:** it also unregisters the service worker and empties its cache, so that the app no longer starts without a connection.
