export type SavedFile = "shared" | "downloaded" | "cancelled";

/**
 * Hands a file to the driver. Phones get the share sheet (Fichiers, Drive, Mail…), where a download is
 * hard to find again; a computer gets a plain download. Call it straight from a tap.
 */
export async function saveFile(file: File, title: string): Promise<SavedFile> {
  const phone = window.matchMedia("(pointer: coarse)").matches;
  if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  // Safari (iOS) starts the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "downloaded";
}
