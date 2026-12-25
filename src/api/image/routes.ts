import { Hono } from 'hono';
import type { Images } from '#application/ports/images.ts';
import type { Library } from '#application/ports/library.ts';
import { readTitleImage } from '#application/read-title-image.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { answerNoTitle } from '../library/answer.ts';
import { noQuery } from '../library/input.ts';

/*
 * Private, unlike every other answer: the browser may keep an image for a day, so that a
 * page does not fetch it at each visit, and nothing between it and the server may.
 */
const headersFor = (type: string) => ({
  'Content-Type': type,
  'Cache-Control': 'private, max-age=86400',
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
