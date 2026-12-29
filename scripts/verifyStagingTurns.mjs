// One-off integration run. No fixtures, credentials, or diagnostic routes in the app.
import { inflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { createClerkClient } from "@clerk/backend";
const env = process.env;
const base = "https://odontiq-staging-p0q1.onrender.com";
const emit = data => console.log("ODQA27 " + JSON.stringify(data));
let step = "guard";
function check(condition) {
  if (!condition) throw new Error("check");
}
function tag(value) {
  return typeof value === "string" && /^[a-zA-Z_0-9-]{1,56}$/.test(value) ? value : "unknown";
}
function errorCode(e) {
  return tag(e?.errors?.[0]?.code ?? e?.cause?.code ?? e?.name);
}
async function run() {
  if (!env.ODONTIQ_REPLAY_ONCE || env.ODONTIQ_REPLAY_ONCE === "disabled") return;
  check(env.RENDER_SERVICE_ID === 'srv-dcpvb7sipgvc73c2it0g');
  check(!env.RENDER_EXTERNAL_URL || env.RENDER_EXTERNAL_URL === base);
  await import("./checkStaging.mjs");
  step = "fixture";
  const turns = JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE, "base64"), {maxOutputLength:512000}).toString("utf8"));
  check(Array.isArray(turns) && turns.length > 0 && turns.length <= 261);
  check(turns.every(t => /^case-0[1-5]$/.test(t.caseId) && Number.isInteger(t.i)
    && t.i >= 0 && t.i < 261 && Array.isArray(t.history) && Array.isArray(t.covered)
    && typeof t.message === "string" && t.message.trim()));
  check(new Set(turns.map(t=>t.i)).size === turns.length);
  const runId = "odqa27-" + randomUUID().slice(0,8);
  emit({stage:"start", runId, count:turns.length});
  step = "readiness";
  const ready = await fetch(base + "/api/readiness", {redirect:"manual", signal:AbortSignal.timeout(100000)});
  check(ready.ok && (await ready.json()).status === "ready");
  const clerk = createClerkClient({secretKey:env.CLERK_SECRET_KEY});
  const email = "odq-replay-" + randomUUID() + "+clerk_test@example.com";
  let user, session;
  async function api(path, body) {
    const token = await clerk.sessions.getToken(session.id);
    const r = await fetch(base + path, {
      headers: {authorization:"Bearer " + token.jwt, "content-type":"application/json"},
      ...(body ? {method:"POST", body:JSON.stringify(body)} : {}),
      redirect:"manual", signal:AbortSignal.timeout(110000)
    });
    const status = r.status;
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error("request"), {status, name:tag(data.error)});
    return data;
  }
  try {
    step = "create";
    user = await clerk.users.createUser({emailAddress:[email],password:"Aa9!" + randomUUID()});
    check(user.id && user.emailAddresses.some(e => e.emailAddress === email));
    step = "session";
    session = await clerk.sessions.createSession({userId:user.id});
    step = "identity";
    check((await api("/api/me")).clerkUserId === user.id);
    emit({stage:"authenticated",runId});
    const seen = new Set();
    // Never start two encounters for one case concurrently: a fresh encounter
    // pauses the user's previous active encounter for that same case.
    const pending = [...turns];
    const active = new Set();
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    // Every turn can generate a second request and a classifier request.
    // Share one start clock across workers and back off together on failures.
    let next = 0;
    async function submit(payload, i) {
      for (let attempt=0; ; attempt++) {
        while (next > Date.now()) await pause(next - Date.now());
        next = Date.now() + 1550;
        try { return await api("/api/conversation", payload); }
        catch (err) {
          if (attempt || ![429,502,503].includes(err.status)) throw err;
          next = Date.now() + 65000;
          emit({stage:"cooldown",index:i,status:err.status});
        }
      }
    }
    async function worker() {
      let errors = 0;
      while (pending.length) {
        const index = pending.findIndex(t => !active.has(t.caseId));
        if (index === -1) return;
        const [{i, caseId, message, history, covered}] = pending.splice(index, 1);
        active.add(caseId);
        let step;
        const requestId = runId + "-" + i;
        let result = {i,requestId};
        try {
          step = "encounter";
          const e = await api("/api/encounters/start", {caseId,fresh:true});
          check(e.id && e.caseId === caseId && e.status === "ACTIVE" && e.fresh && !seen.has(e.id));
          seen.add(e.id);
          const payload = {
            encounterId:e.id,caseId,requestId,studentMessageId:randomUUID(),message,userMessage:message,
            coveredChecklistItems:covered,
            conversation:history.map(({role,text},j)=>({
              role,text,id:randomUUID(),timestamp:new Date(Date.now()-(history.length-j)*10000).toISOString()
            }))
          };
          step = "turn";
          const start = Date.now();
          const a = await submit(payload, i);
          check(a.success && a.requestId === requestId && a.encounterId === e.id && a.patientMessageId
            && typeof a.response === "string" && a.response.trim());
          result = {...result,http:200,elapsedMs:Date.now()-start,provider:tag(a.provider),
            answer:a.response,added:!!a.selectedQuestionId,saved:false};
          step = "persistence";
          const b = await api("/api/conversation",payload);
          result.saved = b.success && b.patientMessageId === a.patientMessageId && b.response === a.response
            && b.requestId === requestId && b.encounterId === e.id && b.provider === a.provider;
          check(result.saved);
          emit(result);
          errors = 0;
        } catch (err) {
          emit({...result,stage:step,error:errorCode(err),status:err.status});
          if (++errors >= 3) break;
        } finally {
          active.delete(caseId);
        }
      }
    }
    step = "tests";
    await Promise.all([worker(),worker()]);
    emit({stage:"finished",runId,encounters:seen.size});
  } finally {
    if (session?.id) {
      try { await clerk.sessions.revokeSession(session.id); emit({stage:"revoked"}); }
      catch (err) { emit({stage:"revoke-error",error:errorCode(err)}); }
    }
    if (user?.id) {
      try { await clerk.users.deleteUser(user.id); emit({stage:"fixture-removed"}); }
      catch (err) { emit({stage:"cleanup-error",error:errorCode(err)}); }
    }
  }
}
await run().catch(err => {emit({failed:step,error:errorCode(err)});process.exitCode=1;});
