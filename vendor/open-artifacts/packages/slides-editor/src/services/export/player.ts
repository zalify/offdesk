/**
 * The presenter built into an HTML export: a small dependency-free script
 * and stylesheet that scale the deck to the window and play it.
 *
 * Keys: → ↓ PageDown Space Enter advance; ← ↑ PageUp Shift+Space Backspace go back;
 * Home / End and 1–9 jump, N opens notes when included, F toggles full screen.
 * `#N` in the address opens slide N.
 *
 * Builds play their entrance and exit effects (the slide stylesheet's
 * `open-artifacts-build-*` classes), `auto` steps chain on their own, and slides change
 * with their transition: fade (320 ms), push (420 ms) or magic move (480 ms:
 * elements with the same id move into place while the rest crossfade). A
 * slide's transition plays when it is left; going back plays the earlier
 * slide's transition in reverse and lands on its last build step. Videos
 * start (after their delay, or on a click) as their slide appears and stop
 * when it is left; hosted players are loaded only while their slide shows.
 *
 * The deck's plan (`<script type="application/json" id="open-artifacts-plan">`):
 * `{ buildMs, durations, slides: [{ transition, builds, steps }] }`.
 */

import { slideEffect } from '../slide-effect.ts';
import { createCountPlayer } from '../count-player.ts';
import { createPageTools } from './page-tools.ts';
import { createPageMedia } from './page-media.ts';
import { createSlideBleed } from '../bleed.ts';
import { BUILD_FROM } from '../../render/css.ts';

/** Stacked slides for portrait screens and readers with scripting disabled. */
export const READER_CSS = `
@media screen {
  html.open-artifacts-reader, .open-artifacts-reader body{overflow-x:hidden;overflow-y:auto;height:auto}
  .open-artifacts-reader .open-artifacts-deck{position:static;width:100%;height:auto;transform:none!important;overflow:visible}
  .open-artifacts-reader .open-artifacts-frame{position:relative;display:block;width:100%;height:auto;aspect-ratio:var(--slide-aspect);margin-bottom:12px}
  .open-artifacts-reader .open-artifacts-frame:last-child{margin-bottom:max(0px,calc(100vh - var(--reader-slide-height,100vh)))}
  .open-artifacts-reader .open-artifacts-slide{transform:scale(var(--page-scale));transform-origin:0 0}
  .open-artifacts-reader .open-artifacts-build-hidden{visibility:visible!important}
  .open-artifacts-reader .open-artifacts-build-out,.open-artifacts-reader .open-artifacts-build-in{animation:none!important}
}
`;

/** Styles of the player page (on top of the slide stylesheet). */
export const PLAYER_CSS = `
html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}
body{-webkit-tap-highlight-color:transparent;touch-action:pan-y}
body.open-artifacts-idle{cursor:none}
.open-artifacts-deck{position:absolute;left:50%;top:50%;width:1920px;height:1080px;transform:translate(-50%,-50%) scale(.5);transform-origin:50% 50%;overflow:hidden}
.open-artifacts-frame{position:absolute;left:0;top:0;width:1920px;height:1080px;display:none;overflow:hidden}
.open-artifacts-frame.open-artifacts-on{display:block}
.open-artifacts-frame iframe.open-artifacts-embed{border:0;background:transparent;display:block}
.open-artifacts-hosted-player{position:absolute;inset:0;width:100%;height:100%;border:0}
.open-artifacts-play{position:absolute;inset:0;margin:auto;width:144px;height:144px;border-radius:999px;border:0;background:#000000a0;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:1}
.open-artifacts-play[hidden]{display:none}
.open-artifacts-hud{position:fixed;right:16px;bottom:12px;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;background:#000000b0;padding:4px 10px;border-radius:999px;opacity:0;transition:opacity .3s;pointer-events:none;font-variant-numeric:tabular-nums}
.open-artifacts-hud.open-artifacts-show{opacity:1}
.open-artifacts-more{position:fixed;right:14px;top:14px;z-index:5;color:#fff;font:14px/1.5 system-ui,sans-serif;cursor:auto}
.open-artifacts-more summary{list-style:none;width:40px;height:36px;border-radius:18px;background:#16181bcc;display:grid;place-items:center;letter-spacing:2px;cursor:pointer}
.open-artifacts-more summary::-webkit-details-marker{display:none}
.open-artifacts-idle .open-artifacts-more:not([open],:hover,:focus-within){opacity:0}
.open-artifacts-more>div{position:absolute;top:44px;right:0;background:#222427;color:#fafafa;border-radius:12px;box-shadow:0 5px 22px #0003;min-width:min(234px,85vw);max-height:75vh;overflow:auto;padding:5px}
.open-artifacts-more button{display:flex;gap:14px;justify-content:space-between;align-items:center;width:100%;border:0;background:none;color:inherit;font:inherit;text-align:start;padding:10px;border-radius:8px;cursor:pointer}
.open-artifacts-more button:hover,.open-artifacts-more button:focus-visible{background:#ffffff1f}
.open-artifacts-more [role=switch]::after{content:"";border:3px solid #92969d;border-right-width:17px;border-radius:10px;width:13px;height:13px;background:#fff;flex:none}
.open-artifacts-more [aria-checked=true]::after{border-color:#4495fa;border-right-width:3px;border-left-width:17px}
.open-artifacts-announcement{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
.open-artifacts-alert{position:fixed;clip-path:none;bottom:14px;left:14px;padding:10px;width:auto;height:auto;max-width:75vw;background:#202124;color:white;white-space:normal;font:14px system-ui;border-radius:10px;z-index:5}
.open-artifacts-frame:focus{outline:0}
.open-artifacts-bleeding .open-artifacts-deck,.open-artifacts-bleeding .open-artifacts-frame{overflow:visible}
@media print{
  @page{size:1920px 1080px;margin:0}
  html,body{width:auto;height:auto;overflow:visible;background:#fff}
  .open-artifacts-deck{position:static;transform:none!important;width:auto;height:auto;overflow:visible}
  .open-artifacts-frame{position:relative;display:block!important;break-after:page;page-break-after:always}
  .open-artifacts-frame .open-artifacts-build-hidden{visibility:visible!important}
  .open-artifacts-more,.open-artifacts-announcement,.open-artifacts-hud,.open-artifacts-play{display:none!important}
}
`;

/** The player script (plain ES2017, no dependencies). */
export const PLAYER_SCRIPT = String.raw`
(function () {
  'use strict';
  var countPlayer = (${createCountPlayer.toString()})();
  var plan = JSON.parse(document.getElementById('open-artifacts-plan').textContent);
  var W = 1920, H = 1080;
  var animateSlide = (${slideEffect.toString()});
  var deck = document.querySelector('.open-artifacts-deck');
  var frames = Array.prototype.slice.call(document.querySelectorAll('.open-artifacts-frame'));
  var repeat = frames.length > 1 && plan.slides.some(function (slide) { return slide.loop; });
  var hud = document.querySelector('.open-artifacts-hud');
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var index = 0, done = 0, running = null, autoTimer = 0, advanceTimer = 0, autoPaused = false, scale = 1;
  if (!frames.length) return;
  var tools = (${createPageTools.toString()})(frames, plan.notes, function () { return index; }, onKey, toggleFullscreen, plan.labels);

  var portrait = window.matchMedia('(max-aspect-ratio: 1/1)');
  var bleed = (${createSlideBleed.toString()})();
  var buildFrom = ${JSON.stringify(BUILD_FROM)};
  var room = { x: 0, y: 0 }, printing = false, bled = [];
  function bleedFrame(frame) {
    if (printing || portrait.matches || room.x + room.y === 0 || bled.some(function (b) { return b.frame === frame; })) return;
    var surface = frame.querySelector('.open-artifacts-slide');
    if (!surface) return;
    var travel = [];
    each(surface.querySelectorAll('[data-open-artifacts-in],[data-open-artifacts-out]'), function (el) {
      ['data-open-artifacts-in', 'data-open-artifacts-out'].forEach(function (name) {
        var from = buildFrom[el.getAttribute(name)];
        if (from && from !== 'none') travel.push([el, from]);
      });
    });
    bled.push({ frame: frame, undo: bleed.apply(surface, room, travel) });
  }
  function unbleed(frame) {
    bled = bled.filter(function (b) { if (frame && b.frame !== frame) return true; b.undo(); return false; });
  }
  function rebleed() {
    unbleed();
    document.documentElement.classList.toggle('open-artifacts-bleeding', !printing && !portrait.matches && room.x + room.y > 0);
    frames.forEach(function (frame) { if (frame.classList.contains('open-artifacts-on')) bleedFrame(frame); });
  }
  window.addEventListener('beforeprint', function () { printing = true; rebleed(); });
  window.addEventListener('afterprint', function () { printing = false; rebleed(); });
  function fit() {
    scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    var next = portrait.matches ? { x: 0, y: 0 } : bleed.room(window.innerWidth, window.innerHeight, W, H);
    if (next.x !== room.x || next.y !== room.y) { room = next; rebleed(); }
    var width = document.documentElement.clientWidth;
    document.documentElement.style.setProperty('--page-scale', width / W);
    document.documentElement.style.setProperty('--reader-slide-height', width * H / W + 'px');
    deck.style.transform = 'translate(-50%,-50%) scale(' + scale + ')';
  }
  window.addEventListener('resize', fit);
  fit();

  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function child(frame, i) { return frame.querySelector('.open-artifacts-slide > [data-open-artifacts-path="' + i + '"]'); }

  /* Builds ---------------------------------------------------------------- */

  function setBuild(el, state, effect) {
    el.toggleAttribute('data-step-hidden', state === 'hidden' || state === 'out');
    var drop = [];
    each(el.classList, function (name) { if (name.indexOf('open-artifacts-build-') === 0 || name.indexOf('open-artifacts-fx-') === 0) drop.push(name); });
    drop.forEach(function (name) { el.classList.remove(name); });
    if (state === 'hidden') el.classList.add('open-artifacts-build-hidden');
    else if (state === 'in' || state === 'out') {
      void el.offsetWidth;
      el.classList.add(state === 'in' ? 'open-artifacts-build-in' : 'open-artifacts-build-out', 'open-artifacts-fx-' + (effect || 'fade'));
    }
  }

  /** Shows slide k as it is after n steps; the last step animates when asked. */
  function applySteps(k, n, animate) {
    var frame = frames[k], slide = plan.slides[k];
    each(frame.querySelectorAll('[data-fragment]'), function (el) { setBuild(el, 'hidden'); });
    slide.builds.forEach(function (b) {
      var el = child(frame, b.child);
      if (el) setBuild(el, b.enters ? 'hidden' : 'shown');
    });
    slide.steps.slice(0, n).forEach(function (step, s) {
      var latest = animate && s === n - 1;
      (step.reveal || []).forEach(function (origin) {
        var el = frame.querySelector('[data-fragment="' + origin + '"]');
        if (el) setBuild(el, latest && !reduced ? 'in' : 'shown', 'fade');
      });
      step.enter.forEach(function (c) {
        var el = child(frame, c);
        if (el) setBuild(el, latest ? 'in' : 'shown', el.getAttribute('data-open-artifacts-in'));
      });
      step.exit.forEach(function (c) {
        var el = child(frame, c);
        if (el) setBuild(el, latest ? 'out' : 'hidden', el.getAttribute('data-open-artifacts-out'));
      });
    });
    if (animate && !portrait.matches) media.enter(frame);
  }

  function leadingAuto(k) {
    var steps = plan.slides[k].steps, n = 0;
    while (n < steps.length && steps[n].auto) n++;
    return n;
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    clearTimeout(advanceTimer);
    var slide = plan.slides[index];
    var steps = slide.steps;
    if (!autoPaused && done < steps.length && steps[done].auto) {
      autoTimer = setTimeout(function () {
        if (running) return;
        done++;
        applySteps(index, done, true);
        scheduleAuto();
      }, done === 0 ? 0 : (steps[done - 1].ms || plan.buildMs));
      return;
    }
    if (!autoPaused && slide.advance && done >= steps.length && !portrait.matches) {
      advanceTimer = setTimeout(function () {
        if (!running && !autoPaused) next();
      }, slide.advance * 1000);
    }
  }

  /* Media ----------------------------------------------------------------- */

  var media = (${createPageMedia.toString()})(plan.labels.video);

  /* Transitions ----------------------------------------------------------- */

  function center(rect) { return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }

  /** Moves elements with the same id from their old place to their new one. */
  function magic(from, to, ms, anims) {
    var olds = {};
    each(from.querySelectorAll('[data-open-artifacts-id]'), function (el) { olds[el.getAttribute('data-open-artifacts-id')] = el; });
    var easing = 'cubic-bezier(.4,0,.2,1)';
    each(to.querySelectorAll('[data-open-artifacts-id]'), function (el) {
      var old = olds[el.getAttribute('data-open-artifacts-id')];
      if (!old) return;
      var a = old.getBoundingClientRect(), b = el.getBoundingClientRect();
      if (!a.width || !a.height || !b.width || !b.height) return;
      var ca = center(a), cb = center(b);
      var dx = (ca.x - cb.x) / scale, dy = (ca.y - cb.y) / scale;
      var sx = a.width / b.width, sy = a.height / b.height;
      anims.push(el.animate([
        { translate: dx + 'px ' + dy + 'px', scale: sx + ' ' + sy },
        { translate: '0px 0px', scale: '1 1' }
      ], { duration: ms, easing: easing }));
      anims.push(old.animate([
        { translate: '0px 0px', scale: '1 1' },
        { translate: -dx + 'px ' + -dy + 'px', scale: (1 / sx) + ' ' + (1 / sy) }
      ], { duration: ms, easing: easing, fill: 'forwards' }));
    });
    anims.push(to.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease' }));
  }

  function finish() {
    if (!running) return;
    var current = running;
    running = null;
    current.anims.forEach(function (anim) { try { anim.finish(); } catch (e) {} });
    current.end();
  }

  function show(frame) { frame.classList.add('open-artifacts-on'); bleedFrame(frame); }
  function hide(frame) { unbleed(frame); frame.classList.remove('open-artifacts-on'); frame.style.zIndex = ''; }

  var heldAnimations = [];
  function pauseMotion() {
    if (!autoPaused) {
      heldAnimations.forEach(function (a) { if (a.playState === 'paused') a.play(); });
      heldAnimations = [];
    } else if (frames[index].getAnimations) {
      heldAnimations = frames[index].getAnimations({ subtree: true }).filter(function (a) {
        return a.playState === 'running' && a.effect && a.effect.getTiming().iterations === Infinity;
      });
      heldAnimations.forEach(function (a) { a.pause(); });
    }
  }
  var stopMotion = [];
  function clearMotion() {
    heldAnimations = [];
    stopMotion.forEach(function (stop) { stop(); });
    stopMotion = [];
  }
  function entered() {
    if (portrait.matches) return;
    if (!reduced) each(frames[index].querySelectorAll('[data-animation]'), function (el) {
      el.style.animation = el.dataset.animation;
      var stop = el.dataset.count && countPlayer.countUp(el, JSON.parse(el.dataset.count));
      stopMotion.push(function () { el.style.animation = ''; if (stop) stop(); });
    });
    media.enter(frames[index]);
    pauseMotion();
    scheduleAuto();
  }

  function go(k, dir, instant) {
    if (k < 0 || k >= frames.length || k === index) return;
    finish();
    clearTimeout(autoTimer);
    var from = frames[index], to = frames[k];
    var outgoing = plan.slides[dir > 0 ? index : k];
    var kind = instant ? null : outgoing.transition;
    clearMotion();
    media.leave(from);
    index = k;
    done = dir < 0 ? plan.slides[k].steps.length : 0;
    if (portrait.matches) to.scrollIntoView({ block: 'start' });
    applySteps(k, done, false);
    show(to);
    if (from.contains(document.activeElement)) to.focus({preventScroll:true});
    updateHud(true);
    try { history.replaceState(null, '', '#' + (k + 1)); } catch (e) {}
    var ms = kind && ((outgoing.transitionStyle && outgoing.transitionStyle.ms) || plan.durations[kind] || 520);
    if (!ms || reduced || portrait.matches || !to.animate) {
      hide(from);
      entered();
      return;
    }
    from.style.zIndex = '1';
    to.style.zIndex = '2';
    var anims = [];
    if (kind === 'magic') magic(from, to, ms, anims);
    else anims = animateSlide(kind, outgoing.transitionStyle, from, to, dir, W, H, ms);
    var state = {
      anims: anims,
      end: function () {
        anims.forEach(function (anim) { try { anim.cancel(); } catch (e) {} });
        hide(from);
        to.style.zIndex = '';
        entered();
      }
    };
    running = state;
    Promise.all(anims.map(function (anim) { return anim.finished; })).then(function () {
      if (running === state) { running = null; state.end(); }
    }, function () {});
  }

  function next() {
    if (portrait.matches) { go(index + 1, 1, true); return; }
    finish();
    // A step forward first starts a clip that waits for a click.
    if (media.playWaiting(frames[index])) return;
    var steps = plan.slides[index].steps;
    if (done < steps.length) {
      clearTimeout(autoTimer);
      done++;
      applySteps(index, done, true);
      scheduleAuto();
      return;
    }
    if (index < frames.length - 1) go(index + 1, 1);
    else if (repeat) go(0, 1);
  }

  function prev() {
    if (portrait.matches) { go(index - 1, -1, true); return; }
    finish();
    clearTimeout(autoTimer);
    var lead = leadingAuto(index), steps = plan.slides[index].steps;
    if (done > lead) {
      do { done--; } while (done > lead && steps[done].auto);
      applySteps(index, done, false);
      media.enter(frames[index]);
      return;
    }
    go(index - 1, -1);
  }

  /* Input ----------------------------------------------------------------- */

  function toggleFullscreen() {
    var doc = document, root = doc.documentElement;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
    } else {
      var request = root.requestFullscreen || root.webkitRequestFullscreen;
      if (request) {
        var result = request.call(root);
        if (result && result.catch) result.catch(function () {});
      }
    }
  }

  function onKey(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    var key = event.key;
    if (key === 'Escape' && tools.dismiss()) { event.preventDefault(); return; }
    if (event.target.closest && event.target.closest('input,textarea,[contenteditable]')) return;
    if (event.target.tagName === 'VIDEO' && key.indexOf('Arrow') === 0) return;
    if ((key === ' ' || key === 'Enter') && event.target.closest && event.target.closest('a,button,video,summary')) return;
    if (!tools.enabled() && key.length === 1 && key !== ' ') return;
    var letter = key.toLowerCase();
    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp' || key === 'Backspace' || (key === ' ' && event.shiftKey) || letter === 'p') prev();
    else if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || key === ' ' || key === 'Enter' || (letter === 'n' && !plan.notes)) next();
    else if (key === 'Home') go(0, 1, true);
    else if (key === 'End') go(frames.length - 1, 1, true);
    else if (/^[1-9]$/.test(key) && Number(key) <= frames.length) go(Number(key) - 1, 1, true);
    else if ((letter === 'k' || letter === 'm') && !event.repeat && media.shortcut(frames[index], letter)) event.preventDefault();
    else if (letter === 'f' && !event.repeat) toggleFullscreen();
    else if (letter === 's' && !event.repeat) { autoPaused = !autoPaused; pauseMotion(); scheduleAuto(); }
    else if (letter === 'n' && plan.notes && !event.repeat) tools.toggleNotes();
    else return;
    event.preventDefault();
  }
  document.addEventListener('keydown', onKey);

  document.addEventListener('click', function (event) {
    if (event.target.closest('.open-artifacts-more') || tools.dismiss()) return;
    var jump = event.target.closest('[data-slide-jump]');
    if (jump && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      var rawJump = jump.getAttribute('data-slide-jump');
      var n = rawJump === 'next' ? index + 1 : rawJump === 'previous' ? index - 1 : rawJump === 'first' ? 0 : rawJump === 'last' ? frames.length - 1 : Number(rawJump);
      if (Number.isInteger(n) && n >= 0 && n < frames.length) {
        event.preventDefault();
        if (n !== index) go(n, n > index ? 1 : -1, true);
      }
      return;
    }
    var objHref = event.target.closest('[data-object-href]');
    if (objHref && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      var targetUrl = objHref.getAttribute('data-object-href');
      if (targetUrl) {
        event.preventDefault();
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    if (portrait.matches || event.button !== 0 || event.target.closest('a,button,iframe,video,.open-artifacts-embed,.open-artifacts-text,.open-artifacts-textbox,li,td,th') || String(window.getSelection())) return;
    if (event.clientX < window.innerWidth / 2) prev(); else next();
  });

  // Trackpad momentum should advance once per gesture.
  var wheelDelta = 0, wheelUsed = false, wheelTimer = 0;
  window.addEventListener('wheel', function (event) {
    if (portrait.matches || event.ctrlKey || event.metaKey || event.target.closest?.('.open-artifacts-more,video') || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(function () { wheelDelta = 0; wheelUsed = false; }, 250);
    if (wheelUsed) return;
    wheelDelta += event.deltaMode ? Math.sign(event.deltaY) * 60 : event.deltaY;
    if (Math.abs(wheelDelta) >= 60) {
      wheelUsed = true;
      if (wheelDelta > 0) next(); else prev();
    }
  }, { passive: false });

  var touch = null;
  document.addEventListener('touchstart', function (event) {
    touch = null;
    if (event.touches.length !== 1 || event.target.closest('a,button,video,iframe,.open-artifacts-more')) return;
    var t = event.changedTouches[0];
    touch = { x: t.clientX, y: t.clientY, time: Date.now() };
  }, { passive: true });
  document.addEventListener('touchend', function (event) {
    if (!touch || portrait.matches || event.changedTouches.length !== 1 || Date.now() - touch.time > 700) return;
    var t = event.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      event.preventDefault();
      if (dx < 0) next(); else prev();
    }
  }, { passive:false });
  document.addEventListener('touchcancel', function () { touch = null; });

  var idleTimer = 0;
  function updateHud(flash) {
    if (!hud) return;
    hud.textContent = (index + 1) + ' / ' + frames.length;
    tools.refresh();
    if (!flash) return;
    hud.classList.add('open-artifacts-show');
    document.body.classList.remove('open-artifacts-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      hud.classList.remove('open-artifacts-show');
      document.body.classList.add('open-artifacts-idle');
    }, 1800);
  }
  document.addEventListener('mousemove', function () { updateHud(true); });

  /** Opens the slide the address names; true when it moved. */
  function fromHash() {
    if (!/^#[1-9]\d*$/.test(location.hash)) return false;
    var n = Number(location.hash.slice(1));
    if (!(n >= 1 && n <= frames.length && n - 1 !== index)) return false;
    go(n - 1, 1, true);
    return true;
  }
  window.addEventListener('hashchange', fromHash);

  function layout() {
    finish();
    clearMotion();
    clearTimeout(autoTimer);
    document.documentElement.classList.toggle('open-artifacts-reader', portrait.matches);
    fit();
    if (portrait.matches) {
      media.leave(frames[index]);
      frames[index].scrollIntoView({ block: 'start' });
    } else {
      window.scrollTo(0, 0);
      applySteps(index, done, false);
      entered();
    }
  }
  var scrollTimer = 0;
  window.addEventListener('scroll', function () {
    if (!portrait.matches) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function () {
      if (!portrait.matches) return;
      var nearest = frames.reduce(function (best, frame, i) {
        return Math.abs(frame.getBoundingClientRect().top) < Math.abs(frames[best].getBoundingClientRect().top) ? i : best;
      }, 0);
      if (nearest !== index) {
        hide(frames[index]); media.leave(frames[index]);
        index = nearest; done = 0; show(frames[index]);
        try { history.replaceState(null, '', '#' + (index + 1)); } catch (e) {}
        updateHud(true);
      }
    }, 150);
  }, { passive: true });
  portrait.addEventListener('change', layout);
  window.addEventListener('pagehide', function () { clearTimeout(autoTimer); clearMotion(); });
  window.addEventListener('pageshow', function (event) { if (event.persisted) layout(); });
  document.documentElement.classList.toggle('open-artifacts-reader', portrait.matches);
  applySteps(0, 0, false);
  updateHud(false);
  if (!fromHash()) entered();
  rebleed();
})();
`;
