/** Real, tiny images, each with bytes after its header that nothing else would contain. */
const bytes = (header: number[], mark: string) => Buffer.concat([Buffer.from(header), Buffer.from(mark)]);

export const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "secret-pixels-of-the-png");
export const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], "secret-pixels-of-the-jpeg");
export const GIF = Buffer.from("GIF89a-secret-pixels-of-the-gif");
export const WEBP = Buffer.from("RIFF\x10\x00\x00\x00WEBPVP8 secret-pixels-of-the-webp", "latin1");
