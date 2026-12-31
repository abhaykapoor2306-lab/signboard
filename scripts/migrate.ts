import { getDb, migrate } from "../src/db";
await migrate(await getDb());
console.log("Database is up to date.");
process.exit(0);
