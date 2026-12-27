# Mobile meeting verification

The interface follows the supplied offline prototype (revision `52e1c9fd98fb6c05f4748883d9f81839f3708c47`). The production app uses microphone levels and provider events. Provider & privacy opens automatically when a key is required.

Screenshots with synthetic audio and fictional speakers show [setup](setup.png), [Flow](flow.png), [Stage](stage.png), [portrait Dual](dual-390.png), [landscape Dual](dual-820.png) and [meeting options](options.png).

- `apps/web/index.html` and `apps/web/src/styles.css` handle safe areas, the setup screen, landscape controls, sheets and caption layouts.
- `apps/web/src/main.ts` keeps a single transport while switching views, flipping or swapping panes and entering fullscreen. Scrollback is independent for each Dual channel. Elapsed time uses the meeting start time and includes pauses.
- `apps/web/src/standalone.ts` tests credentials with an empty Soniox stream and retains speaker corrections across revisions. `apps/server/src/export.ts` limits SRT to timed original speech.
- `tests/browser.smoke.ts` exercises host, viewer and standalone workflows, including delayed translations, display changes, fallback fullscreen, key removal and permission errors. `tests/core.test.ts` checks translation exclusion from SRT.

Run the commands in the repository README with Node 22.12 or newer. The browser tests require Playwright browsers and a working audio backend. A virtual PulseAudio sink works on headless Linux.

## Field checks before release

On physical Android Chrome and iOS Safari, verify permission prompts, audio interruptions, screen rotation, safe areas, fullscreen exit, and simultaneous touch scrolling by opposite readers. With a separately authorized Soniox key, verify empty-stream authentication, quota errors, streaming accuracy, delayed translation and speaker attribution during German, French and Spanish language changes. No live provider credentials are used by the browser tests.
