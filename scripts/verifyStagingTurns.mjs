// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { createJiti } from "jiti";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
const env=process.env, base="https://odontiq-staging-p0q1.onrender.com";
const stamp=()=>new Date().toISOString(), wait=ms=>new Promise(r=>setTimeout(r,ms));
const emit=(data,key="ODGRD52")=>console.log(key+" "+JSON.stringify(data));
const check=b=>{if(!b)throw new Error("check")};
const code=e=>String(e?.status||e?.errors?.[0]?.code||e?.name||"error").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,48);
const jiti=createJiti(import.meta.url,{alias:{"@":process.cwd()+"/src"}});
const {getCaseById}=jiti(process.cwd()+"/src/lib/cases.ts");
const {buildEncounterDocument}=jiti(process.cwd()+"/src/lib/encounter/encounterDocumentBuilder.ts");
const {detectStudentMessageChecklistCoverage:student,detectClinicalChecklistCoverage:exam}=jiti(process.cwd()+"/src/lib/checklistCoverage.ts");

const {scoreFacultyRubricEvaluations}=jiti(process.cwd()+"/src/lib/facultyRubric/scoring.ts");
const {buildFacultyReport}=jiti(process.cwd()+"/src/lib/facultyRubric/report/builder.ts");
const {facultyRubrics}=jiti(process.cwd()+"/src/lib/facultyRubric/caseRubrics.ts");
let clerk,learners=[],stage="guard";
// Rate-limit only the test harness. Do not replay report generation.
async function clerkRequest(fn) {
 for(let i=0;;i++){
  try{return await fn()}catch(err){
   if(err?.status!==429||i>=4)throw err;
   const retry=Number(err.retryAfter);
   await wait(1000*(Number.isFinite(retry)&&retry>0 ? Math.max(2,retry+1) : 15*(i+1)));
  }
 }
}
async function freshToken(s){
 if(s.token&&Date.now()-s.issued<35000)return s.token;
 s.issued=Date.now();
 const token=await clerkRequest(()=>clerk.sessions.getToken(s.session.id));
 s.token=token.jwt;
 return s.token;
}
// Only UUID-addressed test users created by the aborted setup, within
// its logged setup interval. Refuse an unexpected set before any change.
async function cleanInterruptedSetup(){
 const from=Date.parse("2026-12-30T03:48:38Z"),until=Date.parse("2026-12-30T03:49:08Z");
 const testEmail=/^odq-grade-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\+clerk_test@example\.com$/;
 const lookup=async()=>{
  const r=await clerkRequest(()=>clerk.users.getUserList({query:'odq-grade-',createdAtAfter:from,createdAtBefore:until,limit:50}));
  check(r.totalCount===r.data.length);
  return r.data.filter(u=>u.createdAt>=from&&u.createdAt<until&&u.emailAddresses.length===1&&testEmail.test(u.emailAddresses[0].emailAddress));
 };
 const selected=await lookup();
 emit({stage:"prior-found",count:selected.length});
 check(selected.length===24&&new Set(selected.map(u=>u.id)).size===24);
 let revoked=0, removed=0;
 for(const u of selected){
  const active=await clerkRequest(()=>clerk.sessions.getSessionList({userId:u.id,status:"active",limit:5}));
  check(active.totalCount===active.data.length&&active.data.length<=1);
  for(const s of active.data){
   check(s.userId===u.id&&s.createdAt>=from&&s.createdAt<until);
   await clerkRequest(()=>clerk.sessions.revokeSession(s.id));revoked++;
  }
  await clerkRequest(()=>clerk.users.deleteUser(u.id));removed++;
  await wait(550);
 }
 await wait(1500);
 const remaining=(await lookup()).length;
 emit({stage:"prior-clean",revoked,removed,remaining});
 check(removed===24&&remaining===0);
}

async function api(s,path,method="GET",body){

 const token=await freshToken(s);
 const opt={method,headers:{authorization:"Bearer "+token,"content-type":"application/json"},redirect:"manual"};
 if(body)opt.body=JSON.stringify(body);
 const r=await fetch(base+path,{...opt,signal:AbortSignal.timeout(path.startsWith("/api/reports/")?300000:100000)});
 if(!r.ok){
   const m=await r.json().catch(()=>({}));

   throw Object.assign(new Error("request"),{status:r.status,failedAt:String(m.stage??"").replace(/[^a-z-]/g,"").slice(0,30)});
 }
 return r.json();
}
async function setup(s){
 const email="odq-grade-"+randomUUID()+"+clerk_test@example.com";
 s.user=await clerkRequest(()=>clerk.users.createUser({emailAddress:[email],password:"Aa9!"+randomUUID()}));
 check(s.user.id&&s.user.emailAddresses.some(e=>e.emailAddress===email));
 s.session=await clerkRequest(()=>clerk.sessions.createSession({userId:s.user.id}));
 check((await api(s,"/api/me")).clerkUserId===s.user.id);
 const e=await api(s,"/api/encounters/start","POST",{caseId:s.caseId,fresh:true});
 check(e.id&&e.caseId===s.caseId&&e.status==="ACTIVE"&&e.fresh);
 s.id=e.id;s.version=e.version;s.attempt=randomUUID();s.created=stamp();
}
function view(s){
 for(const item of s.c.assets.examinations){
  s.examsSeen.push(item.id);
  s.events.push({type:"examination_viewed",timestamp:stamp(),payload:{examinationId:item.id,caseId:s.caseId,label:item.label,action:"viewed"}});
  const r=exam({caseData:s.c,encounterEvents:s.events,examinationsViewed:s.examsSeen,existingCoveredChecklistIds:s.covered});
  s.covered.push(...r.newlyCoveredChecklistIds);s.evidence.push(...r.evidence);
 }
}
function document(s,finish){
 return buildEncounterDocument({serverEncounterId:s.id,caseId:s.caseId,attemptId:finish?s.attempt:undefined,
  encounterVersion:s.version,messages:s.history,examinationIds:s.examsSeen,lifecycleEvents:s.events,disclosedFacts:[],
  coveredChecklistItemIds:s.covered,coverageEvidence:s.evidence,startedAt:s.created,createdAt:s.created,
  updatedAt:stamp(),completedAt:finish?s.done:undefined,activeDurationMs:Date.now()-Date.parse(s.created)});
}
const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v.text===b[i].text&&v.role===b[i].role&&v.id===b[i].id);
async function sync(s,finish=false){
 const d=document(s,finish);
 const saved=await api(s,"/api/encounters/"+s.id,"PATCH",{revision:s.version,document:d});
 check(saved.id===s.id&&saved.revision>s.version&&equal(s.history,saved.document.messages));
 s.version=saved.revision;
 if(!finish)return;
 const result=await api(s,"/api/encounters/"+s.id+"/complete","POST");
 check(result.status==="COMPLETED"&&result.id===s.id);
 s.version=result.version;
 const a=await api(s,"/api/completed-attempts/"+s.attempt+"/reconcile","POST",{caseId:s.caseId,serverEncounterId:s.id,completedAt:s.done,document:document(s,true)});
 check(a.success&&a.encounterId===s.id);
 const r=await api(s,"/api/reports/"+s.attempt);
 check(r.caseId===s.caseId&&equal(s.history,r.transcript));
 s.confirmed=true;
}

async function restore(s) {
 for(let i=0;i<15;i++){
  const message=s.text[2*i], answer=s.text[2*i+1],t=stamp(),id=randomUUID(),pid=randomUUID();
  const c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
  s.history.push({role:"student",text:message,id,timestamp:t},{role:"patient",text:answer,id:pid,timestamp:stamp()});
  s.events.push({type:"student_message_sent",timestamp:t,payload:{messageId:id,role:"student",text:message,checklistCoverage:c.evidence}},
      {type:"patient_response_generated",timestamp:stamp(),payload:{messageId:pid,role:"patient",requestId:"qa-"+id}});
  s.covered.push(...c.newlyCoveredChecklistIds);s.evidence.push(...c.evidence);
  if(i===9)view(s);
  if(i===4||i===9)await sync(s);
 }
 s.done=stamp();
 s.events.push({type:"finish_consultation_clicked",timestamp:s.done,payload:{coveredChecklistItems:s.covered,coverageEvidence:s.evidence,coveredFacts:[]}});
 await sync(s,true);
 emit({k:s.k,saved:s.confirmed,n:s.history.length,exams:s.examsSeen.length});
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
 const out={recomputed:isDeepStrictEqual(r.score,adjusted),feedback:isDeepStrictEqual(r.report.strengths,plain(computed.strengths))&&isDeepStrictEqual(r.report.improvementAreas,plain(computed.improvementAreas)),links,traced,rows,nsaid:nsaid?(/adv[iy]sed avoiding/i.test(nsaid.title)?"avoided":"other"):"absent",points:[scores.earnedPoints,scores.possiblePoints,scores.penaltyPoints],strengths:r.report.strengths.slice(0,3).map(x=>x.criterionId),gaps:r.report.improvementAreas.filter(x=>x.status==="not-met").slice(0,3).map(x=>x.criterionId)};
 const v=Buffer.from(JSON.stringify(out)).toString("base64");
 for(let i=0;i<v.length;i+=1750)emit({k:s.k,index:i/1750,total:Math.ceil(v.length/1750),v:v.slice(i,i+1750)},"ODROWS52_"+s.k+"_");
 return {traced,links,recomputed:out.recomputed,feedback:out.feedback,nsaid:out.nsaid};
}
async function grade(s){
 const begin=Date.now(),path="/api/reports/"+s.attempt;
 try{
  let q;
  try{q=await api(s,path,"POST")}catch(e){emit({k:s.k,scoreRequest:code(e),failedAt:e.failedAt})}
  let r=await api(s,path);
  for(let i=0;i<28&&r.status==="in-progress";i++){await wait(5000);r=await api(s,path)}
  check(r.caseId===s.caseId&&equal(s.history,r.transcript));
  const same=!!q&&isDeepStrictEqual(r.score,q.score)&&isDeepStrictEqual(r.evaluation,q.evaluation)&&isDeepStrictEqual(r.report,q.report);
  emit({k:s.k,scored:r.status,pct:r.score?.percentage,ms:Date.now()-begin,same});
  if(r.status==="complete")emit({k:s.k,...verify(s,r)});
 }catch(e){emit({k:s.k,failed:"verification",error:code(e)})}
}
async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled")return;
 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"&&(!env.RENDER_EXTERNAL_URL||env.RENDER_EXTERNAL_URL===base));
 await import("./checkStaging.mjs");
 const fixture=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:120000}).toString());
 check(fixture.length===24&&fixture.every((s,i)=>s.k===i+1&&s.caseId==="case-0"+(1+Math.floor(i%12/3))&&s.text.length===30&&s.text.every(x=>typeof x==="string"&&x.length>0&&x.length<1200)));
 check(fixture.every((s,i)=>isDeepStrictEqual(s.text,fixture[i%12].text)&&
   s.text.every((v,j)=>(j%2===0&&j<26)||v===fixture[i-i%3].text[j])));
 check(fixture.filter((s,i)=>i%3===0).every((s,i)=>new Set(fixture.slice(i*3,i*3+3).map(t=>JSON.stringify(t.text))).size===3));
 delete env.ODONTIQ_REPLAY_ONCE;
 learners=fixture.map(f=>({...f,c:getCaseById(f.caseId),history:[],events:[],examsSeen:[],covered:[],evidence:[]}));
 stage="setup";emit({stage});
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 stage="prior";await cleanInterruptedSetup();stage="setup";emit({stage:"creating"});
 for(const s of learners){await setup(s);await wait(1200)}
 check(new Set(learners.map(s=>s.user.id)).size===24&&new Set(learners.map(s=>s.id)).size===24);
 stage="restore";
 for(const s of learners){await restore(s);await wait(800)}
 const queue=learners.filter(s=>s.confirmed);
 check(queue.length===24);
 stage="grades";emit({stage,ready:queue.length});
 const worker=async()=>{while(queue.length)await grade(queue.shift())};
 await Promise.all([worker(),worker(),worker()]);
}
try{await run()}catch(e){emit({failed:stage,error:code(e)})}
finally{
 let revoked=0,removed=0;
 for(const s of learners){
  if(s.session?.id)try{await clerkRequest(()=>clerk.sessions.revokeSession(s.session.id));revoked++}catch{emit({k:s.k,failed:"revoke"})}
  if(s.user?.id)try{await clerkRequest(()=>clerk.users.deleteUser(s.user.id));removed++}catch(e){emit({k:s.k,failed:"cleanup",error:code(e)})}
  if(s.user)await wait(450);
 }
 const created=learners.map(s=>s.user?.id).filter(Boolean);
 if(created.length){
  try{
   const verify=await clerkRequest(()=>clerk.users.getUserList({userId:created,limit:30}));
   emit({stage:"current-clean",remaining:verify.totalCount});
  }catch(e){emit({failed:"verify-clean",error:code(e)})}
 }
 if(learners.length)emit({stage:"finished",removed,revoked});
}
