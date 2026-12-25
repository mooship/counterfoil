import { expect, test } from 'vitest';
import { createInMemoryImages } from './in-memory/images.ts';
import { createTestLibrary } from './in-memory/use-cases.ts';
import type { ImageFailureReason } from './ports/images.ts';
import { readTitleImage } from './read-title-image.ts';

const address = 'https://images.example/lantern.jpg';
const image = { type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) } as const;
const signal = new AbortController().signal;

async function setUp(imageRef: string | null) {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle();
  const library = {
    findEntries: async (ids: readonly string[]) =>
      (await owned.ports.library.findEntries(ids)).map(
        (entry) => entry && { ...entry, title: { ...entry.title, imageRef } },
      ),
  };
  return { id, library };
}

test('reads the image at the address that is stored for the title', async () => {
  const { id, library } = await setUp(address);
  const images = createInMemoryImages({ [address]: image });

  expect(await readTitleImage({ library, images }, id, signal)).toEqual({ ok: true, image });
});

test('says that there is no such title', async () => {
  const { library } = await setUp(address);
  const images = createInMemoryImages({ [address]: image });
  const nobody = '01a2a558-f400-7001-8000-ffffffffffff';

  expect(await readTitleImage({ library, images }, nobody, signal)).toEqual({
    ok: false,
    code: 'title_not_found',
  });
});

test('says that a title without an image has none', async () => {
  const { id, library } = await setUp(null);

  expect(await readTitleImage({ library, images: createInMemoryImages() }, id, signal)).toEqual({
    ok: false,
    code: 'not_found',
  });
});

test.for<[ImageFailureReason, string]>([
  ['refused_address', 'not_found'],
  ['unavailable', 'image_failed'],
  ['timed_out', 'image_failed'],
  ['bad_type', 'image_failed'],
  ['too_large', 'image_failed'],
])('answers %s with %s', async ([reason, code]) => {
  const { id, library } = await setUp(address);
  const images = createInMemoryImages({ [address]: reason });

  expect(await readTitleImage({ library, images }, id, signal)).toEqual({ ok: false, code });
});
