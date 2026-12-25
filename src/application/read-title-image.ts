import type { Image, Images } from './ports/images.ts';
import type { Library } from './ports/library.ts';

type TitleImageResult =
  | { ok: true; image: Image }
  | { ok: false; code: 'title_not_found' | 'not_found' | 'image_failed' };

/**
 * The image of a title, asked for by the title's ID. The address comes from the library
 * and never from whoever asks, so that nobody can make the server fetch what they choose.
 */
export async function readTitleImage(
  { library, images }: { library: Pick<Library, 'findEntries'>; images: Images },
  titleId: string,
  signal: AbortSignal,
): Promise<TitleImageResult> {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return { ok: false, code: 'title_not_found' };
  const { imageRef } = entry.title;
  if (!imageRef) return { ok: false, code: 'not_found' };

  const result = await images.read(imageRef, signal);
  if (result.ok) return result;
  // An address that is not allowed is as good as none: asking again will not change it.
  return { ok: false, code: result.reason === 'refused_address' ? 'not_found' : 'image_failed' };
}
