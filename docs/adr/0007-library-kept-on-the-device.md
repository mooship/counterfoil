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
- A write to more than one, or one that does not say which, such as an import or an undo, takes everything, and the whole library is read again when the app is idle. So it is once a day.
- A write is counted on the device, and told to the other open tabs, which do the same. A tab that has not yet heard of it can put nothing back.
- A request that changes something fails in one of three ways, and one place decides for every write (`useWrite`, with `mustBeOnline` for what does not go through it):
  - **Surely not sent**, because the browser has no connection: the app refuses it itself. Nothing has changed, so nothing that is kept is touched and nothing is noted.
  - **Answered**, done or refused: as above.
  - **Unsure**, sent and not answered: for a write, an undo or an import the library is kept and the doubt below stays. For a sign-out or a deletion of everything the device is marked to be cleared at the next start, and the app says so. An attempt takes back only the mark that it set.
- One rule decides about doubt, for every write of the library:
  - **Noted before it is sent.** A note with its own ID goes on the device first, and only then the request. Where it cannot be noted, what is kept is dropped, on the device and of what is not on the screen, and the write goes on.
  - **It goes once the write was answered and its result has been applied** to what is kept, by the same transaction. So a page that is closed in between leaves the next start in doubt.
  - **Otherwise it goes only by a read of the whole library** that began at least 30 seconds after the request was given up, as the server may still be busy with it. A page that was closed cannot say when that was, so its note counts from the longest that a request waits, 120 seconds. The read must have come from the server, and no write may have been counted while it ran. It takes the place of all that was kept, in one go, and the rest is read again. An earlier read may be shown, but the note stays. No note goes because of another write, tab or reason.
- Saving again after an unsure answer uses the same key while the form is open, so it is done once. A form that was closed and opened again may write twice, so the message that it leaves says to look in Activity first.
- Nothing waits to be sent. A read that something awaits is refused without a connection, where it would otherwise pause and let what follows it run by itself later. A write, a sign-out or a read that one may wait for is given up after 20 seconds (120 for a file), and is then unsure.
- The preferences are kept with the library whatever a write takes, as the copy is dated and new viewings are dated by their time zone.
- What was drawn from the device on opening stays put until a scroll, a navigation or a press on "Updated. Show changes", so that what arrives moves nothing under a finger. A write or a deletion lets it go at once.
- A tab that has missed a write, by a gap in the count or a word or a file that does not arrive, drops what it has loaded and reads again once it has a connection, and keeps nothing until then. A refusal that cannot be noted clears what was kept.
- Without a connection, a main list that was never loaded is made from the whole library, in the server's order.
- Without room, what was kept makes way and the write is tried once more. After that the app goes on as if nothing were kept.
- Opening and restoring are part of the first load. Keeping is fetched with the service worker's code, after the library is drawn. What a write takes off the device is fetched when there is a write to see to.
- The kept answers carry the number of their form, `KEPT_FORM`, which is raised when their shape changes. What has another is dropped.

## Consequences

- No new dependency and no migration.
- The library lies unencrypted on the device, which the threat model accepts.
- What a write without an answer deleted stays on the device until the first contact with the server that is late enough to settle it. Emptying the library there and then would empty it on every train, where a browser often says that it is online when it is not.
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
