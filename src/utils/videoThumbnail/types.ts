export type ThumbnailMimeType = 'image/jpeg' | 'image/webp' | 'image/png';

export type TransferableFrame = VideoFrame | ImageBitmap;

export interface ThumbnailOptions {
  /** Target width in pixels; height is scaled proportionally. Defaults to 320. */
  targetWidth?: number;
  /** Encoding quality between 0 and 1 for lossy formats (JPEG/WebP). Defaults to 0.85. */
  quality?: number;
  /** Output image MIME type. Defaults to 'image/jpeg'. */
  mimeType?: ThumbnailMimeType;
}

export interface WorkerJobPayload {
  id: string;
  frame: TransferableFrame;
  targetWidth: number;
  quality: number;
  mimeType: ThumbnailMimeType;
}

export interface WorkerSuccessResult {
  id: string;
  ok: true;
  blob: Blob;
}

export interface WorkerErrorResult {
  id: string;
  ok: false;
  error: string;
}

export type WorkerResult = WorkerSuccessResult | WorkerErrorResult;

export interface ThumbnailItem {
  /** Actual clamped timestamp (in seconds) where the frame was captured. */
  time: number;
  /** Encoded image blob. */
  blob: Blob;
  /** Object URL created via URL.createObjectURL(blob). */
  url: string;
}

export interface CaptureProgress {
  completed: number;
  total: number;
  currentTime: number;
}

export interface CaptureVideoThumbnailsOptions extends ThumbnailOptions {
  /** Optional AbortSignal to cancel an in-flight capture. */
  signal?: AbortSignal;
  /** Called after each frame is encoded. */
  onProgress?: (progress: CaptureProgress) => void;
  /** Called immediately when a single thumbnail is ready. */
  onThumbnail?: (item: ThumbnailItem, index: number) => void;
}

export type CancelablePromise<T> = Promise<T> & {
  cancel: () => void;
};
