/** Whether what is dragged is files from outside the page, and not a skill or a Step of its own. */
export const hasFiles = (dragged: DataTransfer | null) => !!dragged && [...dragged.types].includes("Files");

/**
 * Stops a file dropped where nothing takes it from replacing Telemachus with that file, which is what a browser does,
 * losing unsaved edits. Whatever does take files has already called `preventDefault`.
 */
export function keepDroppedFilesOut(page: Pick<Window, "addEventListener">) {
  page.addEventListener("dragover", (e) => {
    if (e.defaultPrevented || !hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "none";
  });
  page.addEventListener("drop", (e) => hasFiles(e.dataTransfer) && e.preventDefault());
}
