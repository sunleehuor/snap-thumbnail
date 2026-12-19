---
name: app
description: Guide for the @dont-touch/snap-thumbnail library — off-main-thread video thumbnail capture using Web Worker + OffscreenCanvas + VideoFrame/ImageBitmap, with React and Vue 3 entrypoints.
---

# @dont-touch/snap-thumbnail Library Skill

This skill documents the architecture, package entrypoints, APIs, edge-case handling, and verification commands for the **@dont-touch/snap-thumbnail** library (`D:\learn\snap-thumbnail`).

## Package Entrypoints & Structure

- `@dont-touch/snap-thumbnail` (`src/index.ts` -> `dist/index.js`): Framework-agnostic core (`captureVideoThumbnails`, `cleanupUrls`, `isAbortError`, `ThumbnailCaptureError`, and TypeScript types).
- `@dont-touch/snap-thumbnail/react` (`src/react/index.ts` -> `dist/react/index.js`): React hook `useVideoThumbnails`.
- `@dont-touch/snap-thumbnail/vue` (`src/vue/index.ts` -> `dist/vue/index.js`): Vue 3 Composition API composable `useVideoThumbnails`.
- Reference demos (excluded from `dist/`): [VideoThumbnailDemo.tsx](file:///D:/learn/snap-thumbnail/src/react/VideoThumbnailDemo.tsx) and [VideoThumbnailDemo.vue](file:///D:/learn/snap-thumbnail/src/vue/VideoThumbnailDemo.vue).
- Usage docs: [README.md](file:///D:/learn/snap-thumbnail/README.md).

## Architecture Overview

1. **Framework-Agnostic Core** (`src/utils/videoThumbnail/`):
   - `types.ts`: Shared TypeScript types (`ThumbnailOptions`, `ThumbnailItem`, `CaptureProgress`, `CaptureVideoThumbnailsOptions`, `WorkerJobPayload`, `WorkerResult`, `CancelablePromise`).
   - `thumbnail.worker.ts`: Module Web Worker (`/// <reference lib="webworker" />`) that receives `{ id, frame, targetWidth, quality, mimeType }`, scales proportionally using `VideoFrame.displayWidth/displayHeight` or `ImageBitmap.width/height`, draws to `OffscreenCanvas`, closes `frame` once in `finally`/`catch`, and encodes via `canvas.convertToBlob(...)`.
   - `captureVideoThumbnails.ts`: Main-thread controller that instantiates the inlined Web Worker via `import ThumbnailWorker from './thumbnail.worker.ts?worker&inline'` (so consumer Vite dev servers never fail to resolve external `/assets/*.js` worker chunks), seeks a single offscreen `<video>` sequentially, transfers `VideoFrame` (with `createImageBitmap` fallback), returns `CancelablePromise<ThumbnailItem[]>`, and exposes `cleanupUrls(items)` and `isAbortError(err)`.

2. **React.js Adapter** (`src/react/useVideoThumbnails.ts`):
   - Hook returning `{ thumbnails, isLoading, progress, error, capture, cancel, reset }`. Cancels in-flight captures and revokes object URLs on unmount or before starting a new capture, with a monotonic run-ID guard against stale async updates.

3. **Vue.js Adapter** (`src/vue/useVideoThumbnails.ts`):
   - Composition API composable (`ref`, `onBeforeUnmount`) with the same reactive state and cleanup guarantees as the React hook.

## Key Edge Cases & Guarantees

- **Black opening frames**: Omitted or empty timestamps default to `[0.1]`.
- **Tainted canvas / CORS**: `crossOrigin = 'anonymous'` is set on `<video>`, and `SecurityError` / tainted-canvas errors are caught and surfaced as `ThumbnailCaptureError` with code `'CORS'`.
- **Memory leaks**: `frame.close()` is called once in `finally`/`catch`; temporary source object URLs and `<video>` `src` are cleaned up on completion/error; partial thumbnail URLs are revoked on abort/error; `cleanupUrls(items)` revokes caller-held thumbnail URLs; the worker is terminated on completion/abort.
- **Invalid/empty videos**: 0-byte files, empty URLs, or videos with invalid `duration`/`videoWidth` reject immediately with `ThumbnailCaptureError` (`'INVALID_VIDEO'`).

## Verification & Build Commands

On Windows PowerShell (where `npm.ps1` may be restricted, use `npm.cmd`):

```powershell
npm.cmd install        # Install devDependencies (including vite, @types/node)
npm.cmd run build      # Build dist/ (ESM + worker + .d.ts declarations)
npm.cmd run typecheck  # tsc --noEmit
npm.cmd run lint       # eslint .
npm.cmd run test       # vitest run
```
