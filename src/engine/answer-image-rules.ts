/**
 * What images an Answer may hold. The page checks them as they are added and the engine again when it is given them,
 * by the same rules; nothing here may need Node.
 */

export const MAX_IMAGES = 5;
export const MAX_IMAGE_MB = 5;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;

/** The kinds of image, each told by the text its file starts with (one character for each byte). */
const KINDS: { type: string; is(start: string): boolean }[] = [
  { type: "image/png", is: (start) => start.startsWith("\x89PNG\r\n\x1a\n") },
  { type: "image/jpeg", is: (start) => start.startsWith("\xff\xd8\xff") },
  { type: "image/gif", is: (start) => start.startsWith("GIF87a") || start.startsWith("GIF89a") },
  // Its size comes between the two.
  { type: "image/webp", is: (start) => start.startsWith("RIFF") && start.startsWith("WEBP", 8) },
];

/** How much of a file says what kind it is. */
export const SNIFFED_BYTES = 12;

export const IMAGE_TYPES = KINDS.map(({ type }) => type);

/** What kind of image the file with these first bytes is, whatever the file is called. Undefined for any other file. */
export function imageType(start: Uint8Array): string | undefined {
  const text = String.fromCharCode(...start.subarray(0, SNIFFED_BYTES));
  return KINDS.find(({ is }) => is(text))?.type;
}

/** Why a file can't be in an Answer, by its first bytes and its size. Undefined when it can. `name` is what it is called. */
export function imageProblem(name: string, start: Uint8Array, size: number): string | undefined {
  if (!imageType(start)) return `${name} is not a PNG, JPEG, GIF or WebP image.`;
  if (size > MAX_IMAGE_BYTES) return `${name} is larger than ${MAX_IMAGE_MB} MB.`;
  return undefined;
}

export const TOO_MANY_IMAGES = `An answer can hold at most ${MAX_IMAGES} images.`;

/** "1 image", "3 images". */
export const imageCount = (n: number) => `${n} ${n === 1 ? "image" : "images"}`;
