import { useRef, useState } from "react";
import { imageProblem, imageType, MAX_IMAGES, SNIFFED_BYTES, TOO_MANY_IMAGES } from "../engine/answer-image-rules.js";

/** An image waiting to be sent. */
export interface Attachment {
  id: number;
  /** Its file's name. */
  name: string;
  /** All of it, as a data URL. */
  url: string;
}

export interface Attachments {
  images: Attachment[];
  /** Why the files last added, or the last ones sent, were refused. */
  refused: string | null;
  /** Why none can be added at all, in words that follow "Images can't be attached: ". */
  closed?: string;
  add(files: File[]): void;
  remove(id: number): void;
}

const dataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The images of an Answer being written. They are checked as the engine will check them, and held by the page alone. */
export function useAttachments(closed?: string) {
  const [images, setImages] = useState<Attachment[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  /** The images as they are now: files are read one after another, between which nothing is rendered. */
  const latest = useRef<Attachment[]>([]);
  const reading = useRef(Promise.resolve());
  const nextId = useRef(0);
  const set = (next: Attachment[]) => {
    latest.current = next;
    setImages(next);
  };

  async function read(files: File[]) {
    const problems: string[] = [];
    for (const file of files) {
      const name = file.name || "The image";
      try {
        const start = new Uint8Array(await file.slice(0, SNIFFED_BYTES).arrayBuffer());
        const problem = imageProblem(name, start, file.size);
        if (problem) problems.push(problem);
        else if (latest.current.length >= MAX_IMAGES) {
          problems.push(TOO_MANY_IMAGES);
          break;
        } else {
          // Typed by what it is, not by what its name says.
          const url = await dataUrl(new Blob([file], { type: imageType(start) }));
          set([...latest.current, { id: nextId.current++, name, url }]);
        }
      } catch {
        // A folder, or a file that has gone since.
        problems.push(`${name} can't be read.`);
      }
    }
    setRefused(problems.length > 0 ? problems.join(" ") : null);
  }

  const attachments: Attachments = {
    images,
    refused,
    ...(closed !== undefined ? { closed } : {}),
    add(files) {
      if (closed === undefined && files.length > 0) reading.current = reading.current.then(() => read(files));
    },
    remove(id) {
      set(latest.current.filter((image) => image.id !== id));
      setRefused(null);
    },
  };
  return {
    attachments,
    /** Every image added so far as base64, once those still being read are. */
    async toSend() {
      await reading.current;
      return latest.current.map(({ url }) => url.slice(url.indexOf(",") + 1));
    },
    refuse: setRefused,
  };
}
