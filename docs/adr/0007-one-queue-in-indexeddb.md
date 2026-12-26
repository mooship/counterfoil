# 7. One queue for changes, in IndexedDB

Status: accepted, 25 December 2026

## Context

SPEC.md 10.1 asks that the library appears at once from the device, and that what is done offline arrives once and is never silently lost or written over. Until now a form remembered in memory what it had sent and not heard of, and guessed what to say if it was closed. A second mechanism beside that, for offline alone, would disagree with it sooner or later: a lost answer and a lost connection look the same to the app.

## Decision

Everything the owner does to the library from the app goes through one queue, online too: adding, logging, correcting, deleting, answering a suggestion and undoing. It is in `src/client/offline/`, written by hand on IndexedDB.

- Whose library it is, the queue and what became of the last hundred changes are one record. Whatever is done to it is decided inside one transaction, by what is there at that moment and never by a copy read before. What is sent is what the step that marked it as tried gave back, so a change that was undone or put right in between, here or in another tab, is not sent as it was.
- A change is on the device before it is first sent, with the key that each try uses. It leaves the queue in the same step that notes what the server made of it, and that names this in the changes which rely on it.
- One tab sends at a time, under a Web Lock, which is not waited for longer than 35 seconds. The lock saves work. What makes a change happen once is its key.
- The ID of a change stands for what it makes until the server says what that is. So a viewing can be logged of a title that is still to be added, and corrected before it is sent.
- Changes to one title are sent in order. What was refused holds up only what relies on it, and waits for the owner on a page of its own.
- A later change expects the version that an earlier one of this device made only if the version rose by exactly one. Otherwise somebody else wrote too, and the server refuses it as a conflict.
- The server forgets a key after 30 days. A change that was tried 29 days ago or longer is not sent again unasked. One that was never tried has no such limit.
- The kept library carries the number of its form, and is dropped when that differs. The queue is never dropped: a change of a form that a build does not know is kept, shown and not sent.
- Every change, and everything in the kept library, carries whose it is, and nothing is queued unless someone is signed in. If another library is signed in to at the same address, the kept one is dropped and never shown, and the changes can only be removed. The server is asked who is signed in at each start and each return to the app, and before the screens are shown after signing in.
- Only an answer of the known shape from this server decides a change. Anything else, from a proxy or cut short, leaves it waiting.
- Not being able to read the device is not the same as finding nothing there. What is done meanwhile is held by the page and done to the device at the next return, one change at a time by its ID. What was decided by then stands: only what was sent is marked as tried, that mark is taken back only by the page that made it, and what another tab has sent by then keeps its key. Signing out warns if the device could not say what waits.
- A kept library is shown without the server only until the sign-in must have run out, by the time that the server last gave for it: 30 days without use, and 90 at most. That it has run out is noted, so putting the clock back does not show it again. An app that stays open looks at this every minute.

## Consequences

- No new dependency, and nothing of the sender in the first load.
- A form that hears nothing for eight seconds closes and says that the change is waiting.
- An owner who removes the passkey that this device last signed in with, and then signs in with another, is taken for somebody else: the changes that still waited can only be removed, and the app says why.
- Where the browser keeps nothing, the same queue is held by the page, which says so and asks before it is closed.
- Only what was loaded is there offline: the pages of the list that were scrolled to, and the titles that were opened. Posters are not.
- The server's answers are kept as they came. Changing their shape means raising `KEPT_FORM`. A test fails until it is.
- A session that ends by itself leaves the kept library and the queue on the device, unseen, until someone signs in or clears it.

## Rejected

- **`Clear-Site-Data: "storage"` on the answer to signing out:** tried in Chromium, it clears the storage but also unregisters the service worker and empties its cache, so that the app no longer starts without a connection. The next start finishes a sign-out that was cut off instead.
- **TanStack Query's persister and paused mutations:** they store the whole cache as one record, resume without an order between dependent changes, and have no place for a refusal that needs the owner.
- **A library over IndexedDB:** it would save about sixty lines.
- **Background Sync:** iOS lacks it, so the app would need this in any case.
