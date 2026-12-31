import type { Status } from '#domain/status.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import type { useWrite } from '../../server/write.ts';

type Write = ReturnType<typeof useWrite>;

/** What a saved log left, and how to say it. */
export type Saving = {
  /** Null for every season, whose viewings are not corrected from the form. */
  viewingId: string | null;
  /** Undefined if the write did not change the stub. */
  stub: { id: string; version: number; status: Status; rating: number | null } | undefined;
  writeId: string | null;
  message: (name: string) => string;
};

export type Outcome = { ok: true; saved: Saving } | { ok: false; error: unknown };

export type Viewings = Parameters<typeof api.viewings.$post>[0]['json'];

export async function sendViewing(write: Write, json: Viewings): Promise<Outcome> {
  const [first, ...others] = json.viewings;
  const of = others.length === 0 ? first?.titleId : undefined;
  const answer = await write(json, (header) => api.viewings.$post({ json, header }), of);
  if (!answer.ok) return { ok: false, error: answer.error };
  const [item] = answer.value.items;
  if (!item) throw new Error('A viewing has one reply');
  const viewing = item.records.find((each) => each.entity === 'viewing')?.record;
  const stub = item.records.find((each) => each.entity === 'stub')?.record;
  const message =
    item.outcome !== 'already_logged'
      ? m.said_logged
      : item.notSaved.length > 0
        ? m.said_logged_partly
        : m.said_logged_before;
  return {
    ok: true,
    saved: {
      viewingId: viewing?.id ?? null,
      stub,
      writeId: item.writeId,
      message: (name) => message({ name }),
    },
  };
}

export type EverySeason = Parameters<(typeof api.viewings)['every-season']['$post']>[0]['json'];

export async function sendEverySeason(write: Write, json: EverySeason): Promise<Outcome> {
  const answer = await write(
    json,
    (header) => api.viewings['every-season'].$post({ json, header }),
    json.titleId,
  );
  if (!answer.ok) return { ok: false, error: answer.error };
  const { records, writeId, outcome } = answer.value;
  const stub = records.find((each) => each.entity === 'stub')?.record;
  const message = outcome === 'unchanged' ? m.said_logged_every_before : m.said_logged_every;
  return {
    ok: true,
    saved: { viewingId: null, stub, writeId, message: (name) => message({ name }) },
  };
}
