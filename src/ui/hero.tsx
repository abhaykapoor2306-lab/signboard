"use client";
import { useMemo, useState } from "react";
import { inkOn } from "@/sites/color";
import { Icon } from "./icon";
import { DemoDoors } from "./auth";
import { THEMES } from "@/sites/model";
import { matchIndustry, readPrompt } from "@/sites/templates";

const EXAMPLES = ["A dental clinic called Bright Smile in Pune", "A yoga studio called Still Point in Goa", "A plumbing service called Tapfix in Jaipur"];

/** The sign repaints itself as you describe the business, using the same reading of the text the builder uses. */
export function Hero() {
  const [text, setText] = useState("A bakery called Crumb House in Mumbai");
  const sign = useMemo(() => {
    const { name, city } = readPrompt(text), i = matchIndustry(text), t = THEMES[i.theme];
    return { name: name ?? "Your name here", city, line: i.headline(name ?? "We", city ?? ""), color: t.primary, ink: inkOn(t.primary) };
  }, [text]);
  return <section className="hero">
    <div>
      <h1>Describe your business. Get the whole shopfront.</h1>
      <p>A complete website from one sentence, with the leads, WhatsApp, search and ads that come after it.</p>
      <form action="/signup" onSubmit={() => { try { sessionStorage.setItem("prompt", text); } catch { /* private mode */ } }}>
        <label htmlFor="d" className="label">What is your business?</label>
        <textarea id="d" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} style={{ marginTop: ".4rem" }} />
        <div className="row" style={{ marginTop: ".8rem" }}><button className="btn primary" style={{ minHeight: 48, fontSize: "1.1rem", padding: "0 1.4rem" }}><Icon name="sparkle" size={20} />Build my website</button></div>
      </form>
      <p className="small" style={{ fontSize: ".98rem", marginBottom: 0 }}>Try: {EXAMPLES.map((e, i) => <span key={e}>{i > 0 && ", "}<button type="button" className="linkish" onClick={() => setText(e)}>{e.replace(/^A /, "").replace(/ called.*/, "")}</button></span>)}</p>
      <DemoDoors />
    </div>
    <div className="plate bigsign" style={{ "--plate": sign.color, "--plate-ink": sign.ink } as React.CSSProperties} aria-live="polite"><span>{sign.city ?? "Your city"}</span><b>{sign.name}</b><span>{sign.line}</span></div>
  </section>;
}
