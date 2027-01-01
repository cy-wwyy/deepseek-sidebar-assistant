function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(
  filename: string,
  text: string,
  mimeType: string
): void {
  triggerDownload(filename, new Blob([text], { type: mimeType }));
}

export function downloadBytes(
  filename: string,
  bytes: Uint8Array,
  mimeType: string
): void {
  triggerDownload(
    filename,
    new Blob([new Uint8Array(bytes)], { type: mimeType })
  );
}
