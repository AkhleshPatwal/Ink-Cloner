export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1024,
  quality = 0.84
): Promise<{ dataUrl: string; mimeType: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  // Skip re-encoding tiny files (< 180 KB) that are already compact
  if (file.size < 180 * 1024 && (file.type === "image/jpeg" || file.type === "image/png")) {
    return { dataUrl: rawDataUrl, mimeType: file.type };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h) {
        resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
        return;
      }

      const scale = Math.min(1, maxDimension / Math.max(w, h));
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
        return;
      }

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const compressed = canvas.toDataURL("image/jpeg", quality);
      resolve({ dataUrl: compressed, mimeType: "image/jpeg" });
    };
    img.onerror = () => {
      resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
    };
    img.src = rawDataUrl;
  });
}

export async function postJson<TResponse>(
  url: string,
  body: unknown,
  timeoutMs = 28000
): Promise<TResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!parsed) {
      if (rawText.trim().startsWith("<")) {
        throw new Error(
          `Request could not be completed (HTTP ${response.status}). The server or network timed out—please try again.`
        );
      }
      throw new Error(
        `Unexpected non-JSON response from server (HTTP ${response.status}).`
      );
    }

    if (!response.ok) {
      const errMsg =
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : `Request failed with status ${response.status}.`;
      throw new Error(errMsg);
    }

    return parsed as TResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "Analysis took too long and timed out. Please try a clearer or smaller crop of your handwriting."
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}
