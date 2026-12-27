# Mobile meeting verification

The [portrait Flow](flow.png), [portrait Dual](dual-390.png) and [landscape Dual](dual-820.png) screenshots use a synthetic microphone, a mock provider, and fictional speaker names. The private visual reference required authentication, so the implementation follows the written brief.

- `apps/web/index.html` and `apps/web/src/styles.css` handle safe areas, the setup screen, landscape controls, sheets and caption layouts.
- `apps/web/src/main.ts` keeps a single transport while switching views, flipping or swapping panes and entering fullscreen. Scrollback is independent for each Dual channel. Elapsed time uses the meeting start time and includes pauses.
- `apps/web/src/standalone.ts` tests credentials with an empty Soniox stream and retains speaker corrections across revisions. `apps/server/src/export.ts` limits SRT to timed original speech.
- `tests/browser.smoke.ts` exercises host, viewer and standalone workflows, including delayed translations, display changes, fallback fullscreen, key removal and permission errors. `tests/core.test.ts` checks translation exclusion from SRT.

Run the commands in the repository README with Node 22.12 or newer. The browser tests require Playwright browsers and a working audio backend. A virtual PulseAudio sink works on headless Linux.

## Field checks before release

On physical Android Chrome and iOS Safari, verify permission prompts, audio interruptions, screen rotation, safe areas, fullscreen exit, and simultaneous touch scrolling by opposite readers. With a separately authorized Soniox key, verify empty-stream authentication, quota errors, streaming accuracy, delayed translation and speaker attribution during German, French and Spanish language changes. No live provider credentials are used by the browser tests.
