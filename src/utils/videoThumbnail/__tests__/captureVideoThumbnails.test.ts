import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureVideoThumbnails,
  cleanupUrls,
  isAbortError,
  ThumbnailCaptureError,
} from '../captureVideoThumbnails';

interface MockVideoOptions {
  duration?: number;
  videoWidth?: number;
  videoHeight?: number;
  failMetadata?: boolean;
}

function createMockVideoElement(opts: MockVideoOptions = {}) {
  const {
    duration = 10,
    videoWidth = 1280,
    videoHeight = 720,
    failMetadata = false,
  } = opts;

  const listeners = new Map<string, Set<EventListener>>();
  let _currentTime = 0;
  let _src = '';

  const video = {
    muted: false,
    playsInline: false,
    preload: '',
    crossOrigin: null as string | null,
    duration,
    videoWidth,
    videoHeight,
    readyState: 4,
    error: null as { message: string } | null,
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') _src = '';
    }),
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      listeners.get(type)?.delete(cb);
    }),
    emit(type: string) {
      for (const cb of [...(listeners.get(type) ?? [])]) {
        cb(new Event(type));
      }
    },
    get src() {
      return _src;
    },
    set src(value: string) {
      _src = value;
      if (value) {
        queueMicrotask(() => {
          if (failMetadata) {
            video.error = { message: 'MEDIA_ERR_SRC_NOT_SUPPORTED' };
            video.emit('error');
          } else {
            video.emit('loadedmetadata');
          }
        });
      }
    },
    get currentTime() {
      return _currentTime;
    },
    set currentTime(value: number) {
      _currentTime = value;
      queueMicrotask(() => {
        video.emit('seeked');
      });
    },
  };

  return video;
}

class MockWorker {
  static instances: MockWorker[] = [];
  listeners = new Map<string, Set<EventListener>>();
  postMessageCalls: Array<{ payload: unknown; transfer: unknown[] }> = [];
  terminated = false;
  autoRespond = true;
  shouldFail = false;

  constructor() {
    MockWorker.instances.push(this);
  }

  addEventListener = vi.fn((type: string, cb: EventListener) => {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(cb);
  });

  removeEventListener = vi.fn((type: string, cb: EventListener) => {
    this.listeners.get(type)?.delete(cb);
  });

  postMessage = vi.fn((payload: { id: string; mimeType: string }, transfer: unknown[]) => {
    this.postMessageCalls.push({ payload, transfer });
    if (!this.autoRespond) return;

    queueMicrotask(() => {
      if (this.terminated) return;
      const data = this.shouldFail
        ? { id: payload.id, ok: false, error: 'Worker failed' }
        : { id: payload.id, ok: true, blob: new Blob(['img'], { type: payload.mimeType }) };
      for (const cb of [...(this.listeners.get('message') ?? [])]) {
        cb({ data } as MessageEvent);
      }
    });
  });

  terminate = vi.fn(() => {
    this.terminated = true;
  });
}

describe('captureVideoThumbnails', () => {
  const originalWorker = globalThis.Worker;
  const originalVideoFrame = globalThis.VideoFrame;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const originalCreateElement = document.createElement.bind(document);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  let urlCounter = 0;
  let createdUrls: string[] = [];
  let revokedUrls: string[] = [];
  let mockVideo: ReturnType<typeof createMockVideoElement>;

  beforeEach(() => {
    MockWorker.instances = [];
    urlCounter = 0;
    createdUrls = [];
    revokedUrls = [];
    mockVideo = createMockVideoElement();

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName === 'video') {
        return mockVideo as unknown as HTMLVideoElement;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    URL.createObjectURL = vi.fn(() => {
      const url = `blob:mock-${++urlCounter}`;
      createdUrls.push(url);
      return url;
    });

    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      writable: true,
      value: MockWorker,
    });

    class MockVideoFrame {
      close = vi.fn();
    }

    Object.defineProperty(globalThis, 'VideoFrame', {
      configurable: true,
      writable: true,
      value: MockVideoFrame,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      writable: true,
      value: originalWorker,
    });
    Object.defineProperty(globalThis, 'VideoFrame', {
      configurable: true,
      writable: true,
      value: originalVideoFrame,
    });
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: originalCreateImageBitmap,
    });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('defaults to 0.1s, transfers VideoFrame, revokes source URL, and cleans up video element', async () => {
    const file = new File(['video-bytes'], 'sample.mp4', { type: 'video/mp4' });
    const items = await captureVideoThumbnails(file);

    expect(items).toHaveLength(1);
    expect(items[0]?.time).toBe(0.1);
    expect(items[0]?.url).toBe('blob:mock-2');

    // Source object URL (blob:mock-1) must be revoked after completion.
    expect(revokedUrls).toContain('blob:mock-1');
    expect(revokedUrls).not.toContain('blob:mock-2');

    // Video element unloaded & worker terminated.
    expect(mockVideo.pause).toHaveBeenCalled();
    expect(mockVideo.removeAttribute).toHaveBeenCalledWith('src');
    expect(mockVideo.load).toHaveBeenCalled();
    expect(MockWorker.instances[0]?.terminated).toBe(true);
    expect(MockWorker.instances[0]?.postMessageCalls[0]?.transfer).toHaveLength(1);

    cleanupUrls(items);
    expect(revokedUrls).toContain('blob:mock-2');
  });

  it('clamps timestamps to video duration and reports progress', async () => {
    const file = new File(['video-bytes'], 'sample.mp4', { type: 'video/mp4' });
    const progressEvents: number[] = [];

    const items = await captureVideoThumbnails(file, [-2, 4, 25], {
      onProgress: (p) => progressEvents.push(p.completed),
    });

    expect(items.map((i) => i.time)).toEqual([0, 4, 10]);
    expect(progressEvents).toEqual([1, 2, 3]);
  });

  it('falls back to createImageBitmap when VideoFrame is unavailable', async () => {
    Object.defineProperty(globalThis, 'VideoFrame', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const fakeBitmap = { width: 640, height: 360, close: vi.fn() };
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => fakeBitmap),
    });

    const items = await captureVideoThumbnails('https://cdn.example.com/video.mp4', [1]);
    expect(items).toHaveLength(1);
    expect(MockWorker.instances[0]?.postMessageCalls[0]?.transfer).toEqual([fakeBitmap]);
  });

  it('rejects empty video files immediately without hanging', async () => {
    const emptyFile = new File([], 'empty.mp4', { type: 'video/mp4' });
    await expect(captureVideoThumbnails(emptyFile)).rejects.toThrow(ThumbnailCaptureError);
  });

  it('rejects invalid video metadata cleanly and revokes source URL', async () => {
    mockVideo = createMockVideoElement({ failMetadata: true });
    const file = new File(['bad-bytes'], 'corrupt.mp4', { type: 'video/mp4' });

    await expect(captureVideoThumbnails(file)).rejects.toThrow(/Failed to load video metadata/i);
    expect(revokedUrls).toContain('blob:mock-1');
  });

  it('cancels in-flight capture and revokes partial thumbnail URLs', async () => {
    const file = new File(['video-bytes'], 'sample.mp4', { type: 'video/mp4' });
    const task = captureVideoThumbnails(file, [1, 2, 3], {
      onThumbnail: (_item, index) => {
        if (index === 0) {
          task.cancel();
        }
      },
    });

    let caught: unknown;
    try {
      await task;
    } catch (err) {
      caught = err;
    }

    expect(isAbortError(caught)).toBe(true);
    // Both source URL (mock-1) and partial thumbnail URL (mock-2) should be revoked.
    expect(revokedUrls).toContain('blob:mock-1');
    expect(revokedUrls).toContain('blob:mock-2');
    expect(MockWorker.instances[0]?.terminated).toBe(true);
  });
});
