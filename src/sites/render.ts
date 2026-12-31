import { esc, jsonForScript } from "./escape";
import { FONTS, type Item, type Page, type Section, type SiteDoc, type Theme } from "./model";
import { siteCss } from "./styles";
import { art } from "./art";
import { iconSvg, type IconName } from "@/ui/icon-data";

export type RenderOptions = {
  siteId: string;
  /** "edit" adds the hooks the visual editor needs. */
  mode: "live" | "edit";
  asset: (id: string) => string;
  fontBase: string;
  /** Absolute URL that receives enquiries and page-view beacons. */
  api: string;
  /** Public address, used for canonical and social tags. */
  origin?: string;
  index?: boolean;
  /** Relative prefix to the site root, so exported sites also work from a folder. */
  root?: string;
};

const pagePath = (slug: string) => (slug ? `${slug}/` : "");

/** Resolve an editor link. Anything that is not a known-safe scheme becomes "#". */
export function href(link: string, doc: SiteDoc, page: Page, o: RenderOptions): string {
  const v = (link ?? "").trim();
  if (!v) return "#";
  const root = o.root ?? "/";
  if (v === "#contact") {
    if (page.sections.some((s) => s.type === "contact")) return "#contact";
    // Prefer a dedicated contact page over the form at the foot of the home page.
    const target = doc.pages.findLast((p) => p.sections.some((s) => s.type === "contact"));
    return target ? `${root}${pagePath(target.slug)}#contact` : doc.business.phone ? `tel:${doc.business.phone.replace(/[^\d+]/g, "")}` : "#";
  }
  if (/^#[\w-]*$/.test(v)) return v;
  if (v.startsWith("page:")) return `${root}${pagePath(v.slice(5))}`;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) return v;
  return "#";
}

export function renderPage(doc: SiteDoc, page: Page, o: RenderOptions): string {
  const url = o.origin ? `${o.origin}/${pagePath(page.slug)}` : "";
  const title = page.seo.title || `${page.title} | ${doc.business.name}`;
  const image = page.seo.image && o.origin ? new URL(o.asset(page.seo.image), o.origin).href : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${page.seo.description ? `<meta name="description" content="${esc(page.seo.description)}">` : ""}
${o.index === false ? `<meta name="robots" content="noindex">` : ""}
${url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` : ""}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}">
${page.seo.description ? `<meta property="og:description" content="${esc(page.seo.description)}">` : ""}
${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="theme-color" content="${doc.theme.primary}">
${page.seo.jsonLd ? `<script type="application/ld+json">${jsonForScript(JSON.parse(page.seo.jsonLd))}</script>` : ""}
<style>${fontFaces(doc.theme, o.fontBase)}${siteCss(doc.theme)}</style>
</head>
<body>
${o.mode === "live" ? `<a class="skip" href="#main">Skip to content</a>` : ""}
${renderBody(doc, page, o)}
${o.mode === "live" ? `<script>${liveScript(o)}</script>` : ""}
</body>
</html>`;
}

export function renderBody(doc: SiteDoc, page: Page, o: RenderOptions) {
  return `${header(doc, page, o)}<main id="main">${page.sections.map((s) => renderSection(s, doc, page, o)).join("")}</main>${footer(doc, o)}`;
}

function fontFaces(t: Theme, base: string) {
  return [...new Set([t.head, t.body])].map((k) => `@font-face{font-family:"${FONTS[k].family}";src:url("${base}${FONTS[k].file}") format("woff2");font-weight:100 900;font-display:swap}`).join("");
}

function header(doc: SiteDoc, page: Page, o: RenderOptions) {
  const root = o.root ?? "/";
  const nav = doc.pages.filter((p) => p.nav && p.slug !== "");
  const b = doc.business;
  const call = b.phone ? `<a class="btn small" href="tel:${esc(b.phone.replace(/[^\d+]/g, ""))}">${iconSvg("phone", 18)} Call ${esc(b.phone)}</a>` : `<a class="btn small" href="${esc(href("#contact", doc, page, o))}">Contact us</a>`;
  const links = nav.map((p) => `<a href="${root}${pagePath(p.slug)}"${p.id === page.id ? ` aria-current="page"` : ""}>${esc(p.title)}</a>`).join("");
  return `<header class="top"><div class="wrap">
<a class="brand" href="${root}">${doc.logo ? `<img src="${esc(o.asset(doc.logo))}" alt="${esc(b.name)}" height="40">` : `<span data-doc="business.name">${esc(b.name)}</span>`}</a>
${nav.length ? `<details class="menu"><summary aria-label="Menu"><span></span></summary><nav aria-label="Main">${links}${call}</nav></details><nav class="wide" aria-label="Main">${links}</nav>` : ""}
<div class="wide">${call}</div></div></header>`;
}

function footer(doc: SiteDoc, o: RenderOptions) {
  const b = doc.business, root = o.root ?? "/";
  return `<footer class="foot"><div class="wrap"><div><p class="brand">${esc(b.name)}</p><p>${esc(b.tagline)}</p></div>
<address>${[b.address && esc(b.address), b.hours && esc(b.hours), b.phone && `<a href="tel:${esc(b.phone.replace(/[^\d+]/g, ""))}">${esc(b.phone)}</a>`, b.email && `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>`].filter(Boolean).map((x) => `<p>${x}</p>`).join("")}</address>
<nav aria-label="Footer">${doc.pages.map((p) => `<a href="${root}${pagePath(p.slug)}">${esc(p.title)}</a>`).join("")}</nav>
<p class="legal">© ${new Date().getFullYear()} ${esc(b.name)}</p></div></footer>`;
}

function renderSection(s: Section, doc: SiteDoc, page: Page, o: RenderOptions): string {
  const edit = o.mode === "edit";
  const p = s.props as Record<string, any>;
  const f = (path: string) => (edit ? ` data-f="${path}"` : "");
  const get = (path: string) => { const [k, i, sub] = path.split("."); return i === undefined ? p[k] : p[k]?.[Number(i)]?.[sub]; };

  /** Text element; left out of live pages when empty, kept as a target in the editor. */
  const el = (tag: string, path: string, cls = "") => {
    const v = get(path);
    if (!v && !edit) return "";
    return `<${tag}${cls ? ` class="${cls}"` : ""}${f(path)}${!v ? ` data-empty` : ""}>${esc(v).replace(/\n/g, "<br>")}</${tag}>`;
  };
  const prose = (path: string, cls = "") => {
    const v = String(get(path) ?? "");
    if (!v && !edit) return "";
    if (edit) return `<div class="prose ${cls}"${f(path)}${!v ? " data-empty" : ""}>${esc(v).replace(/\n/g, "<br>")}</div>`;
    return `<div class="prose ${cls}">${v.split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
  };
  const img = (path: string, alt: string, cls = "pic", eager = false) => {
    const v = get(path);
    const inner = v ? `<img src="${esc(o.asset(v))}" alt="${esc(alt)}" ${eager ? `fetchpriority="high"` : `loading="lazy"`} decoding="async">` : art(doc.theme, s.id + path);
    return `<div class="${cls}"${edit ? ` data-img="${path}"` : ""}>${inner}</div>`;
  };
  const btn = (k: string, cls = "btn") => (p[k] ? `<a class="${cls}" href="${esc(href(p[k + "Link"], doc, page, o))}"${f(k)}>${esc(p[k])}</a>` : "");
  const items: Item[] = p.items ?? [];
  const each = (fn: (it: Item, i: number) => string) => items.map(fn).join("");
  const h = page.sections[0]?.id === s.id ? "h1" : "h2";
  const head = `<div class="head">${el(h, "heading")}${"text" in p ? prose("text", "intro") : ""}</div>`;

  let body = "";
  switch (s.type) {
    case "hero":
      body = `<div class="words">${el(h, "heading")}${prose("text", "lead")}<div class="btns">${btn("button")}${btn("button2", "btn ghost")}</div></div>${s.variant === "statement" && !p.image && !edit ? "" : img("image", p.heading, "pic", true)}`;
      break;
    case "services":
      body = `${head}<div class="items">${each((it, i) => `<article>${s.variant === "cards" ? img(`items.${i}.image`, it.title) : ""}<div>${el("h3", `items.${i}.title`)}${prose(`items.${i}.text`)}</div></article>`)}</div>`;
      break;
    case "about":
      body = `<div class="words">${el(h, "heading")}${prose("text")}<div class="btns">${btn("button")}</div></div>${img("image", p.heading)}`;
      break;
    case "steps":
      body = `${head}<ol class="items">${each((_, i) => `<li>${el("h3", `items.${i}.title`)}${prose(`items.${i}.text`)}</li>`)}</ol>`;
      break;
    case "prices":
      body = `${head}<div class="items">${each((_, i) => `<article><div class="line">${el("h3", `items.${i}.title`)}<i></i>${el("p", `items.${i}.price`, "price")}</div>${prose(`items.${i}.text`)}</article>`)}</div>`;
      break;
    case "gallery":
      body = `${head}<div class="items">${each((it, i) => `<figure>${img(`items.${i}.image`, it.title || "Photo")}${it.title || edit ? el("figcaption", `items.${i}.title`) : ""}</figure>`)}</div>`;
      break;
    case "quotes":
      body = `${head}<div class="items">${each((_, i) => `<figure><blockquote${f(`items.${i}.text`)}>${esc(items[i].text)}</blockquote><figcaption>${el("strong", `items.${i}.title`)} ${el("span", `items.${i}.role`)}</figcaption></figure>`)}</div>`;
      break;
    case "facts":
      body = `<dl class="items">${each((_, i) => `<div>${el("dt", `items.${i}.title`)}${el("dd", `items.${i}.text`)}</div>`)}</dl>`;
      break;
    case "faq":
      body = `${head}<div class="items">${each((_, i) => `<details${edit || i === 0 ? " open" : ""}><summary${f(`items.${i}.title`)}>${esc(items[i].title)}</summary>${prose(`items.${i}.text`)}</details>`)}</div>`;
      break;
    case "text":
      body = `<div class="words">${el(h, "heading")}${prose("text")}</div>`;
      break;
    case "callout":
      body = `<div class="words">${el(h, "heading")}${prose("text")}</div><div class="btns">${btn("button")}</div>`;
      break;
    case "contact":
      body = contact(s, doc, o, el(h, "heading") + prose("text"));
      break;
  }
  return `<section class="s ${s.type} v-${s.variant} tone-${s.tone}"${s.type === "contact" ? ` id="contact"` : ""}${edit ? ` data-s="${s.id}"` : ""}><div class="wrap">${body}</div></section>`;
}

function contact(s: Section, doc: SiteDoc, o: RenderOptions, words: string) {
  const p = s.props as Record<string, string>, b = doc.business;
  const topics = (p.topics ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const id = `f-${s.id}`;
  const rows = [
    b.phone && ["Phone", `<a href="tel:${esc(b.phone.replace(/[^\d+]/g, ""))}">${esc(b.phone)}</a>`],
    b.whatsapp && ["WhatsApp", `<a href="https://wa.me/${esc(b.whatsapp.replace(/\D/g, ""))}">${esc(b.whatsapp)}</a>`],
    b.email && ["Email", `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>`],
    b.address && ["Address", esc(b.address)], b.hours && ["Hours", esc(b.hours)],
  ].filter(Boolean) as [string, string][];
  const glyph: Record<string, IconName> = { Phone: "phone", WhatsApp: "chat", Email: "mail", Address: "pin", Hours: "clock" };
  return `<div class="words">${words}<dl class="details">${rows.map(([k, v]) => `<div>${iconSvg(glyph[k], 24, "var(--a)")}<div><dt>${k}</dt><dd>${v}</dd></div></div>`).join("")}</dl></div>
<form class="enquiry" method="post" action="${esc(o.api)}/api/public/forms/${o.siteId}" data-enquiry>
<label for="${id}-n">Your name</label><input id="${id}-n" name="name" required maxlength="100" autocomplete="name">
<label for="${id}-p">Phone, with country code</label><input id="${id}-p" name="phone" type="tel" maxlength="20" autocomplete="tel" placeholder="+91">
<label for="${id}-e">Email</label><input id="${id}-e" name="email" type="email" maxlength="200" autocomplete="email">
${topics.length ? `<label for="${id}-t">What is this about?</label><select id="${id}-t" name="topic">${topics.map((x) => `<option>${esc(x)}</option>`).join("")}</select>` : ""}
<label for="${id}-m">Message</label><textarea id="${id}-m" name="message" rows="4" maxlength="3000"></textarea>
<div class="trap" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="check"><input type="checkbox" name="whatsapp" value="yes"> <span>${esc(b.name)} may reply to me on WhatsApp. I can stop at any time by sending STOP.</span></label>
<button class="btn" type="submit">${esc(p.button || "Send enquiry")}</button>
<p class="status" role="status"></p></form>`;
}

function liveScript(o: RenderOptions) {
  return `(function(){var A=${jsonForScript(o.api)},S=${jsonForScript(o.siteId)};
document.querySelectorAll("form[data-enquiry]").forEach(function(f){f.addEventListener("submit",function(e){e.preventDefault();
var st=f.querySelector(".status"),b=f.querySelector("button"),d={page:location.pathname};new FormData(f).forEach(function(v,k){d[k]=v});
if(!d.phone&&!d.email){st.textContent="Add a phone number or an email so we can reply.";return}
b.disabled=true;st.textContent="Sending...";
fetch(f.action,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(d)}).then(function(r){return r.json().then(function(j){return[r.ok,j]})}).then(function(x){
if(x[0]){f.reset();st.textContent="Thank you. Your message has been sent."}else st.textContent=x[1].error.message}).catch(function(){st.textContent="Your message was not sent. Check your connection and try again."}).finally(function(){b.disabled=false})})});
var lcp=0;try{new PerformanceObserver(function(l){l.getEntries().forEach(function(e){lcp=e.startTime})}).observe({type:"largest-contentful-paint",buffered:true})}catch(e){}
var sent=false;function send(){if(sent)return;sent=true;var b=JSON.stringify({p:location.pathname,l:Math.round(lcp)});navigator.sendBeacon&&navigator.sendBeacon(A+"/api/public/views/"+S,b)}
addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")send()});addEventListener("pagehide",send)})();`;
}

/* ---------- Files ---------- */

export type OutFile = { path: string; contentType: string; body: string };

/** The complete static site: every page, a 404, sitemap and robots. */
export function renderSite(doc: SiteDoc, o: Omit<RenderOptions, "mode" | "root"> & { relative?: boolean; robotsExtra?: string; base?: string }): OutFile[] {
  const files: OutFile[] = doc.pages.map((page) => {
    const root = o.relative ? (page.slug ? "../" : "./") : o.base ?? "/";
    const rel = (x: string) => (o.relative ? root + x : x);
    return { path: `${pagePath(page.slug)}index.html`, contentType: "text/html; charset=utf-8", body: renderPage(doc, page, { ...o, mode: "live", root, asset: (id) => rel(o.asset(id)), fontBase: rel(o.fontBase) }) };
  });
  const missing: Page = { id: "404", slug: "404", title: "Page not found", nav: false, seo: { title: `Page not found | ${doc.business.name}`, description: "" }, sections: [{ id: "nf", type: "callout", variant: "band", tone: "plain", props: { heading: "This page does not exist", text: "The address may have changed. Start again from the home page.", button: "Go to the home page", buttonLink: "page:" } }] };
  files.push({ path: "404.html", contentType: "text/html; charset=utf-8", body: renderPage(doc, missing, { ...o, origin: undefined, index: false, mode: "live", root: o.base ?? "/", asset: (id) => (o.relative ? "/" : "") + o.asset(id), fontBase: (o.relative ? "/" : "") + o.fontBase }) });
  if (o.origin && o.index !== false) {
    const day = new Date().toISOString().slice(0, 10);
    files.push({ path: "sitemap.xml", contentType: "application/xml", body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${doc.pages.map((p) => `  <url><loc>${esc(`${o.origin}/${pagePath(p.slug)}`)}</loc><lastmod>${day}</lastmod></url>`).join("\n")}\n</urlset>\n` });
  }
  files.push({ path: "robots.txt", contentType: "text/plain; charset=utf-8", body: `User-agent: *\n${o.index === false ? "Disallow: /" : "Allow: /"}\n${o.robotsExtra ? o.robotsExtra.trim() + "\n" : ""}${o.origin && o.index !== false ? `\nSitemap: ${o.origin}/sitemap.xml\n` : ""}` });
  return files;
}
