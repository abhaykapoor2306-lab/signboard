/** npm run seed: fills the local sandbox database. Run it while the dev server is stopped. */
process.env.SANDBOX = "true";
const { PASSWORD, seedDemo } = await import("./demo-data");
console.log((await seedDemo()) ? `Seeded. Sign in with any of these, password "${PASSWORD}":
  owner@example.com   a dental clinic with leads, WhatsApp, SEO and ads
  agency@example.com  a white-label agency with three clients
  admin@example.com   the platform super administrator` : "Already seeded.");
process.exit(0);
export {};
