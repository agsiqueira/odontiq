// One-use staging check through the application grading pipeline.
// No accounts, stored reports or changes to encounter data.
import { createJiti } from "jiti";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
const env=process.env, base="https://odontiq-staging-p0q1.onrender.com";
const stamp=()=>new Date().toISOString(), wait=ms=>new Promise(r=>setTimeout(r,ms));
const emit=(data,key="ODGRD59")=>console.log(key+" "+JSON.stringify(data));
const check=b=>{if(!b)throw new Error("check")};
const code=e=>String(e?.status||e?.errors?.[0]?.code||e?.name||"error").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,48);
const jiti=createJiti(import.meta.url,{alias:{"@":process.cwd()+"/src","server-only":process.cwd()+"/node_modules/server-only/empty.js"}});
const {getCaseById}=jiti(process.cwd()+"/src/lib/cases.ts");

const {detectStudentMessageChecklistCoverage:student,detectClinicalChecklistCoverage:exam}=jiti(process.cwd()+"/src/lib/checklistCoverage.ts");

const {scoreFacultyRubricEvaluations}=jiti(process.cwd()+"/src/lib/facultyRubric/scoring.ts");
const {buildFacultyReport}=jiti(process.cwd()+"/src/lib/facultyRubric/report/builder.ts");
const {facultyRubrics}=jiti(process.cwd()+"/src/lib/facultyRubric/caseRubrics.ts");

const {evaluateFacultyRubricForEncounter}=jiti(process.cwd()+"/src/lib/facultyRubric/evaluation/orchestrator.ts");
const {getAIProvider}=jiti(process.cwd()+"/src/lib/ai/index.ts");
function view(s){
 for(const item of s.c.assets.examinations){
  s.examsSeen.push(item.id);
  s.events.push({type:"examination_viewed",timestamp:stamp(),payload:{examinationId:item.id,caseId:s.caseId,label:item.label,action:"viewed"}});
  const r=exam({caseData:s.c,encounterEvents:s.events,examinationsViewed:s.examsSeen,existingCoveredChecklistIds:s.covered});
  s.covered.push(...r.newlyCoveredChecklistIds);s.evidence.push(...r.evidence);
 }
}
async function restore(s) {
 for(let i=0;i<s.text.length/2;i++){
  const message=s.text[2*i], answer=s.text[2*i+1],t=stamp(),id=randomUUID(),pid=randomUUID();
  const c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
  s.history.push({role:"student",text:message,id,timestamp:t},{role:"patient",text:answer,id:pid,timestamp:stamp()});
  s.events.push({type:"student_message_sent",timestamp:t,payload:{messageId:id,role:"student",text:message,checklistCoverage:c.evidence}},
      {type:"patient_response_generated",timestamp:stamp(),payload:{messageId:pid,role:"patient",requestId:"qa-"+id}});
  s.covered.push(...c.newlyCoveredChecklistIds);s.evidence.push(...c.evidence);
  if(i===9)view(s);

 }
 s.done=stamp();
 s.events.push({type:"finish_consultation_clicked",timestamp:s.done,payload:{coveredChecklistItems:s.covered,coverageEvidence:s.evidence,coveredFacts:[]}});
}
const plain=a=>JSON.parse(JSON.stringify(a));
const norm=s=>String(s??"").toLowerCase().replace(/\s+/g," ").trim();
function verify(s,r){
 const ev=r.evaluation.evaluations,byId=new Map(s.history.map((m,i)=>[m.id,{...m,turn:1+Math.floor(i/2)}]));
 const scores=scoreFacultyRubricEvaluations({caseId:s.caseId,evaluations:ev});
 const adjusted=plain(scores);
 if(Math.abs(adjusted.rawPercentage-r.score.rawPercentage)<1e-10)adjusted.rawPercentage=r.score.rawPercentage;
 const computed=buildFacultyReport({rubric:facultyRubrics.find(c=>c.caseId===s.caseId),completedEvaluations:ev,score:scores,generatedAt:stamp()});
 let traced=0,links=0;
 const rows=ev.map(t=>{
   const cited=[],patient=[];
   for(const e of t.evidence){
     if(!["student-message","patient-response"].includes(e.source))continue;
     links++;
     const m=byId.get(e.messageId);
     if(m&&((m.role==="student")===(e.source==="student-message"))&&norm(e.excerpt)&&norm(m.text).includes(norm(e.excerpt)))traced++;
     if(m?.role==="student")cited.push(m.turn);
     if(m?.role==="patient")patient.push(m.turn);
   }
   return [t.criterionId,t.status,t.evaluationMethod,cited,t.observedValue,patient];
 });
 const nsaid=r.report.strengths.find(t=>t.criterionId==="C3-MP-007");
 const out={items:scores.criteria.map(c=>[c.criterionId,c.status,c.earnedPoints,c.penaltyPoints,c.observedValue,c.expected]),pass:scores.passStatus,recomputed:isDeepStrictEqual(r.score,adjusted),feedback:isDeepStrictEqual(r.report.strengths,plain(computed.strengths))&&isDeepStrictEqual(r.report.improvementAreas,plain(computed.improvementAreas)),links,traced,rows,nsaid:nsaid?(/adv[iy]sed avoiding/i.test(nsaid.title)?"avoided":"other"):"absent",points:[scores.earnedPoints,scores.possiblePoints,scores.penaltyPoints],strengths:r.report.strengths.slice(0,3).map(x=>x.criterionId),gaps:r.report.improvementAreas.filter(x=>x.status==="not-met").slice(0,3).map(x=>x.criterionId)};
 const v=Buffer.from(JSON.stringify(out)).toString("base64");
 for(let i=0;i<v.length;i+=1750)emit({k:s.k,index:i/1750,total:Math.ceil(v.length/1750),v:v.slice(i,i+1750)},"ODROWS59_"+s.k+"_");
 return {traced,links,recomputed:out.recomputed,feedback:out.feedback,nsaid:out.nsaid};
}

async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled")return;
 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"&&(!env.RENDER_EXTERNAL_URL||env.RENDER_EXTERNAL_URL===base));
 await import("./checkStaging.mjs");
 const fixtures=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:72000}).toString());
 delete env.ODONTIQ_REPLAY_ONCE;
 check(fixtures.length===4&&fixtures.every((s,i)=>s.k===[3,5,7,10][i]&&s.caseId==="case-0"+[3,5,2,5][i]&&s.text.length===[28,30,24,24][i]&&s.text.every(x=>typeof x==="string"&&x.length>0&&x.length<1200)));
 const provider=getAIProvider();
 check(provider.name==="navigator");
 emit({stage:"begin",count:fixtures.length,provider:provider.name});
 for(const f of fixtures) {
   const s={...f,c:getCaseById(f.caseId),history:[],events:[],examsSeen:[],covered:[],evidence:[]};
   await restore(s);
   let calls=0;
   const evaluation=await evaluateFacultyRubricForEncounter({
      caseId:s.caseId,conversationHistory:s.history,encounterEvents:s.events,coveredChecklistItems:s.covered,
      generateText:async input=>{calls++;return provider.generateText(input)}
   });
   emit({k:s.k,scored:evaluation.status,calls});
   if(evaluation.status!=="complete"||!calls)continue;
   const score=scoreFacultyRubricEvaluations({caseId:s.caseId,evaluations:evaluation.evaluations});
   const report=buildFacultyReport({rubric:facultyRubrics.find(c=>c.caseId===s.caseId),completedEvaluations:evaluation.evaluations,score,generatedAt:stamp()});
   check(!report.reportMetadata.validationErrors.length);
   const checks=verify(s,plain({evaluation,score,report}));
   emit({k:s.k,...checks,score:score.adjustedPoints});
 }
 emit({stage:"finished"});
}
try{await run()}catch(e){emit({stage:"failed",error:code(e)})}
