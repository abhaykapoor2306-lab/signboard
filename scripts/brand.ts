/** npx tsx scripts/brand.ts: writes the logo files in public/brand from the geometry below. */
import { mkdirSync, writeFileSync } from "node:fs";
import { MARK, SMALL_MARK, WORDMARK } from "../src/ui/logo-data";

const wrap = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Signboard">${body}</svg>\n`;
const files = {
  "public/brand/mark.svg": wrap(48, 48, MARK("#1b3fa0", "#ffffff", "#f3b21b", "#13203a")),
  "public/brand/mark-on-dark.svg": wrap(48, 48, MARK("#ffffff", "#1b3fa0", "#f3b21b", "#ffffff")),
  "public/brand/logo.svg": wrap(172, 48, `${MARK("#1b3fa0", "#ffffff", "#f3b21b", "#13203a")}<path transform="translate(56 38)" fill="#13203a" d="${WORDMARK}"/>`),
  "public/brand/logo-on-dark.svg": wrap(172, 48, `${MARK("#ffffff", "#1b3fa0", "#f3b21b", "#ffffff")}<path transform="translate(56 38)" fill="#ffffff" d="${WORDMARK}"/>`),
  "src/app/icon.svg": wrap(32, 32, SMALL_MARK("#1b3fa0", "#ffffff", "#f3b21b")),
};
mkdirSync("public/brand", { recursive: true });
for (const [path, svg] of Object.entries(files)) writeFileSync(path, svg);
