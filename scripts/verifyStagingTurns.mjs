// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { createJiti } from "jiti";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";

const env=process.env, base="https://odontiq-staging-p0q1.onrender.com";
const stamp=()=>new Date().toISOString(), wait=ms=>new Promise(r=>setTimeout(r,ms));
const emit=(data,key="ODTURN71")=>console.log(key+" "+JSON.stringify(data));
const check=b=>{if(!b)throw new Error("check")};
const code=e=>String(e?.status||e?.errors?.[0]?.code||e?.name||"error").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,48);
const jiti=createJiti(import.meta.url,{alias:{"@":process.cwd()+"/src"}});
const {getCaseById}=jiti(process.cwd()+"/src/lib/cases.ts");
const {buildEncounterDocument}=jiti(process.cwd()+"/src/lib/encounter/encounterDocumentBuilder.ts");
const {detectStudentMessageChecklistCoverage:student,detectClinicalChecklistCoverage:exam}=jiti(process.cwd()+"/src/lib/checklistCoverage.ts");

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
 const email="odq-turn-"+randomUUID()+"+clerk_test@example.com";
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

 const loaded=await api(s,"/api/encounters/"+s.id);
 check(loaded.id===s.id&&equal(s.history,loaded.document.messages));
}
const lib=f=>jiti(process.cwd()+"/src/lib/"+f+".ts");
const {loadCase}=jiti(process.cwd()+"/src/data/cases/index.ts");
let last=0;
async function perform(s){
 const caseData=loadCase(s.caseId),facts=caseData.supportingInfo.patientFacts;
 let validated=0;
 for(const [i,[message,recorded]] of s.turns.entries()){
   const t=stamp(),id=randomUUID(),n=i+1;
   const c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
   const covered=[...s.covered,...c.newlyCoveredChecklistIds];
   const data={caseId:s.caseId,encounterId:s.id,requestId:"od71-"+id,studentMessageId:id,userMessage:message,message,submissionSource:"text",
       conversation:s.history,coveredChecklistItems:covered};
   let response=recorded,pid=randomUUID();
   if(response===null){
     const disclosureState=lib("patientDisclosure").buildPatientDisclosureState({caseData,conversation:s.history,latestStudentMessage:message});
     const priorPatientDialogue=s.history.filter(m=>m.role==="patient").map(m=>m.text);
     const direct=lib("patientImmediateResponse").patientImmediateResponse({caseId:s.caseId,message,disclosureState,priorPatientDialogue});
     const requiredFacts=lib("patientTurnFacts").requiredFactsForTurn(disclosureState,message,facts);
     await wait(Math.max(0,1900-(Date.now()-last)));
     last=Date.now();let r;
     for(let attempt=0;attempt<2;attempt++){
       try {r=await api(s,"/api/conversation","POST",data);break;}
       catch(e){emit({k:s.k,n,error:code(e),attempt});if(attempt||![429,503,504].includes(e.status))throw e;await wait(e.status===429?61000:3500)}
     }
     const ms=Date.now()-last;
     check(r.success&&r.requestId===data.requestId&&r.patientMessageId&&r.response?.trim()&&r.encounterId===s.id);
     response=r.response;pid=r.patientMessageId;
     const valid=lib("patientFinalResponse").validatePatientFinalResponse(response,{canonicalFacts:facts,visibleFacts:facts,requiredFacts,latestStudentMessage:message,priorPatientDialogue,backgroundTurn:disclosureState.backgroundTurn});
     const duplicate=await api(s,"/api/conversation","POST",data);
     const same=duplicate.response===response&&duplicate.patientMessageId===pid&&duplicate.requestId===data.requestId;
     emit({k:s.k,n,ms,valid:valid.valid,same,direct:!!direct,added:r.selectedQuestionId||null,nav:r.provider==="navigator",answer:response});
     check(same);
     validated++;
   }
   s.history.push({role:"student",text:message,id,timestamp:t},{role:"patient",text:response,id:pid,timestamp:stamp()});
   s.events.push({type:"student_message_sent",timestamp:t,payload:{messageId:id,role:"student",text:message,checklistCoverage:c.evidence}},
    {type:"patient_response_generated",timestamp:stamp(),payload:{messageId:pid,role:"patient",requestId:data.requestId}});
   s.covered=covered;s.evidence.push(...c.evidence);
   if(i===9&&s.k<=5)view(s);
 }
 await sync(s);
 emit({k:s.k,verified:validated,history:s.history.length});
}
async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled"||env.RENDER_GIT_COMMIT!==env.ODONTIQ_REPLAY_BUILD)return;
 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"&&(!env.RENDER_EXTERNAL_URL||env.RENDER_EXTERNAL_URL===base));
 await import("./checkStaging.mjs");
 const fixture=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:55000}).toString());
 delete env.ODONTIQ_REPLAY_ONCE;
 check(fixture.length<=10&&fixture.every(f=>f.k>0&&f.k<=10&&f.caseId==="case-0"+(1+(f.k-1)%5)&&f.turns.length<=15&&f.turns.every(([q,r])=>typeof q==="string"&&q.length<500&&(r===null||typeof r==="string"&&r.length<1200))));
 check(fixture.flatMap(f=>f.turns).filter(([q,r])=>r===null).length<=24);
 learners=fixture.map(f=>({...f,c:getCaseById(f.caseId),history:[],events:[],examsSeen:[],covered:[],evidence:[]}));
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 emit({stage:"start",sessions:learners.length});
 for(const s of learners){
  try{stage="setup";await setup(s);stage="staging";await perform(s)}
  catch(e){emit({k:s.k,failed:stage,error:code(e),history:s.history.length})}
  await wait(500);
 }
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
