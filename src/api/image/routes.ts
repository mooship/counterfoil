import { Hono } from 'hono';
import type { Images } from '#application/ports/images.ts';
import type { Library } from '#application/ports/library.ts';
import { readTitleImage } from '#application/read-title-image.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { answerNoTitle } from '../library/answer.ts';
import { noQuery } from '../library/input.ts';

/*
 * The browser may not keep an image, as it may keep nothing else of `/api`, so that signing
 * out or ending a session leaves no poster on the device. Cloudflare's cache of the
 * provider's image keeps this quick.
 */
const headersFor = (type: string) => ({
  'Content-Type': type,
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

/** The image of a title, for the owner's own app. `createApi` guards it with the session. */
export function imageRoutes(ports: { library: Pick<Library, 'findEntries'>; images: Images }) {
  return new Hono<ApiEnvironment>().get('/:id', noQuery, async (context) => {
    const { signal } = context.req.raw;
    const result = await readTitleImage(ports, context.req.param('id'), signal);
    if (result.ok) {
      const { bytes, type } = result.image;
      return context.body(bytes, 200, headersFor(type));
    }
    if (result.code === 'title_not_found') return answerNoTitle(context);
    return failure(context, result.code);
  });
}
