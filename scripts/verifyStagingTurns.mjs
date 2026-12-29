// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { createJiti } from "jiti";
import { randomUUID } from "node:crypto";
import { deflateSync,inflateSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
const env=process.env, base="https://odontiq-staging-p0q1.onrender.com";
const stamp=()=>new Date().toISOString(), wait=ms=>new Promise(r=>setTimeout(r,ms));
const emit=(data,key="ODLIVE33")=>console.log(key+" "+JSON.stringify(data));
const check=b=>{if(!b)throw new Error("check")};
const code=e=>String(e?.status||e?.errors?.[0]?.code||e?.name||"error").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,48);
function save(k,section,data){
 const s=deflateSync(JSON.stringify(data),{level:9}).toString("base64");
 const n=Math.ceil(s.length/2000);
 for(let j=0;j<n;j++) emit({k,section,j,n,v:s.slice(j*2000,j*2000+2000)},"ODRES33_"+k+"_");
}
const jiti=createJiti(import.meta.url,{alias:{"@":process.cwd()+"/src"}});
const {getCaseById}=jiti(process.cwd()+"/src/lib/cases.ts");
const {buildEncounterDocument}=jiti(process.cwd()+"/src/lib/encounter/encounterDocumentBuilder.ts");
const {detectStudentMessageChecklistCoverage:student,detectClinicalChecklistCoverage:exam}=jiti(process.cwd()+"/src/lib/checklistCoverage.ts");
let clerk, learners=[], stage="guard", start, next, inFlight=0, peak=0, blocked=0, failures=0;
async function api(s,path,method="GET",body,ready){
 if(ready)await ready();
 const token=await clerk.sessions.getToken(s.session.id);
 const opt={method,headers:{authorization:"Bearer "+token.jwt,"content-type":"application/json"},redirect:"manual"};
 if(body)opt.body=JSON.stringify(body);
 const r=await fetch(base+path,{...opt,signal:AbortSignal.timeout(path.startsWith("/api/reports/")?300000:100000)});
 if(!r.ok){
   const m=await r.json().catch(()=>({}));
   const reason=String(m.error??"");
   const known=reason.match(/(?:missing required fact |contradiction.*?)(c[1-5]\.[a-z0-9-]+)/i)?.[1];
   const kind=reason.startsWith("Final patient response rejected:")?"final":/validation/i.test(reason)?"validation":/rejected/i.test(reason)?"rejection":"other";
   emit({k:s.k,kind,known,reasonCode:/^(?:Final patient response rejected: )?[a-zA-Z][a-z ._-]{2,75}$/.test(reason)?reason:undefined});
   const category=/rate.limit|429/i.test(reason)?"rate":/valid|integrity|guard|reject|final|contradict/i.test(reason)?"validation":/timeout|timed out/i.test(reason)?"timeout":/provider|navigator|upstream/i.test(reason)?"provider":"other";
   throw Object.assign(new Error("request"),{status:r.status,category,failedAt:String(m.stage??"").replace(/[^a-z-]/g,"").slice(0,30)});
 }
 return r.json();
}
async function setup(s){
 const email="odq-cohort-"+randomUUID()+"+clerk_test@example.com";
 s.user=await clerk.users.createUser({emailAddress:[email],password:"Aa9!"+randomUUID()});
 check(s.user.id&&s.user.emailAddresses.some(e=>e.emailAddress===email));
 s.session=await clerk.sessions.createSession({userId:s.user.id});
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
// Compare the live API with the contract built from the same staging revision.
const lib=f=>jiti(process.cwd()+"/src/lib/"+f+".ts");
const {loadCase}=jiti(process.cwd()+"/src/data/cases/index.ts");
function contract(s,message){
 const caseData=loadCase(s.caseId),facts=caseData.supportingInfo.patientFacts;
 const disclosureState=lib("patientDisclosure").buildPatientDisclosureState({caseData,conversation:s.history,latestStudentMessage:message});
 const expected=lib("patientImmediateResponse").patientImmediateResponse({caseId:s.caseId,message,disclosureState});
 if(!expected)return;
 const requiredFacts=lib("patientTurnFacts").requiredFactsForTurn(disclosureState,message,facts);
 const answer=lib("patientQuestions/eligibility").patientAnswerWithoutQuestions(expected);
 const {validatePatientFinalResponse:valid}=lib("patientFinalResponse");
 const basic=valid(answer,{canonicalFacts:facts});
 const scoped=valid(answer,{canonicalFacts:facts,visibleFacts:facts,requiredFacts,latestStudentMessage:message,priorPatientDialogue:s.history.filter(m=>m.role==="patient").slice(-5).map(m=>m.text)});
 emit({k:s.k,before:s.turns.length+1,local:basic.valid&&scoped.valid,required:requiredFacts.map(f=>f.id)});
 return answer;
}
let release,count=0;
const gate=new Promise(resolve=>release=resolve);
async function send(s,i){
 let message=s.messages[i],t=stamp(),id=randomUUID();
 let c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
 let covered=[...s.covered,...c.newlyCoveredChecklistIds];
 const data={caseId:s.caseId,encounterId:s.id,requestId:"od33-"+id,studentMessageId:id,userMessage:message,message,submissionSource:"text",
  conversation:s.history,coveredChecklistItems:covered};
 const attempts=[];
 for(let a=0;a<3;a++){
  let began=0;
  try{
   // Restore the synthetic prefix, then submit the remaining questions to staging.
   const expected=i>=s.recorded.length?contract(s,message):undefined;
   const res=i<s.recorded.length ? {success:true,response:s.recorded[i],encounterId:s.id,requestId:data.requestId,patientMessageId:randomUUID()} : await api(s,"/api/conversation","POST",data,async()=>{
    if(i===s.recorded.length&&!a){
      if(++count===3){start=Date.now();next=start+5200;release()}
      await gate;
    }else{
      const slot=next;
      next=Math.max(next,Date.now())+1700;
      if(slot>Date.now())await wait(slot-Date.now());
    }
    began=Date.now();peak=Math.max(peak,++inFlight);
   });
   const end=Date.now();
   if(expected)emit({k:s.k,turn:i+1,sameAsLocal:res.response.startsWith(expected)});
   check(res.success&&res.encounterId===s.id&&res.requestId===data.requestId&&res.patientMessageId&&res.response?.trim());
   s.history.push({role:"student",text:message,id,timestamp:t},{role:"patient",text:res.response,id:res.patientMessageId,timestamp:stamp()});
   s.events.push({type:"student_message_sent",timestamp:t,payload:{messageId:id,role:"student",text:message,checklistCoverage:c.evidence}},
    {type:"patient_response_generated",timestamp:stamp(),payload:{messageId:res.patientMessageId,role:"patient",requestId:data.requestId}});
   s.covered=covered;s.evidence.push(...c.evidence);
   s.turns.push({i:i+1,start:began?began-start:null,ms:began?end-began:null,q:message,a:res.response,added:!!res.selectedQuestionId,attempts});
   if(!began){if(i+1===s.recorded.length)emit({k:s.k,replayed:i+1})}else if(!i||i===4||i===9||i===14)emit({k:s.k,turn:i+1,ms:end-began,elapsed:end-start});
   return;
  }catch(e){
   if(count<3){start=Date.now();next=start+5200;release()}
   attempts.push({status:code(e),category:e.category,ms:began?Date.now()-began:0});
   emit({k:s.k,turn:i+1,attempt:a+1,error:code(e),category:e.category});
   if(a||![307,429,503,504].includes(e.status))throw e;
   blocked++;
   if(e.status===429||e.category==="rate")next=Math.max(next,Date.now()+61000);
   else await wait(3500);
  }finally{if(began)inFlight--}
 }
}
async function encounter(s){
 let where="message";
 try{
  for(let i=0;i<s.messages.length;i++){
   where="message";
   await send(s,i);
   if(i===9&&s.exams)view(s);
   if(i===4||i===9){where="checkpoint";await sync(s)}
  }
  s.done=stamp();
  s.events.push({type:"finish_consultation_clicked",timestamp:s.done,payload:{coveredChecklistItems:s.covered,coverageEvidence:s.evidence,coveredFacts:[]}});
  where="complete";await sync(s,true);
  emit({k:s.k,confirmed:s.confirmed});
 }catch(e){failures++;release();emit({k:s.k,failed:where,error:code(e),turns:s.turns.length})}
 finally{save(s.k,"turns",{turns:s.turns,confirmed:!!s.confirmed,exams:s.examsSeen,covered:s.covered,ids:s.history.map(m=>m.id)})}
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
  save(s.k,"score",{status:r.status,score:r.score,ms:Date.now()-begin,same,feedback:r.report&&{strengths:r.report.strengths,improvementAreas:r.report.improvementAreas},evaluations:r.evaluation?.evaluations});
  emit({k:s.k,scored:r.status,pct:r.score?.percentage,ms:Date.now()-begin,same});
 }catch(e){emit({k:s.k,failed:"score",error:code(e)})}
}
async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled")return;
 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"&&(!env.RENDER_EXTERNAL_URL||env.RENDER_EXTERNAL_URL===base));
 await import("./checkStaging.mjs");
 const fixture=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:80000}).toString());
 check(fixture.length===3&&fixture.every((s,i)=>s.k===[3,9,10][i]&&s.caseId==="case-0"+(1+(s.k-1)%5)&&s.messages.length===15&&s.messages.every(m=>typeof m==="string"&&m.length<420)));
 check(fixture.every(s=>s.recorded?.length===({3:12,9:7,10:4})[s.k]&&s.recorded.every(x=>typeof x==="string"&&x.length<1200)));
 learners=fixture.map(f=>({...f,c:getCaseById(f.caseId),history:[],turns:[],events:[],examsSeen:[],covered:[],evidence:[]}));
 stage="setup";emit({stage});
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 for(const s of learners){await setup(s);await wait(320)}
 check(new Set(learners.map(s=>s.user.id)).size===3&&new Set(learners.map(s=>s.id)).size===3);
 stage="resume";emit({stage});
 await Promise.all(learners.map(encounter));
 const queue=learners.filter(s=>s.confirmed);
 stage="grades";emit({stage,peak,blocked,failures,ready:queue.length,elapsed:Date.now()-start});
 const worker=async()=>{while(queue.length)await grade(queue.shift())};
 await Promise.all([worker(),worker()]);
} 
try{await run()}catch(e){emit({failed:stage,error:code(e)})}
finally{
 let revoked=0,removed=0;
 for(const s of learners){
  if(s.session?.id)try{await clerk.sessions.revokeSession(s.session.id);revoked++}catch{emit({k:s.k,failed:"revoke"})}
  if(s.user?.id)try{await clerk.users.deleteUser(s.user.id);removed++}catch{emit({k:s.k,failed:"cleanup"})}
 }
 if(learners.length)emit({stage:"finished",removed,revoked});
}
