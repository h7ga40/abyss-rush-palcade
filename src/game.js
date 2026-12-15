"use strict";

const byId = id => document.getElementById(id);
const language = byId("language");
const serviceStatus = byId("service-status");
const storageKey = "abyss-rush.full-voyage.best.v1";
const coarse = matchMedia("(pointer: coarse)");
const audio = new VoyageAudio();
const demoCueLead = 0.95;
const demoDirections = {
  "0,0": ["●", "center"], "-1,0": ["←", "left"], "1,0": ["→", "right"],
  "0,1": ["↑", "up"], "0,-1": ["↓", "down"], "1,1": ["↗", "upRight"],
  "-1,1": ["↖", "upLeft"], "1,-1": ["↘", "downRight"], "-1,-1": ["↙", "downLeft"]
};
const pointers = new Map();
const actions = {
  left: { keys: ["ArrowLeft", "KeyA"], pad: "Left" },
  right: { keys: ["ArrowRight", "KeyD"], pad: "Right" },
  up: { keys: ["ArrowUp", "KeyW"], pad: "Up" },
  down: { keys: ["ArrowDown", "KeyS"], pad: "Down" },
  steer: { type: "stick", pad: "leftStick" },
  confirm: { keys: ["Space", "Enter"] },
  padConfirm: { pad: "A" },
  pause: { keys: ["Escape"], pad: "Start" },
  mute: { keys: ["KeyM"] }
};

let palcade, text, input, scene, voyageSpeed, flightLevel, regionNames, clock;
let voyageId, hasSteered;
let notes = [], demonstrations = [], visibleTargets = [];
let best = null, last = null, starting = false, prepared = false;
let finishing, serviceError, loadingPercent = 0, newBest = false;
let demo = null, ghost, pausedState;
let sceneDirty = true, viewportWidth, viewportHeight;
const game = { state: "ready", x: 0, y: 0, z: 0, steer: 0, chartTime: 0, score: 0, hits: 0, hit: null, feedback: null };

function reset() {
  ({ notes, demonstrations } = scene.buildChart());
  for (const passage of demonstrations) {
    let px = 0;
    let py = flightLevel + 0.45;
    for (const note of passage.notes) {
      note.flightY = note.y - 0.1;
      const dx = Math.sign(Math.round(note.x - px));
      const dy = Math.sign(Math.round(note.flightY - py));
      note.direction = demoDirections[[dx, dy].join(",")];
      px = note.x;
      py = note.flightY;
    }
  }
  visibleTargets = [...notes, ...demonstrations.flatMap(passage => passage.notes)];
  demo = ghost = null;
  Object.assign(game, { x: 0, z: 0, y: flightLevel, steer: 0,
    chartTime: 0, score: 0, hits: 0, hit: null, feedback: null });
  newBest = false;
}

function setState(state) {
  game.state = byId("game").dataset.state = state;
  byId("intro").hidden = state !== "ready";
  byId("result").hidden = state !== "finished";
  const showHud = canSteer() || state === "paused";
  byId("hud").hidden = byId("navigation").hidden = !showHud;
  byId("pause").hidden = !canSteer();
  byId("pause-panel").hidden = state !== "paused";
  byId("demo-guide").hidden = state !== "demo";
  sceneDirty = true;
  syncTouch();
  renderDynamic();
}

function syncTouch() {
  byId("touch").hidden = !coarse.matches || !canSteer();
}

function canSteer() {
  return game.state === "running" || game.state === "demo";
}

function renderText() {
  document.documentElement.lang = language.value = text.locale;
  document.title = text.t("title");
  document.querySelector('meta[name="description"]').content = text.t("description");
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = text.t(node.dataset.text);
  for (const node of document.querySelectorAll("[data-label]")) node.setAttribute("aria-label", text.t(node.dataset.label));
  renderDynamic();
}

function show(id, value) {
  showText(byId(id), value);
}

function renderDynamic() {
  show("score", game.score.toLocaleString(text.locale));
  show("best", best?.toLocaleString(text.locale) ?? "—");
  if (scene) {
    const region = scene.regions.findLastIndex(distance => distance <= game.z);
    const regionName = text.t(regionNames[region]);
    const next = demo?.notes.find(note => !note.judged) ?? notes.find(note => !note.judged);
    show("region", regionName);
    show("destination", next ? text.t("approach", { meters: Math.max(0, Math.ceil(next.z - game.z)) }) : text.t("home"));
    show("distance", text.t("distance", {
      current: Math.floor(game.z).toLocaleString(text.locale),
      total: scene.length.toLocaleString(text.locale)
    }));
    show("drive-controls", text.t("driveControls", {
      horizontal: input.label("left") + " / " + input.label("right"),
      vertical: input.label("up") + " / " + input.label("down")
    }));
    byId("progress-fill").style.transform = "scaleX(" + game.z / scene.length + ")";
    const announce = game.state === "running" && game.z - scene.regions[region] < voyageSpeed * 2.2;
    byId("stage-notice").hidden = !announce;
    if (announce) {
      show("stage-count", (region + 1) + " / " + scene.regions.length);
      show("stage-name", regionName);
    }
  }
  const feedback = game.feedback && game.chartTime < game.feedback.until ? game.feedback.kind : "";
  show("judgement", feedback ? text.t(feedback) : "");
  byId("judgement").dataset.feedback = feedback;

  show("resume", text.t(demo ? "demoResume" : "resume"));
  if (demo) renderDemo();
  if (game.state === "finished") {
    show("result-score", game.score.toLocaleString(text.locale));
    show("song-result", game.hits === notes.length ? text.t("songComplete") : "");
    byId("song-result").hidden = game.hits !== notes.length;
    show("result-detail", text.t(newBest ? "record" : "result", { hits: game.hits, count: notes.length }));
  }
  serviceStatus.hidden = !serviceError;
  show("service-status", serviceError ? text.t(serviceError, { percent: loadingPercent }) : "");
}

function renderDemo() {
  const next = demo.notes.find(note => !note.judged);
  const cue = next && next.time - game.chartTime <= demoCueLead ? next : null;
  show("demo-title", text.t("demoTitle", { region: text.t(regionNames[demo.region]) }));
  for (const [index, step] of [...byId("demo-notes").children].entries()) {
    const note = demo.notes[index];
    const [arrow, label] = note.direction;
    step.dataset.note = note.judged ? "hit" : note === cue ? "cue" : note === next ? "next" : "";
    showText(step.firstElementChild, arrow);
    showText(step.lastElementChild, text.t(label));
  }
}

function showText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function updateDemo() {
  const current = demonstrations.find(passage => game.chartTime >= passage.start && game.chartTime < passage.end);
  if ((current ?? null) !== demo) {
    demo = current ?? null;
    if (demo) {
      game.feedback = null;
      setState("demo");
    } else {
      game.feedback = { kind: "yourTurn", until: game.chartTime + 1.2 };
      setState("running");
    }
  }
  for (const passage of demonstrations) {
    for (const note of passage.notes) {
      if (note.judged || game.chartTime < note.time) continue;
      note.judged = note.contact = true;
      if (game.chartTime - note.time < 0.2) {
        game.hit = { target: note, time: game.chartTime };
        audio.playNote(note);
      }
    }
  }
  if (!demo) {
    ghost = null;
    return;
  }
  const previous = demo.notes.findLast(note => note.judged);
  const next = demo.notes.find(note => !note.judged);
  const fromX = previous?.x ?? 0;
  const fromY = previous?.flightY ?? flightLevel + 0.45;
  const start = next ? Math.max(previous?.time ?? demo.start, next.time - demoCueLead) : game.chartTime;
  const fraction = next ? Math.max(0, (game.chartTime - start) / (next.time - start)) : 0;
  const blend = fraction * fraction * (3 - 2 * fraction);
  const dx = (next?.x ?? fromX) - fromX;
  const dy = (next?.flightY ?? fromY) - fromY;
  ghost = {
    x: fromX + dx * blend, y: fromY + dy * blend, z: game.z,
    steer: Math.max(-1, Math.min(1, dx * fraction * (1 - fraction))),
    opacity: Math.min(1, (game.chartTime - demo.start) / 0.35, (demo.end - game.chartTime) / 0.24)
  };
}

function sail() {
  clearInput();
  reset();
  audio.stopWhale();
  audio.music.currentTime = 0;
  clock = audio.startChart(visibleTargets, 0);
  setState("running");
  if (document.hidden) togglePause();
  else audio.playMusic();
}

async function start() {
  if (!prepared || starting || !["ready", "finished"].includes(game.state)) return;
  starting = byId("start").disabled = byId("retry").disabled = true;
  audio.unlock();
  serviceError = null;
  try {
    await finishing;
    if (!scene) {
      serviceError = "loadingVoyage";
      loadingPercent = 0;
      renderDynamic();
      try {
        const base = document.baseURI;
        const [renderer, course] = await Promise.all([
          import(new URL("src/voyage.js", base).href),
          import(new URL("src/course.js", base).href)
        ]);
        ({ voyageSpeed, flightLevel, regionNames } = course);
        scene = await renderer.loadVoyage(byId("ocean"), (loaded, total) => {
          loadingPercent = Math.floor(loaded * 100 / total);
          renderDynamic();
        });
      } catch (error) {
        console.error(error);
        serviceError = "voyageLoadError";
        return;
      }
    }
    serviceError = null;
    await palcade.gameservice.start();
    voyageId = crypto.randomUUID();
    hasSteered = false;
    palcade.world.analytics.logOnboardingFunnelStep(2, "Set sail");
    palcade.world.analytics.logFunnelStep("Voyage", voyageId, 1, "Set sail");
    sail();
  } catch (error) {
    console.error(error);
    serviceError = "startError";
  } finally {
    starting = byId("start").disabled = byId("retry").disabled = false;
    renderDynamic();
  }
}

async function saveResult(points) {
  const { save, scores } = palcade.gameservice;
  const writes = [Promise.resolve().then(() => scores.submit(points))];
  if (newBest) writes.push(Promise.resolve().then(() => save.set(storageKey, points)));
  const results = await Promise.allSettled(writes);
  try {
    await palcade.gameservice.finish();
  } catch (reason) {
    results.push({ status: "rejected", reason });
  }
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(result.reason);
      serviceError = "saveError";
    }
  }
  renderDynamic();
}

function finishVoyage() {
  palcade.world.analytics.logOnboardingFunnelStep(3, "Returned to harbor");
  palcade.world.analytics.logFunnelStep("Voyage", voyageId, 3, "Returned to harbor");
  newBest = game.hits > 0 && (best === null || game.score > best);
  if (newBest) best = game.score;
  audio.music.pause();
  audio.stopWhale();
  audio.stopChart();
  audio.finish();
  setState("finished");
  byId("retry").focus({ preventScroll: true });
  finishing = saveResult(game.score);
}

function togglePause() {
  if (canSteer()) {
    pausedState = game.state;
    clearInput();
    audio.stopChart();
    audio.stopWhale();
    audio.music.pause();
    setState("paused");
    byId("resume").focus({ preventScroll: true });
  } else if (game.state === "paused") {
    audio.unlock();
    clock = audio.startChart(visibleTargets, game.chartTime);
    audio.playMusic();
    setState(pausedState);
    byId("pause").focus({ preventScroll: true });
  }
}

function clearInput() {
  pointers.clear();
  last = null;
}

function loseFocus() {
  clearInput();
  if (canSteer()) togglePause();
}

window.addEventListener("blur", loseFocus);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) loseFocus();
});

byId("start").onclick = byId("retry").onclick = start;
byId("pause").onclick = byId("resume").onclick = togglePause;
byId("mute").onclick = () => {
  audio.mute(!audio.muted);
  byId("mute").setAttribute("aria-pressed", String(audio.muted));
};
coarse.addEventListener("change", syncTouch);

for (const button of document.querySelectorAll("[data-control]")) {
  button.onpointerdown = event => {
    button.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, button.dataset.control);
  };
  button.onlostpointercapture = event => pointers.delete(event.pointerId);
  button.onpointerup = button.onpointercancel = button.onlostpointercapture;
}

function held(action) {
  return (document.activeElement !== language && input.held(action)) || [...pointers.values()].includes(action);
}

function bowPosition() {
  return { time: game.chartTime, x: game.x, y: game.y + 0.1 };
}

function scoreTargets(from, to) {
  for (const target of notes) {
    if (target.judged || to.time < target.time - 0.16) continue;
    const perfect = meetsTarget(target, from, to, 0.075);
    target.contact ||= perfect || meetsTarget(target, from, to, 0.16);
    if (!perfect && to.time < target.time + 0.16) continue;
    target.judged = true;
    const kind = target.contact ? (perfect ? "perfect" : "good") : "miss";
    game.feedback = { kind, until: game.chartTime + 0.55 };
    if (target.contact) {
      game.score += perfect ? 100 : 60;
      game.hits++;
      game.hit = { target, time: game.chartTime };
      audio.playNote(target);
    }
  }
}

function advanceVoyage(dt) {
  const from = bowPosition();
  const stick = input.stick("steer");
  const direction = Number(held("right") || stick.x > 0) - Number(held("left") || stick.x < 0);
  const vertical = Number(held("up") || stick.y < 0) - Number(held("down") || stick.y > 0);
  if (!hasSteered && (direction || vertical)) {
    hasSteered = true;
    palcade.world.analytics.logFunnelStep("Voyage", voyageId, 2, "Steered");
  }
  game.steer += (direction - game.steer) * (1 - Math.exp(-dt * 15));
  game.x = Math.max(-15, Math.min(15, game.x + game.steer * dt * 12));
  game.y = Math.max(1.2, Math.min(8, game.y + vertical * dt * 7));
  game.chartTime = Math.min(scene.length / voyageSpeed, Math.max(game.chartTime, clock()));
  game.z = game.chartTime * voyageSpeed;
  updateDemo();
  scoreTargets(from, bowPosition());
  audio.updateWhale(game.chartTime - scene.whaleCallTime);
  if (game.z >= scene.length) {
    clearInput();
    finishVoyage();
  }
}

function frame(now) {
  const keyboardConfirm = input.pressed("confirm");
  const padConfirm = input.pressed("padConfirm");
  const editingLanguage = document.activeElement === language;
  const confirm = padConfirm || (keyboardConfirm && !document.activeElement?.matches("button, select"));
  const pause = input.pressed("pause");
  const mute = input.pressed("mute");
  if (prepared && document.hasFocus()) {
    if (pause && !editingLanguage) togglePause();
    else if (confirm && game.state === "paused") togglePause();
    else if (confirm && (game.state === "ready" || game.state === "finished")) start();
    if (mute && !editingLanguage) byId("mute").click();
  }

  if (!document.hidden && scene) {
    const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.1);
    if (canSteer() && document.hasFocus()) {
      advanceVoyage(dt);
      renderDynamic();
      sceneDirty = true;
    }
    const canvas = byId("ocean");
    if (sceneDirty || canvas.clientWidth !== viewportWidth || canvas.clientHeight !== viewportHeight) {
      viewportWidth = canvas.clientWidth;
      viewportHeight = canvas.clientHeight;
      scene.render(game, visibleTargets, ghost);
      sceneDirty = false;
    }
  }
  last = now;
  requestAnimationFrame(frame);
}

async function boot() {
  palcade = await globalThis.Palcade.init({ startScreen: true });
  text = await palcade.i18n.create({ messages });
  input = palcade.input.create(actions);
  text.onChange(renderText);
  language.onchange = () => text.setLocale(language.value);
  setState("ready");
  renderText();
  requestAnimationFrame(frame);
  await palcade.ready();
  palcade.world.analytics.logOnboardingFunnelStep(1, "Title ready");
  try {
    const saved = await palcade.gameservice.save.get(storageKey);
    if (Number.isSafeInteger(saved) && saved >= 0) best = saved;
  } catch (error) {
    console.error(error);
    serviceError = "loadError";
  }
  prepared = true;
  byId("start").disabled = language.disabled = false;
  renderDynamic();
}

boot().catch(error => {
  console.error(error);
  serviceStatus.textContent = text ? text.t("bootError") : messages.ja.bootError + " / " + messages.en.bootError;
  serviceStatus.hidden = false;
});
