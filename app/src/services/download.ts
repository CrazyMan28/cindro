/**
 * Saving bytes as a file in a browser window: one helper for every Save (review fix: there were
 * three copies; P05's `saveBytes` comes here too). The link goes into the page for its click
 * (Firefox and WebKit ignore a detached one) and is let go a while after (`downloadRevoke`), so
 * the download isn't cancelled. A07 adds the native save dialog for the Tauri and Android shells,
 * which ignore `download` on a blob link.
 */
import { wait } from "../design/motion";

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
  setTimeout(() => { URL.revokeObjectURL(url); }, wait("downloadRevoke"));
}
