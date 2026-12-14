/**
 * Saving bytes as a file in a browser window: one helper for every Save (review fix: there were
 * three copies). The link goes into the page for its click (Firefox and WebKit ignore a detached
 * one) and is let go a while after, so the download isn't cancelled. A07 adds the native save
 * dialog for the Tauri and Android shells, which ignore `download` on a blob link.
 */

/** How long a saved file's blob link stays alive after its click. */
const LET_GO_MS = 60_000;

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); }, LET_GO_MS);
}
