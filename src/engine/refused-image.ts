/** What a Provider's error says, as far as its client or runtime passes it on. */
export interface ProviderError {
  message?: string;
  /** The HTTP status. */
  status?: number;
  /** The Provider's own code for the error. */
  code?: string;
  /** The part of the request the Provider names as the cause. */
  param?: string;
}

/** Statuses that are about the login, the plan, the load or the time taken, whatever their text mentions. */
const NOT_THE_REQUEST = new Set([401, 402, 403, 407, 408, 409, 425, 429]);

/** What Providers say of an image they can't take, or of a model that can't see. */
const MESSAGES = [
  /could not process (the |this |input )?image/i,
  /(unable|failed) to (process|decode|load|read|resize|compress) (the |this |input )?images?\b/i,
  /\bimages? (dimensions )?exceeds?\b/i,
  /\bimage does not match the provided media type/i,
  /\bimage (file is|cannot be) empty/i,
  /\b(unsupported|invalid|corrupt(ed)?) image( (data|file|format|type|url)\b|[.,:"']|$)/i,
  /\bdoes not represent a valid image/i,
  /\btoo many images\b/i,
  /\b(not|n't) support (image|images|vision)( (input|inputs|content|data)\b|[.,:"']|$)/i,
  /\b(image inputs?|images|vision) (is|are) not supported\b/i,
  /\bimage_url is only supported by\b/i,
  /\bno endpoints found that support image input/i,
  /\bmissing data required for image input/i,
  // Where Anthropic says the fault is: `messages.2.content.0.image.source.base64: ...`.
  /\bmessages\.\d+\.content\.\d+\.([a-z_]+\.(content\.\d+\.)?)?image\b/i,
];

/**
 * Whether a Provider refused a request because of an image in it. It errs on the side of no: a Provider that says so in
 * words not known here fails the Run with its own error, which is better than calling it twice for something else.
 * A request that is too large counts, because the images are what can be left out of it; the engine asks only when there
 * are some.
 */
export function refusesImage({ message = "", status, code = "", param = "" }: ProviderError): boolean {
  if (status !== undefined && (NOT_THE_REQUEST.has(status) || status > 500)) return false;
  if (status === 413) return true;
  return (
    /^(invalid|unsupported)_image(_|$)|^image_/i.test(code) ||
    /^messages\b.*\bimage(_url)?\b/i.test(param) ||
    MESSAGES.some((said) => said.test(message))
  );
}
