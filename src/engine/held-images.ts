import { randomUUID } from "node:crypto";
import { imageCount, imageProblem, imageType, MAX_IMAGES, TOO_MANY_IMAGES } from "./answer-image-rules.js";
import type { HostImage, ImageRef, PriorMessage, TranscriptMessage } from "./host.js";

/** The images an Operator gave, checked, or why one of them can't be in an Answer. Each is given as base64. */
export function readImages(given: readonly string[]): { images: HostImage[] } | { problem: string } {
  if (given.length > MAX_IMAGES) return { problem: TOO_MANY_IMAGES };
  const images: HostImage[] = [];
  for (const [i, text] of given.entries()) {
    const bytes = Buffer.from(text, "base64");
    const problem = imageProblem(`Image ${i + 1}`, bytes, bytes.length);
    if (problem) return { problem };
    images.push({ id: randomUUID(), type: imageType(bytes)!, size: bytes.length, data: bytes.toString("base64") });
  }
  return { images };
}

/**
 * The images of one Run's Answers. They live here, in memory, until the Run finishes, and nowhere else: whatever is
 * written down (events, checkpoints, transcripts) holds only their `ImageRef`s, which are looked up here when a Step
 * is to be given them. After a restart the lookup finds nothing.
 */
export class HeldImages {
  private readonly held = new Map<string, HostImage>();

  add(images: readonly HostImage[]): void {
    for (const image of images) this.held.set(image.id, image);
  }

  get(id: string): HostImage | undefined {
    return this.held.get(id);
  }

  /** The text with the images it names that are still held, saying how many are not. */
  give(text: string, refs: readonly ImageRef[] = []): { text: string; images: HostImage[] } {
    const images = refs.flatMap(({ id }) => this.held.get(id) ?? []);
    const gone = refs.length - images.length;
    return { text: gone > 0 ? `${text}\n[${imageCount(gone)}, no longer available]` : text, images };
  }

  /** A transcript as a session is to start from it: with its images, where it names some. */
  restore(messages: readonly TranscriptMessage[]): PriorMessage[] {
    return messages.map(({ images: refs, ...message }) => {
      if (!refs) return message;
      const { text, images } = this.give(message.text, refs);
      return { ...message, text, ...(images.length > 0 ? { images } : {}) };
    });
  }
}
