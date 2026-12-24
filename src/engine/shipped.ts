import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

/**
 * A text shipped with Telemachus, which is not a Resource of the Workspace. The build copies `shipped/` to the top of
 * `dist`, and this code may end up there or one folder below.
 */
export function readShipped(name: string): Promise<string> {
  const places = ["./shipped/", "./", "../"].map((dir) => new URL(`${dir}${name}`, import.meta.url));
  const file = places.find((place) => existsSync(place)) ?? places[0]!;
  return readFile(file, "utf8");
}
