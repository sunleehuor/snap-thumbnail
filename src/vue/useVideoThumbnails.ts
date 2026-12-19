import { onBeforeUnmount, ref, type Ref } from 'vue';
import {
  captureVideoThumbnails,
  cleanupUrls,
  isAbortError,
  type CancelablePromise,
  type CaptureProgress,
  type CaptureVideoThumbnailsOptions,
  type ThumbnailItem,
} from '../utils/videoThumbnail';

export interface UseVideoThumbnailsVueReturn {
  thumbnails: Ref<ThumbnailItem[]>;
  isLoading: Ref<boolean>;
  progress: Ref<CaptureProgress | null>;
  error: Ref<Error | null>;
  capture: (
    fileOrUrl: File | Blob | string,
    timestamps?: ReadonlyArray<number>,
    options?: Omit<CaptureVideoThumbnailsOptions, 'signal'>,
  ) => Promise<ThumbnailItem[]>;
  cancel: () => void;
  reset: () => void;
}

export function useVideoThumbnails(): UseVideoThumbnailsVueReturn {
  const thumbnails = ref<ThumbnailItem[]>([]);
  const isLoading = ref(false);
  const progress = ref<CaptureProgress | null>(null);
  const error = ref<Error | null>(null);

  let activeTask: CancelablePromise<ThumbnailItem[]> | null = null;
  let runId = 0;

  const revokeCurrentThumbnails = () => {
    if (thumbnails.value.length > 0) {
      cleanupUrls(thumbnails.value);
      thumbnails.value = [];
    }
  };

  const cancel = () => {
    runId += 1;
    if (activeTask) {
      activeTask.cancel();
      activeTask = null;
    }
    isLoading.value = false;
  };

  const reset = () => {
    cancel();
    revokeCurrentThumbnails();
    progress.value = null;
    error.value = null;
  };

  const capture = async (
    fileOrUrl: File | Blob | string,
    timestamps?: ReadonlyArray<number>,
    options: Omit<CaptureVideoThumbnailsOptions, 'signal'> = {},
  ): Promise<ThumbnailItem[]> => {
    if (activeTask) {
      activeTask.cancel();
      activeTask = null;
    }
    revokeCurrentThumbnails();

    const currentRunId = ++runId;
    error.value = null;
    progress.value = {
      completed: 0,
      total: timestamps && timestamps.length > 0 ? timestamps.length : 1,
      currentTime: 0,
    };
    isLoading.value = true;

    const task = captureVideoThumbnails(fileOrUrl, timestamps, {
      ...options,
      onProgress: (nextProgress) => {
        if (runId === currentRunId) {
          progress.value = nextProgress;
        }
        options.onProgress?.(nextProgress);
      },
      onThumbnail: (item, index) => {
        options.onThumbnail?.(item, index);
      },
    });

    activeTask = task;

    try {
      const items = await task;
      if (runId !== currentRunId) {
        cleanupUrls(items);
        return [];
      }
      thumbnails.value = items;
      return items;
    } catch (err) {
      if (runId !== currentRunId || isAbortError(err)) {
        return [];
      }
      const normalized = err instanceof Error ? err : new Error(String(err));
      error.value = normalized;
      throw normalized;
    } finally {
      if (runId === currentRunId) {
        activeTask = null;
        isLoading.value = false;
      }
    }
  };

  onBeforeUnmount(() => {
    cancel();
    revokeCurrentThumbnails();
  });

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
