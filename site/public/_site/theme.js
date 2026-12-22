// CSP-safe external site script for offdesk.so (zero inline scripts, zero localStorage).
// Handles:
// 1. Light/Dark appearance via cookie (`offdesk-theme`) + system preference fallback
// 2. Locale switch persistence via cookie (`offdesk-locale`, read by src/i18n.ts)
// 3. Accessible tabs (`[data-tabs]`) with keyboard navigation
// 4. Copy-to-clipboard buttons (`[data-copy]`) and mobile menu auto-close
// 5. The homepage's samples: questions to answer (`[data-ask]`), the card stream's
//    pause button and the teammate filter
// 6. Phone or computer (`data-device` on <html>), sharing the download link, starting the Mac download
(function () {
  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split(";") : [];
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=");
      if (eq < 0) continue;
      if (parts[i].slice(0, eq).trim() === name) {
        return decodeURIComponent(parts[i].slice(eq + 1).trim());
      }
    }
    return null;
  }

  function writeCookie(name, value) {
    document.cookie =
      name + "=" + encodeURIComponent(value) + "; path=/; max-age=31536000; samesite=lax";
  }

  // Apply saved theme cookie before first paint; default cleanly to Light (or system dark if chosen)
  try {
    var savedTheme = readCookie("offdesk-theme");
    var isDark =
      savedTheme === "dark" ||
      (savedTheme !== "light" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.classList.toggle("light", !isDark);
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  } catch (e) {}

  // A phone can't use a .dmg, so the hero offers to send the link instead. An iPad
  // says it's a Mac, but no Mac has a touch screen.
  var ua = navigator.userAgent || "";
  var phone =
    /iPhone|iPod|iPad|Android/i.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  document.documentElement.setAttribute("data-device", phone ? "phone" : "computer");

  // /download/mac?start=1 starts the download once: the parameter comes off, so a
  // reload or a shared address doesn't download it again.
  document.addEventListener("DOMContentLoaded", function () {
    var guide = document.querySelector("[data-mac-guide]");
    if (!guide || phone) return;
    var url = new URL(window.location.href);
    if (url.searchParams.get("start") !== "1") return;
    url.searchParams.delete("start");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    guide.setAttribute("data-started", "");
    window.location.assign("/mac");
  });

  function flash(button, doneLabel) {
    var label = button.textContent;
    button.textContent = doneLabel;
    window.setTimeout(function () {
      button.textContent = label;
    }, 1800);
  }

  function activateTab(group, tabId) {
    var tabs = group.querySelectorAll('[role="tab"]');
    var panels = group.querySelectorAll('[role="tabpanel"]');
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      var active = t.getAttribute("data-tab") === tabId;
      t.setAttribute("aria-selected", active ? "true" : "false");
      t.setAttribute("tabindex", active ? "0" : "-1");
    }
    for (var j = 0; j < panels.length; j++) {
      var p = panels[j];
      var show = p.getAttribute("data-panel") === tabId;
      p.hidden = !show;
    }
  }

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!(target instanceof Element)) return;

    // Theme toggle
    var themeBtn = target.closest("[data-theme-toggle]");
    if (themeBtn) {
      var root = document.documentElement;
      var nextDark = !root.classList.contains("dark");
      root.classList.toggle("dark", nextDark);
      root.classList.toggle("light", !nextDark);
      root.style.colorScheme = nextDark ? "dark" : "light";
      writeCookie("offdesk-theme", nextDark ? "dark" : "light");
      return;
    }

    // Language switch cookie
    var localeLink = target.closest("[data-locale]");
    if (localeLink) {
      var locale = localeLink.getAttribute("data-locale");
      if (locale) writeCookie("offdesk-locale", locale);
      return;
    }

    // Tabs
    var tabBtn = target.closest('[data-tabs] [role="tab"]');
    if (tabBtn) {
      var group = tabBtn.closest("[data-tabs]");
      var id = tabBtn.getAttribute("data-tab");
      if (group && id) activateTab(group, id);
      return;
    }

    // A sample question: tapping an option answers it, tapping it again takes that back.
    // The hero shows each card twice (its loop), so both copies change.
    var option = target.closest("[data-ask-option]");
    if (option) {
      var ask = option.closest("[data-ask]");
      var stream = option.closest("[data-stream]");
      var value = option.getAttribute("data-ask-option");
      var chosen = option.getAttribute("aria-pressed") !== "true";
      var copies = stream
        ? stream.querySelectorAll('[data-ask="' + ask.getAttribute("data-ask") + '"]')
        : [ask];
      copies.forEach(function (copy) {
        copy.toggleAttribute("data-answered", chosen);
        copy.querySelectorAll("[data-ask-option]").forEach(function (o) {
          var on = chosen && o.getAttribute("data-ask-option") === value;
          o.setAttribute("aria-pressed", on ? "true" : "false");
        });
      });
      return;
    }

    var streamToggle = target.closest("[data-stream-toggle]");
    if (streamToggle) {
      var paused = streamToggle.closest("[data-stream]").toggleAttribute("data-paused");
      streamToggle.setAttribute("aria-label", streamToggle.getAttribute(paused ? "data-play" : "data-pause"));
      return;
    }

    var filterBtn = target.closest("[data-filter]");
    if (filterBtn) {
      var filters = filterBtn.closest("[data-filter-group]");
      var wanted = filterBtn.getAttribute("data-filter");
      var shown = 0;
      filters.querySelectorAll("[data-filter]").forEach(function (b) {
        b.setAttribute("aria-pressed", b === filterBtn ? "true" : "false");
      });
      filters.querySelectorAll("[data-filter-item]").forEach(function (item) {
        var match = wanted === "all" || item.getAttribute("data-filter-item").split(" ").indexOf(wanted) >= 0;
        item.hidden = !match;
        if (match) shown += 1;
      });
      var count = filters.querySelector("[data-filter-count]");
      if (count) count.textContent = count.getAttribute("data-filter-count").replace("{n}", String(shown));
      return;
    }

    // Send the download link to a computer: the system share sheet, else copy it
    var shareBtn = target.closest("[data-share]");
    if (shareBtn) {
      var link = shareBtn.getAttribute("data-share");
      if (navigator.share) {
        navigator
          .share({ title: shareBtn.getAttribute("data-share-title") || "Offdesk", url: link })
          .catch(function () {});
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () {
          flash(shareBtn, shareBtn.getAttribute("data-copied-label") || "Copied");
        });
      }
      return;
    }

    // Copy command button
    var copyBtn = target.closest("[data-copy]");
    if (copyBtn) {
      var text = copyBtn.getAttribute("data-copy");
      var doneLabel = copyBtn.getAttribute("data-copied-label") || "Copied";
      var origLabel = copyBtn.getAttribute("data-copy-label") || copyBtn.textContent;
      if (text && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          copyBtn.textContent = doneLabel;
          window.setTimeout(function () {
            copyBtn.textContent = origLabel;
          }, 1800);
        });
      }
      return;
    }

    // Close mobile <details> menu when clicking a nav link inside it
    var menuLink = target.closest("details[data-mobile-menu] a");
    if (menuLink) {
      var details = menuLink.closest("details[data-mobile-menu]");
      if (details) details.removeAttribute("open");
    }
  });

  // The header's line shows once the page has moved under it
  function markScrolled() {
    var header = document.querySelector("[data-site-header]");
    if (header) header.toggleAttribute("data-scrolled", window.scrollY > 8);
  }
  window.addEventListener("scroll", markScrolled, { passive: true });
  document.addEventListener("DOMContentLoaded", markScrolled);

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      var menu = document.querySelector("details[data-mobile-menu][open]");
      if (menu) {
        menu.removeAttribute("open");
        menu.querySelector("summary").focus();
        return;
      }
    }
    var target = event.target;
    if (!(target instanceof Element)) return;
    var tabBtn = target.closest('[data-tabs] [role="tab"]');
    if (!tabBtn) return;
    var forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    var back = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !back) return;
    event.preventDefault();
    var group = tabBtn.closest("[data-tabs]");
    if (!group) return;
    var tabs = Array.prototype.slice.call(group.querySelectorAll('[role="tab"]'));
    var idx = tabs.indexOf(tabBtn);
    if (idx < 0) return;
    var nextIdx =
      forward
        ? (idx + 1) % tabs.length
        : (idx - 1 + tabs.length) % tabs.length;
    var nextTab = tabs[nextIdx];
    var id = nextTab.getAttribute("data-tab");
    if (id) {
      activateTab(group, id);
      nextTab.focus();
    }
  });

  // Email forms: `data-email-form` is where they post (/api/waitlist, /api/download-link)
  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-email-form")) return;
    event.preventDefault();

    var emailInput = form.querySelector('input[name="email"]');
    var honeyInput = form.querySelector('input[name="website"]');
    var submitBtn = form.querySelector("[data-email-submit]");
    var wrapper = form.parentElement;
    var statusEl = wrapper ? wrapper.querySelector("[data-email-status]") : null;

    var email = emailInput ? emailInput.value.trim() : "";
    var website = honeyInput ? honeyInput.value : "";
    var lang = form.getAttribute("data-lang") === "zh" ? "zh" : "en";

    function showStatus(text, ok) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.hidden = false;
      statusEl.classList.toggle("text-success", !!ok);
      statusEl.classList.toggle("text-danger", !ok);
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showStatus(form.getAttribute("data-msg-invalid") || "Please enter a valid email.", false);
      if (emailInput) emailInput.focus();
      return;
    }

    var defaultLabel =
      (submitBtn && submitBtn.getAttribute("data-default-label")) || "Send";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = form.getAttribute("data-msg-loading") || "Sending…";
    }
    if (statusEl) statusEl.hidden = true;

    fetch(form.getAttribute("data-email-form"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email, lang: lang, website: website }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
      })
      .then(function (result) {
        if (result.ok && result.data && result.data.ok) {
          if (emailInput) emailInput.value = "";
          var msg = result.data.already
            ? form.getAttribute("data-msg-already")
            : form.getAttribute("data-msg-success");
          showStatus((msg || "Done.").replace("{email}", email), true);
        } else if (result.status === 429 && form.hasAttribute("data-msg-limit")) {
          showStatus(form.getAttribute("data-msg-limit"), false);
        } else if (result.status === 400) {
          showStatus(form.getAttribute("data-msg-invalid") || "Please enter a valid email.", false);
        } else {
          showStatus(form.getAttribute("data-msg-error") || "Something went wrong. Please try again.", false);
        }
      })
      .catch(function () {
        showStatus(form.getAttribute("data-msg-error") || "Something went wrong. Please try again.", false);
      })
      .finally(function () {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = defaultLabel;
        }
      });
  });
})();
