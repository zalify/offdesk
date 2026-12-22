// Scroll-driven scenes on the homepage, with Motion (https://motion.dev).
//
// Markup says what moves: data-scroll holds Motion keyframes as JSON (plus optional "times"),
// tied to how far the nearest [data-scene] has scrolled (data-offset, default: from entering
// the screen to its middle reaching the middle). Without this script, or with reduced motion
// (theme.js then leaves html.motion-ok off), every scene simply shows its final state.
import { animate, scroll } from "motion";

const offsets = (el: HTMLElement, fallback: string) => (el.dataset.offset ?? fallback).split(",") as never;

if (document.documentElement.classList.contains("motion-ok")) {
  for (const el of document.querySelectorAll<HTMLElement>("[data-scroll]")) {
    const { times, ...keyframes } = JSON.parse(el.dataset.scroll ?? "{}");
    const target = el.closest<HTMLElement>("[data-scene]") ?? el;
    // A pinned scene (.pin) plays over the whole time it stays on screen
    const whole = target.classList.contains("pin") ? "start start,end end" : "start end,center center";
    scroll(animate(el, keyframes, { ease: "linear", ...(times ? { times } : {}) }), { target, offset: offsets(el, whole) });
  }

  // A row of cards that slides sideways as the page scrolls past it
  for (const track of document.querySelectorAll<HTMLElement>("[data-scroll-track]")) {
    const frame = track.parentElement as HTMLElement;
    scroll(
      (progress: number) => {
        const spare = Math.max(0, track.scrollWidth - frame.clientWidth);
        track.style.transform = `translate3d(${-progress * spare}px,0,0)`;
      },
      { target: track.closest<HTMLElement>("[data-scene]") ?? frame, offset: offsets(track, "start start,end end") },
    );
  }

  // Text that lights up piece by piece
  for (const block of document.querySelectorAll<HTMLElement>("[data-scroll-words]")) {
    const words = Array.from(block.querySelectorAll<HTMLElement>("[data-w]"));
    scroll(
      (progress: number) => {
        const lit = progress * (words.length + 2);
        words.forEach((word, index) => {
          word.style.opacity = String(Math.min(1, Math.max(0.22, lit - index)));
        });
      },
      { target: block, offset: offsets(block, "start 0.85,end 0.45") },
    );
  }
}
