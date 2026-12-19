import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('thumbnail.worker', () => {
  const originalSelf = globalThis.self;
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;

  let postMessageMock: ReturnType<typeof vi.fn>;
  let drawImageMock: ReturnType<typeof vi.fn>;
  let convertToBlobMock: ReturnType<typeof vi.fn>;
  let createdCanvasSizes: Array<{ width: number; height: number }>;

  beforeEach(async () => {
    vi.resetModules();
    postMessageMock = vi.fn();
    drawImageMock = vi.fn();
    convertToBlobMock = vi.fn(async () => new Blob(['thumb'], { type: 'image/jpeg' }));
    createdCanvasSizes = [];

    Object.defineProperty(globalThis, 'self', {
      configurable: true,
      writable: true,
      value: {
        postMessage: postMessageMock,
        onmessage: null,
      },
    });

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        createdCanvasSizes.push({ width, height });
      }
      getContext() {
        return {
          drawImage: drawImageMock,
        };
      }
      convertToBlob = convertToBlobMock;
    }

    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      configurable: true,
      writable: true,
      value: MockOffscreenCanvas,
    });

    await import('../thumbnail.worker');
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'self', {
      configurable: true,
      writable: true,
      value: originalSelf,
    });
    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      configurable: true,
      writable: true,
      value: originalOffscreenCanvas,
    });
  });

  it('scales VideoFrame proportionally, closes frame, and posts encoded blob', async () => {
    const closeMock = vi.fn();
    const fakeFrame = {
      displayWidth: 1920,
      displayHeight: 1080,
      codedWidth: 1920,
      codedHeight: 1080,
      close: closeMock,
    } as unknown as VideoFrame;

    const handler = (globalThis.self as unknown as { onmessage: (e: MessageEvent) => Promise<void> })
      .onmessage;

    await handler({
      data: {
        id: 'job-1',
        frame: fakeFrame,
        targetWidth: 320,
        quality: 0.8,
        mimeType: 'image/jpeg',
      },
    } as MessageEvent);

    expect(createdCanvasSizes).toEqual([{ width: 320, height: 180 }]);
    expect(drawImageMock).toHaveBeenCalledWith(fakeFrame, 0, 0, 320, 180);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(convertToBlobMock).toHaveBeenCalledWith({ type: 'image/jpeg', quality: 0.8 });
    expect(postMessageMock).toHaveBeenCalledWith({
      id: 'job-1',
      ok: true,
      blob: expect.any(Blob),
    });
  });

  it('supports ImageBitmap fallback dimensions and closes bitmap', async () => {
    const closeMock = vi.fn();
    const fakeBitmap = {
      width: 1280,
      height: 720,
      close: closeMock,
    } as unknown as ImageBitmap;

    const handler = (globalThis.self as unknown as { onmessage: (e: MessageEvent) => Promise<void> })
      .onmessage;

    await handler({
      data: {
        id: 'job-2',
        frame: fakeBitmap,
        targetWidth: 640,
        quality: 0.9,
        mimeType: 'image/webp',
      },
    } as MessageEvent);

    expect(createdCanvasSizes).toEqual([{ width: 640, height: 360 }]);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(convertToBlobMock).toHaveBeenCalledWith({ type: 'image/webp', quality: 0.9 });
    expect(postMessageMock).toHaveBeenCalledWith({
      id: 'job-2',
      ok: true,
      blob: expect.any(Blob),
    });
  });

  it('closes frame and surfaces clear CORS error when drawImage throws SecurityError', async () => {
    const closeMock = vi.fn();
    drawImageMock.mockImplementationOnce(() => {
      throw new DOMException('Tainted canvas may not be exported.', 'SecurityError');
    });

    const fakeFrame = {
      displayWidth: 800,
      displayHeight: 600,
      codedWidth: 800,
      codedHeight: 600,
      close: closeMock,
    } as unknown as VideoFrame;

    const handler = (globalThis.self as unknown as { onmessage: (e: MessageEvent) => Promise<void> })
      .onmessage;

    await handler({
      data: {
        id: 'job-cors',
        frame: fakeFrame,
        targetWidth: 320,
        quality: 0.85,
        mimeType: 'image/jpeg',
      },
    } as MessageEvent);

    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(postMessageMock).toHaveBeenCalledWith({
      id: 'job-cors',
      ok: false,
      error: expect.stringMatching(/CORS error/i),
    });
  });
});
