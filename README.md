# @dont-touch/snap-thumbnail

Off-main-thread video thumbnail capture for the browser using **Web Workers**, **OffscreenCanvas**, and zero-copy transferable **`VideoFrame`** objects (with an **`ImageBitmap`** fallback). Includes first-class adapters for **React** and **Vue 3**.

## Features

- **Off-main-thread encoding:** Resizing and JPEG/WebP/PNG encoding run inside a dedicated Web Worker so your UI stays responsive.
- **Zero-copy transfers:** Uses `VideoFrame` (falling back to `createImageBitmap`) transferred directly to the worker.
- **Memory-safe:** Automatically closes `VideoFrame` / `ImageBitmap` instances, unloads temporary `<video>` elements, revokes temporary source URLs, and exposes `cleanupUrls()` for generated thumbnail URLs.
- **Cancellation:** Supports both `task.cancel()` and standard `AbortSignal`.
- **Framework adapters:** Ready-to-use `@dont-touch/snap-thumbnail/react` hook and `@dont-touch/snap-thumbnail/vue` Composition API composable with automatic unmount cleanup.

## Installation

```bash
npm install @dont-touch/snap-thumbnail
```

> **Peer dependencies:** `react` (`^18 || ^19`) and `vue` (`^3.3+`) are optional peer dependencies—only install the framework you use.

---

## Usage

### 1. Vanilla JavaScript / TypeScript (`@dont-touch/snap-thumbnail`)

```ts
import { captureVideoThumbnails, cleanupUrls } from '@dont-touch/snap-thumbnail';

const fileInput = document.querySelector<HTMLInputElement>('#video-input');

fileInput?.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;

  const task = captureVideoThumbnails(file, [0.1, 2, 5, 10], {
    targetWidth: 320,
    quality: 0.85,
    mimeType: 'image/jpeg',
    onProgress: ({ completed, total, currentTime }) => {
      console.log(`Captured ${completed}/${total} at ${currentTime}s`);
    },
  });

  try {
    const thumbnails = await task;
    // thumbnails: Array<{ time: number; blob: Blob; url: string }>
    for (const item of thumbnails) {
      const img = document.createElement('img');
      img.src = item.url;
      document.body.appendChild(img);
    }

    // When you no longer need the generated object URLs:
    // cleanupUrls(thumbnails);
  } catch (err) {
    console.error('Thumbnail capture failed:', err);
  }
});
```

#### Cancelling a Capture

```ts
const controller = new AbortController();
const task = captureVideoThumbnails(videoUrl, [0.1, 5, 10], {
  signal: controller.signal,
});

// Cancel via AbortController or directly on the returned task:
controller.abort();
// or:
task.cancel();
```

---

### 2. React (`@dont-touch/snap-thumbnail/react`)

`useVideoThumbnails()` manages `thumbnails`, `isLoading`, `progress`, and `error`, and automatically cancels in-flight captures and revokes object URLs on unmount or before starting a new capture.

```tsx
import React from 'react';
import { useVideoThumbnails } from '@dont-touch/snap-thumbnail/react';

export function VideoThumbnailPicker() {
  const { thumbnails, isLoading, progress, error, capture, cancel, reset } =
    useVideoThumbnails();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await capture(file, [0.1, 2, 5, 10], {
      targetWidth: 320,
      quality: 0.85,
      mimeType: 'image/jpeg',
    });
  };

  return (
    <div>
      <input type="file" accept="video/*" onChange={handleFileChange} disabled={isLoading} />
      {isLoading && (
        <button type="button" onClick={cancel}>
          Cancel ({progress?.completed ?? 0}/{progress?.total ?? 0})
        </button>
      )}
      <button type="button" onClick={reset}>
        Reset
      </button>

      {error && <p role="alert">{error.message}</p>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {thumbnails.map((item, idx) => (
          <img
            key={`${item.time}-${idx}`}
            src={item.url}
            alt={`Thumbnail at ${item.time.toFixed(2)}s`}
          />
        ))}
      </div>
    </div>
  );
}
```

---

### 3. Vue 3 Composition API (`@dont-touch/snap-thumbnail/vue`)

`useVideoThumbnails()` returns reactive `ref`s (`thumbnails`, `isLoading`, `progress`, `error`) and automatically cancels in-flight jobs and revokes object URLs in `onBeforeUnmount`.

```vue
<script setup lang="ts">
import { useVideoThumbnails } from '@dont-touch/snap-thumbnail/vue';

const { thumbnails, isLoading, progress, error, capture, cancel, reset } =
  useVideoThumbnails();

async function onFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  await capture(file, [0.1, 2, 5, 10], {
    targetWidth: 320,
    quality: 0.85,
    mimeType: 'image/webp',
  });
}
</script>

<template>
  <div>
    <input type="file" accept="video/*" :disabled="isLoading" @change="onFileChange" />
    <button v-if="isLoading" type="button" @click="cancel">
      Cancel ({{ progress?.completed ?? 0 }}/{{ progress?.total ?? 0 }})
    </button>
    <button type="button" @click="reset">Reset</button>

    <p v-if="error" role="alert">{{ error.message }}</p>

    <div class="grid">
      <img
        v-for="(item, idx) in thumbnails"
        :key="`${item.time}-${idx}`"
        :src="item.url"
        :alt="`Thumbnail at ${item.time.toFixed(2)}s`"
      />
    </div>
  </div>
</template>
```

---

## API Reference

### `captureVideoThumbnails(source, timestamps?, options?)`

- **`source`**: `File | Blob | string` — A local video file/blob or a CORS-enabled video URL.
- **`timestamps`**: `ReadonlyArray<number>` *(optional)* — Timestamps in seconds. Defaults to `[0.1]` to avoid black opening frames. Out-of-range values are clamped to `[0, video.duration]`.
- **`options`**:
  - `targetWidth?: number` — Output width in pixels (height scales proportionally). Default: `320`.
  - `quality?: number` — Lossy encoding quality (`0` to `1`) for JPEG/WebP. Default: `0.85`.
  - `mimeType?: 'image/jpeg' | 'image/webp' | 'image/png'` — Default: `'image/jpeg'`.
  - `signal?: AbortSignal` — Optional abort signal.
  - `onProgress?: (progress: { completed: number; total: number; currentTime: number }) => void`
  - `onThumbnail?: (item: ThumbnailItem, index: number) => void`
- **Returns:** `CancelablePromise<ThumbnailItem[]>` (a `Promise` with a `.cancel()` method).

### `cleanupUrls(items)`

Revokes `item.url` via `URL.revokeObjectURL()` for an array of `ThumbnailItem` objects.

### `isAbortError(error)`

Returns `true` if the error was caused by cancellation (`cancel()` or `AbortSignal`).

### `ThumbnailCaptureError`

Typed error with `.code`: `'ABORTED' | 'CORS' | 'INVALID_VIDEO' | 'WORKER_ERROR' | 'UNSUPPORTED'`.

---

## How It Works Under the Hood

`@dont-touch/snap-thumbnail` splits video decoding and image encoding across the main thread and a background Web Worker so the UI stays responsive:

1. **Main thread (decoding & seeking):**
   - Creates a temporary offscreen `<video>` element (`muted`, `playsInline`, `preload="metadata"`, `crossOrigin="anonymous"`).
   - Seeks sequentially to each requested timestamp (defaulting to `[0.1]` seconds if omitted, to avoid black opening frames) and clamps out-of-range timestamps to `[0, video.duration]`.
   - Captures each frame as a `VideoFrame` (falling back to `createImageBitmap` if `VideoFrame` is unavailable).
2. **Zero-copy transfer to the Web Worker:**
   - Transfers ownership of the `VideoFrame` / `ImageBitmap` to an **inlined Web Worker** via `worker.postMessage(payload, [frame])`—no pixel buffer copying on the main thread.
3. **Web Worker (resizing & encoding):**
   - Draws the frame onto an `OffscreenCanvas` scaled proportionally to `targetWidth`.
   - Immediately calls `frame.close()` (in `finally` / `catch`) to release GPU/RAM memory.
   - Encodes the canvas to a `Blob` (`image/jpeg`, `image/webp`, or `image/png`) via `canvas.convertToBlob(...)` and posts it back.
4. **Cleanup:**
   - Revokes the temporary source `ObjectURL`, unloads the `<video>` element, and terminates the worker when the batch finishes, errors, or is cancelled.

### Can It Generate Multiple Thumbnails?

- **Multiple timestamps from one video (filmstrip):** **Yes.** Pass an array of timestamps (e.g. `[0.1, 2, 5, 10]`) to `captureVideoThumbnails(source, timestamps)`. It seeks through them sequentially on a single `<video>` element and fires `onThumbnail` / `onProgress` after each frame.
- **Multiple videos concurrently (parallel):**
  - **Core (`captureVideoThumbnails`):** **Yes.** Each call creates its own isolated `<video>` element and Web Worker instance, so you can run multiple `captureVideoThumbnails(...)` calls in parallel (for example with `Promise.all`) across different videos, limited only by browser decoder/memory capacity.
  - **React / Vue (`useVideoThumbnails`):** A single hook/composable instance manages **one active capture at a time**—calling `capture()` again automatically cancels the previous in-flight job and revokes its URLs. To process multiple videos concurrently in React or Vue, use one component/hook instance per video or call `captureVideoThumbnails()` directly.

---

## Notes on CORS & Remote Videos

When passing a remote URL to `captureVideoThumbnails`, the `<video>` element sets `crossOrigin = 'anonymous'`. The remote server must respond with `Access-Control-Allow-Origin` headers; otherwise, frame extraction fails with a `ThumbnailCaptureError` (`code: 'CORS'`).

## Development Scripts

```bash
npm run build      # Build ESM library + worker + TypeScript declarations into dist/
npm run typecheck  # Run tsc --noEmit
npm run lint       # Run ESLint
npm run test       # Run Vitest unit tests
```
