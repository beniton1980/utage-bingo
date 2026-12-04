// While the page is in full screen, iPad keeps the clock row and the Home indicator area
// empty and shows the page background there. viewport-fit=cover lets the screen itself
// reach those edges. It is set only while in full screen so normal Safari tabs and the
// Home Screen app keep their layout.
const COVER = "viewport-fit=cover";

/** Returns the viewport meta content with viewport-fit=cover added or removed. */
export function viewportContent(content: string, cover: boolean): string {
  const parts = content.split(",").map(part => part.trim()).filter(part => part && !/^viewport-fit\s*=/i.test(part));
  if (cover) parts.push(COVER);
  return parts.join(", ");
}

type ViewportDocument = Pick<Document, "querySelector" | "fullscreenElement">;

/** Matches the viewport meta to the current full screen state. */
export function syncViewportFit(doc: ViewportDocument = document): void {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const next = viewportContent(meta.content, Boolean(doc.fullscreenElement));
  if (meta.content !== next) meta.content = next;
}

let installed = false;
/** Keeps the viewport in sync for the life of the page, including exits by the iPad close button. */
export function installFullscreenViewport(doc: Document = document): void {
  if (installed) return;
  installed = true;
  doc.addEventListener("fullscreenchange", () => syncViewportFit(doc));
  syncViewportFit(doc);
}
