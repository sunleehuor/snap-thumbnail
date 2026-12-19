import ThumbnailWorker from './thumbnail.worker.ts?worker&inline';
import type {
  CancelablePromise,
  CaptureVideoThumbnailsOptions,
  ThumbnailItem,
  ThumbnailMimeType,
  TransferableFrame,
  WorkerJobPayload,
  WorkerResult,
} from './types';

const DEFAULT_TIMESTAMP = 0.1;
const DEFAULT_TARGET_WIDTH = 320;
const DEFAULT_QUALITY = 0.85;
const DEFAULT_MIME_TYPE: ThumbnailMimeType = 'image/jpeg';

export class ThumbnailCaptureError extends Error {
  readonly code: 'ABORTED' | 'CORS' | 'INVALID_VIDEO' | 'WORKER_ERROR' | 'UNSUPPORTED';

  constructor(
    message: string,
    code: 'ABORTED' | 'CORS' | 'INVALID_VIDEO' | 'WORKER_ERROR' | 'UNSUPPORTED',
  ) {
    super(message);
    this.name = 'ThumbnailCaptureError';
    this.code = code;
  }
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof ThumbnailCaptureError && err.code === 'ABORTED') {
    return true;
  }
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * Revokes all object URLs in the provided thumbnail items.
 */
export function cleanupUrls(items: ReadonlyArray<{ url: string }>): void {
  for (const item of items) {
    if (item.url) {
      try {
        URL.revokeObjectURL(item.url);
      } catch {
        // Ignore invalid or already revoked URLs.
      }
    }
  }
}

function isCorsRelatedError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'SecurityError') {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return /tainted|cross-origin|securityerror|cors/i.test(message);
}

function createAbortError(): ThumbnailCaptureError {
  return new ThumbnailCaptureError('Thumbnail capture was cancelled.', 'ABORTED');
}

function waitForEvent(
  target: EventTarget,
  successEvent: string,
  errorEvent: string,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    const onSuccess = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error(`Media element emitted "${errorEvent}" event.`));
    };

    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };

    const cleanup = () => {
      target.removeEventListener(successEvent, onSuccess);
      target.removeEventListener(errorEvent, onError);
      signal.removeEventListener('abort', onAbort);
    };

    target.addEventListener(successEvent, onSuccess, { once: true });
    target.addEventListener(errorEvent, onError, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function seekVideo(
  video: HTMLVideoElement,
  time: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    throw createAbortError();
  }

  const needsSeek = Math.abs(video.currentTime - time) > 0.001;
  if (needsSeek) {
    const seekPromise = waitForEvent(video, 'seeked', 'error', signal);
    video.currentTime = time;
    await seekPromise;
  }

  // Ensure at least the current frame is decoded before grabbing VideoFrame / ImageBitmap.
  if (video.readyState < 2) {
    await waitForEvent(video, 'loadeddata', 'error', signal);
  }
}

async function extractFrame(video: HTMLVideoElement): Promise<TransferableFrame> {
  if (typeof VideoFrame !== 'undefined') {
    try {
      return new VideoFrame(video);
    } catch (err) {
      if (isCorsRelatedError(err)) {
        throw new ThumbnailCaptureError(
          'CORS error: Unable to capture frame from cross-origin video. Ensure the server sends Access-Control-Allow-Origin headers.',
          'CORS',
        );
      }
      // Fall through to createImageBitmap if VideoFrame construction fails for non-CORS reasons.
      if (typeof createImageBitmap === 'undefined') {
        throw err;
      }
    }
  }

  if (typeof createImageBitmap !== 'undefined') {
    try {
      return await createImageBitmap(video);
    } catch (err) {
      if (isCorsRelatedError(err)) {
        throw new ThumbnailCaptureError(
          'CORS error: Unable to capture frame from cross-origin video. Ensure the server sends Access-Control-Allow-Origin headers.',
          'CORS',
        );
      }
      throw err;
    }
  }

  throw new ThumbnailCaptureError(
    'Neither VideoFrame nor createImageBitmap is available in this environment.',
    'UNSUPPORTED',
  );
}

function postFrameToWorker(
  worker: Worker,
  payload: WorkerJobPayload,
  signal: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      try {
        payload.frame.close();
      } catch {
        // Ignore close errors.
      }
      reject(createAbortError());
      return;
    }

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onWorkerError);
      signal.removeEventListener('abort', onAbort);
    };

    const onMessage = (event: MessageEvent<WorkerResult>) => {
      const result = event.data;
      if (!result || result.id !== payload.id) {
        return;
      }
      cleanup();
      if (result.ok) {
        resolve(result.blob);
      } else {
        const code = isCorsRelatedError(result.error) ? 'CORS' : 'WORKER_ERROR';
        reject(new ThumbnailCaptureError(result.error, code));
      }
    };

    const onWorkerError = (event: ErrorEvent) => {
      cleanup();
      reject(
        new ThumbnailCaptureError(
          event.message || 'Thumbnail worker encountered an unexpected error.',
          'WORKER_ERROR',
        ),
      );
    };

    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onWorkerError);
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      worker.postMessage(payload, [payload.frame]);
    } catch (err) {
      cleanup();
      try {
        payload.frame.close();
      } catch {
        // Ignore close errors.
      }
      reject(err);
    }
  });
}

/**
 * Captures video thumbnails off the main thread using a Web Worker + OffscreenCanvas.
 * Defaults to capturing at 0.1s if no timestamps are provided to avoid black opening frames.
 */
export function captureVideoThumbnails(
  source: File | Blob | string,
  timestamps?: ReadonlyArray<number>,
  options: CaptureVideoThumbnailsOptions = {},
): CancelablePromise<ThumbnailItem[]> {
  const internalController = new AbortController();

  const onExternalAbort = () => {
    internalController.abort();
  };

  if (options.signal) {
    if (options.signal.aborted) {
      internalController.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const signal = internalController.signal;

  const run = async (): Promise<ThumbnailItem[]> => {
    if (signal.aborted) {
      throw createAbortError();
    }

    if (typeof source === 'string') {
      if (source.trim().length === 0) {
        throw new ThumbnailCaptureError('Video URL must not be empty.', 'INVALID_VIDEO');
      }
    } else if (source.size === 0) {
      throw new ThumbnailCaptureError('Video file is empty (0 bytes).', 'INVALID_VIDEO');
    }

    const targetWidth = options.targetWidth ?? DEFAULT_TARGET_WIDTH;
    const quality = options.quality ?? DEFAULT_QUALITY;
    const mimeType = options.mimeType ?? DEFAULT_MIME_TYPE;
    const requestedTimestamps =
      timestamps && timestamps.length > 0 ? timestamps : [DEFAULT_TIMESTAMP];

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';

    let sourceObjectUrl: string | null = null;
    let worker: Worker | null = null;
    const capturedItems: ThumbnailItem[] = [];

    try {
      if (typeof source === 'string') {
        video.src = source;
      } else {
        sourceObjectUrl = URL.createObjectURL(source);
        video.src = sourceObjectUrl;
      }

      try {
        await waitForEvent(video, 'loadedmetadata', 'error', signal);
      } catch (err) {
        if (isAbortError(err)) throw err;
        const mediaError = video.error;
        const detail = mediaError?.message || (err instanceof Error ? err.message : String(err));
        throw new ThumbnailCaptureError(
          `Failed to load video metadata (${detail}). Verify the file format or CORS headers.`,
          typeof source === 'string' && /cors|network/i.test(detail) ? 'CORS' : 'INVALID_VIDEO',
        );
      }

      if (!Number.isFinite(video.duration) || video.duration <= 0 || video.videoWidth <= 0) {
        throw new ThumbnailCaptureError(
          'Invalid or empty video: missing duration or video track.',
          'INVALID_VIDEO',
        );
      }

      worker = new ThumbnailWorker();

      const clampedTimestamps = requestedTimestamps.map((rawTime) => {
        const numeric = Number.isFinite(rawTime) ? rawTime : DEFAULT_TIMESTAMP;
        return Math.min(Math.max(0, numeric), video.duration);
      });

      const total = clampedTimestamps.length;

      for (let i = 0; i < total; i++) {
        if (signal.aborted) {
          throw createAbortError();
        }

        const time = clampedTimestamps[i]!;
        await seekVideo(video, time, signal);

        const frame = await extractFrame(video);
        const jobId = `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;

        const blob = await postFrameToWorker(
          worker,
          {
            id: jobId,
            frame,
            targetWidth,
            quality,
            mimeType,
          },
          signal,
        );

        if (signal.aborted) {
          throw createAbortError();
        }

        const url = URL.createObjectURL(blob);
        const item: ThumbnailItem = { time, blob, url };
        capturedItems.push(item);

        options.onThumbnail?.(item, i);
        options.onProgress?.({
          completed: i + 1,
          total,
          currentTime: time,
        });
      }

      return capturedItems;
    } catch (err) {
      // Revoke any partial thumbnail URLs if the batch failed or was cancelled.
      cleanupUrls(capturedItems);
      throw err;
    } finally {
      if (options.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }

      if (worker) {
        worker.terminate();
      }

      video.pause();
      video.removeAttribute('src');
      video.load();

      if (sourceObjectUrl) {
        URL.revokeObjectURL(sourceObjectUrl);
      }
    }
  };

  const promise = run() as CancelablePromise<ThumbnailItem[]>;
  promise.cancel = () => {
    internalController.abort();
  };

  return promise;
}
