<script setup lang="ts">
import { ref } from 'vue';
import { useVideoThumbnails } from './useVideoThumbnails';

const { thumbnails, isLoading, progress, error, capture, cancel, reset } =
  useVideoThumbnails();

const timestampsInput = ref('0.1, 2, 5, 10');
const videoUrl = ref('');

function parseTimestamps(): number[] {
  return timestampsInput.value
    .split(',')
    .map((part) => Number.parseFloat(part.trim()))
    .filter((num) => Number.isFinite(num) && num >= 0);
}

async function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    await capture(file, parseTimestamps(), {
      targetWidth: 320,
      quality: 0.85,
      mimeType: 'image/jpeg',
    });
  } catch {
    // Error state is exposed by the composable.
  }
}

async function handleUrlCapture() {
  if (!videoUrl.value.trim()) return;
  try {
    await capture(videoUrl.value.trim(), parseTimestamps(), {
      targetWidth: 320,
      quality: 0.85,
      mimeType: 'image/webp',
    });
  } catch {
    // Error state is exposed by the composable.
  }
}
</script>

<template>
  <section aria-label="Vue Video Thumbnail Demo">
    <h2>Video Thumbnail Capture (Vue 3)</h2>

    <div>
      <label>
        Timestamps (seconds, comma-separated):
        <input v-model="timestampsInput" type="text" :disabled="isLoading" />
      </label>
    </div>

    <div>
      <label>
        Upload Video File:
        <input type="file" accept="video/*" :disabled="isLoading" @change="handleFileChange" />
      </label>
    </div>

    <form @submit.prevent="handleUrlCapture">
      <label>
        Or CORS Video URL:
        <input
          v-model="videoUrl"
          type="url"
          placeholder="https://example.com/video.mp4"
          :disabled="isLoading"
        />
      </label>
      <button type="submit" :disabled="isLoading || !videoUrl.trim()">Capture URL</button>
    </form>

    <div>
      <button v-if="isLoading" type="button" @click="cancel">Cancel</button>
      <button type="button" :disabled="isLoading && thumbnails.length === 0" @click="reset">
        Reset
      </button>
    </div>

    <p v-if="isLoading && progress" role="status">
      Capturing {{ progress.completed }} / {{ progress.total }} (at
      {{ progress.currentTime.toFixed(2) }}s)
    </p>

    <p v-if="error" role="alert">Error: {{ error.message }}</p>

    <div class="thumbnail-grid">
      <figure v-for="(item, idx) in thumbnails" :key="`${item.time}-${idx}`" class="thumbnail-card">
        <img :src="item.url" :alt="`Thumbnail at ${item.time.toFixed(2)}s`" />
        <figcaption>{{ item.time.toFixed(2) }}s</figcaption>
      </figure>
    </div>
  </section>
</template>

<style scoped>
.thumbnail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}

.thumbnail-card {
  margin: 0;
}

.thumbnail-card img {
  width: 100%;
  height: auto;
  display: block;
}
</style>
