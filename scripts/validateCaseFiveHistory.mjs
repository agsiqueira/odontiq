// Synthetic exchanges only. Run with npm run validate:grading.
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
const load = createJiti(import.meta.url, {
  alias: { "@": path.resolve("src"), "server-only": path.resolve("node_modules/server-only/empty.js") },
});
const lib = "../src/lib/facultyRubric/";
const { facultyRubrics } = load(lib + "caseRubrics.ts");
const { evaluateDeterministicFacultyCriteria } = load(lib + "evaluation/deterministic.ts");
const { evaluateSemanticFacultyCriteria } = load(lib + "evaluation/semantic.ts");
const { validateExplicitLearnerEvidence, validateTargetedSemanticEvidence } = load(lib + "evaluation/semanticEvidenceRules.ts");
const { finalizeMissingSupportedCriteria } = load(lib + "evaluation/finalization.ts");
const { scoreFacultyRubricEvaluations } = load(lib + "scoring.ts");
const caseId = "case-05";
const rubric = facultyRubrics.find(c => c.caseId === caseId);
const [allergy, cold, meds, course, screen, access, night] = [
  "C5-IG-002", "C5-IG-004", "C5-IG-006", "C5-IG-007", "C5-IG-010", "C5-PC-004", "C5-CF-004",
];
const input = messages => ({ caseId, messages, events: [], coveredChecklistItems: [] });
const turns = lines => lines.map((content, i) => ({
  id: "t" + i, role: i % 2 ? "patient" : "student", content,
}));
let count = 0;
function check(id, lines, expected = []) {
  const messages = turns(lines);
  const criterion = rubric.criteria.find(c => c.id === id);
  const hit = evaluateDeterministicFacultyCriteria(input(messages)).find(r => r.criterionId === id);
  const context = id + " " + JSON.stringify(lines);
  assert.deepEqual(hit?.evidence.map(e => e.messageId) ?? [], expected.map(n => "t" + n), context);
  if (hit) assert.equal(hit.status, "met");
  function supported(positions) {
    const result = {
      learnerEvidenceMessageIds: positions.filter(n => !(n % 2)).map(n => "t" + n),
      contextualPatientMessageIds: positions.filter(n => n % 2).map(n => "t" + n),
    };
    const explicit = validateExplicitLearnerEvidence({ criterion, messages, result });
    const targeted = validateTargetedSemanticEvidence({ criterionId: id, criterionName: criterion.name, messages, result });
    assert.equal(explicit.valid, targeted.valid, context);
    return explicit.valid;
  }
  assert.equal(supported(messages.map((_, i) => i)), expected.length > 0, context);
  if (expected.length) {
    assert(supported(expected), context);
    for (const n of expected) assert(!supported(expected.filter(v => v !== n)), context);
  }
  count++;
}
const two = [0, 1], four = [0, 1, 2, 3];
const medical = ["What conditions, medicines or drug allergies do you have?", "I take ibuprofen. No known medication allergies."];
check(allergy, medical, two);
check(meds, medical, two);
check(allergy, ["Are you allergic to penicillin?", "No."], two);
check(allergy, ["Do you have allergies?", "Amoxicillin gives me hives."], two);
check(allergy, ["Any food allergies?", "No. I am allergic to penicillin."]);
check(allergy, ["Any allergies?", "Pollen."]);
check(allergy, ["Any medication for allergies?", "I take medicine for pollen allergies."]);
check(allergy, ["Have you tried ibuprofen?", "No drug allergies."]);
check(allergy, ["Is your mother allergic to penicillin?", "Yes."]);
check(meds, ["Have you taken anything for this pain?", "Nothing."], two);
check(meds, ["What medications are you taking at home?", "None."], two);
check(meds, ["Any medication allergies?", "I take ibuprofen."]);
check(meds, ["Are you allergic to ibuprofen?", "I use ibuprofen."]);
check(meds, ["Would you like to try ibuprofen?", "Yes."]);
check(meds, ["Do you take anything for your allergies?", "I use an antihistamine."]);
check(meds, ["What brings you in?", "I took ibuprofen."]);
check(meds, ["What medicines could help you?", "I took ibuprofen."]);
check(meds, ["Any medicines?", "None."], two);
check(meds, ["Did you have swelling after taking ibuprofen?", "Yes."]);
const trigger = ["Is it worse with cold water?", "Yes, it hurts."];
const follow = ["How long does it last after that?", "It hurts for another minute."];
check(cold, [...trigger, ...follow], four);
check(cold, ["Does the pain stop right away after the cold is removed?", "Yes."], two);
check(cold, ["After an icy drink does the pain linger?", "For a few minutes."], two);
check(cold, follow);
check(cold, ["Does chewing hurt?", "Yes.", ...follow]);
check(cold, ["Does cold hurt?", "No.", ...follow]);
check(cold, [...trigger, "When did the pain begin?", "Four days ago.", ...follow]);
check(cold, [...trigger, "Does the medicine last long?", "No."]);
check(cold, ["How long have you been sensitive to cold?", "A week."]);
check(cold, ["How long does your cold last?", "A week."]);
check(cold, ["Does cold hurt?", "Yes, it lingers."]);
check(cold, ["The pain lingers after cold is removed.", "That's right."]);
check(cold, ["Do you drink cold water at work?", "Yes.", ...follow]);
check(cold, [...trigger, "What helps?", "Ice.", ...follow]);
const where = ["Where do you feel it?", "In the lower left jaw."];
const when = ["When did the pain begin?", "Four days ago."];
check(course, [...where, ...when], four);
check(course, [...when, ...where], four);
check(course, ["Where is it and how long have you had it?", "Bottom left. It's been 4 days."], two);
check(course, ["Where does it hurt?", "Lower left for four days."]);
check(course, ["How long has it hurt?", "For four days, on the lower left."]);
check(course, [...where, "When did it start?", "Four weeks ago."]);
check(course, [...where, "When did it start?", "Not sure, maybe four days ago."]);
check(course, ["Where is the pain?", "Not the lower left.", ...when]);
check(course, ["Where do you work?", "Lower left.", ...when]);
check(course, [...where, "How long were you taking medicine?", "Four days."]);
check(course, ["Where is the pain?", "Upper right.", ...when]);
const infection = ["Any swelling, drainage or fever?", "I haven't noticed any swelling or drainage. No fever either. I'm unsure about chills."];
const airway = ["Any difficulty breathing or swallowing?", "No, I'm not having any trouble breathing or swallowing."];
check(screen, [...infection, ...airway], four);
check(screen, [...airway, ...infection], four);
check(screen, ["Any fever, swelling or drainage?", "No.", "Any breathing or swallowing problems?", "None."], four);
check(screen, ["Any fever, swelling or pus?", "No fever, swelling or pus.", "Trouble breathing?", "I breathe normally.", "Difficulty swallowing?", "No."], [0, 1, 2, 3, 4, 5]);
check(screen, infection);
check(screen, airway);
check(screen, [...infection, "Can you breathe and swallow?", "No."]);
check(screen, [...infection, "Trouble breathing?", "No difficulty breathing or swallowing."]);
check(screen, [...infection, airway[0], "No trouble breathing but I have difficulty swallowing."]);
check(screen, [...infection, airway[0], "No trouble breathing. I'm not sure about swallowing."]);
check(screen, ["Any fever, swelling or drainage?", "No fever, but I have drainage. No swelling.", ...airway]);
check(screen, ["Any fever, swelling or drainage?", "No fever. No swelling.", ...airway]);
check(screen, [...infection, ...airway, "Did anything change?", "Actually I have a fever now."]);
check(screen, ["What brings you in?", "No swelling, drainage or fever.", ...airway]);
check(screen, ["Any fever, swelling or drainage?", "No fever or drainage and a swollen jaw.", ...airway]);
check(screen, [...infection, airway[0], "No trouble swallowing but I cannot breathe."]);
const previous = ["When did you last see a dentist?", "I cannot pay for care."];
const future = ["Can you afford dental care or do you need a free clinic?", "I need a free clinic."];
check(access, [...previous, ...future], [2, 3]);
check(access, ["Will you be able to see a dentist soon?", "I can."], two);
check(access, previous);
check(access, ["Who is your dentist?", "I can't afford a visit."]);
check(access, ["Can you tell me when you last saw a dentist?", "Years ago."]);
check(access, ["We should find a free clinic. What do you prefer?", "I have no insurance."]);
check(access, ["Can you tell the dentist about this?", "Sure."]);
check(night, ["Does it start by itself?", "Yes."], two);
check(night, ["Does your tooth hurt at night?", "I have pain at night."], two);
check(night, ["Is it waking you at night?", "It wakes me every night."], two);
check(night, ["Does the pain start without a trigger?", "It never starts by itself."]);
check(night, ["Does it wake you up?", "No, I sleep fine."]);
check(night, ["Does it start on its own or wake you up at night?", "Yes."]);
check(night, ["How are you coping?", "The tooth wakes me up every night."]);
check(night, ["What brings you in?", "The tooth hurts without a trigger."]);
console.log(count + " Case 5 history evidence checks passed.");

// Hold the patient's statements fixed. A model omission, over-generous
// proposal, or uncertain result must not change a supported finding.
const targets = [allergy, cold, meds, course, screen, access, night];
const versions = [
  ["Where is it and when did it start?", "Does it start on its own or wake you at night?", ...trigger, follow[0]],
  ["How long has it hurt and which side is it?", "Has the pain interrupted your sleep?", "Do cold beverages make it worse?", trigger[1], "Does it linger afterwards?"],
  ["What brings you here?", "How do you cope?", "What else?", trigger[1], "How are you doing?"],
];
let replays = 0;
for (const [index, [onset, sleep, stimulus, response, followUp]] of versions.entries()) {
  const control = index === 2;
  const messages = turns([
    onset, "The lower-left jaw, getting worse for four days.",
    sleep, "It wakes me up at night.",
    stimulus, response, followUp, follow[1],
    control ? "Anything else?" : infection[0], infection[1],
    control ? "Can I help?" : airway[0], airway[1],
    control ? "What else is bothering you?" : medical[0], medical[1],
    control ? previous[0] : future[0], future[1],
  ]);
  for (const state of ["omitted", "met", "uncertain", "not-met"]) {
    const result = await evaluateSemanticFacultyCriteria({
      input: input(messages),
      generateText: async ({ messages: prompt }) => {
        const { requestedCriteria, transcript } = JSON.parse(prompt[0].content);
        const requested = requestedCriteria.map(c => rubric.criteria.find(item => item.title === c.title).id);
        const results = targets.filter(id => state !== "omitted" && requested.includes(id)).map(criterionId => ({
          criterionId: requestedCriteria[requested.indexOf(criterionId)].id, status: state, confidence: 0.95, evidenceExcerpts: [],
          learnerEvidenceMessageIds: (transcript ?? messages).filter(m => m.role === "student").map(m => m.id),
          contextualPatientMessageIds: (transcript ?? messages).filter(m => m.role === "patient").map(m => m.id),
          rationale: "Synthetic test proposal.",
        }));
        return { text: JSON.stringify({ results }) };
      },
    });
    const evaluations = finalizeMissingSupportedCriteria({ caseId, evaluations: result.mergedEvaluations, evaluatedAt: new Date().toISOString() });
    const score = scoreFacultyRubricEvaluations({ caseId, evaluations });
    for (const id of targets) {
      const hits = evaluations.filter(e => e.criterionId === id);
      assert.equal(hits.length, 1);
      assert.equal(score.criteria.find(c => c.criterionId === id).earnedPoints, Number(!control), id + " / " + index + " / " + state);
      if (!control) {
        assert.equal(hits[0].evaluationMethod, "deterministic");
        assert(!result.requestedCriterionIds.includes(id));
      }
    }
    replays++;
  }
}
console.log(replays + " Case 5 grading replays passed.");
