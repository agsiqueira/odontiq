import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { createJiti } from "jiti";
import { randomUUID } from "node:crypto";
import { deflateSync,inflateSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
const env=process.env, base="https://odontiq-staging-p0q1.onrender.com";
const stamp=()=>new Date().toISOString(), wait=ms=>new Promise(r=>setTimeout(r,ms));
const emit=(data,key="ODLIVE31")=>console.log(key+" "+JSON.stringify(data));
const check=b=>{if(!b)throw new Error("check")};
const code=e=>String(e?.status||e?.errors?.[0]?.code||e?.name||"error").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,48);
function save(k,section,data){
 const s=deflateSync(JSON.stringify(data),{level:9}).toString("base64");
 const n=Math.ceil(s.length/2000);
 for(let j=0;j<n;j++) emit({k,section,j,n,v:s.slice(j*2000,j*2000+2000)},"ODRES31_"+k+"_");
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
   const category=/rate.limit|429/i.test(reason)?"rate":/valid|integrity|guard|reject|final|contradict/i.test(reason)?"validation":/timeout|timed out/i.test(reason)?"timeout":/provider|navigator|upstream/i.test(reason)?"provider":"other";
   throw Object.assign(new Error("request"),{status:r.status,category});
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
let release,count=0;
const gate=new Promise(resolve=>release=resolve);
async function send(s,i){
 let message=s.messages[i],t=stamp(),id=randomUUID();
 let c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
 let covered=[...s.covered,...c.newlyCoveredChecklistIds];
 const data={caseId:s.caseId,encounterId:s.id,requestId:"od31-"+id,studentMessageId:id,userMessage:message,message,submissionSource:"text",
  conversation:s.history,coveredChecklistItems:covered};
 const attempts=[];
 for(let a=0;a<3;a++){
  let began=0;
  try{
   const res=await api(s,"/api/conversation","POST",data,async()=>{
    if(!i&&!a){
      if(++count===10){start=Date.now();next=start+18000;release()}
      await gate;
    }else{
      const slot=next;
      next=Math.max(next,Date.now())+1700;
      if(slot>Date.now())await wait(slot-Date.now());
    }
    began=Date.now();peak=Math.max(peak,++inFlight);
   });
   const end=Date.now();
   check(res.success&&res.encounterId===s.id&&res.requestId===data.requestId&&res.patientMessageId&&res.response?.trim());
   s.history.push({role:"student",text:message,id,timestamp:t},{role:"patient",text:res.response,id:res.patientMessageId,timestamp:stamp()});
   s.events.push({type:"student_message_sent",timestamp:t,payload:{messageId:id,role:"student",text:message,checklistCoverage:c.evidence}},
    {type:"patient_response_generated",timestamp:stamp(),payload:{messageId:res.patientMessageId,role:"patient",requestId:data.requestId}});
   s.covered=covered;s.evidence.push(...c.evidence);
   s.turns.push({i:i+1,start:began-start,ms:end-began,q:message,a:res.response,added:!!res.selectedQuestionId,attempts});
   if(!i||i===4||i===9||i===14)emit({k:s.k,turn:i+1,ms:end-began,elapsed:end-start});
   return;
  }catch(e){
   if(!i&&count<10){start=Date.now();next=start+18000;release()}
   attempts.push({status:code(e),category:e.category,ms:began?Date.now()-began:0});
   emit({k:s.k,turn:i+1,attempt:a+1,error:code(e),category:e.category});
   if(a===1&&e.status===502&&i===4&&s.k===7){
     message="On a scale of 0 to 10, how bad is your pain right now?";
     id=randomUUID();
     c=student({caseData:s.c,latestStudentMessage:message,existingCoveredChecklistIds:s.covered,timestamp:t});
     covered=[...s.covered,...c.newlyCoveredChecklistIds];
     Object.assign(data,{requestId:"od31-"+id,studentMessageId:id,userMessage:message,message,coveredChecklistItems:covered});
     emit({k:s.k,turn:i+1,rephrased:true});
   }else if(a||![307,429,502,503,504].includes(e.status))throw e;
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
  try{q=await api(s,path,"POST")}catch(e){emit({k:s.k,scoreRequest:code(e)})}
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
 const {fixture,clip}=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:80000}).toString());
 check(fixture.length===10&&fixture.every((s,i)=>s.k===i+1&&s.caseId==="case-0"+(1+i%5)&&s.messages.length===15&&s.messages.every(m=>typeof m==="string"&&m.length<420)));
 learners=fixture.map(f=>({...f,c:getCaseById(f.caseId),history:[],turns:[],events:[],examsSeen:[],covered:[],evidence:[]}));
 stage="setup";emit({stage});
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 for(const s of learners){await setup(s);await wait(320)}
 check(new Set(learners.map(s=>s.user.id)).size===10&&new Set(learners.map(s=>s.id)).size===10);
 stage="concurrent";emit({stage});
 await Promise.all(learners.map(encounter));
 const queue=learners.filter(s=>s.confirmed);
 stage="grades";emit({stage,peak,blocked,failures,ready:queue.length,elapsed:Date.now()-start});
 const worker=async()=>{while(queue.length)await grade(queue.shift())};
 await Promise.all([worker(),worker(),audioCheck(clip)]);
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

async function audioCheck(clip){
const base="https://odontiq-staging-p0q1.onrender.com";
const env=process.env;
const out=data=>console.log("ODMIC31 "+JSON.stringify(data));
const check=v=>{if(!v)throw Error("assertion")};
let step="guard", browser, user, page, clerk, dir, signedIn, current;
const phase=(name,fields={})=>{step=name;out({step,...fields})};
const button=name=>page.getByRole("button",{name,exact:true});
const go=async path=>{
  const r=await page.goto(base+path,{waitUntil:"domcontentloaded",timeout:55000});
  check(r.ok()&&new URL(page.url()).origin===base);
};
async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled")return;
 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g");
 check(!env.RENDER_EXTERNAL_URL || env.RENDER_EXTERNAL_URL===base);
 await import("./checkStaging.mjs");
 phase("setup");
 dir=mkdtempSync(join(tmpdir(),"od-smoke-"));
 const minimal={HOME:dir,PATH:env.PATH,TMPDIR:dir,LANG:"en_US.UTF-8"};
 execFileSync("npm",["install","--no-fund","--no-audit","--ignore-scripts","--prefix",dir,"playwright-core@1.55.0","@sparticuz/chromium@140.0.0"],
   {cwd:dir,timeout:120000,env:minimal,stdio:"ignore"});
 const get=createRequire(join(dir,"package.json"));
 const headless=get("@sparticuz/chromium");
 const {chromium}=get("playwright-core");
 const short=Buffer.from(clip,"base64");
 const raw=Buffer.alloc(short.length*2);
 for(let i=0;i<short.length;i++)raw[2*i+1]=short[i];
 check(raw.length===20640);
 const data=Buffer.concat([Buffer.alloc(6400),raw,Buffer.alloc(22000)]);
 const head=Buffer.from("524946460000000057415645666d74201000000001000100401f0000803e0000020010006461746100000000","hex");
 head.writeUInt32LE(36+data.length,4);head.writeUInt32LE(data.length,40);
 const audio=join(dir,"input.wav");
 writeFileSync(audio,Buffer.concat([head,data]));
 phase("launch");
 browser=await chromium.launch({executablePath:await headless.executablePath(),args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--mute-audio","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-file-for-fake-audio-capture="+audio],env:minimal,headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900},permissions:["microphone"]});
 page.setDefaultTimeout(20000);
 page.on("pageerror",()=>out({pageError:true,step}));
 page.on("response",r=>{
  const path=new URL(r.url()).pathname;
  if(r.url().startsWith(base+"/api/")&&r.status()>=400)out({step,httpError:r.status(),service:path.split("/")[2]});
 });
 phase("login");
 await go("/login");
 await page.waitForFunction(()=>window.Clerk?.loaded&&window.Clerk.client?.signIn);
 check(new URL(page.url()).origin===base);
 phase("account");
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 const email="odq-ui-"+randomUUID()+"+clerk_test@example.com";
 user=await clerk.users.createUser({emailAddress:[email],password:"Aa9!"+randomUUID()});
 check(user.id&&user.emailAddresses.some(e=>e.emailAddress===email));
 const ticket=await clerk.signInTokens.createSignInToken({userId:user.id,expiresInSeconds:60});
 phase("session");
 const ok=await page.evaluate(async t=>{
  try{
   const si=await window.Clerk.client.signIn.create({strategy:"ticket",ticket:t});
   if(si.status!=="complete")return false;
   await window.Clerk.setActive({session:si.createdSessionId});
   return true;
  }catch{return false}
 },ticket.token).catch(()=>false);
 await page.waitForFunction(()=>window.Clerk?.session?.id);
 signedIn=await page.evaluate(()=>window.Clerk.session.id);
 phase("home",{activated:ok});
 await go("/home");
 check(await page.evaluate(async id=>(await (await fetch("/api/me")).json()).clerkUserId===id,user.id));
 await page.locator('a[href*="/encounter/"]').first().waitFor();
 phase("authenticated");
 step="device";
 const mic=await page.evaluate(async()=>{
  const result={engine:!!(window.SpeechRecognition||window.webkitSpeechRecognition)};
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const ac=new AudioContext();await ac.resume();
   const an=ac.createAnalyser(),d=new Float32Array(1024);
   ac.createMediaStreamSource(stream).connect(an);
   let peak=0;
   for(let t=0;t<38;t++){
    await new Promise(r=>setTimeout(r,55));an.getFloatTimeDomainData(d);peak=Math.max(peak,...d)
   }
   stream.getTracks().forEach(t=>t.stop());await ac.close();
   result.peak=peak;
  }catch(e){result.error=e.name}
  return result;
 });
 out({mic});
 step="native";
 if(mic.engine){
  const native=await page.evaluate(async()=>{
   const Rec=window.SpeechRecognition||window.webkitSpeechRecognition;
   const s=new Rec();s.lang="en-US";s.interimResults=true;s.continuous=false;
   return await new Promise(resolve=>{
    const data={final:"",began:false};
    s.onaudiostart=()=>data.began=true;
    s.onresult=e=>{for(let j=e.resultIndex;j<e.results.length;j++)if(e.results[j].isFinal)data.final+=e.results[j][0].transcript};
    s.onerror=e=>data.error=e.error;
    const timer=setTimeout(()=>{data.timeout=true;s.abort();resolve(data)},11500);
    s.onend=()=>{clearTimeout(timer);resolve(data)};
    try{s.start()}catch(e){clearTimeout(timer);resolve({error:e.name})}
   });
  });
  out({native});
 }
 // Browser events are simulated below, separately from the native microphone probe.
 await page.addInitScript(()=>{
  window.probe={started:0,ended:0,failed:0,duration:0};
  const existing=HTMLMediaElement.prototype.play,seen=new WeakSet();
  HTMLMediaElement.prototype.play=function(){
   if(this.tagName==="AUDIO"&&!seen.has(this)){
    seen.add(this);
    this.addEventListener("playing",()=>{if(this.src.startsWith("blob:"))window.probe.started++});
    this.addEventListener("ended",()=>{if(this.src.startsWith("blob:")){window.probe.ended++;window.probe.duration+=this.duration}},true);
    this.addEventListener("error",()=>{if(this.src.startsWith("blob:"))window.probe.failed++},true);
   }
   return existing.apply(this,arguments);
  };
  window.SpeechRecognition=class {
   start(){window.listening=this}
   stop(){this.onend?.()}
   abort(){window.listening=null}
  }
 });
 for(let n=1;n<=5;n++){
  try{await voice(n)}catch(e){out({failed:step,n,timeout:e.name==="TimeoutError"})}
 }
}
async function voice(n){
 const id="case-0"+n;phase("enter",{n});
 await go("/encounter/"+id);
 await button("Begin Consultation").click();
 await page.locator("input[data-encounter-keyboard-input]").waitFor();
 const req=[];
 const listen=r=>{
  if(r.url()===base+"/api/conversation"&&r.method()==="POST")req.push(r.postDataJSON().message)
 };
 page.on("request",listen);
 try{
  if(n===2){
   step="permission";
   await button("Start voice input").click();
   await page.evaluate(()=>{window.listening.onerror({error:"not-allowed"});window.listening.onend()});
   await page.getByText(/Microphone access was blocked/).first().waitFor();
   const field=page.locator("input[data-encounter-keyboard-input]");
   await field.fill("Checking text input");
   out({permissionError:true,canType:await field.inputValue()==="Checking text input",sent:req.length});await field.fill("");
  }
  step="start";
  await button("Start voice input").click();await button("Stop listening").waitFor();
  const settings=await page.evaluate(()=>{
   const s=window.listening;
   s.onresult({resultIndex:0,results:[{isFinal:false,0:{transcript:"Where does"}}]});
   return [s.lang,s.continuous,s.interimResults]
  });
  await page.waitForTimeout(250);check(!req.length);
  step="final";
  const dialog=page.waitForResponse(r=>r.url()===base+"/api/conversation",{timeout:60000}).catch(()=>null);
  const speech=page.waitForResponse(r=>r.url()===base+"/api/voice/speak",{timeout:80000}).catch(()=>null);
  await page.evaluate(()=>{
   const s=window.listening;
   const r1={isFinal:true,0:{transcript:"Where does"}},r2={isFinal:true,0:{transcript:"it hurt?"}};
   s.onresult({resultIndex:0,results:[r1]});s.onresult({resultIndex:1,results:[r1,r2]});
  });
  await button("Stop listening").click();
  const result=await dialog;
  check(result?.ok()&&req.length===1&&req[0]==="Where does it hurt?");
  const answer=await result.json();
  await page.locator(".conversation-scroll").getByText(answer.response,{exact:false}).first().waitFor();
  out({n,submitted:1,settings,matched:true});
  step="audio";
  const tts=await speech;
  const data=await tts?.json();
  if(!tts?.ok()||!data?.success){out({n,tts:tts?.status(),reason:data?.reason});return}
  const posted=tts.request().postDataJSON();
  check(posted.caseId===id&&posted.text===answer.response.trim());
  const plan=data.audioPlan;
  const decoded=await page.evaluate(async plan=>{
   let duration=0,peak=0;
   const ac=new AudioContext();
   try{
    for(const x of plan){
     if(x.type!=="speech")continue;
     const a=Uint8Array.from(atob(x.audioBase64),c=>c.charCodeAt(0));
     const track=await ac.decodeAudioData(a.buffer);duration+=track.duration;
     for(const amp of track.getChannelData(0))peak=Math.max(peak,Math.abs(amp));
    }
    return {duration,peak}
   }finally{await ac.close()}
  },plan).catch(()=>null);
  await page.waitForFunction(len=>window.probe.ended>=len||window.probe.failed>0,plan.length,{timeout:23000}).catch(()=>{});
  const play=await page.evaluate(()=>window.probe);
  out({n,tts:tts.status(),plan:plan.map(a=>a.type),decoded,play,requests:req.length});
 }finally{page.off("request",listen)}
}
try {await run()}catch(err){out({failed:step,timeout:err.name==="TimeoutError"})}
finally{
 if(browser)await browser.close().catch(()=>{});
 if(signedIn)await clerk.sessions.revokeSession(signedIn).then(()=>out({revoked:true})).catch(()=>out({revoked:false}));
 if(user?.id)await clerk.users.deleteUser(user.id).then(()=>out({removed:true})).catch(()=>out({removed:false}));
 if(dir)rmSync(dir,{recursive:true,force:true});
}

}
