import { askJson } from "@/lib/ai";
import { env } from "@/lib/env";
import type { Workspace } from "@/lib/http";

type Piece = { title: string; body: string };
type Brief = { topic: string; audience: string; tone: string; language: string };

export const KINDS = {
  website: { label: "Website copy", about: "A heading, introduction and call to action", ask: "3 alternative website sections. title is the heading; body is 40 to 90 words ending with a call to action." },
  social: { label: "Social captions", about: "Posts for Instagram, Facebook or LinkedIn", ask: "5 social media captions with different angles. title names the angle; body is the caption, with up to 4 relevant hashtags." },
  ads: { label: "Ad headlines", about: "Sized for Google and Meta", ask: "2 items. First: title 'Google Ads', body with 10 headlines of at most 30 characters and 4 descriptions of at most 90 characters, one per line. Second: title 'Meta Ads', body with 4 primary texts of at most 125 characters and 4 headlines of at most 40 characters, one per line." },
  campaign: { label: "Campaign concepts", about: "Ideas with channels and a first step", ask: "3 distinct campaign concepts. body covers the idea, why it suits the audience, channels, what to make, and how to measure it." },
  landing: { label: "Landing page", about: "Every section, in order", ask: "one landing page as 6 to 8 items in page order (opening, problem, offer, how it works, questions, final call to action). title names the section; body is its finished copy." },
  email: { label: "Emails", about: "Subject line and message", ask: "3 emails: an introduction, a follow-up and a last reminder. title is the subject line; body is the email." },
  brief: { label: "Creative brief", about: "Hand it to a designer or photographer", ask: "one creative brief as items: Objective, Audience, Message, Tone, Deliverables, Must include, Must avoid, Success measure." },
} as const;
export type Kind = keyof typeof KINDS;

export async function writeContent(ws: Workspace, kind: Kind, b: Brief) {
  if (!env.anthropicKey && env.sandbox) return { value: sample(ws.name, kind, b), costMicros: 0, provider: "sandbox" };
  return askJson(
    `You write marketing for small businesses in plain, specific language. Return an array of {"title","body"}: ${KINDS[kind].ask}
Never invent testimonials, awards, statistics, prices, discounts or guarantees. Where a fact is needed and missing, put it in [square brackets] for the owner to fill in.`,
    [`Business: ${ws.name}`, ws.profile.industry && `Trade: ${ws.profile.industry}`, ws.profile.city && `City: ${ws.profile.city}`, ws.profile.description && `About: ${ws.profile.description}`, b.audience && `Audience: ${b.audience}`, b.tone && `Tone: ${b.tone}`, `Language: ${b.language}`, `Topic:\n${b.topic}`].filter(Boolean).join("\n"),
    (v): Piece[] => {
      if (!Array.isArray(v) || !v.length) throw new Error("Expected a non-empty array");
      return v.slice(0, 12).map((x) => { if (typeof x?.title !== "string" || typeof x?.body !== "string") throw new Error("Each item needs title and body"); return { title: x.title, body: x.body }; });
    }, 5000);
}

/** Shown only in sandbox mode, where the screen says these are samples. */
function sample(name: string, kind: Kind, b: Brief): Piece[] {
  const topic = b.topic.split("\n")[0].slice(0, 80);
  if (kind === "ads") return [{ title: "Google Ads", body: [`${name}`.slice(0, 30), topic.slice(0, 30), "Book online today", "Talk to us first", "See how it works"].join("\n") }, { title: "Meta Ads", body: [`${topic}. Ask ${name}.`.slice(0, 125), "Message us for details"].join("\n") }];
  return (KINDS[kind].label === "Creative brief" ? ["Objective", "Audience", "Message", "Deliverables"] : ["First version", "Second version", "Third version"])
    .map((title, i) => ({ title, body: [`Sample text for: ${topic}.`, `${name} would say this to ${b.audience || "its customers"}.`, "Add an AI provider key to get real drafts here."].slice(0, 3 - (i === 2 ? 1 : 0)).join("\n\n") }));
}
