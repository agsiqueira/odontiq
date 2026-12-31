import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { randomUUID } from "node:crypto";
const env=process.env;
if(env.ODONTIQ_ENV==="staging" && env.RENDER_GIT_BRANCH==="codex/odontiq-staging" &&
   env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"){
 await checkMentor();
}
async function checkMentor(){
let fixture,db;
const base="https://odontiq-staging-p0q1.onrender.com";
const env=process.env;
const out=data=>console.log("ODMENTOR96 "+JSON.stringify(data));
const check=v=>{if(!v)throw Error("assertion")};
let step="guard", browser, user, page, clerk, dir, signedIn;
const phase=(name,fields={})=>{step=name;out({step,...fields})};
const button=name=>page.getByRole("button",{name,exact:true});
const go=async path=>{
  const r=await page.goto(base+path,{waitUntil:"domcontentloaded",timeout:55000});
  check(r.ok()&&new URL(page.url()).origin===base);
};
async function run(){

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
 browser=await chromium.launch({executablePath:await headless.executablePath(),args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--mute-audio"],env:minimal,headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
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
 fixture=user.id;
 const {PrismaClient}=createRequire(import.meta.url)("@prisma/client");
 db=new PrismaClient();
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

 const link=name=>page.getByRole("link",{name,exact:true});
 const getText=t=>page.getByText(t,{exact:true}).first();

 const id="smoke-"+randomUUID(),caseId="case-02",date="2026-12-31T12:00:00.000Z";
 const sample=["What brings you in today?","My tooth hurts and my cheek is swollen.","Where does it hurt?","My upper right molar.","How bad is the pain?","Eight out of ten."].map((text,i)=>({id:"t"+i,role:i%2?"patient":"student",text,timestamp:date}));
 const K="/mentor/"+caseId+"?attemptId="+id;
 const apiData={caseId,attemptId:id,savedAt:date,conversationHistory:sample,coveredFacts:[],coveredChecklistItems:[],examinationsViewed:[]};
 const reviewData={success:true,debrief:{summary:"Consider the timing of the swelling.",openingMessage:"You located the pain. How would you ask about the swelling?",strengths:[],missedOrIncompleteAreas:[],improvementSuggestions:[],cautionFlags:[],
 evidenceNotes:["my cheek is swollen","upper right molar","Eight out of ten","invented fourth quote"].map((quote,i)=>({point:"How would you follow up on symptom "+(i+1)+"?",transcriptEvidence:quote,exampleQuestion:"When did you first notice symptom "+(i+1)+"?"}))}};
 let fail=false,hold=true,grades=0,requestCount=0,chatIndex=-1;
 const width=async()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2);
 const send=async(r,json)=>r.fulfill({json}).catch(()=>{});
 await page.evaluate(u=>localStorage.setItem("odontiq:"+encodeURIComponent(u)+":preferences",JSON.stringify({patientAudio:false,mentorAudio:false,textSize:"standard"})),user.id);
 await page.route(base+"/api/**",async r=>{
  const req=r.request(), path=new URL(req.url()).pathname;
  if(path==="/api/debrief/"+id)return send(r,apiData);
  if(path==="/api/debrief"){
    requestCount++;
    if(hold)await new Promise(res=>setTimeout(res,4000));
    return send(r,fail?{success:false}:reviewData)
  }
  if(path==="/api/debrief/chat"){chatIndex=req.postDataJSON().reviewIndex;return send(r,{success:true,response:"Practice asking about the location."})}
  if(path==="/api/reports/"+id&&req.method()==="GET")return send(r,{status:"failed",caseId,completedAt:date,transcript:sample,evaluation:null,report:null,score:null});
  if(path==="/api/home/progression")return send(r,{caseProgress:[1,2,3,4,5].map(i=>({caseId:"case-0"+i,activeAt:null,attempts:i===2?[{attemptId:id,status:"passed",date}]:[]}))});
  if(req.method()!=="GET"){grades++;return r.abort()}
  return r.continue();
 });
 phase("skip-while-preparing");
 await go(K);
 await getText("Preparing your debrief").waitFor();
 check(await width());
 const skip=link("Go straight to report");
 check((await skip.getAttribute("href"))==="/reports/"+caseId+"?attemptId="+id);
 await skip.click();
 await link("Mentor debrief").waitFor();
 check(new URL(page.url()).searchParams.get("attemptId")===id);
 hold=false;
 phase("open-report-return");
 await link("Mentor debrief").click();
 await button("Review key exchanges").click();
 await getText("Exchange 1 of 3").waitFor();
 check(await page.locator("mark").innerText()==="my cheek is swollen");
 await button("See an example").click();
 await page.getByText("When did you first notice symptom 1?",{exact:false}).first().waitFor();
 check(await page.getByText("One way to ask",{exact:true}).isVisible());
 out({example:true});
 await button("Next exchange").click();
 await getText("Exchange 2 of 3").waitFor();
 check(await page.locator("mark").innerText()==="upper right molar");
 check(await width());
 phase("context");
 const input=page.locator('input[placeholder="Ask about this exchange…"]');
 await input.fill("What next?");
 await input.press("Enter");
 await getText("Practice asking about the location.").waitFor();
 check(chatIndex===2);
 const count=requestCount;
 await skip.click();
 await link("Mentor debrief").click();
 await getText("Exchange 2 of 3").waitFor();
 await getText("Practice asking about the location.").waitFor();
 check(count===requestCount);
 phase("review-home");
 await link("My Cases").click();
 await page.locator("#selected-case").waitFor();
 const details=page.locator("#selected-case details").filter({hasText:"Attempt history"}).first();
 if(!await details.evaluate(n=>n.open)) await details.locator("summary").click();
 const fromHistory=page.locator('#selected-case a[href^="/mentor/"]').first();
 check(await fromHistory.getAttribute('href')===K);
 await fromHistory.click();
 await getText("Exchange 2 of 3").waitFor();
 await button("Close review").click();
 await button("Review key exchanges").waitFor();
 phase("phone");
 await page.setViewportSize({width:390,height:844});
 await button("Review key exchanges").click();
 await getText("Exchange 1 of 3").waitFor();
 check(await width());
 await button("Next exchange").click();
 await button("Next exchange").click();
 await getText("Exchange 3 of 3").waitFor();
 await button("Close review").click();
 await skip.click();
 await link("Mentor debrief").waitFor();
 phase("recovery");
 fail=true;
 await go(K);
 await button("Retry mentor debrief").waitFor();
 check(await skip.isVisible());
 fail=false;
 await button("Retry mentor debrief").click();
 await button("Review key exchanges").waitFor();
 check(0===grades);
 phase("verified",{desktop:true,mobile:true,noGradeOrVoiceWrites:grades===0,requests:requestCount});

}
try {await run()}catch(err){out({failed:step,timeout:err.name==="TimeoutError",line:Number(err.stack?.match(/verifyMentorPreview\.mjs:(\d+)/)?.[1])||null})}
finally{
 if(browser)await browser.close().catch(()=>{});
 if(signedIn)await clerk.sessions.revokeSession(signedIn).then(()=>out({revoked:true})).catch(()=>out({revoked:false}));
 if(user?.id)await clerk.users.deleteUser(user.id).then(()=>out({removed:true})).catch(()=>out({removed:false}));
 if(user?.id)await clerk.users.getUserList({userId:[user.id],limit:1}).then(r=>out({remaining:r.totalCount})).catch(()=>out({lookup:false}));
 if(db&&fixture&&user?.id===fixture){
  try{
   const where={clerkUserId:fixture};
   const result=await db.user.deleteMany({where});
   out({fixtureRemoved:result.count,dbRemaining:await db.user.count({where})});
  }catch{out({cleanupFailed:true})}
  finally{await db.$disconnect().catch(()=>{})}
 }
 if(dir)rmSync(dir,{recursive:true,force:true});
 out({done:true});
}

}