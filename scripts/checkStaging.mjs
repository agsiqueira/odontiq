// Run before any migration. Never log URLs, credentials or the raw parsing error.
const env = process.env;
function refuse(reason) {
  console.error("Staging startup stopped. " + reason);
  process.exit(1);
}
if (env.ODONTIQ_ENV !== "staging" || env.RENDER_GIT_BRANCH !== "codex/odontiq-staging") {
  refuse("Check the environment and branch.");
}
if (!env.DATABASE_URL || env.DATABASE_URL !== env.DIRECT_URL) {
  refuse("Both Prisma connections must use the same private staging database.");
}
let database;
try {
  database = new URL(env.DATABASE_URL);
} catch {
  refuse("Invalid staging database configuration.");
}
if (!["postgres:", "postgresql:"].includes(database.protocol) ||
    !/^dpg-[a-z0-9-]+$/.test(database.hostname) ||
    !/^\/odontiq_staging(?:_[a-z0-9]+)?$/.test(database.pathname) ||
    database.search || database.hash) {
  refuse("Expected an internal Render Postgres connection for odontiq_staging.");
}
if (!env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") ||
    !env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
  refuse("Use development Clerk credentials for staging.");
}
if (env.AI_PROVIDER !== "navigator" || !env.NAVIGATOR_API_KEY?.trim() ||
    !env.NAVIGATOR_MODEL?.trim()) {
  refuse("Navigator configuration is incomplete.");
}
console.info("Staging configuration checked. Proceeding with staging-only migrations.");
