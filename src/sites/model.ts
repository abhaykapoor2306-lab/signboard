import { z } from "zod";

/**
 * A website is a plain JSON document. The registry below is the single description of every section:
 * the editor builds its forms from it, the API validates against it, and the AI is told about it.
 */

export type Field =
  | { key: string; label: string; type: "text" | "long" | "link" | "image"; hint?: string }
  | { key: string; label: string; type: "list"; item: string; fields: Exclude<Field, { type: "list" }>[] };

export type SectionType = keyof typeof SECTIONS;
export type Item = Record<string, string> & { id: string };
export type Section = { id: string; type: SectionType; variant: string; tone: "plain" | "tint" | "dark"; props: Record<string, string | Item[]> };
export type Page = { id: string; slug: string; title: string; nav: boolean; seo: { title: string; description: string; image?: string; jsonLd?: string }; sections: Section[] };
export type Theme = { preset: string; primary: string; accent: string; bg: string; text: string; head: FontKey; body: FontKey; radius: number; art: "arches" | "waves" | "blocks" | "rings" | "leaves" };
export type Business = { name: string; tagline: string; phone: string; email: string; whatsapp: string; address: string; hours: string; type: string };
export type SiteDoc = { theme: Theme; business: Business; logo?: string; pages: Page[] };

const t = (key: string, label: string, hint?: string) => ({ key, label, type: "text" as const, hint });
const long = (key: string, label: string) => ({ key, label, type: "long" as const });
const link = (key: string, label: string) => ({ key, label, type: "link" as const });
const image = (key: string, label = "Image") => ({ key, label, type: "image" as const });

export const SECTIONS = {
  hero: { label: "Opening", about: "First thing visitors see", variants: { split: "Text beside image", cover: "Text over image", statement: "Large text" }, fields: [t("heading", "Heading"), long("text", "Text"), t("button", "Button"), link("buttonLink", "Button link"), t("button2", "Second button"), link("button2Link", "Second button link"), image("image")] },
  services: { label: "Services", about: "What you offer", variants: { cards: "Cards with images", rows: "Rows", columns: "Columns" }, fields: [t("heading", "Heading"), long("text", "Introduction"), { key: "items", label: "Services", type: "list" as const, item: "service", fields: [t("title", "Name"), long("text", "Description"), image("image")] }] },
  about: { label: "Story", about: "Text with an image", variants: { right: "Image on the right", left: "Image on the left" }, fields: [t("heading", "Heading"), long("text", "Text"), t("button", "Button"), link("buttonLink", "Button link"), image("image")] },
  steps: { label: "Steps", about: "How it works, in order", variants: { line: "Along a line", stack: "Stacked" }, fields: [t("heading", "Heading"), { key: "items", label: "Steps", type: "list" as const, item: "step", fields: [t("title", "Step"), long("text", "Description")] }] },
  prices: { label: "Price list", about: "Menu, packages or rates", variants: { menu: "Menu list", plans: "Side by side" }, fields: [t("heading", "Heading"), long("text", "Introduction"), { key: "items", label: "Items", type: "list" as const, item: "item", fields: [t("title", "Name"), long("text", "Description"), t("price", "Price")] }] },
  gallery: { label: "Gallery", about: "Photos of your work", variants: { mosaic: "Mosaic", even: "Even grid" }, fields: [t("heading", "Heading"), { key: "items", label: "Photos", type: "list" as const, item: "photo", fields: [image("image", "Photo"), t("title", "Caption")] }] },
  quotes: { label: "Reviews", about: "Real words from customers", variants: { large: "One at a time, large", grid: "Grid" }, fields: [t("heading", "Heading"), { key: "items", label: "Reviews", type: "list" as const, item: "review", fields: [long("text", "Review"), t("title", "Customer name"), t("role", "Detail")] }] },
  facts: { label: "Key figures", about: "Numbers worth knowing", variants: { row: "In a row" }, fields: [{ key: "items", label: "Figures", type: "list" as const, item: "figure", fields: [t("title", "Figure"), t("text", "Label")] }] },
  faq: { label: "Questions", about: "Common questions answered", variants: { list: "Expandable list" }, fields: [t("heading", "Heading"), { key: "items", label: "Questions", type: "list" as const, item: "question", fields: [t("title", "Question"), long("text", "Answer")] }] },
  text: { label: "Text", about: "Plain text", variants: { page: "Page of text" }, fields: [t("heading", "Heading"), long("text", "Text")] },
  callout: { label: "Call to action", about: "One clear next step", variants: { band: "Full-width band" }, fields: [t("heading", "Heading"), long("text", "Text"), t("button", "Button"), link("buttonLink", "Button link")] },
  contact: { label: "Enquiry form", about: "Sends leads to your CRM", variants: { split: "Details beside form" }, fields: [t("heading", "Heading"), long("text", "Text"), t("topics", "Topics to choose from", "Separate with commas"), t("button", "Button")] },
} satisfies Record<string, { label: string; about: string; variants: Record<string, string>; fields: Field[] }>;

export const fieldsOf = (type: SectionType) => SECTIONS[type].fields as Field[];

/* ---------- Fonts and themes ---------- */

export const FONTS = {
  anek: { label: "Anek", family: "Anek Latin", file: "anek.woff2", weight: 700, tracking: "-0.02em" },
  archivo: { label: "Archivo", family: "Archivo", file: "archivo.woff2", weight: 750, tracking: "-0.03em" },
  figtree: { label: "Figtree", family: "Figtree", file: "figtree.woff2", weight: 700, tracking: "-0.025em" },
  fraunces: { label: "Fraunces", family: "Fraunces", file: "fraunces.woff2", weight: 560, tracking: "-0.02em" },
  literata: { label: "Literata", family: "Literata", file: "literata.woff2", weight: 600, tracking: "-0.015em" },
  outfit: { label: "Outfit", family: "Outfit", file: "outfit.woff2", weight: 600, tracking: "-0.025em" },
  rethink: { label: "Rethink", family: "Rethink Sans", file: "rethink.woff2", weight: 700, tracking: "-0.03em" },
} as const;
export type FontKey = keyof typeof FONTS;

export const THEMES: Record<string, Theme & { label: string }> = {
  bazaar: { label: "Bazaar", preset: "bazaar", primary: "#8f1d3f", accent: "#f2a71b", bg: "#fffdf8", text: "#2a1520", head: "fraunces", body: "figtree", radius: 4, art: "arches" },
  coast: { label: "Coast", preset: "coast", primary: "#0b5c78", accent: "#ff8a5c", bg: "#ffffff", text: "#10303c", head: "rethink", body: "rethink", radius: 14, art: "waves" },
  studio: { label: "Studio", preset: "studio", primary: "#1f1f24", accent: "#e4572e", bg: "#f6f6f4", text: "#1f1f24", head: "archivo", body: "archivo", radius: 0, art: "blocks" },
  garden: { label: "Garden", preset: "garden", primary: "#2f5d3a", accent: "#e8b04a", bg: "#fbfcf7", text: "#1c2b20", head: "literata", body: "figtree", radius: 10, art: "leaves" },
  clinic: { label: "Clinic", preset: "clinic", primary: "#1c5fa8", accent: "#22b3a2", bg: "#ffffff", text: "#152a42", head: "outfit", body: "figtree", radius: 12, art: "rings" },
  plum: { label: "Plum", preset: "plum", primary: "#5b2a6e", accent: "#f08a9b", bg: "#fdfaff", text: "#2a1833", head: "outfit", body: "outfit", radius: 20, art: "rings" },
  slate: { label: "Slate", preset: "slate", primary: "#28435c", accent: "#c7923e", bg: "#fafbfc", text: "#1a2733", head: "literata", body: "rethink", radius: 2, art: "blocks" },
  volt: { label: "Volt", preset: "volt", primary: "#3420c9", accent: "#ffcf33", bg: "#ffffff", text: "#15122e", head: "anek", body: "anek", radius: 8, art: "blocks" },
};
export const themeFrom = (key: string): Theme => { const { label: _, ...x } = THEMES[key] ?? THEMES.coast; return x; };

/* ---------- Validation ---------- */

const zId = z.string().regex(/^[\w-]{1,40}$/);
const zHex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const zImage = z.string().regex(/^$|^[0-9a-f-]{36}$/, "Choose an uploaded image");
const fieldSchema = (f: Field): z.ZodType =>
  f.type === "list" ? z.array(z.object({ id: zId, ...Object.fromEntries(f.fields.map((x) => [x.key, fieldSchema(x).default("")])) })).max(40).default([])
  : f.type === "image" ? zImage.default("")
  : z.string().max(f.type === "long" ? 6000 : 400).default("");

const zSection = z.discriminatedUnion("type", (Object.keys(SECTIONS) as SectionType[]).map((type) =>
  z.object({
    id: zId, type: z.literal(type),
    variant: z.string().transform((v) => (v in SECTIONS[type].variants ? v : Object.keys(SECTIONS[type].variants)[0])),
    tone: z.enum(["plain", "tint", "dark"]).catch("plain"),
    props: z.object(Object.fromEntries(fieldsOf(type).map((f) => [f.key, fieldSchema(f)]))),
  })) as unknown as [any, any]);

export const zSlug = z.string().regex(/^$|^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens").max(60);

export const zSiteDoc = z.object({
  theme: z.object({
    preset: z.string().max(30), primary: zHex, accent: zHex, bg: zHex, text: zHex,
    head: z.enum(Object.keys(FONTS) as [FontKey]), body: z.enum(Object.keys(FONTS) as [FontKey]), radius: z.number().min(0).max(32), art: z.enum(["arches", "waves", "blocks", "rings", "leaves"]),
  }),
  business: z.object(Object.fromEntries(["name", "tagline", "phone", "email", "whatsapp", "address", "hours", "type"].map((k) => [k, z.string().max(300).default("")]))),
  logo: zImage.optional(),
  pages: z.array(z.object({
    id: zId, slug: zSlug, title: z.string().min(1).max(80), nav: z.boolean(),
    seo: z.object({ title: z.string().max(200), description: z.string().max(400), image: zImage.optional(), jsonLd: z.string().max(8000).refine((v) => { if (!v) return true; try { JSON.parse(v); return true; } catch { return false; } }, "Structured data must be valid JSON").optional() }),
    sections: z.array(zSection).max(40),
  })).min(1).max(30),
}).superRefine((d, ctx) => {
  const slugs = d.pages.map((p) => p.slug);
  if (new Set(slugs).size !== slugs.length) ctx.addIssue({ code: "custom", message: "Two pages share the same address." });
  if (!slugs.includes("")) ctx.addIssue({ code: "custom", message: "A site needs a home page." });
}) as unknown as z.ZodType<SiteDoc>;

export const uid = () => Math.random().toString(36).slice(2, 10);

export function newSection(type: SectionType): Section {
  const props: Section["props"] = {};
  for (const f of fieldsOf(type)) {
    if (f.type === "list") props[f.key] = [1, 2, 3].map((n) => ({ id: uid(), ...Object.fromEntries(f.fields.map((x) => [x.key, x.type === "image" ? "" : x.key === "title" ? `${f.item[0].toUpperCase()}${f.item.slice(1)} ${n}` : x.type === "long" ? "Describe this in a sentence or two." : ""])) } as Item));
    else props[f.key] = f.key === "heading" ? SECTIONS[type].label : f.key === "text" ? "Write something your customers need to know." : f.key === "button" ? (type === "contact" ? "Send enquiry" : "Contact us") : f.key === "buttonLink" ? "#contact" : "";
  }
  return { id: uid(), type, variant: Object.keys(SECTIONS[type].variants)[0], tone: type === "callout" ? "dark" : "plain", props };
}

/** Every image a site uses. */
export function assetIds(doc: SiteDoc): string[] {
  const ids = new Set<string>();
  if (doc.logo) ids.add(doc.logo);
  for (const p of doc.pages) {
    if (p.seo.image) ids.add(p.seo.image);
    for (const sec of p.sections) for (const f of fieldsOf(sec.type)) {
      const v = sec.props[f.key];
      if (f.type === "image" && v) ids.add(v as string);
      if (f.type === "list") for (const it of (v as Item[]) ?? []) if (it.image) ids.add(it.image);
    }
  }
  return [...ids];
}
