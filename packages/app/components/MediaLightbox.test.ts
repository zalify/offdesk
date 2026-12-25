import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  LIGHTBOX_DOUBLE_TAP_ZOOM,
  LIGHTBOX_ZOOM_STEP,
  MAX_LIGHTBOX_ZOOM,
  MIN_LIGHTBOX_ZOOM,
  MediaLightbox,
  clampLightboxZoom,
  computeDoubleTapTransform,
  computePinchDistance,
  computePinchMidpoint,
  computePinchTransform,
  nextLightboxRotation,
  stepLightboxZoom,
  type MediaLightboxItem,
} from "./MediaLightbox.web";
import { DocumentReaderModal } from "./DocumentReaderModal.web";

describe("MediaLightbox pure helpers", () => {
  it("clamps zoom values cleanly and defaults non-finite input to 1", () => {
    expect(clampLightboxZoom(1)).toBe(1);
    expect(clampLightboxZoom(0.05)).toBe(MIN_LIGHTBOX_ZOOM);
    expect(clampLightboxZoom(-2)).toBe(MIN_LIGHTBOX_ZOOM);
    expect(clampLightboxZoom(99)).toBe(MAX_LIGHTBOX_ZOOM);
    expect(clampLightboxZoom(1.336)).toBe(1.34);
    expect(clampLightboxZoom(Number.NaN)).toBe(1);
    expect(clampLightboxZoom(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampLightboxZoom(Number.NEGATIVE_INFINITY)).toBe(1);
  });

  it("steps zoom up and down within [0.25, 5]", () => {
    expect(stepLightboxZoom(1, 1)).toBe(1 + LIGHTBOX_ZOOM_STEP);
    expect(stepLightboxZoom(1, -1)).toBe(1 - LIGHTBOX_ZOOM_STEP);
    expect(stepLightboxZoom(MIN_LIGHTBOX_ZOOM, -1)).toBe(MIN_LIGHTBOX_ZOOM);
    expect(stepLightboxZoom(MAX_LIGHTBOX_ZOOM, 1)).toBe(MAX_LIGHTBOX_ZOOM);
    expect(stepLightboxZoom(Number.NaN, 1)).toBe(1 + LIGHTBOX_ZOOM_STEP);
  });

  it("rotates clockwise in 90-degree increments wrapping at 360", () => {
    expect(nextLightboxRotation(0)).toBe(90);
    expect(nextLightboxRotation(90)).toBe(180);
    expect(nextLightboxRotation(180)).toBe(270);
    expect(nextLightboxRotation(270)).toBe(0);
    expect(nextLightboxRotation(360)).toBe(90);
    expect(nextLightboxRotation(-90)).toBe(0);
    expect(nextLightboxRotation(Number.NaN)).toBe(90);
  });

  it("computes pinch distance, midpoint, and focal-anchored zoom + pan", () => {
    expect(computePinchDistance({ x: 0, y: 0 }, { x: 30, y: 40 })).toBe(50);
    expect(computePinchMidpoint({ x: 10, y: 20 }, { x: 50, y: 80 })).toEqual({
      x: 30,
      y: 50,
    });

    // Centered pinch 2x doubles zoom with zero pan drift
    expect(
      computePinchTransform({
        startZoom: 1,
        startPan: { x: 0, y: 0 },
        startDistance: 100,
        currentDistance: 200,
        startMidpoint: { x: 200, y: 300 },
        currentMidpoint: { x: 200, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }),
    ).toEqual({ zoom: 2, pan: { x: 0, y: 0 } });

    // Off-center pinch keeps the focal point anchored under the fingers
    expect(
      computePinchTransform({
        startZoom: 1,
        startPan: { x: 0, y: 0 },
        startDistance: 100,
        currentDistance: 200,
        startMidpoint: { x: 250, y: 300 },
        currentMidpoint: { x: 250, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }),
    ).toEqual({ zoom: 2, pan: { x: -50, y: 0 } });

    // Pinching below 1x clamps zoom and resets pan to center
    expect(
      computePinchTransform({
        startZoom: 2,
        startPan: { x: 40, y: -30 },
        startDistance: 200,
        currentDistance: 80,
        startMidpoint: { x: 200, y: 300 },
        currentMidpoint: { x: 200, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }),
    ).toEqual({ zoom: 0.8, pan: { x: 0, y: 0 } });

    // Pinching past MAX_LIGHTBOX_ZOOM clamps cleanly
    expect(
      computePinchTransform({
        startZoom: 3,
        startPan: { x: 0, y: 0 },
        startDistance: 100,
        currentDistance: 500,
        startMidpoint: { x: 200, y: 300 },
        currentMidpoint: { x: 200, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }).zoom,
    ).toBe(MAX_LIGHTBOX_ZOOM);
  });

  it("toggles double-tap zoom anchored at tap point and resets when already zoomed", () => {
    expect(
      computeDoubleTapTransform({
        currentZoom: 1,
        tapPoint: { x: 240, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }),
    ).toEqual({
      zoom: LIGHTBOX_DOUBLE_TAP_ZOOM,
      pan: { x: -60, y: 0 },
    });

    expect(
      computeDoubleTapTransform({
        currentZoom: 2.5,
        tapPoint: { x: 240, y: 300 },
        stageCenter: { x: 200, y: 300 },
      }),
    ).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });
});

describe("MediaLightbox SSR & closed-state rendering", () => {
  const sampleItems: MediaLightboxItem[] = [
    {
      id: "img-1",
      name: "hero.png",
      subtitle: "/tmp/hero.png",
      kind: "image",
      src: "blob:hero",
    },
    {
      id: "img-2",
      name: "detail.png",
      subtitle: "/tmp/detail.png",
      kind: "image",
      src: "blob:detail",
    },
    {
      id: "vid-1",
      name: "demo.mp4",
      subtitle: "/tmp/demo.mp4",
      kind: "video",
      src: "blob:demo",
    },
  ];

  it("renders nothing when closed or when active item is missing", () => {
    expect(
      renderToStaticMarkup(
        createElement(MediaLightbox, {
          open: false,
          items: sampleItems,
          activeIndex: 0,
          onSelectIndex: () => {},
          onClose: () => {},
          isZh: true,
        }),
      ),
    ).toBe("");

    expect(
      renderToStaticMarkup(
        createElement(MediaLightbox, {
          open: true,
          items: [],
          activeIndex: 0,
          onSelectIndex: () => {},
          onClose: () => {},
          isZh: false,
        }),
      ),
    ).toBe("");

    expect(
      renderToStaticMarkup(
        createElement(MediaLightbox, {
          open: true,
          items: sampleItems,
          activeIndex: 99,
          onSelectIndex: () => {},
          onClose: () => {},
          isZh: false,
        }),
      ),
    ).toBe("");
  });

  it("renders image stage, counter, filmstrip, dock button, and image toolbar in SSR", () => {
    const html = renderToStaticMarkup(
      createElement(MediaLightbox, {
        open: true,
        items: sampleItems,
        activeIndex: 1,
        onSelectIndex: () => {},
        onClose: () => {},
        onDockToSide: () => {},
        isZh: true,
      }),
    );

    expect(html).toContain('data-testid="media-lightbox"');
    expect(html).toContain("detail.png");
    expect(html).toContain("2 / 3");
    expect(html).toContain('data-testid="media-lightbox-image"');
    expect(html).toContain("touch-none");
    expect(html).toContain('src="blob:detail"');
    expect(html).toContain('data-testid="media-lightbox-prev"');
    expect(html).toContain('data-testid="media-lightbox-next"');
    expect(html).toContain('data-testid="media-lightbox-filmstrip"');
    expect(html).toContain('data-testid="media-lightbox-dock"');
    expect(html).toContain("停靠右侧");
    expect(html).toContain('data-testid="media-lightbox-zoom-in"');
    expect(html).toContain('data-testid="media-lightbox-zoom-out"');
    expect(html).toContain('data-testid="media-lightbox-rotate"');
    expect(html).toContain('data-testid="media-lightbox-copy"');
    expect(html).toContain('data-testid="media-lightbox-download"');
    expect(html).toContain('data-testid="media-lightbox-open-external"');
  });

  it("renders video stage without image-only controls and respects custom testId", () => {
    const html = renderToStaticMarkup(
      createElement(MediaLightbox, {
        open: true,
        items: [sampleItems[2]],
        activeIndex: 0,
        onSelectIndex: () => {},
        onClose: () => {},
        isZh: false,
        testId: "custom-lightbox",
      }),
    );

    expect(html).toContain('data-testid="custom-lightbox"');
    expect(html).toContain('data-testid="custom-lightbox-video"');
    expect(html).toContain('src="blob:demo"');
    expect(html).not.toContain('data-testid="custom-lightbox-zoom-in"');
    expect(html).not.toContain('data-testid="custom-lightbox-copy"');
    expect(html).not.toContain('data-testid="custom-lightbox-filmstrip"');
    expect(html).not.toContain('data-testid="custom-lightbox-dock"');
    expect(html).toContain('data-testid="custom-lightbox-download"');
    expect(html).toContain('data-testid="custom-lightbox-open-external"');
  });
});

describe("DocumentReaderModal SSR & closed-state rendering", () => {
  it("renders nothing when closed and renders document and audio modes when open", () => {
    expect(
      renderToStaticMarkup(
        createElement(DocumentReaderModal, {
          open: false,
          title: "spec.pdf",
          mode: "document",
          isZh: true,
          onClose: () => {},
          children: createElement("div", null, "PDF body"),
        }),
      ),
    ).toBe("");

    const docHtml = renderToStaticMarkup(
      createElement(DocumentReaderModal, {
        open: true,
        title: "spec.pdf",
        subtitle: "/docs/spec.pdf",
        mode: "document",
        isZh: true,
        onClose: () => {},
        onDockToSide: () => {},
        children: createElement("div", null, "PDF body"),
      }),
    );
    expect(docHtml).toContain('data-testid="document-reader-modal"');
    expect(docHtml).toContain('data-mode="document"');
    expect(docHtml).toContain("spec.pdf");
    expect(docHtml).toContain("PDF body");
    expect(docHtml).toContain('data-testid="document-reader-modal-dock"');

    const audioHtml = renderToStaticMarkup(
      createElement(DocumentReaderModal, {
        open: true,
        title: "voice.mp3",
        mode: "audio",
        isZh: false,
        onClose: () => {},
        children: createElement("audio", { controls: true }),
      }),
    );
    expect(audioHtml).toContain('data-mode="audio"');
    expect(audioHtml).toContain("w-[min(92vw,480px)]");
    expect(audioHtml).toContain("<audio");
  });
});
