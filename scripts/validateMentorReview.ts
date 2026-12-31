import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CASE_DATA } from "../src/data/cases";
import { MentorReview } from "../src/components/MentorReview";
import { buildReview, pairAt, verifiedNotes, type MentorNote } from "../src/lib/mentorReview";

function note(transcriptEvidence: string | null): MentorNote {
  return {
    point: "What else would you like to know about this symptom?",
    transcriptEvidence,
    exampleQuestion: "When did you first notice this?",
  };
}
function feedback(...notes: MentorNote[]) {
  return { evidenceNotes: notes, missedOrIncompleteAreas: [], improvementSuggestions: [] };
}
const student = (text: string) => ({ role: "student" as const, text });
const patient = (text: string) => ({ role: "patient" as const, text });

const cases = Object.values(CASE_DATA);
assert.equal(cases.length, 5);
for (const data of cases) {
  const history = [patient("Hello."), student("What brings you in today?"), patient(data.metadata.chiefComplaint)];
  const quote = data.metadata.chiefComplaint.split(" ").slice(1, 6).join(" ");
  const notes = verifiedNotes(history, [note("a completely fabricated answer"), note(quote)]);
  assert.equal(notes.length, 1);
  const [item] = buildReview(history, feedback(...notes));
  assert.equal(item.index, 1);
  assert.equal(item.patient, history[2].text);
  assert.equal(item.student, history[1].text);
  const html = renderToStaticMarkup(createElement(MentorReview, {
    item, at: 0, count: 1, name: data.patient.name, example: true, onChange() {}, onExample() {},
  }));
  assert.match(html, /<mark /);
  assert.match(html, /One way to ask/);
  assert(!html.includes("Next exchange"));
  assert(!html.includes("completely fabricated"));
}

const history = [
  student("What brings you in today?"), patient("My tooth hurts and my  cheek is swollen."),
  student("Where does it hurt?"), patient("My upper right molar."),
  student("How bad is it?"), patient("Eight out of ten."),
  student("When did this start?"), patient("Yesterday evening."),
];
const notes = [note("my cheek is swollen"), note("Where does it hurt?"), note("upper right molar"),
  note("eight out of ten"), note("yesterday evening")];
const picked = verifiedNotes(history, notes);
assert.deepEqual(picked.map(value => value.transcriptEvidence), ["my  cheek is swollen", "Where does it hurt?", "Eight out of ten"]);
const items = buildReview(history, feedback(...picked));
assert.deepEqual(items.map(item => item.index), [0, 2, 4]);
assert.equal(items[1].highlight.role, "student");
assert.equal(items[0].highlight.role, "patient");
assert.equal(items[0].patient.slice(items[0].highlight.start, items[0].highlight.end), "my  cheek is swollen");
assert.equal(pairAt(history, 1), null);
assert.equal(pairAt(history, -1), null);
assert.equal(pairAt(history, 0.2), null);
assert.equal(pairAt(history, 99), null);
assert.equal(pairAt([student("First?"), student("Second?"), patient("Yes.")], 0), null);
assert.deepEqual(buildReview(history, feedback()), []);
assert.deepEqual(verifiedNotes(history, [note(null), note("my jaw is broken"), note("molar. How bad"),
  note("ight out of ten"), note("swollen"), note("my.*swollen")]), []);
assert.deepEqual(verifiedNotes([...history, ...history], notes), []);
assert.deepEqual(verifiedNotes([patient("A standalone reply"), ...history], [note("A standalone reply")]), []);
assert.deepEqual(verifiedNotes([student("What happened?"), patient("")], [note("What happened?")]), []);
assert.equal(buildReview(history, { ...feedback(), missedOrIncompleteAreas: ["Swelling progression"] })[0].index, 0);
assert.deepEqual(buildReview(history, { ...feedback(), missedOrIncompleteAreas: ["Allergies"] }), []);
assert.equal(buildReview(history, feedback(note("unknown detail"))).length, 0);
console.log("Mentor review validation passed for all five cases, evidence filtering, highlights and exchange selection.");
