// Applies the language before first paint: the one saved on this device (the family's key
// `ewo:lang`; Default saves nothing; an older pick of System, saved as 'system', follows the browser), else Dashboard's (#ewo-config,
// which the server puts first in <head>), else Deutsch: Skibbo speaks German first. Skibbo is light
// only (enamel on a lime-washed wall), so a saved theme is left alone.
// Keep in step with src/lib/i18n.svelte.ts (systemLang) and src/lib/defaults.ts.
var ewoConfig = {};
try {
  ewoConfig = JSON.parse(document.getElementById('ewo-config').textContent) || {};
} catch (e) {}
try {
  var lang;
  try {
    lang = localStorage.getItem('ewo:lang');
  } catch (e) {}
  if (lang !== 'en' && lang !== 'de' && lang !== 'system') lang = ewoConfig.lang === 'en' || ewoConfig.lang === 'de' ? ewoConfig.lang : 'de';
  if (lang === 'system') {
    // An older System: the first of the browser's languages the game speaks, English otherwise.
    var tags = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    lang = 'en';
    for (var j = 0; j < tags.length; j++) {
      var base = String(tags[j]).toLowerCase().slice(0, 2);
      if (base === 'de' || base === 'en') {
        lang = base;
        break;
      }
    }
  }
  document.documentElement.lang = lang;
} catch (e) {}

// The splash screen's switch (#splash, written into index.html by plans/splash-rollout/launch.mjs).
// Copy this block to the end of the app's pre-paint script (public/boot.js or its equivalent, a
// script in <head> that runs before the first paint). TCGSL's public/boot.js is the original.
//
// The splash shows in the installed app only, or with ?splash for a look in a browser tab. It starts
// where the iOS launch image left the mark, plays once, then fades into the app once the first screen
// is in (the app dispatches `splash:ready`), and it never stays past 1.5 s: on a slow connection the
// app's skeletons take over. Once faded it leaves the DOM, which keeps it out of every view transition.
//
// The move waits for a painted frame (`splash-go`): a CSS animation's clock starts the moment its
// style applies, which can be long before the first frame reaches the screen, and iOS has swapped
// its launch image for the web view by then. Without the wait you see white, then the mark already
// part-way through its move. See learnings/offline-and-service-workers.md.
try {
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone || /[?&]splash\b/.test(location.search)) {
    var root = document.documentElement;
    root.classList.add('splash');
    // The launch image centres the mark on the whole screen. Should the page start below the
    // status bar (with viewport-fit=cover it doesn't), lift the mark by half the bar.
    var lift = (screen.height - innerHeight) / 2;
    if (standalone && innerHeight > innerWidth && lift > 0 && lift < 60) root.style.setProperty('--splash-lift', lift + 'px');
    // Clinch keeps its own motion setting on <html data-motion> (set just before this runs).
    var still = matchMedia('(prefers-reduced-motion: reduce)').matches || root.dataset.motion === 'reduced';
    var played = still;
    var ready = false;
    var gone = false;
    var leave = function () {
      if (gone) return;
      gone = true;
      root.classList.add('splash-out');
      setTimeout(function () {
        var splash = document.getElementById('splash');
        if (splash) splash.remove();
        root.classList.remove('splash', 'splash-out');
      }, still ? 220 : 340);
    };
    document.addEventListener('animationend', function (e) {
      if (e.animationName !== 'splash-glint') return;
      played = true;
      if (ready) leave();
    });
    addEventListener('splash:ready', function () {
      ready = true;
      if (played) leave();
    });
    // The frame after the splash's own first paint: rAF runs before a frame, so the second one is
    // the first moment the mark is known to have been on screen. `still` plays nothing at all, which
    // is also how reduced motion is honoured (the keyframe rules are the more specific ones).
    var going = false;
    var go = function () {
      if (going) return;
      going = true;
      if (!still) root.classList.add('splash-go');
      // From here, not from boot: a slow start must not eat the move.
      setTimeout(leave, 1500);
    };
    requestAnimationFrame(function () {
      requestAnimationFrame(go);
    });
    // Should frames be starved (the app opened into the background), start anyway: the splash can
    // never be left up without a way out.
    setTimeout(go, 400);
  } else {
    addEventListener('DOMContentLoaded', function () {
      var splash = document.getElementById('splash');
      if (splash) splash.remove();
    });
  }
} catch (e) {}
