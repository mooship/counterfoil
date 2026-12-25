# 7. One queue for changes, in IndexedDB

Status: accepted, 25 December 2026

## Context

SPEC.md 10.1 asks that the library appears at once from the device, and that what is done offline arrives once and is never silently lost or written over. Until now a form remembered in memory what it had sent and not heard of, and guessed what to say if it was closed. A second mechanism beside that, for offline alone, would disagree with it sooner or later: a lost answer and a lost connection look the same to the app.

## Decision

Everything the owner does to the library from the app goes through one queue, online too: adding, logging, correcting, deleting, answering a suggestion and undoing. It is in `src/client/offline/`, written by hand on IndexedDB.

- A change is on the device before it is first sent, with the key that each try uses. It leaves the queue in the same step that records the server's answer.
- One tab sends at a time, under a Web Lock. The lock saves work. What makes a change happen once is its key.
- The ID of a change stands for what it makes until the server says what that is. So a viewing can be logged of a title that is still to be added, and corrected before it is sent.
- Changes to one title are sent in order. What was refused holds up only what relies on it, and waits for the owner on a page of its own.
- A later change expects the version that an earlier one of this device made only if the version rose by exactly one. Otherwise somebody else wrote too, and the server refuses it as a conflict.
- The server forgets a key after 30 days. A change that was tried 29 days ago or longer is not sent again unasked. One that was never tried has no such limit.
- The kept library carries the number of its form, and is dropped when that differs. The queue is never dropped: a change of a form that a build does not know is kept, shown and not sent.
- Both belong to the library of the passkey that was signed in. If another library is signed in to at the same address, the kept one is dropped and the changes can only be removed.

## Consequences

- No new dependency, and nothing of the sender in the first load.
- A form that hears nothing for eight seconds closes and says that the change is waiting.
- Where the browser keeps nothing, the same queue is held by the page, which says so and asks before it is closed.
- Only what was loaded is there offline: the pages of the list that were scrolled to, and the titles that were opened. Posters are not.
- The server's answers are kept as they came. Changing their shape means raising `KEPT_FORM`. A test fails until it is.
- A session that ends by itself leaves the kept library and the queue on the device, unseen, until someone signs in or clears it.

## Rejected

- **TanStack Query's persister and paused mutations:** they store the whole cache as one record, resume without an order between dependent changes, and have no place for a refusal that needs the owner.
- **A library over IndexedDB:** it would save about sixty lines.
- **Background Sync:** iOS lacks it, so the app would need this in any case.
