import assert from "node:assert/strict";
import { mock } from "node:test";
import {
  createRecognitionSession,
  type BrowserSpeechRecognition,
} from "../src/lib/recognitionSession";

function harness(throws?: "start" | "stop" | "construct") {
  const sent: string[] = [];
  const errors: Array<string | undefined> = [];
  const previews: string[] = [];
  const engines: FakeRecognition[] = [];
  class FakeRecognition implements BrowserSpeechRecognition {
    continuous = true;
    interimResults = false;
    lang = "";
    stops = 0;
    aborted = false;
    onend: BrowserSpeechRecognition["onend"] = null;
    onerror: BrowserSpeechRecognition["onerror"] = null;
    onresult: BrowserSpeechRecognition["onresult"] = null;
    constructor() {
      if (throws === "construct") throw new Error("unsupported");
      engines.push(this);
    }
    start() {
      if (throws === "start") throw new DOMException("Denied", "NotAllowedError");
    }
    stop() {
      this.stops++;
      if (throws === "stop") throw new Error("stopped");
    }
    abort() {
      this.aborted = true;
      this.onend?.();
    }
    result(...parts: Array<[string, boolean]>) {
      this.onresult?.({ results: parts.map(([transcript, isFinal]) => ({ 0: { transcript }, isFinal })) });
    }
  }
  const session = createRecognitionSession(FakeRecognition, {
    preview: text => previews.push(text),
    complete: text => sent.push(text),
    fail: error => errors.push(error.code),
  });
  session.start();
  return { engine: engines[0], session, sent, errors, previews };
}

mock.timers.enable({ apis: ["setTimeout"] });
try {
  const normal = harness();
  const end = normal.engine.onend!;
  normal.engine.result(["Where", false]);
  normal.engine.result(["Where does", true], [" it hurt", false]);
  assert.equal(normal.previews.at(-1), "Where does it hurt");
  assert.deepEqual(normal.sent, []);
  normal.engine.result(["Where does", true], ["it hurt?", true]);
  normal.engine.result(["Where does", true], ["it hurt?", true]);
  end();
  end();
  assert.deepEqual(normal.sent, ["Where does it hurt?"]);

  const cancelled = harness();
  const lateEnd = cancelled.engine.onend!;
  const lateResult = cancelled.engine.onresult!;
  cancelled.engine.result(["Do not send", true]);
  cancelled.session.cancel();
  const next = harness();
  lateResult({ results: [{ 0: { transcript: "Old" }, isFinal: true }] });
  lateEnd();
  assert(cancelled.engine.aborted);
  assert.deepEqual(cancelled.sent, []);
  assert.deepEqual(cancelled.errors, []);
  assert.deepEqual(cancelled.previews, ["Do not send"]);
  next.engine.result(["New", true]);
  next.engine.onend!();
  assert.deepEqual(next.sent, ["New"]);

  for (const error of ["not-allowed", "network", "audio-capture", "no-speech", "service-not-allowed"]) {
    const failed = harness();
    const queuedEnd = failed.engine.onend!;
    failed.engine.result(["Should be discarded", true]);
    failed.engine.onerror!({ error });
    queuedEnd();
    assert.deepEqual(failed.errors, [error]);
    assert.deepEqual(failed.sent, []);
  }

  const incomplete = harness();
  incomplete.engine.result(["Did you", true], ["take anything", false]);
  incomplete.engine.onend!();
  assert.deepEqual(incomplete.sent, []);
  assert.deepEqual(incomplete.errors, ["no-speech"]);

  const stopped = harness();
  const stale = stopped.engine.onend!;
  stopped.session.stop();
  stopped.session.stop();
  assert.equal(stopped.engine.stops, 1);
  stopped.engine.result(["One question", true]);
  mock.timers.tick(2000);
  stale();
  assert.deepEqual(stopped.sent, ["One question"]);
  assert(stopped.engine.aborted);

  const stalled = harness();
  mock.timers.tick(15000);
  assert(stalled.engine.aborted);
  assert.deepEqual(stalled.errors, ["timeout"]);
  assert.deepEqual(stalled.sent, []);
  assert.deepEqual(harness("construct").errors, ["start"]);
  assert.deepEqual(harness("start").errors, ["not-allowed"]);
  const rejected = harness("stop");
  rejected.engine.result(["Do not send", true]);
  rejected.session.stop();
  assert.deepEqual(rejected.errors, ["stop"]);
  assert.deepEqual(rejected.sent, []);
} finally {
  mock.timers.reset();
}

console.log("Speech recognition lifecycle and delivery checks passed.");
