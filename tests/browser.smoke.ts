/** Desktop Chromium/Firefox smoke test: synthetic microphone + normalized mock provider.
 * Install with npx playwright install chromium. Never establishes real AI accuracy. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium, firefox } from "playwright";
import { createApp } from "../apps/server/src/app.js";
import type {
  SpeechProvider,
  ProviderCallbacks,
} from "../apps/server/src/providers/speech-provider.js";
import type { Start } from "../packages/shared/protocol.js";
class BrowserMock implements SpeechProvider {
  readonly id = "browser-test-mock";
  connections = 0;
  frames = 0;
  callbacks?: ProviderCallbacks;
  capabilities() {
    return { translation: true, diarization: true, languages: ["bg", "en"] };
  }
  async initialize() {}
  async create(_key: string, options: Start, cb: ProviderCallbacks) {
    this.callbacks = cb;
    this.connections++;
    cb.state("connected");
    return {
      audio: () => {
        this.frames++;
        if (this.frames <= 2) {
          cb.segment({
            id: "source",
            revision: this.frames,
            final: this.frames === 2,
            original: "Здравейте всички.",
            translated: "",
            sourceLanguage: "bg",
            targetLanguage: options.target,
            speakerId: "1",
            startMs: 0,
            endMs: 1000,
            channel: "original",
          });
          cb.segment({
            id: "translation",
            revision: this.frames,
            final: this.frames === 2,
            original: "",
            translated: "Hello everyone. Welcome to our meeting.",
            sourceLanguage: "bg",
            targetLanguage: options.target,
            speakerId: "1",
            channel: "translation",
          });
        }
        return true;
      },
      end: async () => {
        cb.state("ended");
      },
    };
  }
}
const provider = new BrowserMock();
const { app } = await createApp(provider, {
  DATA_DIR: mkdtempSync(join(tmpdir(), "linguaroom-browser-")),
  HOST_PASSWORD: "browser-test-host",
  LOG_LEVEL: "silent",
});
await app.listen({ host: "127.0.0.1", port: 0 });
const address = app.server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
const firefoxTest = process.argv.includes("--firefox");
const browser = firefoxTest
  ? await firefox.launch({
      headless: true,
      firefoxUserPrefs: {
        "media.navigator.streams.fake": true,
        "media.navigator.permission.disabled": true,
        "media.autoplay.default": 0,
      },
    })
  : await chromium.launch({
      headless: true,
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    });
try {
  const context = await browser.newContext({
    permissions: firefoxTest ? [] : ["microphone"],
    viewport: { width: 1440, height: 1100 },
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/?mode=server`);
  page.setDefaultTimeout(15000);
  await page.locator("#password").fill("browser-test-host");
  await page.locator("#sign-in").click();
  await page.locator("#setup-toggle").click();
  await page.locator("#controls").waitFor({ state: "visible" });
  await page.locator("#key").fill("synthetic-test-key");
  await page.check("#save");
  await page.click("#speech > summary");
  await page.click("#devices");
  await page.fill("#name", "Project kickoff");
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator("#start").click();
  await page
    .getByText("Hello everyone. Welcome to our meeting.", { exact: true })
    .waitFor();
  assert.ok(provider.frames >= 1);
  assert.equal(await page.locator("#key").inputValue(), "");
  assert.equal(provider.connections, 1);
  await page.locator("#pause").click();
  await page.waitForFunction(
    () => document.querySelector("#pause")?.textContent === "Resume",
  );
  await page.locator("#pause").click();
  await page.waitForFunction(
    () => document.querySelector("#pause")?.textContent === "Pause",
  );
  const viewerUrl = await page.locator("#share").inputValue();
  const viewer = await context.newPage();
  await viewer.goto(viewerUrl);
  await viewer
    .getByText("Hello everyone. Welcome to our meeting.", { exact: true })
    .waitFor();
  assert.equal(await viewer.locator("#controls").isVisible(), false);
  assert.equal(
    await viewer.locator(".caption-meta button").first().isDisabled(),
    true,
  );
  assert.equal(provider.connections, 1);
  await page.screenshot({
    path: "/tmp/linguaroom-desktop.png",
    fullPage: true,
  });
  await viewer.setViewportSize({ width: 390, height: 844 });
  await viewer.screenshot({
    path: "/tmp/linguaroom-mobile.png",
    fullPage: true,
  });
  assert.equal(
    await viewer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  const caption = (id: string, text: string, revision = 1) =>
    provider.callbacks!.segment({
      id,
      revision,
      final: true,
      original: "",
      translated: text,
      targetLanguage: "en",
      sourceLanguage: "bg",
      speakerId: "1",
      channel: "translation",
    });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator("#captions .caption-meta button").first().click();
  await page.fill("#speaker-name", "Alex Lee");
  await page.click("#speaker .primary");
  await page
    .locator("#captions button")
    .first()
    .filter({ hasText: "Alex Lee" })
    .waitFor();
  await page.click("#pause");
  await page.locator("#app.paused").waitFor();
  for (const mode of ["Flow", "Stage", "Dual"]) {
    await page.locator("nav").getByText(mode).click();
    await page.screenshot({ path: `/tmp/meeting-${mode}.png` });
  }
  assert.equal(await page.isVisible("#swap"), false);
  await page.click("#flip");
  await page.screenshot({ path: "/tmp/meeting-flipped.png" });
  await page.click("#setup-toggle");
  await page.screenshot({ path: "/tmp/meeting-options.png" });
  await page.click("#manage");
  await page.locator("#people-list").getByText("Alex Lee").waitFor();
  await page.keyboard.press("Escape");
  await page.click("#flip");
  await page.locator("nav").getByText("Flow").click();
  await page.click("#pause");
  await page.locator("#app.paused").waitFor({ state: "detached" });
  for (const [language, text] of [
    ["de", "Guten Morgen!"],
    ["fr", "On commence ?"],
    ["es", "Sí, adelante."],
  ]) {
    provider.callbacks!.segment({
      id: language,
      revision: 1,
      final: true,
      original: text,
      translated: "",
      targetLanguage: "en",
      sourceLanguage: language,
      speakerId: "1",
      channel: "original",
    });
    await page.locator("#captions").getByText(text).waitFor();
  }
  caption("late", "Good morning! Shall we start?");
  await page.locator('[data-segment="late"]').waitFor();
  await page.screenshot({ path: "/tmp/flow.png" });
  await page.click("#full");
  await page.click("#full");
  assert.ok(await page.isVisible("nav"));
  await page.evaluate(() =>
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      configurable: true,
      value: Promise.reject.bind(Promise, new Error("blocked")),
    }),
  );
  const tab = async (name: string) =>
    page.locator("nav").getByText(name).click();
  for (const view of ["Flow", "Stage", "Dual"]) {
    await tab(view);
    if (view === "Dual") await page.click("#flip");
    for (const [width, height] of [
      [390, 800],
      [820, 390],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      assert.equal(await page.inputValue("#target"), "en");
      assert.ok(await page.isDisabled("#target"));
      if (view === "Dual") {
        const top = page.locator("#pane-original"),
          bottom = page.locator("#pane-translation");
        assert.ok(
          (await top.boundingBox())!.y < (await bottom.boundingBox())!.y,
        );
        assert.match(
          await top.evaluate((e) => getComputedStyle(e).transform),
          /^matrix\(-1/,
        );
        assert.equal(
          await bottom.evaluate((e) => getComputedStyle(e).transform),
          "none",
        );
        if (width > height) {
          const options = await page.locator("#setup-toggle").boundingBox();
          assert.ok(
            options &&
              options.x + options.width <= (await top.boundingBox())!.x,
          );
        }
        if (width !== 320)
          await page.screenshot({ path: `/tmp/dual-${width}.png` });
      }
      await page.click("#full");
      assert.equal(await page.isVisible("nav"), false);
      for (const selector of [
        "#full",
        "#prefs",
        "#pause",
        "#stop",
        "#status",
      ]) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(
          box &&
            box.y >= 0 &&
            box.y + box.height <= height &&
            box.x >= 0 &&
            box.x + box.width <= width,
          selector,
        );
      }
      await page.keyboard.press("Escape");
      assert.ok(await page.isVisible("nav"));
      assert.ok(await page.locator("#full:focus").count());
    }
  }
  await page.click("#swap");
  assert.ok(await page.isVisible("#pane-translation.first"));
  await page.click("#prefs");
  await page.uncheck("#original");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#flip"), false);
  assert.equal(
    await page
      .locator("#pane-translation")
      .evaluate((e) => getComputedStyle(e).transform),
    "none",
  );
  await page.click("#prefs");
  await page.check("#original");
  await page.locator("#size").press("End");
  await page.keyboard.press("Escape");
  await page.click("#flip");
  await page.setViewportSize({ width: 820, height: 390 });
  assert.equal(
    (await page.locator("#pane-original").boundingBox())!.y,
    (await page.locator("#pane-translation").boundingBox())!.y,
  );
  assert.equal(provider.connections, 1);
  await tab("Flow");
  for (let i = 0; i < 40; i++)
    caption(
      `scroll-${i}`,
      `Scrolling caption ${i}. More conversation to read.`,
    );
  for (const [index, target] of [page, viewer].entries()) {
    await target.locator('[data-segment="scroll-39"]').waitFor();
    await target.waitForFunction(() => {
      const area = document.querySelector("#captions")!;
      return area.scrollHeight - area.clientHeight - area.scrollTop <= 2;
    });
    await target.locator("#captions").evaluate((area) => {
      area.scrollTop = (area.scrollHeight - area.clientHeight) / 2;
    });
    await target.locator("#scroll-to-bottom").waitFor({ state: "visible" });
    const anchor = await target.locator("#captions").evaluate((area) => {
      const top = area.getBoundingClientRect().top;
      const row = Array.from(
        area.querySelectorAll<HTMLElement>("[data-segment]"),
      ).find(
        (item) => !item.hidden && item.getBoundingClientRect().bottom > top,
      )!;
      return {
        id: row.dataset.segment!,
        offset: row.getBoundingClientRect().top - top,
      };
    });
    caption(
      "scroll-0",
      "An earlier caption has been revised. ".repeat(20 + index * 20),
      2 + index,
    );
    caption(
      `scroll-update-${index}`,
      "New captions must not pull a reader down.",
    );
    await target.locator(`[data-segment="scroll-update-${index}"]`).waitFor();
    const offset = await target.locator("#captions").evaluate((area, id) => {
      const row = Array.from(
        area.querySelectorAll<HTMLElement>("[data-segment]"),
      ).find((item) => item.dataset.segment === id)!;
      return row.getBoundingClientRect().top - area.getBoundingClientRect().top;
    }, anchor.id);
    assert.ok(
      Math.abs(offset - anchor.offset) <= 2,
      "Incoming captions and revisions must preserve the reader's position",
    );
    await target.getByRole("button", { name: "Scroll to bottom" }).click();
    await target.locator("#scroll-to-bottom").waitFor({ state: "hidden" });
    caption(`scroll-follow-${index}`, "Following the newest captions again.");
    await target.locator(`[data-segment="scroll-follow-${index}"]`).waitFor();
    assert.ok(
      await target
        .locator("#captions")
        .evaluate(
          (area) => area.scrollHeight - area.clientHeight - area.scrollTop <= 2,
        ),
      "Jumping to the bottom must resume following new captions",
    );
  }
  await tab("Dual");
  await page.click("#flip");
  await page.locator("#dualtranslation").evaluate((e) => (e.scrollTop = 100));
  await page.locator("#dualtranslation-live").waitFor();
  caption("another", "Follow independently. ".repeat(30));
  await page.locator('#dualtranslation [data-segment="another"]').waitFor();
  assert.equal(
    await page.locator("#dualtranslation").evaluate((e) => e.scrollTop),
    100,
  );
  await page.click("#dualtranslation-live");
  await page.click("#setup-toggle");
  await page.click("#settings-button");
  await page.getByText("Sharing & diagnostics").click();
  await page.click("#rotate");
  await viewer.getByText(/Access expired or revoked/).waitFor();
  await page.click(".close-settings");
  await page.locator("#stop").click();
  await page
    .getByText("Meeting ended. API key reference discarded.", { exact: true })
    .waitFor();
  await page.click("#setup-toggle");
  await page.click("#settings-button");
  await page.click("#saved");
  const savedLink = page.locator("#saved-list a");
  await savedLink.waitFor();
  const savedResponse = await context.request.get(
    new URL((await savedLink.getAttribute("href"))!, origin).href,
  );
  assert.equal((await savedResponse.json()).name, "Project kickoff");
  await page.click("#saved-list button");
  await savedLink.waitFor({ state: "detached" });
  await page.click("#logout");
  await page.locator("#sign-in").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Browser smoke passed: fake microphone AudioWorklet, PCM relay, captions, pause/resume, read-only viewer, mobile layout, stop; no Soniox call.",
  );
  await context.close();
  const standaloneContext = await browser.newContext({
    permissions: firefoxTest ? [] : ["microphone"],
    viewport: { width: 390, height: 844 },
  });
  // Exercise standalone capture with a stalled native audio engine.
  await standaloneContext.addInitScript(() => {
    const stats = window as typeof window & {
      audioContextCount: number;
      forceAudioStall: boolean;
      holdAudioClose?: boolean;
    };
    stats.audioContextCount = 0;
    // Simulate a stalled native engine that only recovers after it is closed.
    // This checks the recovery flow, not the actual Android audio backend.
    let captureGranted = false;
    stats.forceAudioStall = true;
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      captureGranted = true;
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          captureGranted = false;
          stop();
        };
      }
      return stream;
    };
    const NativeContext = window.AudioContext;
    window.AudioContext = class extends NativeContext {
      private blocked = false;
      resume() {
        if (stats.forceAudioStall) this.blocked = true;
        if (!captureGranted || this.blocked) return new Promise<void>(() => {});
        return super.resume();
      }
      close() {
        stats.forceAudioStall = false;
        const closed = super.close();
        return stats.holdAudioClose
          ? closed.then(() => new Promise<void>(() => {}))
          : closed;
      }
      constructor(...options: ConstructorParameters<typeof AudioContext>) {
        super(...options);
        stats.audioContextCount++;
      }
    };
  });
  let standaloneConnections = 0;
  await standaloneContext.routeWebSocket(
    "wss://stt-rt.soniox.com/transcribe-websocket",
    (ws) => {
      standaloneConnections++;
      let pair = false;
      let replied = false;
      let configured = false;
      ws.onMessage((message) => {
        if (message === "") {
          ws.send(JSON.stringify({ finished: true }));
          ws.close();
        } else if (typeof message === "string") {
          const config = JSON.parse(message);
          if (config.type === "keepalive") return;
          assert.equal(config.audio_format, "pcm_s16le");
          assert.equal(config.sample_rate, 16000);
          assert.equal(config.num_channels, 1);
          pair = config.translation.type === "two_way";
          if (pair)
            assert.deepEqual(config.translation, {
              type: "two_way",
              language_a: "de",
              language_b: "bg",
            });
          configured = true;
        } else if (!replied) {
          assert.ok(
            configured,
            "Provider must receive configuration before PCM audio",
          );
          assert.equal(
            Buffer.from(message).byteLength,
            3200,
            "Each frame must be 100 ms of 16 kHz mono PCM",
          );
          replied = true;
          if (pair) {
            const token = { is_final: true, speaker: "1" };
            ws.send(
              JSON.stringify({
                tokens: [
                  { ...token, text: "Hallo", language: "de" },
                  {
                    ...token,
                    text: "Здравей",
                    language: "bg",
                    source_language: "de",
                    translation_status: "translation",
                  },
                  { ...token, text: "Благодаря", language: "bg" },
                  { ...token, text: "<end>" },
                ],
              }),
            );
            setTimeout(
              () =>
                ws.send(
                  JSON.stringify({
                    tokens: [
                      {
                        ...token,
                        text: "Danke",
                        language: "de",
                        source_language: "bg",
                        translation_status: "translation",
                      },
                      { ...token, text: "<end>" },
                    ],
                  }),
                ),
              150,
            );
            return;
          }
          setTimeout(
            () =>
              ws.send(
                JSON.stringify({
                  total_audio_proc_ms: 1000,
                  tokens: [
                    {
                      text: "Hello locally.",
                      is_final: true,
                      speaker: "1",
                      language: "en",
                      start_ms: 0,
                      end_ms: 1000,
                    },
                    { text: "<end>", is_final: true },
                    {
                      text: "Hola localmente.",
                      is_final: true,
                      speaker: "1",
                      language: "es",
                      translation_status: "translation",
                    },
                    { text: "<end>", is_final: true },
                  ],
                }),
              ),
            1500,
          );
        }
      });
    },
  );
  const device = await standaloneContext.newPage();
  device.on("dialog", (dialog) => dialog.accept());
  const startStalled = async () => {
    if (await device.locator("#new").isVisible())
      await device.locator("#new").click();
    await device.evaluate(() => {
      (window as typeof window & { forceAudioStall: boolean }).forceAudioStall =
        true;
    });
    await device.locator("#start").click();
    await device
      .getByText("Activating microphone audio…", { exact: true })
      .waitFor();
    assert.equal(await device.locator("#stop").isEnabled(), true);
    assert.equal(await device.locator("#restart-microphone").isVisible(), true);
    for (const selector of ["#restart-microphone", "#stop"]) {
      const bounds = await device.locator(selector).boundingBox();
      const viewport = device.viewportSize()!;
      assert.ok(
        bounds &&
          bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= viewport.width &&
          bounds.y + bounds.height <= viewport.height,
        "Startup controls must fit the viewport",
      );
    }
  };

  const standaloneErrors: string[] = [];
  const apiRequests: string[] = [];
  device.on("pageerror", (error) => standaloneErrors.push(error.message));
  device.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/"))
      apiRequests.push(request.url());
  });
  await device.goto(origin);
  device.setDefaultTimeout(15500);
  assert.ok(await device.isVisible("#key"));
  assert.equal(await device.inputValue("#target"), "en");
  await device
    .locator("summary")
    .filter({ hasText: "Provider & privacy" })
    .click();
  await device.screenshot({ path: "/tmp/meeting-setup.png" });
  for (const viewport of [
    { width: 568, height: 280 },
    { width: 844, height: 390 },
  ]) {
    await device.setViewportSize(viewport);
    assert.ok(
      await device
        .locator("#captions")
        .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      "Idle landscape captions should not scroll",
    );
    await device.locator("#setup-toggle").click();
    const settings = await device.locator("#controls").boundingBox();
    assert.ok(
      settings &&
        settings.y >= 0 &&
        settings.y + settings.height <= viewport.height,
      "Settings dialog stays within landscape viewport",
    );
  }
  await device.setViewportSize({ width: 390, height: 844 });

  assert.equal(await device.locator("#login").isVisible(), false);
  const initialDiagnostics = JSON.parse(
    (await device.locator("#diagnostics").textContent()) ?? "{}",
  );
  assert.ok(initialDiagnostics.build);
  assert.equal(initialDiagnostics.capture.contextState, "closed");
  assert.equal(initialDiagnostics.capture.startCount, 0);
  await device.locator("#setup-toggle").click();
  await device.click("#speech > summary");
  await device.locator("#microphone-test summary").click();
  for (const captureMode of ["default", "meeting"]) {
    await device.locator("[data-mode]").selectOption(captureMode);
    await device
      .getByRole("button", { name: "1. Open microphone", exact: true })
      .click();
    await device
      .getByText(
        "Microphone opened. Speak, then tap 2. Test audio processing.",
        { exact: true },
      )
      .waitFor();
    assert.equal(
      standaloneConnections,
      0,
      "Local mic test must not contact Soniox",
    );
    assert.equal(await device.locator("#start").isDisabled(), true);
    const before = JSON.parse(
      (await device.locator("[data-results]").textContent())!,
    );
    assert.equal(
      before.contextState,
      undefined,
      "Capture test must not create an audio engine",
    );
    assert.equal(before.trackState, "live");
    await device.evaluate(() => {
      (window as typeof window & { forceAudioStall: boolean }).forceAudioStall =
        true;
    });
    await device
      .getByRole("button", { name: "2. Test audio processing", exact: true })
      .click();
    await device.waitForFunction(
      () =>
        JSON.parse(document.querySelector("[data-results]")!.textContent!)
          .contextStateBeforeResume !== undefined,
    );
    await device
      .getByRole("button", { name: "Restart microphone test", exact: true })
      .click();
    await device
      .getByText("Microphone test detected audio samples.", {
        exact: true,
      })
      .waitFor();
    await device.waitForFunction(() => {
      const probe = JSON.parse(
        document.querySelector("[data-results]")!.textContent!,
      );
      return (
        probe.nativeBytes > 0 &&
        probe.peakLevel > 0 &&
        probe.audioTimeSeconds > 0
      );
    });
    await device
      .getByRole("button", { name: "Stop test", exact: true })
      .click();
    assert.equal(await device.locator("#start").isEnabled(), true);
    assert.ok(
      (await device.locator("[data-results]").textContent())!.includes(
        '"stopped": true',
      ),
    );
  }
  assert.equal(standaloneConnections, 0);
  await device.locator("#microphone-test summary").click();
  await device.click("#devices");
  await device.locator("#key").fill("synthetic-personal-key");
  await device.check("#remember-key");
  await device.uncheck("#remember-key");
  assert.equal(
    await device.evaluate(() => localStorage.getItem("linguaroom.soniox-key")),
    null,
  );
  await device.locator("#remember-key").check();
  await device.reload();
  await device.locator("#setup-toggle").click();
  assert.equal(
    await device.locator("#key").inputValue(),
    "synthetic-personal-key",
  );

  await startStalled();
  await device.setViewportSize({ width: 844, height: 390 });
  for (const selector of ["#restart-microphone", "#stop"]) {
    const bounds = await device.locator(selector).boundingBox();
    assert.ok(
      bounds &&
        bounds.x >= 0 &&
        bounds.x + bounds.width <= 844 &&
        bounds.y + bounds.height <= 390,
      "Startup controls must fit landscape",
    );
  }
  await device.setViewportSize({ width: 390, height: 844 });
  await device.locator("#stop").click();
  await device.getByText("Startup stopped.", { exact: true }).waitFor();
  assert.equal(await device.locator("#start").isEnabled(), true);
  assert.equal(await device.locator("#restart-microphone").isVisible(), false);
  assert.equal(standaloneConnections, 0);
  await startStalled();
  await device.evaluate(() => {
    (window as typeof window & { holdAudioClose: boolean }).holdAudioClose =
      true;
  });
  await device.locator("#restart-microphone").click();
  await device.locator("#stop").click();
  await device.getByText("Startup stopped.", { exact: true }).waitFor();
  await device.evaluate(() => {
    (window as typeof window & { holdAudioClose: boolean }).holdAudioClose =
      false;
  });
  assert.equal(await device.locator("#restart-microphone").isVisible(), false);
  assert.equal(await device.locator("#start").isEnabled(), true);
  assert.equal(
    standaloneConnections,
    0,
    "Stop during reset must prevent the queued restart",
  );
  await startStalled();
  const contextCountBeforeDeadline = await device.evaluate(
    () =>
      (window as typeof window & { audioContextCount: number })
        .audioContextCount,
  );
  await device
    .getByText(
      "Startup stopped after 10 seconds. Tap Start meeting to try again.",
      { exact: true },
    )
    .waitFor();
  assert.equal(await device.locator("#start").isEnabled(), true);
  assert.equal(
    await device.evaluate(
      () =>
        (window as typeof window & { audioContextCount: number })
          .audioContextCount,
    ),
    contextCountBeforeDeadline,
    "The deadline must stop, never retry automatically",
  );
  assert.equal(standaloneConnections, 0);
  await startStalled();
  await device.locator("#restart-microphone").click();
  await device
    .getByText("Microphone connected. Waiting for Soniox to process audio…", {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await device.locator("#state").textContent(),
    "Waiting for audio",
  );
  await device.getByText("Hola localmente.", { exact: true }).waitFor();
  await device
    .getByText("Meeting live. Audio is being processed by Soniox.", {
      exact: true,
    })
    .waitFor();
  await device.locator("#setup-toggle").click();
  await device.click("#settings-button");
  const diagnostics = JSON.parse(
    (await device.locator("#diagnostics").textContent()) ?? "{}",
  );
  assert.ok(diagnostics.capture.receivedChunks > 0);
  assert.equal(diagnostics.capture.contextState, "running");
  assert.equal(await device.locator("#restart-microphone").isVisible(), false);
  assert.ok(diagnostics.provider.audioBytesSent > 0);
  assert.equal(diagnostics.provider.processedAudioMs, 1000);
  await device.locator(".close-settings").click();
  assert.equal(await device.locator("#controls").isVisible(), false);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await device.setViewportSize(viewport);
    assert.equal(
      await device.evaluate(
        () =>
          document.documentElement.scrollHeight <= innerHeight &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const captions = await device.locator("#captions").boundingBox();
    await device.screenshot({ path: `/tmp/linguaroom-${viewport.width}.png` });
    assert.ok(
      captions &&
        captions.height > 40 &&
        captions.y + captions.height <= viewport.height,
    );
  }
  // The document can fit while nested captions still overflow unnecessarily.
  // Check the short conversation itself, plus visible transport/export controls.
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 740, height: 360 },
    { width: 667, height: 320 },
    { width: 568, height: 280 },
    { width: 932, height: 430 },
  ]) {
    await device.setViewportSize(viewport);
    const fit = await device.evaluate(() => {
      const captions = document.querySelector<HTMLElement>("#captions")!;
      const visible = [
        "header",
        ".caption-tools",
        "#exports",
        ".transport",
        "#captions",
      ].every((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return (
          rect.x >= 0 &&
          rect.y >= 0 &&
          rect.right <= innerWidth + 1 &&
          rect.bottom <= innerHeight + 1
        );
      });
      const transport = document
        .querySelector(".transport")!
        .getBoundingClientRect();
      const exportsFit = Array.from(
        document.querySelector("#exports")!.children,
      ).every((child) => child.getBoundingClientRect().right < transport.left);
      return {
        visible,
        exportsFit,
        overflow: captions.scrollHeight - captions.clientHeight,
        documentOverflow: document.documentElement.scrollHeight - innerHeight,
      };
    });
    await device.screenshot({
      path: `/tmp/linguaroom-landscape-${viewport.width}.png`,
    });
    assert.ok(
      fit.visible,
      `Controls outside landscape viewport ${JSON.stringify(viewport)}`,
    );
    assert.ok(
      fit.overflow <= (firefoxTest ? 2 : 1),
      `Short captions scroll unnecessarily at ${JSON.stringify(viewport)}: ${JSON.stringify(fit)}`,
    );
    assert.ok(fit.documentOverflow <= 1);
    assert.ok(
      fit.exportsFit,
      `Exports overlap meeting buttons at ${JSON.stringify(viewport)}`,
    );
  }
  // Growing transcripts scroll inside their area; the bottom controls stay fixed.
  await device.evaluate(() => {
    const captions = document.querySelector("#captions")!;
    const caption = captions.querySelector("article")!;
    for (let i = 0; i < 30; i++) captions.append(caption.cloneNode(true));
  });
  assert.ok(
    await device
      .locator("#captions")
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  );
  const stopBounds = await device.locator("#stop").boundingBox();
  assert.ok(stopBounds && stopBounds.y + stopBounds.height <= 430);
  await device.evaluate(() => {
    const captions = document.querySelector("#captions")!;
    Array.from(captions.children)
      .slice(2)
      .forEach((child) => child.remove());
  });
  const download = device.waitForEvent("download");
  await device.click("#setup-toggle");
  await device.locator("#export").click();
  await device.getByRole("link", { name: "TXT", exact: true }).click();
  assert.equal((await download).suggestedFilename(), "linguaroom.txt");
  await device.keyboard.press("Escape");
  await device.screenshot({ path: "/tmp/linguaroom-standalone-desktop.png" });
  await device.setViewportSize({ width: 390, height: 844 });
  await device.screenshot({ path: "/tmp/linguaroom-standalone-mobile.png" });
  await device.locator("#pause").click();
  await device.waitForFunction(
    () => document.querySelector("#pause")?.textContent === "Resume",
  );
  await device.locator("#pause").click();
  await device.waitForFunction(
    () => document.querySelector("#pause")?.textContent === "Pause",
  );
  await device.locator("#stop").click();
  await device
    .getByText("Meeting ended. Export your transcript before closing.", {
      exact: true,
    })
    .waitFor();
  for (const reload of [...Array<boolean>(10).fill(false), true]) {
    if (reload) await device.reload();
    await startStalled();
    await device.locator("#restart-microphone").click();
    await device
      .getByText("Meeting live. Audio is being processed by Soniox.", {
        exact: true,
      })
      .waitFor();
    await device.getByText("Hola localmente.", { exact: true }).waitFor();
    const recovered = JSON.parse(
      (await device.locator("#diagnostics").textContent()) ?? "{}",
    );
    assert.equal(recovered.capture.contextState, "running");
    assert.equal(
      await device.locator("#restart-microphone").isVisible(),
      false,
    );
    await device.locator("#stop").click();
    await device
      .getByText("Meeting ended. Export your transcript before closing.", {
        exact: true,
      })
      .waitFor();
  }
  assert.equal(standaloneConnections, 12);
  await device.click("#new");
  await device.check("#two-way");
  assert.equal(await device.inputValue("#target"), "");
  await device.click("#start");
  assert.equal(standaloneConnections, 12);
  assert.equal(await device.inputValue("#first-language"), "en");
  await device.selectOption("#first-language", "de");
  assert.equal(
    await device.locator('#target option[value="de"]:disabled[hidden]').count(),
    1,
  );
  await device.selectOption("#target", "en");
  await device.selectOption("#first-language", "en");
  assert.equal(await device.inputValue("#target"), "");
  await device.selectOption("#first-language", "de");
  await device.selectOption("#target", "bg");
  await device.click("#start");
  assert.ok(await device.isDisabled("#first-language"));
  await device
    .locator("#captions")
    .getByText("Danke", { exact: true })
    .waitFor();
  assert.equal(await device.textContent("#language"), "German ↔ Bulgarian");
  assert.ok(await device.isDisabled("#two-way"));
  await device.locator("nav").getByText("Stage").click();
  assert.equal(await device.textContent("#stagetranslation p"), "Danke");
  await device.locator("nav").getByText("Dual").click();
  assert.deepEqual(await device.locator("#dualoriginal p").allTextContents(), [
    "Hallo",
    "Danke",
  ]);
  assert.deepEqual(
    await device.locator("#dualtranslation p").allTextContents(),
    ["Здравей", "Благодаря"],
  );
  assert.equal(await device.textContent("#pane-original h3"), "German");
  await device.click("#flip");
  await device.click("#swap");
  assert.equal(await device.textContent("#dual .first h3"), "Bulgarian");
  await device.click("#pause");
  await device.locator("#app.paused").waitFor();
  await device.screenshot({ path: "/tmp/two-way.png" });
  assert.equal(standaloneConnections, 13);
  await device.click("#stop");
  await device.locator("#new").waitFor();
  assert.ok(await device.isVisible("#end-export"));
  await device.locator("#setup-toggle").click();
  await device.click("#settings-button");
  if (!(await device.isVisible("#clear-key")))
    await device
      .locator("summary")
      .filter({ hasText: "Provider & privacy" })
      .click();
  await device.locator("#clear-key").click();
  await device.click(".close-settings");
  await device.click("#new");
  assert.equal(await device.isChecked("#two-way"), false);
  assert.equal(await device.inputValue("#first-language"), "en");
  assert.equal(await device.isVisible("#first-language"), false);
  assert.equal(await device.inputValue("#target"), "en");
  await device.selectOption("#target", "fr");
  assert.equal(await device.inputValue("#target"), "fr");
  await device.fill("#key", "synthetic-rejected-key");
  await device.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Microphone denied", "NotAllowedError");
    };
  });
  await device.click("#start");
  await device.getByText("Microphone denied", { exact: true }).waitFor();
  await device.routeWebSocket(
    "wss://stt-rt.soniox.com/transcribe-websocket",
    (ws) => ws.onMessage(() => ws.send(JSON.stringify({ error_code: 401 }))),
  );
  await device.click("#setup-toggle");
  await device.click("#test");
  await device
    .locator("#notice")
    .filter({ hasText: "Soniox connection failed" })
    .waitFor();
  assert.equal(
    await device.evaluate(() => localStorage.getItem("linguaroom.soniox-key")),
    null,
  );
  assert.deepEqual(apiRequests, []);
  await device.route("https://shared.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Shared server" }),
  );
  await device.getByText("Shared server (optional)").click();
  await device.fill("#server-url", "https://shared.example/");
  await device.click("#open-server");
  await device.waitForURL("https://shared.example/?mode=server");
  assert.deepEqual(standaloneErrors, []);
  await standaloneContext.close();
  console.log(
    "Standalone smoke passed: activation deliberately stalled until engine close, manual Restart microphone recovery, cancellable Stop and ten-second deadline, PCM startup order, processing confirmation, pause/resume, ten same-page restarts and reload, direct mocked Soniox, remembered key/removal, local export, no backend calls, mobile/landscape/desktop viewport fit.",
  );
} finally {
  await browser.close();
  await app.close();
}
