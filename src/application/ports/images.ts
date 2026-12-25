/** Only pictures made of pixels. SVG can carry script, so it is never one of them. */
export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** An image whose type has been checked against what the bytes are. */
export type Image = { type: ImageType; bytes: Uint8Array<ArrayBuffer> };

export type ImageFailureReason =
  'refused_address' | 'unavailable' | 'timed_out' | 'bad_type' | 'too_large';

export type ImageResult = { ok: true; image: Image } | { ok: false; reason: ImageFailureReason };

export type Images = {
  /**
   * Reads the image at an address that a catalogue gave. Only the catalogues' own image
   * hosts are asked. Throws the signal's reason if it aborts.
   */
  read(address: string, signal: AbortSignal): Promise<ImageResult>;
};
