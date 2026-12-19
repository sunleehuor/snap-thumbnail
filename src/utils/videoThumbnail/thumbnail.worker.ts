/// <reference lib="webworker" />

import type { TransferableFrame, WorkerJobPayload, WorkerResult } from './types';

function getFrameDimensions(frame: TransferableFrame): { width: number; height: number } {
  if ('displayWidth' in frame) {
    const width = frame.displayWidth || frame.codedWidth;
    const height = frame.displayHeight || frame.codedHeight;
    return { width, height };
  }
  return { width: frame.width, height: frame.height };
}

function closeFrameSafely(frame: TransferableFrame | null | undefined): void {
  if (!frame) return;
  try {
    frame.close();
  } catch {
    // Ignore errors if the frame was already closed.
  }
}

function isSecurityError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'SecurityError') {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return /tainted|cross-origin|securityerror|cors/i.test(message);
}

self.onmessage = async (event: MessageEvent<WorkerJobPayload>) => {
  const { id, frame, targetWidth, quality, mimeType } = event.data;
  let frameClosed = false;
  const closeFrameOnce = () => {
    if (frameClosed) return;
    frameClosed = true;
    closeFrameSafely(frame);
  };

  try {
    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error('OffscreenCanvas is not supported in this browser.');
    }

    const { width: srcWidth, height: srcHeight } = getFrameDimensions(frame);
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('Invalid frame dimensions.');
    }

    const width = Math.max(1, Math.round(targetWidth > 0 ? targetWidth : srcWidth));
    const height = Math.max(1, Math.round((srcHeight / srcWidth) * width));

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D rendering context from OffscreenCanvas.');
    }

    try {
      ctx.drawImage(frame as CanvasImageSource, 0, 0, width, height);
    } finally {
      closeFrameOnce();
    }

    const blob = await canvas.convertToBlob({
      type: mimeType,
      quality,
    });

    const response: WorkerResult = { id, ok: true, blob };
    self.postMessage(response);
  } catch (err) {
    closeFrameOnce();

    const message = isSecurityError(err)
      ? 'CORS error: Canvas is tainted by cross-origin video data. Ensure Access-Control-Allow-Origin is enabled.'
      : err instanceof Error
        ? err.message
        : 'Unknown worker error while encoding thumbnail.';

    const response: WorkerResult = { id, ok: false, error: message };
    self.postMessage(response);
  }
};
