import assert from "node:assert/strict";
import {
  createPreferenceStore,
  defaultPreferences,
  parsePreferences,
} from "../src/lib/learnerPreferences";

for (const value of [null, "", "{", "null", '["large"]', '{"patientAudio":"false","textSize":"huge"}']) {
  assert.deepEqual(parsePreferences(value), defaultPreferences);
}
assert.deepEqual(parsePreferences('{"mentorAudio":false,"role":"fake"}'), {
  ...defaultPreferences, mentorAudio: false,
});

const entries = new Map<string, string>();
const listeners = new Set<(event: {key: string | null}) => void>();
let blocked = false;
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem(key: string) {
        if (blocked) throw new Error("Storage unavailable");
        return entries.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (blocked) throw new Error("Write failed");
        entries.set(key, value);
      },
    },
    addEventListener(event: string, listener: (event: {key: string | null}) => void) {
      assert.equal(event, "storage");
      listeners.add(listener);
    },
    removeEventListener(event: string, listener: (event: {key: string | null}) => void) {
      assert.equal(event, "storage");
      listeners.delete(listener);
    },
  },
});

const first = createPreferenceStore("learner-a");
let updates = 0;
const release = first.subscribe(() => updates++);
first.save({ patientAudio: false });
first.save({ textSize: "large" });
assert.equal(updates, 2);
assert.equal(first.read().persistent, true);
assert.deepEqual(createPreferenceStore("learner-a").read().values, {
  patientAudio: false, mentorAudio: true, textSize: "large",
});
assert.deepEqual(createPreferenceStore("learner-b").read().values, defaultPreferences);
createPreferenceStore(null).save({ patientAudio: false });
assert.equal(entries.size, 1);
assert.deepEqual([...entries.keys()], ["odontiq:learner-a:preferences"]);
listeners.forEach(listener => listener({ key: "odontiq:learner-b:preferences" }));
assert.equal(updates, 2);
createPreferenceStore("learner-a").save(defaultPreferences);
listeners.forEach(listener => listener({ key: "odontiq:learner-a:preferences" }));
assert.equal(updates, 3);
assert.deepEqual(first.read().values, defaultPreferences);
release();
assert.equal(listeners.size, 0);

blocked = true;
first.save({ mentorAudio: false });
assert.equal(first.read().persistent, false);
assert.equal(first.read().values.mentorAudio, false);
assert.equal(createPreferenceStore("learner-a").read().persistent, false);
console.log("Learner preferences validation passed.");
