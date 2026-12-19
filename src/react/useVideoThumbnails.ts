import { useCallback, useEffect, useRef, useState } from 'react';
import {
  captureVideoThumbnails,
  cleanupUrls,
  isAbortError,
  type CancelablePromise,
  type CaptureProgress,
  type CaptureVideoThumbnailsOptions,
  type ThumbnailItem,
} from '../utils/videoThumbnail';

export interface UseVideoThumbnailsReturn {
  thumbnails: ThumbnailItem[];
  isLoading: boolean;
  progress: CaptureProgress | null;
  error: Error | null;
  capture: (
    fileOrUrl: File | Blob | string,
    timestamps?: ReadonlyArray<number>,
    options?: Omit<CaptureVideoThumbnailsOptions, 'signal'>,
  ) => Promise<ThumbnailItem[]>;
  cancel: () => void;
  reset: () => void;
}

export function useVideoThumbnails(): UseVideoThumbnailsReturn {
  const [thumbnails, setThumbnails] = useState<ThumbnailItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<CaptureProgress | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const activeTaskRef = useRef<CancelablePromise<ThumbnailItem[]> | null>(null);
  const thumbnailsRef = useRef<ThumbnailItem[]>([]);
  const runIdRef = useRef(0);

  const revokeCurrentThumbnails = useCallback(() => {
    if (thumbnailsRef.current.length > 0) {
      cleanupUrls(thumbnailsRef.current);
      thumbnailsRef.current = [];
    }
  }, []);

  const cancel = useCallback(() => {
    runIdRef.current += 1;
    if (activeTaskRef.current) {
      activeTaskRef.current.cancel();
      activeTaskRef.current = null;
    }
    setIsLoading(false);
  }, []);

  const reset = useCallback(() => {
    cancel();
    revokeCurrentThumbnails();
    setThumbnails([]);
    setProgress(null);
    setError(null);
  }, [cancel, revokeCurrentThumbnails]);

  const capture = useCallback(
    async (
      fileOrUrl: File | Blob | string,
      timestamps?: ReadonlyArray<number>,
      options: Omit<CaptureVideoThumbnailsOptions, 'signal'> = {},
    ): Promise<ThumbnailItem[]> => {
      // Cancel any in-flight capture and revoke previously generated URLs.
      if (activeTaskRef.current) {
        activeTaskRef.current.cancel();
        activeTaskRef.current = null;
      }
      revokeCurrentThumbnails();

      const runId = ++runIdRef.current;
      setThumbnails([]);
      setError(null);
      setProgress({
        completed: 0,
        total: timestamps && timestamps.length > 0 ? timestamps.length : 1,
        currentTime: 0,
      });
      setIsLoading(true);

      const task = captureVideoThumbnails(fileOrUrl, timestamps, {
        ...options,
        onProgress: (nextProgress) => {
          if (runIdRef.current === runId) {
            setProgress(nextProgress);
          }
          options.onProgress?.(nextProgress);
        },
        onThumbnail: (item, index) => {
          options.onThumbnail?.(item, index);
        },
      });

      activeTaskRef.current = task;

      try {
        const items = await task;
        if (runIdRef.current !== runId) {
          cleanupUrls(items);
          return [];
        }
        thumbnailsRef.current = items;
        setThumbnails(items);
        return items;
      } catch (err) {
        if (runIdRef.current !== runId || isAbortError(err)) {
          return [];
        }
        const normalized = err instanceof Error ? err : new Error(String(err));
        setError(normalized);
        throw normalized;
      } finally {
        if (runIdRef.current === runId) {
          activeTaskRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [revokeCurrentThumbnails],
  );

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      if (activeTaskRef.current) {
        activeTaskRef.current.cancel();
        activeTaskRef.current = null;
      }
      revokeCurrentThumbnails();
    };
  }, [revokeCurrentThumbnails]);

  return {
    thumbnails,
    isLoading,
    progress,
    error,
    capture,
    cancel,
    reset,
  };
}
