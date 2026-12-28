import "./styles.css";
import { StandaloneSession } from "./standalone";
import { exportTranscript } from "../../server/src/export";
import {
  languages,
  startSchema,
  type Snapshot,
  type RoomEvent,
} from "../../../packages/shared/protocol";
import { Microphone, abortable } from "./audio/microphone";
import { microphoneTest } from "./audio/microphone-test";
const viewer = location.pathname === "/viewer";
const standalone =
  !viewer && new URLSearchParams(location.search).get("mode") !== "server";
const viewerToken = location.hash.slice(1);
if (viewer) history.replaceState(null, "", location.pathname);
let room: Snapshot | null = null;
let socket: WebSocket | undefined;
let intentional = false;
let paused = false;
let capturing = false;
let changingCapture = false;
let testingMicrophone = false;
let testingProvider = false;
let startupController: AbortController | undefined;
let startupTask: Promise<void> | undefined;
let resettingMicrophone = false;
let captureCommand = 0;
let authenticated = false;
let serverKey = false;
const mic = new Microphone();
const local = new StandaloneSession(
  (snapshot) => {
    room = snapshot;
    render();
  },
  notice,
  () => {
    capturing = false;
    changingCapture = true;
    void mic.stop().finally(() => {
      changingCapture = false;
      render();
    });
  },
);
const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = /* HTML */ `<header>
    <a class="brand" href="/"
      ><svg aria-hidden="true" width="27" height="27" viewBox="0 0 28 28">
        <rect width="28" height="28" rx="9" fill="#16273b" />
        <path
          d="M7 12v5m3-8v10m4-13v16m4-13v10m3-7v4"
          fill="none"
          stroke="white"
          stroke-linecap="round"
          stroke-width="1.4"
        /></svg
      >LinguaRoom</a
    >
    <div class="header-actions">
      <button id="theme" aria-label="Toggle theme">
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20">
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          />
          <path fill="currentColor" d="M10 2a8 8 0 0 0 0 16Z" />
        </svg>
      </button>
    </div>
  </header>
  <main>
    <div id="notice" role="status" aria-live="polite"></div>
    <section id="login" class="panel" ${viewer ? "hidden" : ""}>
      <h2>Host access</h2>
      <p>
        Enter the login code shown in the server console, or your configured
        host password.
      </p>
      <label
        >Host login code<input
          id="password"
          type="password"
          autocomplete="current-password" /></label
      ><button id="sign-in" class="primary">Unlock host controls</button>
    </section>
    <dialog id="controls" class="panel" aria-label="Meeting settings" hidden>
      <div class="greetings" aria-hidden="true">
        <span lang="de">Hallo!</span><span lang="fr">Bonjour!</span
        ><span lang="es">¡Hola!</span>
      </div>
      <h2>New meeting</h2>
      <p class="intro">
        LinguaRoom detects each speaker’s language automatically. Choose one
        translation language for this meeting.
      </p>
      <label
        >Session name<input id="name" value="My meeting" maxlength="100"
      /></label>
      <label class="check" id="direction"
        ><input id="two-way" type="checkbox" />Two-way translation</label
      >
      <label id="first-language-field" hidden
        >First language<select id="first-language"></select
      ></label>
      <label
        ><span id="target-label">Translate into</span
        ><select id="target" required></select
      ></label>
      <details id="speech">
        <summary>Microphone &amp; speech</summary>
        <label
          >Microphone<select id="device">
            <option value="">Default microphone</option>
          </select></label
        ><button id="devices">Refresh microphones</button
        ><label
          >Input level<meter id="meter" min="0" max="1" value="0"></meter
        ></label>
        <label class="check"
          ><input id="diarization" type="checkbox" checked />Identify
          speakers</label
        ><label class="check"
          ><input id="endpoint" type="checkbox" checked />Detect pauses</label
        >
      </details>
      <div class="button-row">
        <button id="start" class="primary">Start meeting</button
        ><button id="pause" disabled>Pause</button
        ><button id="stop" disabled>Stop</button>
      </div>
      <details open>
        <summary>Provider & privacy</summary>
        <label
          >Soniox API key<input
            id="key"
            type="password"
            autocomplete="off"
            placeholder="Kept in memory for this session"
        /></label>
        <div class="button-row">
          <button id="clear-key">Clear key</button
          ><button id="test">Test connection</button>
        </div>
        <label class="check"
          ><input id="save" type="checkbox" />Save transcript on this
          server</label
        >
        <p class="fine">
          Audio is sent to Soniox. No microphone audio is saved. Speaker
          separation is best effort; take turns speaking.
        </p>
      </details>
      <details>
        <summary>Sharing & diagnostics</summary>
        <p id="https-state"></p>
        <label>Read-only viewer link<input id="share" readonly /></label>
        <div class="button-row">
          <button id="copy">Copy link</button
          ><button id="rotate">Revoke links</button>
        </div>
        <pre id="diagnostics"></pre>
        <button id="saved">Saved sessions</button>
        <div id="saved-list"></div>
      </details>
      <button id="logout">Lock host controls</button>
    </dialog>
    <section class="captions-panel">
      <div class="headline">
        <div id="meeting-info"><h2 id="meeting-title"></h2></div>
      </div>
      <strong id="language"></strong>
      <dialog id="menu" aria-labelledby="menu-heading">
        <form method="dialog">
          <button aria-label="Close meeting options">×</button>
        </form>
        <h2 id="menu-heading">Meeting options</h2>
        <button id="settings-button">Settings</button>
        <button id="caption-button">Caption settings</button>
        <button id="manage">Manage speakers</button>
        <button id="export">Export transcript</button>
        <button id="privacy">Provider &amp; privacy</button>
        <p>Audio is sent to Soniox. No microphone audio is saved.</p>
      </dialog>
      <dialog id="people" aria-label="Manage speakers">
        <form method="dialog"><button>Done</button></form>
        <h2>Manage speakers</h2>
        <div id="people-list"></div>
      </dialog>
      <nav aria-label="Caption view">
        <button>Flow</button><button>Stage</button><button>Dual</button>
      </nav>
      <div id="orientation">
        <button id="flip">Flip top pane</button
        ><button id="swap">Swap sides</button>
      </div>
      <div id="screen">
        <div id="flow">
          <div
            id="captions"
            class="scroll"
            aria-live="polite"
            tabindex="0"
          ></div>
        </div>
        <div id="stage" hidden></div>
        <div id="dual" hidden></div>
      </div>
      <div id="levels" aria-hidden="true"></div>
      <dialog id="preferences">
        <form method="dialog"><button>Done</button></form>
        <h2>Caption settings</h2>
        <label class="check"
          ><input id="original" type="checkbox" checked />Original speech</label
        >
        <label class="check"
          ><input id="translation" type="checkbox" checked />Translation</label
        >
        <label class="check"
          ><input id="labels" type="checkbox" checked />Speakers</label
        >
        <label
          >Text size<input
            id="size"
            type="range"
            min="18"
            max="64"
            value="26" /></label
        ><button id="present">Present</button>
      </dialog>
      <dialog id="speaker">
        <form method="dialog">
          <h2>Correct speaker</h2>
          <label
            >Speaker ID for this caption<input
              required
              id="speaker-id" /></label
          ><label>Speaker name<input required id="speaker-name" /></label
          ><button value="cancel" formnovalidate>Cancel</button
          ><button value="save" class="primary">Save</button>
        </form>
      </dialog>
      <dialog id="downloads">
        <form method="dialog"><button>Done</button></form>
        <footer id="exports" hidden>
          <span>Transcript</span><a href="/api/export/json">JSON</a
          ><a href="/api/export/txt">TXT</a
          ><a href="/api/export/srt">SRT (original)</a
          ><button id="clear">Clear</button>
        </footer>
      </dialog>
    </section>
    <p class="page-note"></p>
  </main>`;
const setupToggle = document.createElement("button");
setupToggle.id = "setup-toggle";
setupToggle.textContent = "Provider & privacy";
setupToggle.setAttribute("aria-controls", "controls");
setupToggle.setAttribute("aria-haspopup", "dialog");
setupToggle.hidden = viewer;
setupToggle.onclick = () => {
  if (settings.open) {
    provider.open = true;
    provider.scrollIntoView();
    provider.querySelector("summary")!.focus();
  } else {
    el<HTMLDialogElement>("menu").showModal();
  }
};
const settings = document.querySelector<HTMLDialogElement>("#controls")!;
const closeSettings = document.createElement("button");
closeSettings.className = "close-settings";
closeSettings.textContent = "Done";
closeSettings.onclick = () => settings.close();
settings.prepend(closeSettings);
settings.onclose = () => panel.before(el("notice"));
settings.addEventListener("click", (event) => {
  if (settings.matches(":modal") && event.target === settings) {
    const bounds = settings.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      settings.close();
  }
});
const transport = document.createElement("div");
transport.className = "transport";
transport.append(document.querySelector("#start")!.parentElement!);
const restartMicrophone = document.createElement("button");
restartMicrophone.id = "restart-microphone";
restartMicrophone.textContent = "Restart microphone";
restartMicrophone.hidden = true;
transport
  .querySelector("#stop")!
  .insertAdjacentElement("beforebegin", restartMicrophone);
transport.insertAdjacentHTML(
  "afterbegin",
  `<div id="status"><span id="state"></span> <time id="elapsed"></time><meter id="level" min="0" max="1" aria-label="Microphone level"></meter></div><div class="caption-tools"><button id="full" aria-label="Fullscreen"><svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg></button><button id="prefs" aria-label="Caption settings">Tᴛ</button></div>`,
);
transport
  .querySelector(".button-row")!
  .insertAdjacentHTML(
    "beforeend",
    '<button id="end-export">Export</button><button class="primary" id="new">New meeting</button>',
  );
document.querySelector("main")!.append(transport);
document.querySelector(".header-actions")!.prepend(setupToggle);
const micTestPanel = document.createElement("details");
micTestPanel.id = "microphone-test";
settings
  .querySelector("#devices")!
  .insertAdjacentElement("afterend", micTestPanel);
const micTest = microphoneTest(
  micTestPanel,
  () => capturing || changingCapture,
  (active) => {
    testingMicrophone = active;
    render();
  },
  () => value("device"),
);
function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const provider = el("key").closest("details")!;
provider
  .querySelector("summary")!
  .insertAdjacentHTML(
    "afterend",
    "<small>Session settings apply at the next start.</small>",
  );
const panel = document.querySelector<HTMLElement>(".captions-panel")!;
// Render recent microphone measurements. The meter remains available to assistive technology.
const bars = Array.from({ length: 45 }, () =>
  el("levels").appendChild(document.createElement("i")),
);
const historyLevels = new Float32Array(bars.length);
function showLevel(level: number) {
  historyLevels.copyWithin(0, 1);
  historyLevels[historyLevels.length - 1] = Math.min(1, level * 6);
  bars.forEach(
    (bar, index) => (bar.style.height = 3 + 27 * historyLevels[index] + "px"),
  );
}
const followers: Array<() => void> = [];
function scrollArea(area: HTMLElement) {
  const jump = document.createElement("button");
  jump.id = area.id === "captions" ? "scroll-to-bottom" : area.id + "-live";
  jump.className = "jump";
  jump.textContent = "↓ Scroll to bottom";
  jump.hidden = true;
  area.after(jump);
  let live = true;
  const follow = () => {
    if (!area.clientHeight) {
      jump.hidden = true;
      return;
    }
    if (live) area.scrollTop = area.scrollHeight;
    jump.hidden =
      live || area.scrollHeight - area.clientHeight - area.scrollTop <= 2;
  };
  area.onscroll = () => {
    if (area.clientHeight) {
      live = area.scrollHeight - area.clientHeight - area.scrollTop <= 2;
      jump.hidden = live;
    }
  };
  jump.onclick = () => {
    live = true;
    follow();
    area.focus();
  };
  new ResizeObserver(follow).observe(area);
  followers.push(follow);
}
scrollArea(el("captions"));
for (const channel of ["original", "translation"]) {
  el("dual").insertAdjacentHTML(
    "beforeend",
    `<section id="pane-${channel}"><h3></h3><div class="scroll" tabindex="0" aria-live="polite" id="dual${channel}"></div></section>`,
  );
  scrollArea(el("dual" + channel));
  el("stage").insertAdjacentHTML(
    "beforeend",
    `<div id="stage${channel}" aria-live="polite"></div>`,
  );
}
el("stage").className = "scroll";
el("stage").tabIndex = 0;
scrollArea(el("stage"));
let view = "flow",
  flipped = false,
  swapped = false,
  full = false,
  dismissed = "",
  endedAt = 0,
  current = "";
const tabs = document.querySelectorAll<HTMLButtonElement>("nav button");
tabs.forEach(
  (button) =>
    (button.onclick = () => {
      view = button.textContent!.toLowerCase();
      render();
    }),
);
el("flip").onclick = () => {
  flipped = !flipped;
  render();
};
el("swap").onclick = () => {
  swapped = !swapped;
  render();
};
el("prefs").onclick = () => el<HTMLDialogElement>("preferences").showModal();
const menu = el<HTMLDialogElement>("menu");
menu.addEventListener("click", (event) => {
  if (event.target === menu && event.clientY < menu.getBoundingClientRect().top)
    menu.close();
});
function openSettings(privacy: boolean) {
  menu.close();
  settings.showModal();
  settings.scrollTop = 0;
  if (privacy) {
    provider.open = true;
    provider.scrollIntoView();
    provider.querySelector("summary")!.focus();
  }
}
el("settings-button").onclick = () => openSettings(false);
el("privacy").onclick = () => openSettings(true);
el("caption-button").onclick = () => {
  menu.close();
  el("prefs").click();
};
el("export").onclick = () => {
  menu.close();
  el<HTMLDialogElement>("downloads").showModal();
};
el("end-export").onclick = () => el<HTMLDialogElement>("downloads").showModal();
el("manage").onclick = () => {
  menu.close();
  const people = el<HTMLDialogElement>("people");
  const list = el("people-list");
  list.replaceChildren();
  const ids = new Set(
    room?.segments.map((s) => s.speakerId).filter((id): id is string => !!id),
  );
  if (!ids.size)
    list.textContent = "Speaker names will appear here when identified.";
  for (const id of ids) {
    const button = document.createElement("button");
    button.textContent = room?.speakers[id] ?? "Speaker " + id;
    button.onclick = () => {
      people.close();
      editSpeaker(id, button.textContent!);
    };
    list.append(button);
  }
  people.showModal();
};
function editSpeaker(id: string, name: string, segmentId?: string) {
  const dialog = el<HTMLDialogElement>("speaker");
  const input = el<HTMLInputElement>("speaker-id");
  input.value = id;
  input.parentElement!.hidden = !segmentId;
  el<HTMLInputElement>("speaker-name").value = name;
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "save")
      void api("speaker", {
        id: input.value,
        name: value("speaker-name"),
        segmentId,
      }).catch((e) => notice(e.message));
  };
  dialog.showModal();
}
const portrait = matchMedia("(orientation: portrait)");
function placeControls() {
  const inTitle =
    portrait.matches && !full && app.classList.contains("meeting");
  const status = el("status");
  const destination = inTitle ? el("meeting-info") : transport;
  if (status.parentElement !== destination) {
    if (inTitle) destination.append(status);
    else destination.prepend(status);
  }
  if (!viewer) {
    const parent = document.querySelector(
      inTitle ? ".headline" : ".header-actions",
    )!;
    if (setupToggle.parentElement !== parent) parent.prepend(setupToggle);
  }
}
portrait.addEventListener("change", placeControls);
function toggleFull() {
  full = !full;
  app.classList.toggle("full", full);
  el("full").setAttribute(
    "aria-label",
    full ? "Exit fullscreen" : "Fullscreen",
  );
  el("full")
    .querySelector("path")!
    .setAttribute(
      "d",
      full
        ? "M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6"
        : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",
    );
  placeControls();
  if (full) {
    // Keep the viewport layout when the browser rejects native fullscreen.
    void document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.body.classList.remove("presentation");
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    el("full").focus();
  }
}
el("full").onclick = toggleFull;
document.addEventListener("fullscreenchange", () => {
  if (full && !document.fullscreenElement) toggleFull();
});
document.addEventListener("keydown", (e) => {
  if (full && e.key === "Escape" && !document.querySelector("dialog:modal"))
    toggleFull();
});
function clock() {
  const seconds = room
    ? Math.max(
        0,
        Math.floor(
          ((endedAt || Date.now()) - Date.parse(room.startedAt)) / 1000,
        ),
      )
    : 0;
  el("elapsed").textContent =
    String(Math.floor(seconds / 60)).padStart(2, "0") +
    ":" +
    String(seconds % 60).padStart(2, "0");
}
setInterval(clock, 1000);
if (!viewer) el("downloads").onclose = () => panel.before(el("notice"));
if (!viewer)
  el("new").onclick = () => {
    provider.open = !value("key") && !serverKey;
    dismissed = room?.id ?? "";
    room = null;
    local.room = null;
    document.querySelectorAll("[data-segment]").forEach((row) => row.remove());
    twoWay.checked = false;
    firstSelect.value = "en";
    targetSelect.value = "en";
    syncDirection();
    el<HTMLInputElement>("name").value = "My meeting";
    notice("");
    render();
    el("target").focus();
  };
function layout() {
  const starting = !!startupController || resettingMicrophone;
  const ended = room?.state === "ended" && !starting;
  const meeting = viewer || !!room || starting;
  if (current !== (room?.id ?? "")) {
    current = room?.id ?? "";
    view = "flow";
    swapped = flipped = false;
    endedAt = 0;
    historyLevels.fill(0);
    showLevel(0);
  }
  if (ended) {
    endedAt ||= Date.now();
    if (full) toggleFull();
  }
  clock();
  el("level").hidden = !capturing || paused;
  if (capturing && paused) el("state").textContent = "Paused";
  else if (
    capturing &&
    room?.state === "connected" &&
    el("state").textContent === "connected"
  )
    el("state").textContent = "Live";
  app.classList.toggle("meeting", meeting);
  app.classList.toggle("paused", capturing && paused);
  app.classList.toggle("recording", capturing);
  placeControls();
  panel.hidden = !meeting;
  transport.hidden = !viewer && !authenticated;
  setupToggle.hidden = !authenticated;
  el("prefs").hidden = el("full").hidden = !meeting || starting;
  app.classList.toggle("ended", ended);
  if (!viewer) el("export").hidden = !room || starting;
  if (!viewer) {
    if (!meeting && authenticated && !settings.open) {
      settings.show();
      provider.open = !value("key") && !serverKey;
    }
    if (meeting && settings.open && !settings.matches(":modal"))
      settings.close();
    closeSettings.hidden = !meeting;
    setupToggle.textContent = meeting ? "•••" : "Provider & privacy";
    setupToggle.setAttribute(
      "aria-label",
      meeting ? "Meeting options" : "Provider & privacy",
    );
    setupToggle.setAttribute("aria-controls", meeting ? "menu" : "controls");
    el("start").hidden = starting || capturing || ended;
    el("pause").hidden = !capturing || starting;
    el("stop").hidden = !meeting || ended;
    el("new").hidden = !ended;
    el("end-export").hidden = !ended;
    firstSelect.disabled = targetSelect.disabled = twoWay.disabled = meeting;
    if (
      room &&
      (twoWay.checked !== Boolean(room.twoWay) ||
        firstSelect.value !== (room.firstLanguage ?? "en") ||
        targetSelect.value !== room.target)
    ) {
      twoWay.checked = Boolean(room.twoWay);
      firstSelect.value = room.firstLanguage ?? "en";
      targetSelect.value = room.target;
      syncDirection();
    }
    el<HTMLButtonElement>("test").disabled =
      starting || capturing || testingProvider;
    el<HTMLButtonElement>("clear").disabled = !ended;
    settings.querySelector("h2")!.textContent = meeting
      ? "Meeting options"
      : "New meeting";
  }
  const target = names.of(room?.target ?? "en")!;
  const first = names.of(room?.firstLanguage ?? "en")!;
  const splitByLanguage = bilingualPanes();
  el("language").textContent = room?.twoWay
    ? first + " ↔ " + target
    : "Auto-detect  →  " + target;
  el("pane-original").querySelector("h3")!.textContent = splitByLanguage
    ? first
    : "Originals";
  el("pane-translation").querySelector("h3")!.textContent =
    room?.twoWay && !splitByLanguage ? "Translations" : target;
  tabs.forEach((button) =>
    button.setAttribute(
      "aria-pressed",
      String(button.textContent!.toLowerCase() === view),
    ),
  );
  for (const mode of ["flow", "dual", "stage"]) el(mode).hidden = mode !== view;
  app.dataset.view = view;
  const both = checked("original") && checked("translation");
  el("swap").hidden = !flipped;
  el("language").hidden = view === "dual" && both;
  el("orientation").hidden = view !== "dual" || !both;
  el("flip").setAttribute("aria-pressed", String(flipped));
  el("flip").textContent = flipped ? "Unflip" : "Flip top pane";
  el("dual").classList.toggle("flipped", both && flipped);
  app.classList.toggle("facing", view === "dual" && both && flipped);
  for (const channel of ["original", "translation"]) {
    const pane = el("pane-" + channel);
    pane.hidden = el("stage" + channel).hidden = !checked(channel);
    pane.classList.toggle("first", (channel === "translation") === swapped);
  }
}
function value(id: string) {
  return el<HTMLInputElement>(id).value;
}
function checked(id: string) {
  return el<HTMLInputElement>(id).checked;
}
function renderDiagnostics() {
  const target = document.getElementById("diagnostics");
  if (!target) return;
  target.textContent = JSON.stringify(
    {
      build: __APP_BUILD__,
      mode: standalone ? "standalone" : viewer ? "viewer" : "server",
      stage: document.getElementById("notice")?.textContent ?? "Idle",
      capture: mic.diagnostics(),
      microphoneTest: micTest.diagnostics(),
      provider: room?.metrics ?? {},
    },
    null,
    2,
  );
}
function notice(message: string) {
  // A user-initiated pause also fires the browser's suspended state event.
  if (
    paused &&
    message === "Audio capture suspended by browser. Resume capture."
  )
    return;
  if (!viewer && value("key") && message.includes(value("key")))
    message = "Provider error. Check your key.";
  if (settings.matches(":modal")) settings.prepend(el("notice"));
  else if (el<HTMLDialogElement>("downloads")?.open)
    el("downloads").prepend(el("notice"));
  el("notice").textContent = message;
  el("notice").classList.toggle(
    "routine",
    message.startsWith("Capture paused.") ||
      message.startsWith("Meeting live.") ||
      message === "Capture resumed.",
  );
  renderDiagnostics();
}
async function api(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  if (standalone) {
    if (path === "session") return local.start(startSchema.parse(body));
    if (path === "stop") {
      await local.stop();
      return {};
    }
    if (path === "clear") {
      if (room) {
        room.segments = [];
        room.speakers = {};
        local.corrections.clear();
      }
      render();
      return {};
    }
    if (path === "speaker") {
      const data = body as { id: string; name: string; segmentId: string };
      if (room) {
        room.speakers[data.id] = data.name;
        const s = room.segments.find((s) => s.id === data.segmentId);
        if (s) {
          s.speakerId = data.id;
          local.corrections.set(s.id, data.id);
        }
      }
      render();
      return {};
    }
    if (path === "status") return { room: local.room, metrics: {} };
    throw new Error("This action requires Shared server mode.");
  }
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed");
  return data;
}
function action(id: string, fn: () => Promise<unknown> | void) {
  el(id).onclick = () => {
    const report = (error: unknown) =>
      notice(error instanceof Error ? error.message : "Action failed");
    try {
      // Keep audio activation inside the browser's original click handler.
      void Promise.resolve(fn()).catch(report);
    } catch (error) {
      report(error);
    }
  };
}
const names = new Intl.DisplayNames(["en"], { type: "language" });
for (const lang of languages) {
  const option = document.createElement("option");
  option.value = lang;
  option.textContent = `${names.of(lang)} (${lang})`;
  el("first-language").append(option.cloneNode(true));
  el("target").append(option);
}
const targetSelect = el<HTMLSelectElement>("target");
const twoWay = el<HTMLInputElement>("two-way");
const firstSelect = el<HTMLSelectElement>("first-language");
firstSelect.value = "en";
const choose = new Option("Choose another language", "");
choose.disabled = true;
targetSelect.prepend(choose);
targetSelect.value = "en";
function syncDirection() {
  el("first-language-field").hidden = !twoWay.checked;
  if (twoWay.checked && firstSelect.value === targetSelect.value)
    targetSelect.value = "";
  for (const option of Array.from(targetSelect.options)) {
    if (option !== choose)
      option.disabled = option.hidden =
        twoWay.checked && option.value === firstSelect.value;
  }
  choose.hidden = !twoWay.checked;
  if (!twoWay.checked && !targetSelect.value) targetSelect.value = "en";
  el("target-label").textContent = twoWay.checked
    ? "Second language"
    : "Translate into";
  settings.querySelector(".intro")!.textContent = twoWay.checked
    ? "Choose two languages. Speak either one and LinguaRoom translates into the other."
    : "LinguaRoom detects each speaker’s language automatically. Choose one translation language for this meeting.";
}
twoWay.onchange = firstSelect.onchange = syncDirection;
syncDirection();
function options() {
  return {
    key: value("key") || undefined,
    target: value("target"),
    ...(twoWay.checked
      ? { twoWay: true, firstLanguage: firstSelect.value }
      : {}),
    name: value("name"),
    diarization: checked("diarization"),
    endpoint: checked("endpoint"),
    save: standalone ? false : checked("save"),
  };
}
function bilingualPanes() {
  return Boolean(room?.twoWay && checked("original") && checked("translation"));
}
function render() {
  const waitingForAudio =
    standalone && room?.state === "connected" && !room.metrics.audioConfirmed;
  el("state").textContent =
    startupController || resettingMicrophone
      ? "Starting"
      : waitingForAudio
        ? "Waiting for audio"
        : (room?.state ?? "Idle");
  el("meeting-title").textContent = room?.name ?? "Ready when you are";
  if (!viewer) {
    const active = room?.state === "connected" || room?.state === "connecting";
    el<HTMLButtonElement>("start").disabled =
      capturing ||
      changingCapture ||
      testingMicrophone ||
      testingProvider ||
      !!startupController ||
      resettingMicrophone;
    el("start").textContent =
      startupController || resettingMicrophone
        ? "Starting…"
        : capturing
          ? waitingForAudio
            ? "● Listening"
            : "● Live"
          : active
            ? "Reconnect microphone"
            : "Start meeting";
    el<HTMLButtonElement>("stop").disabled =
      startupController || resettingMicrophone
        ? false
        : changingCapture || (!active && room?.state !== "disconnected");
    const starting = !!startupController || resettingMicrophone;
    el("start").hidden = starting;
    el("pause").hidden = starting;
    restartMicrophone.hidden = !starting;
    restartMicrophone.disabled =
      resettingMicrophone || !!startupController?.signal.aborted;
    el<HTMLButtonElement>("pause").disabled = !capturing;
  }
  renderDiagnostics();
  layout();
  if (!room) return;
  const rows = room.segments.slice(-300);
  if (view === "flow") draw(el("captions"), rows);
  else if (view === "dual" && bilingualPanes()) {
    // Keep each reader's language on their side even when turns alternate.
    const other = room.target;
    const onOtherSide = (s: Snapshot["segments"][number]) =>
      (s.channel === "translation" ? s.targetLanguage : s.sourceLanguage) ===
      other;
    draw(
      el("dualoriginal"),
      rows.filter((s) => !onOtherSide(s)),
    );
    draw(el("dualtranslation"), rows.filter(onOtherSide));
  } else
    for (const channel of ["original", "translation"] as const) {
      const parts = rows.filter((s) => s.channel === channel);
      draw(
        el(view + channel),
        view === "stage"
          ? parts.filter((s) => s.original || s.translated).slice(-1)
          : parts,
      );
    }
  for (const follow of followers) follow();
}
function draw(container: HTMLElement, visible: Snapshot["segments"]) {
  if (!room) return;
  // Preserve the first readable row when a provider revises earlier text.
  const existing = new Map(
    Array.from(container.children, (n) => [
      (n as HTMLElement).dataset.segment,
      n as HTMLElement,
    ]),
  );
  const area = container.closest<HTMLElement>(".scroll")!;
  const bounds = area.getBoundingClientRect();
  const rotated = area.closest(".flipped .first") !== null;
  const anchor =
    area.scrollHeight - area.scrollTop - area.clientHeight > 2
      ? Array.from(existing.values()).find(
          (n) =>
            !n.hidden &&
            (rotated
              ? n.getBoundingClientRect().top < bounds.bottom
              : n.getBoundingClientRect().bottom > bounds.top),
        )
      : undefined;
  const offset = anchor?.getBoundingClientRect().top ?? 0;

  const keep = new Set(visible.map((s) => s.id));
  container.querySelectorAll<HTMLElement>("[data-segment]").forEach((row) => {
    if (!keep.has(row.dataset.segment!)) row.remove();
  });
  // A revised language can move an earlier run into an already populated pane.
  let next = container.firstElementChild;
  for (const s of visible) {
    let row = existing.get(s.id);
    if (!row) {
      row = document.createElement("article");
      row.dataset.segment = s.id;
    }
    if (row !== next) container.insertBefore(row, next);
    next = row.nextElementSibling;
    row.className = `caption ${s.final ? "final" : "partial"} ${s.channel}`;
    row.hidden = !checked(s.channel);
    row.hidden = row.hidden || (!s.original && !s.translated);
    const signature = JSON.stringify([
      s,
      checked("original"),
      checked("labels"),
      room.speakers,
      room.twoWay,
    ]);
    if (row.dataset.signature === signature) continue;
    row.dataset.signature = signature;
    row.replaceChildren();
    const meta = document.createElement("div");
    meta.className = "caption-meta";
    if (checked("labels")) {
      const label = document.createElement("button");
      label.textContent =
        room.speakers[s.speakerId ?? ""] ?? `Speaker ${s.speakerId ?? "?"}`;
      label.disabled = viewer;
      label.title = "Rename speaker or correct speaker ID";
      label.onclick = () =>
        editSpeaker(s.speakerId ?? "1", label.textContent!, s.id);
      label.dataset.initials = label.textContent
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0])
        .join("")
        .toUpperCase();
      meta.append(label);
    }
    if (s.startMs !== undefined) {
      const time = document.createElement("time");
      const seconds = Math.floor(s.startMs / 1000);
      time.textContent =
        String(Math.floor(seconds / 60)).padStart(2, "0") +
        ":" +
        String(seconds % 60).padStart(2, "0");
      meta.append(time);
    }
    if (s.channel === "original" || room.twoWay) {
      const language = document.createElement("span");
      const code =
        s.channel === "translation" ? s.targetLanguage : s.sourceLanguage;
      language.textContent =
        code && code !== "und"
          ? (s.channel === "translation" ? "→ " : "") + names.of(code)
          : "Language pending";
      meta.append(language);
    }
    if (!s.final) meta.append("Live");
    row.dataset.speaker = s.speakerId ?? "";
    const text = document.createElement("p");
    text.textContent = s.translated || s.original;
    text.dir = "auto";
    row.append(meta, text);
  }
  // Collapse redundant speaker headings only. Each channel keeps its own events and timing.
  if (view !== "dual") {
    const scope = view === "stage" ? el("stage") : container;
    let previous: HTMLElement | undefined;
    for (const row of Array.from(
      scope.querySelectorAll<HTMLElement>("article:not([hidden])"),
    )) {
      row.classList.toggle(
        "continuation",
        !room.twoWay &&
          !!row.dataset.speaker &&
          row.dataset.speaker === previous?.dataset.speaker &&
          row.classList.contains("translation") &&
          !!previous?.classList.contains("original") &&
          row.classList.contains("final"),
      );
      previous = row;
    }
  }
  if (anchor?.isConnected)
    area.scrollTop +=
      (rotated ? -1 : 1) * (anchor.getBoundingClientRect().top - offset);
}
function connect() {
  if (standalone) return;
  if (
    socket?.readyState === WebSocket.OPEN ||
    socket?.readyState === WebSocket.CONNECTING
  )
    return;
  intentional = false;
  socket = new WebSocket(
    `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${viewer ? `/ws/viewer?token=${encodeURIComponent(viewerToken)}` : "/ws/host"}`,
  );
  socket.onmessage = (e) => {
    const data = JSON.parse(e.data);
    if (data.type === "snapshot") {
      if (data.room?.id === dismissed && data.room?.state === "ended") return;
      room = data.room;
      render();
      return;
    }
    const event = data as RoomEvent;
    if (room && event.sessionId !== room.id) return;
    if (event.segment && room) {
      const s = event.segment;
      const i = room.segments.findIndex((old) => old.id === s.id);
      const old = room.segments[i];
      if (!old || (s.revision > old.revision && (!old.final || s.final))) {
        if (i < 0) room.segments.push(s);
        else room.segments[i] = s;
      }
    }
    if (event.type === "connection.changed" && room)
      room.state = event.message ?? "unknown";
    if (event.type === "processing.error")
      notice(event.message ?? "Processing error");
    if (event.type === "session.ended" && room) {
      room.state = "ended";
      capturing = false;
      void mic.stop();
    }
    render();
  };
  socket.onclose = (e) => {
    socket = undefined;
    if (!intentional) {
      notice("Live connection lost. Audio may be lost. Reconnecting…");
      if (e.code !== 1008) setTimeout(connect, 2000);
      else
        notice(
          "Access expired or revoked. Open a new viewer link or log in again.",
        );
    }
  };
  socket.onerror = () =>
    notice(
      "WebSocket connection failed. Check server, origin and TLS configuration.",
    );
}
async function devices() {
  if (!navigator.mediaDevices)
    throw new Error("Microphone devices require trusted HTTPS or localhost");
  const list = await navigator.mediaDevices.enumerateDevices();
  const select = el<HTMLSelectElement>("device");
  const previous = select.value;
  select.replaceChildren(new Option("Default microphone", ""));
  for (const d of list.filter((d) => d.kind === "audioinput"))
    select.add(
      new Option(
        d.label || `Microphone ${select.length}`,
        d.deviceId,
        false,
        d.deviceId === previous,
      ),
    );
}
async function status() {
  if (standalone) {
    room = local.room;
    render();
    return;
  }
  const data = await api("status");
  room = data.room;
  if (room?.id === dismissed && room?.state === "ended") room = null;
  if (room)
    Object.assign(room.metrics, data.metrics, {
      microphoneFrameMs: 100,
      browserQueueBytes: socket?.bufferedAmount ?? 0,
      webSocketState: socket?.readyState ?? 3,
    });
  el<HTMLInputElement>("share").value = data.viewerUrl
    ? new URL(data.viewerUrl, location.origin).href
    : "";
  el("https-state").textContent = window.isSecureContext
    ? "Browser secure context available."
    : "Insecure browser context: use localhost or trusted HTTPS.";
  serverKey = !!data.environmentKey;
  if (data.environmentKey)
    el<HTMLInputElement>("key").placeholder =
      "Server environment key configured";
  render();
}
async function unlock() {
  await api("status");
  authenticated = true;
  el("login").hidden = true;
  el("controls").hidden = false;
  el("exports").hidden = false;
  connect();
  await status();
  await devices().catch(() => {});
}
action("sign-in", async () => {
  await api("login", { password: value("password") });
  el<HTMLInputElement>("password").value = "";
  await unlock();
  notice("Host authenticated.");
});
function startMeeting(): Promise<void> | void {
  if (
    !authenticated ||
    changingCapture ||
    capturing ||
    testingMicrophone ||
    startupController ||
    resettingMicrophone
  )
    return;
  if (!targetSelect.reportValidity()) return;
  if (
    !value("key") &&
    (standalone || !serverKey) &&
    room?.state !== "connected"
  ) {
    provider.open = true;
    if (!settings.open) settings.showModal();
    notice("Add your Soniox API key in Settings to begin.");
    el<HTMLInputElement>("key").focus();
    return;
  }
  const controller = new AbortController();
  startupController = controller;
  const deadline = setTimeout(
    () =>
      controller.abort(
        new Error(
          "Startup stopped after 10 seconds. Tap Start meeting to try again.",
        ),
      ),
    10000,
  );
  changingCapture = true;
  render();
  notice("Connecting microphone…");
  const run = async () => {
    try {
      await mic.start(
        value("device"),
        (pcm, level) => {
          el<HTMLMeterElement>("level").value = el<HTMLMeterElement>(
            "meter",
          ).value = Math.min(1, level * 5);
          if (!capturing || paused) return;
          showLevel(level);
          if (standalone) {
            local.audio(pcm);
            return;
          }
          if (
            socket?.readyState === WebSocket.OPEN &&
            socket.bufferedAmount < 32000
          )
            socket.send(pcm);
          else notice("Audio transport unavailable or behind; audio dropped.");
        },
        notice,
        notice,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      notice("Connecting to Soniox…");
      const data = await abortable(
        room?.state === "connected" ? api("status") : api("session", options()),
        controller.signal,
      );
      controller.signal.throwIfAborted();
      room = data.room;
      capturing = true;
      settings.close();
      if (!standalone) el<HTMLInputElement>("key").value = "";
      if (!standalone)
        el<HTMLInputElement>("share").value = new URL(
          data.viewerUrl,
          location.origin,
        ).href;
      paused = false;
      el("pause").textContent = "Pause";
      el<HTMLButtonElement>("start").disabled = true;
      el<HTMLButtonElement>("pause").disabled = false;
      el<HTMLButtonElement>("stop").disabled = false;
      connect();
      render();
      notice(
        standalone && !room?.metrics.audioConfirmed
          ? "Microphone connected. Waiting for Soniox to process audio…"
          : "Meeting live. Audio is being processed by Soniox.",
      );
    } catch (error) {
      capturing = false;
      await mic.dispose();
      if (standalone) await local.stop();
      else await api("stop", {}).catch(() => {});
      render();
      if (
        !controller.signal.aborted ||
        controller.signal.reason?.message?.includes("10 seconds")
      )
        notice(error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(deadline);
      if (startupController === controller) startupController = undefined;
      changingCapture = false;
      render();
    }
  };
  const task = run();
  startupTask = task;
  void task.finally(() => {
    if (startupTask === task) startupTask = undefined;
  });
  return task;
}
action("start", () => {
  captureCommand++;
  return startMeeting();
});
restartMicrophone.onclick = () => {
  const command = ++captureCommand;
  resettingMicrophone = true;
  startupController?.abort(new Error("Restarting microphone."));
  notice("Restarting microphone…");
  render();
  void (async () => {
    await startupTask;
    await mic.dispose();
    if (command !== captureCommand) return;
    resettingMicrophone = false;
    return startMeeting();
  })()
    .catch((error: unknown) => notice(String(error)))
    .finally(() => {
      resettingMicrophone = false;
      render();
    });
};
action("pause", async () => {
  paused = !paused;
  if (paused) await mic.pause();
  else await mic.resume();
  if (standalone) local.setPaused(paused);
  render();
  el("pause").textContent = paused ? "Resume" : "Pause";
  notice(
    paused
      ? "Capture paused. Provider connection remains open."
      : "Capture resumed.",
  );
});
action("stop", async () => {
  captureCommand++;
  if (startupController || resettingMicrophone) {
    startupController?.abort(new Error("Startup stopped."));
    notice("Stopping microphone…");
    await startupTask;
    await mic.dispose();
    notice("Startup stopped.");
    render();
    return;
  }
  if (
    changingCapture ||
    !confirm("End meeting? You can export the transcript afterwards.")
  )
    return;
  changingCapture = true;
  render();
  try {
    await mic.stop();
    capturing = false;
    await api("stop", {});
    el<HTMLButtonElement>("start").disabled = false;
    el<HTMLButtonElement>("pause").disabled = true;
    el<HTMLButtonElement>("stop").disabled = true;
    await status();
    notice(
      standalone
        ? "Meeting ended. Export your transcript before closing."
        : "Meeting ended. API key reference discarded.",
    );
  } finally {
    changingCapture = false;
    render();
  }
});
action("clear-key", () => {
  el<HTMLInputElement>("key").value = "";
  if (standalone) {
    el<HTMLInputElement>("remember-key").checked = false;
    try {
      localStorage.removeItem("linguaroom.soniox-key");
    } catch {
      notice(
        "Input cleared. Browser storage unavailable. Clear saved site data on this device.",
      );
      return;
    }
  }
  notice(
    "Key input cleared. An active provider connection retains its authentication until stopped.",
  );
});
action("test", async () => {
  if (!targetSelect.reportValidity()) return;
  testingProvider = true;
  render();
  try {
    if (standalone) {
      const optionsToTest = startSchema.parse(options());
      if (!optionsToTest.key) throw new Error("Enter a Soniox API key.");
      notice("Testing Soniox…");
      await StandaloneSession.testConnection(optionsToTest);
      notice("Soniox connection verified.");
      return;
    }
    const data = await api("key/test", options());
    notice(data.message);
  } finally {
    testingProvider = false;
    render();
  }
});
action("devices", devices);
action("copy", async () => {
  await navigator.clipboard.writeText(value("share"));
  notice("Viewer link copied.");
});
action("rotate", async () => {
  const data = await api("viewer/rotate", {});
  el<HTMLInputElement>("share").value = new URL(
    data.viewerUrl,
    location.origin,
  ).href;
  notice("Previous viewer links revoked.");
});
action("clear", async () => {
  if (!confirm("Clear the current transcript?")) return;
  await api("clear", {});
  await status();
});
action("logout", async () => {
  await mic.stop();
  await api("logout", {});
  intentional = true;
  socket?.close();
  location.reload();
});
action("saved", async () => {
  const data = await api("saved");
  const list = el("saved-list");
  list.replaceChildren();
  for (const file of data.sessions as string[]) {
    const id = file.slice(0, -5);
    const row = document.createElement("div");
    const link = document.createElement("a");
    link.href = `/api/saved/${id}`;
    link.download = file;
    link.textContent = id;
    const button = document.createElement("button");
    button.textContent = "Delete";
    button.onclick = () => {
      if (confirm("Delete saved transcript?"))
        void api(`saved/${id}`, undefined, "DELETE")
          .then(() => row.remove())
          .catch((e) => notice(e.message));
    };
    row.append(link, button);
    list.append(row);
  }
});
action("theme", () => {
  document.documentElement.classList.toggle(
    view === "stage" ? "lightStage" : "dark",
  );
});
action("present", () => {
  el<HTMLDialogElement>("preferences").close();
  document.body.classList.toggle("presentation");
  if (!full) toggleFull();
});
el<HTMLInputElement>("size").oninput = () =>
  document.documentElement.style.setProperty(
    "--caption-size",
    `${value("size")}px`,
  );
for (const channel of ["original", "translation"])
  el(channel).onchange = () => {
    if (!checked("original") && !checked("translation"))
      el<HTMLInputElement>(
        channel === "original" ? "translation" : "original",
      ).checked = true;
    render();
  };
el("labels").onchange = render;
window.addEventListener("pagehide", () => {
  micTest.stop();
  intentional = true;
  void mic.dispose();
  socket?.close();
  local.socket?.close();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !viewer)
    notice(
      "Browser backgrounded: Android may interrupt capture. Keep the browser foreground and screen on.",
    );
});
if (viewer) {
  document.body.classList.add("viewer");
  menu.remove();
  el("people").remove();
  settings.remove();
  el("downloads").remove();
  el("login").remove();
  setupToggle.remove();
  transport.querySelector(".button-row")!.remove();
  el<HTMLInputElement>("original").checked = false;
  if (!viewerToken)
    notice(
      "Missing viewer token. Open the complete link supplied by your host.",
    );
  else connect();
} else if (standalone) {
  authenticated = true;
  el("login").hidden = true;
  el("controls").hidden = false;
  el("exports").hidden = false;
  el("logout").hidden = true;
  el("save").closest("label")!.remove();
  const audioDiagnostics = document.createElement("details");
  audioDiagnostics.innerHTML = `<summary>Audio diagnostics · build ${__APP_BUILD__}</summary>`;
  audioDiagnostics.append(el("diagnostics"));
  settings.append(audioDiagnostics);
  el("share").closest("details")!.remove();

  el<HTMLInputElement>("key").placeholder = "Your personal Soniox API key";
  const remember = document.createElement("label");
  remember.className = "check";
  remember.innerHTML =
    '<input id="remember-key" type="checkbox">Remember API key on this device';
  el("key").closest("label")!.after(remember);
  const privacy = document.createElement("p");
  privacy.className = "fine";
  privacy.textContent =
    "Your key goes directly to Soniox. Remembering it stores it in this browser; use only on a trusted device. Transcripts stay in memory until exported.";
  remember.after(privacy);
  try {
    const saved = localStorage.getItem("linguaroom.soniox-key");
    if (saved) {
      el<HTMLInputElement>("key").value = saved;
      el<HTMLInputElement>("remember-key").checked = true;
    }
  } catch {
    notice("Browser storage unavailable. Your key will stay in memory only.");
  }
  const storeKey = () => {
    try {
      if (checked("remember-key"))
        localStorage.setItem("linguaroom.soniox-key", value("key"));
      else localStorage.removeItem("linguaroom.soniox-key");
    } catch {
      notice("Could not save the key in this browser.");
    }
  };
  el("remember-key").onchange = storeKey;
  el("key").oninput = storeKey;
  const shared = document.createElement("details");
  shared.innerHTML =
    '<summary>Shared server (optional)</summary><p>Use your own LinguaRoom server for host controls and viewer links. Termux on Android and Linux are supported.</p><label>Server URL<input id="server-url" type="url" placeholder="https://your-server.example"></label><button id="open-server">Open shared server</button>';
  el("controls").append(shared);
  action("open-server", () => {
    const url = new URL(value("server-url"));
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      throw new Error("Use an HTTPS server URL (or localhost).");
    if (url.username || url.password)
      throw new Error("Enter a server URL without credentials.");
    url.searchParams.set("mode", "server");
    location.assign(url.href);
  });
  document.querySelector<HTMLAnchorElement>(".brand")!.href =
    import.meta.env.BASE_URL;
  document.querySelector(".page-note")!.textContent =
    "Standalone · Audio sent directly to Soniox · No application server required";
  document.querySelectorAll<HTMLAnchorElement>("#exports a").forEach((link) => {
    link.onclick = (event) => {
      event.preventDefault();
      if (!room) {
        notice("Start a meeting first.");
        return;
      }
      try {
        const format = link.getAttribute("href")!.split("/").at(-1)!;
        const url = URL.createObjectURL(
          new Blob([exportTranscript(room, format)], {
            type:
              format === "json"
                ? "application/json"
                : "text/plain;charset=utf-8",
          }),
        );
        const download = document.createElement("a");
        download.href = url;
        download.download = `linguaroom.${format}`;
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        notice(error instanceof Error ? error.message : "Export failed");
      }
    };
  });
  void devices().catch(() => {});
} else void unlock().catch(() => {});

if (!viewer && !standalone)
  setInterval(() => {
    if (authenticated) void status().catch(() => {});
  }, 5000);

render();
