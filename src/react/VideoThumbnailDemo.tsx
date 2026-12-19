import React, { useState } from 'react';
import { useVideoThumbnails } from './useVideoThumbnails';

export function VideoThumbnailDemo(): React.JSX.Element {
  const { thumbnails, isLoading, progress, error, capture, cancel, reset } =
    useVideoThumbnails();
  const [timestampsInput, setTimestampsInput] = useState('0.1, 2, 5, 10');
  const [videoUrl, setVideoUrl] = useState('');

  const parseTimestamps = (): number[] =>
    timestampsInput
      .split(',')
      .map((part) => Number.parseFloat(part.trim()))
      .filter((num) => Number.isFinite(num) && num >= 0);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      await capture(file, parseTimestamps(), {
        targetWidth: 320,
        quality: 0.85,
        mimeType: 'image/jpeg',
      });
    } catch {
      // Error state is handled by the hook.
    }
  };

  const handleUrlCapture = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!videoUrl.trim()) return;
    try {
      await capture(videoUrl.trim(), parseTimestamps(), {
        targetWidth: 320,
        quality: 0.85,
        mimeType: 'image/webp',
      });
    } catch {
      // Error state is handled by the hook.
    }
  };

  return (
    <section aria-label="React Video Thumbnail Demo">
      <h2>Video Thumbnail Capture (React)</h2>

      <div>
        <label>
          Timestamps (seconds, comma-separated):
          <input
            type="text"
            value={timestampsInput}
            onChange={(e) => setTimestampsInput(e.target.value)}
            disabled={isLoading}
          />
        </label>
      </div>

      <div>
        <label>
          Upload Video File:
          <input type="file" accept="video/*" onChange={handleFileChange} disabled={isLoading} />
        </label>
      </div>

      <form onSubmit={handleUrlCapture}>
        <label>
          Or CORS Video URL:
          <input
            type="url"
            placeholder="https://example.com/video.mp4"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            disabled={isLoading}
          />
        </label>
        <button type="submit" disabled={isLoading || !videoUrl.trim()}>
          Capture URL
        </button>
      </form>

      <div>
        {isLoading && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="button" onClick={reset} disabled={isLoading && thumbnails.length === 0}>
          Reset
        </button>
      </div>

      {isLoading && progress && (
        <p role="status">
          Capturing {progress.completed} / {progress.total} (at {progress.currentTime.toFixed(2)}s)
        </p>
      )}

      {error && <p role="alert">Error: {error.message}</p>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px' }}>
        {thumbnails.map((item, idx) => (
          <figure key={`${item.time}-${idx}`} style={{ margin: 0 }}>
            <img
              src={item.url}
              alt={`Thumbnail at ${item.time.toFixed(2)}s`}
              style={{ width: '100%', height: 'auto', display: 'block' }}
            />
            <figcaption>{item.time.toFixed(2)}s</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
