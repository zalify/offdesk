/** Local clips are stored once per file, even when the deck shows them many times. */
export function createPageMedia(videoLabel: string) {
  const buffers = new Map<string, { url: string; count: number }>();
  const scheduled = new Map<HTMLElement, number>();
  const started = new Set<HTMLElement>();
  const buttonFor = (item: HTMLElement) => item.querySelector<HTMLButtonElement>('.open-artifacts-play');
  const videoFor = (item: HTMLElement) => item.querySelector<HTMLVideoElement>('video[data-open-artifacts-clip]');
  const items = (frame: HTMLElement) => Array.from(frame.querySelectorAll<HTMLElement>('[data-open-artifacts-media]'));
  const shown = (item: HTMLElement) => !item.closest('[data-step-hidden]') || document.documentElement.classList.contains('open-artifacts-reader');

  function load(video: HTMLVideoElement) {
    const id = video.dataset.openArtifactsClip!;
    let file = buffers.get(id);
    if (!file) {
      const data = document.getElementById('open-artifacts-video-' + id)?.textContent ?? '';
      const comma = data.indexOf(',');
      if (comma < 0) return false;
      const parts = [];
      // Base64 chunks start and end on a multiple of four. Limit the largest
      // temporary decoded string, particularly on memory-constrained browsers.
      for (let i = comma + 1; i < data.length; i += 65536) {
        const chars = atob(data.slice(i, i + 65536));
        const bytes = new Uint8Array(chars.length);
        for (let j = 0; j < chars.length; ++j) bytes[j] = chars.charCodeAt(j);
        parts.push(bytes);
      }
      const type = data.slice(5, comma).split(';')[0];
      file = { url: URL.createObjectURL(new Blob(parts, { type })), count: 0 };
      buffers.set(id, file);
    }
    file.count++;
    video.src = file.url;
    video.controls = true;
    return true;
  }

  function stop(item: HTMLElement) {
    clearTimeout(scheduled.get(item));
    scheduled.delete(item);
    started.delete(item);
    const video = videoFor(item);
    if (video?.hasAttribute('src')) {
      video.pause();
      video.removeAttribute('src');
      video.controls = false;
      video.load();
      const id = video.dataset.openArtifactsClip!;
      const file = buffers.get(id);
      if (file && --file.count === 0) {
        URL.revokeObjectURL(file.url);
        buffers.delete(id);
      }
    }
    item.querySelector('.open-artifacts-hosted-player')?.remove();
    const button = buttonFor(item);
    if (button && !button.disabled) button.hidden = false;
  }

  function start(item: HTMLElement) {
    if (!shown(item)) return;
    clearTimeout(scheduled.get(item));
    scheduled.delete(item);
    if (started.has(item)) return;
    started.add(item);
    const button = buttonFor(item);
    const focused = button && button === document.activeElement;
    if (button) button.hidden = true;
    const video = videoFor(item);
    if (video) {
      if (!load(video)) return;
      const url = video.src;
      if (focused) video.focus({ preventScroll: true });
      video.play().catch(async () => {
        // This could be a rejected autoplay request from the previous visit.
        if (!started.has(item) || video.src !== url) return;
        if (!video.muted) {
          video.muted = true;
          try { await video.play(); return; } catch { /* offer a manual retry */ }
        }
        if (video.src === url) stop(item);
      });
      return;
    }
    const source = item.dataset.openArtifactsHosted;
    if (source) {
      const embed = document.createElement('iframe');
      embed.className = 'open-artifacts-hosted-player';
      embed.src = source;
      embed.title = item.getAttribute('aria-label') || videoLabel;
      embed.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      embed.referrerPolicy = 'strict-origin-when-cross-origin';
      embed.allowFullscreen = true;
      item.appendChild(embed);
      if (focused) embed.focus({ preventScroll: true });
    }
  }

  for (const item of items(document.body)) {
    const button = buttonFor(item);
    const video = videoFor(item);
    if (video && !document.getElementById('open-artifacts-video-' + video.dataset.openArtifactsClip)?.textContent) {
      button?.remove();
      item.removeAttribute('data-open-artifacts-media');
      continue;
    }
    button?.addEventListener('click', () => start(item));
  }

  function enter(frame: HTMLElement) {
    let auto = 0;
    for (const item of items(frame)) {
      if (!shown(item)) {
        if (started.has(item) || scheduled.has(item)) stop(item);
        continue;
      }
      if (item.dataset.openArtifactsStart === 'click' || ++auto > 4 || started.has(item) || scheduled.has(item)) continue;
      const delay = Number(item.dataset.openArtifactsDelay) || 0;
      scheduled.set(item, window.setTimeout(() => start(item), delay * 1000));
    }
  }

  function playWaiting(frame: HTMLElement) {
    const ready = items(frame).filter(item => {
      const button = buttonFor(item);
      return button && !button.hidden && !scheduled.has(item) && shown(item);
    });
    const choice = ready.find(item => item.contains(document.activeElement)) ?? ready[0];
    if (!choice) return false;
    start(choice);
    return true;
  }

  function shortcut(frame: HTMLElement, key: string) {
    const candidates = items(frame).filter(item => shown(item) && videoFor(item));
    const target = candidates.find(item => item.contains(document.activeElement)) ??
      candidates.find(item => started.has(item)) ?? candidates[0];
    if (!target) return false;
    const video = videoFor(target)!;
    if (key === 'm') video.muted = !video.muted;
    else if (!started.has(target)) start(target);
    else if (!video.paused) video.pause();
    else video.play().catch(() => {});
    return true;
  }

  const leave = (frame: HTMLElement) => items(frame).forEach(stop);
  window.addEventListener('pagehide', () => leave(document.body));
  return { enter, leave, playWaiting, shortcut };
}
