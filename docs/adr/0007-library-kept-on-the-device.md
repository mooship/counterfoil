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
- While the device is being cleared, a mark in `localStorage` says so, and the next start finishes it before anything is drawn. It also stays where the answer to a sign-out was lost. Every wait for the database has a time limit, so that the app is drawn whatever it does.
- Nothing is kept where the server does not say whose the library is and until when, and after a new sign-in what was loaded before is shown only once it has.
- After a write the server has decided, what it may have changed goes from the device at once, as it may hold what was deleted. The lists that are loaded are read again.
- A write to one title takes that title's page and takes the title out of every list, on the device at once and in memory at once or, for a list on the screen, when its reread fails, so that nothing blinks. So a connection lost before the reread leaves the library without that title, not without a library. `GET /api/titles/:id/listed` then gives the title as the lists have it, for the whole library, so that the listing rules stay on the server.
- A write to more than one, or one that does not say which, such as an import or an undo, takes everything, and the whole library is read again when the app is idle. So it is once a day. A delete whose answer was lost counts as done.
- A write is counted on the device, and told to the other open tabs, which do the same. A tab that has not yet heard of it can put nothing back.
- In doubt, drop and read again: a gap in the count of writes, a word or a file that does not arrive, or a title or a refusal that cannot be read or noted is never carried past.
- Without room, what was kept makes way and the write is tried once more. After that the app goes on as if nothing were kept.
- Opening and restoring are part of the first load. Keeping is fetched with the service worker's code, after the library is drawn. What a write takes off the device is fetched when there is a write to see to.
- The kept answers carry the number of their form, `KEPT_FORM`, which is raised when their shape changes. What has another is dropped.

## Consequences

- No new dependency and no migration.
- The library lies unencrypted on the device, which the threat model accepts.
- The whole library is read once a day, one request for each 50 titles, and again after a change made in this browser to more than one title. What an assistant or another device changes is found offline only after the next reading, unless a list that was loaded has it.
- A connection lost before the one title is read leaves that title out of a search offline until the next reading of all of them.
- Each other open tab reads the lists and the title again for itself.
- A title that was written to has to be opened again before its page can be read offline.
- Posters are not kept, and no more of a list than was loaded, apart from that daily read.
- A session that ends by itself leaves the kept library on the device, unseen, until someone signs in or clears it.

## Rejected

- **TanStack Query's persister:** it stores the whole cache as one record, keeps whatever is in it, and has no check of whose it is at the time of writing.
- **A library over IndexedDB:** what it would save is small.
- **Encrypting what is kept:** a key on the same device is in reach of whoever can use it, and one from the server would not be there offline.
- **`Clear-Site-Data: "storage"` on signing out:** it also unregisters the service worker and empties its cache, so that the app no longer starts without a connection.
