import { GOOPS_MARK_PATH } from "@/components/brand/goops-mark-path";

/**
 * Start-up splash. Server-safe and self-contained: the CSS below is inlined in the
 * root layout so it paints with the first bytes of <body>, before globals.css loads.
 * Colours are the --rail-logo-fg values (light #0b1f3b, dark #ffffff) on #e8edf2 / #071428.
 * Motion tokens: 300ms ease-out in (MOTION.slowMs), 250ms ease-in out (MOTION.baseMs).
 */

/** Same rule as next-themes (attribute="class", defaultTheme "system"); safe to run twice. */
export const THEME_BOOTSTRAP_SCRIPT = `(function(){try{var t=localStorage.getItem('theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var e=document.documentElement;e.classList.remove('light','dark');e.classList.add(d?'dark':'light');e.style.colorScheme=d?'dark':'light';}catch(_){}})();`;

export const SPLASH_CSS = `
html{background:#e8edf2;color-scheme:light}
html.dark{background:#071428;color-scheme:dark}
@media (prefers-color-scheme:dark){html:not(.light){background:#071428;color-scheme:dark}}
#goops-splash,.goops-splash{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);background:#e8edf2;pointer-events:none}
.goops-lockup{display:flex;flex-direction:column;align-items:center;opacity:0;transform:scale(.98);animation:goops-splash-in 300ms cubic-bezier(0,0,.2,1) forwards}
.goops-row{display:inline-flex;align-items:center;gap:8px}
.goops-row svg{display:block;width:60px;height:32px}
.goops-ops{font-family:var(--font-sans),ui-sans-serif,system-ui,sans-serif;font-weight:700;font-size:24px;line-height:1;letter-spacing:-.025em;color:#0b1f3b}
.goops-bar{position:relative;width:96px;height:2px;margin-top:18px;overflow:hidden;border-radius:2px;background:rgba(11,31,59,.12)}
.goops-bar::after{content:"";position:absolute;top:0;left:0;width:40%;height:100%;background:#006dff;transform:translateX(-100%);animation:goops-splash-bar 1.4s ease-in-out infinite}
html.dark .goops-splash,html.dark #goops-splash{background:#071428}
html.dark .goops-ops{color:#ffffff}
html.dark .goops-bar{background:rgba(255,255,255,.14)}
@media (prefers-color-scheme:dark){html:not(.light):not(.dark) .goops-splash,html:not(.light):not(.dark) #goops-splash{background:#071428}html:not(.light):not(.dark) .goops-ops{color:#ffffff}html:not(.light):not(.dark) .goops-bar{background:rgba(255,255,255,.14)}}
#goops-splash{animation:goops-splash-out 250ms cubic-bezier(.4,0,1,1) 8s forwards}
html[data-goops-ready] #goops-splash{animation-delay:0s}
@keyframes goops-splash-in{to{opacity:1;transform:none}}
@keyframes goops-splash-bar{to{transform:translateX(250%)}}
@keyframes goops-splash-out{to{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){.goops-lockup{animation:none;opacity:1;transform:none}.goops-bar::after{animation:none;width:100%;transform:none;opacity:.55}#goops-splash{animation:goops-splash-out 1ms linear 8s forwards}html[data-goops-ready] #goops-splash{animation-delay:0s}}
@media print{#goops-splash,.goops-splash{display:none}}
`.trim();

/** Runs right after the first page content is parsed: hide the splash on first content paint, not after hydration. */
export const SPLASH_READY_SCRIPT = `(function(){var d=document.documentElement;requestAnimationFrame(function(){d.dataset.goopsReady='1'})})();`;

function Lockup() {
  return (
    <div className="goops-lockup">
      <span className="goops-row">
        <svg viewBox="0 0 1200 630" fill="none" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="goops-splash-grad" x1="0" y1="315" x2="1200" y2="315" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#0056FC" />
              <stop offset="0.45" stopColor="#00B4F3" />
              <stop offset="0.7" stopColor="#01C7C7" />
              <stop offset="1" stopColor="#01F183" />
            </linearGradient>
          </defs>
          <g transform="translate(0 630) scale(1 -1)">
            <path d={GOOPS_MARK_PATH} fill="url(#goops-splash-grad)" />
          </g>
        </svg>
        <span className="goops-ops">Ops</span>
      </span>
      <span className="goops-bar" />
    </div>
  );
}

/** First paint of a full document load. Hidden by html[data-goops-ready] (set after hydration). */
export function StartupSplashMarkup() {
  return (
    <div id="goops-splash" aria-hidden="true">
      <Lockup />
    </div>
  );
}

/**
 * Route-level splash for loading.tsx files (full loads and the /hub hop). It has no id, so the
 * html[data-goops-ready] rule never hides it: it shows while the route suspends and unmounts after.
 */
export function GoOpsSplash() {
  return (
    <div className="goops-splash" role="status" aria-busy="true">
      <span className="sr-only">Loading GoOps</span>
      <div aria-hidden="true">
        <Lockup />
      </div>
    </div>
  );
}
