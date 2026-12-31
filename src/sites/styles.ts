import { FONTS, type Theme } from "./model";
import { inkOn, mix, readable } from "./color";

/** Stylesheet for a published site, built from its theme. Contrast is corrected whatever colours are chosen. */
export function siteCss(t: Theme): string {
  const H = FONTS[t.head], B = FONTS[t.body];
  const tint = mix(t.primary, t.bg, 0.93), onP = inkOn(t.primary), link = readable(t.primary, t.bg);
  const onDark = inkOn(t.primary) === "#ffffff" ? t.primary : mix(t.primary, "#000000", 0.7);
  return `
:root{--p:${t.primary};--on-p:${onP};--a:${t.accent};--on-a:${inkOn(t.accent)};--bg:${t.bg};--ink:${t.text};--soft:${mix(t.text, t.bg, 0.3)};--line:${mix(t.text, t.bg, 0.84)};--link:${link};--r:${t.radius}px}
*{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:400 1.0625rem/1.65 "${B.family}",system-ui,sans-serif}
h1,h2,h3,p,figure,dl,dd,ol,blockquote{margin:0;padding:0}ol{list-style:none}img,svg:not(.ic){display:block;width:100%;height:100%;object-fit:cover}
h1,h2,h3,.brand{font-family:"${H.family}",Georgia,serif;font-weight:${H.weight};letter-spacing:${H.tracking};line-height:1.08;text-wrap:balance;overflow-wrap:break-word}
h1{font-size:clamp(2.4rem,6vw,4.5rem)}h2{font-size:clamp(1.8rem,3.6vw,2.9rem)}h3{font-size:1.3rem;line-height:1.25}
a{color:var(--link)}:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.wrap{width:min(1160px,100% - 2.5rem);margin-inline:auto}.skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:1rem;background:var(--bg);padding:.5rem 1rem;z-index:9}
.prose p+p{margin-top:.9em}.prose{max-width:62ch;color:var(--soft)}
.btns{display:flex;flex-wrap:wrap;gap:.75rem}.btns:empty{display:none}
.btn{display:inline-block;padding:.85em 1.5em;border:2px solid var(--p);border-radius:var(--r);background:var(--p);color:var(--on-p);font-family:inherit;font-size:1rem;font-weight:600;line-height:1.2;text-decoration:none;cursor:pointer}
.ic{flex:none;margin-top:.25rem}.btn .ic{display:inline-block;margin:0 .15rem 0 0;vertical-align:-.2em}.btn:hover{filter:brightness(1.12)}.btn:disabled{opacity:.6}.btn.ghost{background:none;color:var(--link);border-color:currentColor}.btn.small{padding:.55em 1em;font-size:.95rem}
.top{border-bottom:1px solid var(--line);background:var(--bg);position:sticky;top:0;z-index:5}.top .wrap{display:flex;align-items:center;gap:2rem;min-height:72px}
.top .brand{font-size:1.35rem;color:var(--ink);text-decoration:none;margin-right:auto}.top .brand img{height:40px;width:auto;object-fit:contain}
.top nav.wide{display:flex;gap:1.6rem}.top nav a:not(.btn){color:var(--ink);text-decoration:none}.top nav a:not(.btn):hover,.top nav a[aria-current]{text-decoration:underline;text-decoration-color:var(--a);text-decoration-thickness:3px;text-underline-offset:.4em}
.menu{display:none}
.s{padding-block:clamp(3.5rem,8vw,6.5rem)}
.tone-tint{background:${tint}}
.tone-dark{background:${onDark};--bg:${onDark};--ink:#fff;--soft:${mix("#ffffff", onDark, 0.2)};--line:${mix("#ffffff", onDark, 0.75)};--link:#fff;color:#fff}
.tone-dark .btn:not(.ghost){background:var(--a);border-color:var(--a);color:var(--on-a)}
.head{margin-bottom:clamp(2rem,4vw,3.25rem);max-width:760px}.head h1+.prose,.head h2+.prose{margin-top:1rem}
.pic{overflow:hidden;border-radius:var(--r);aspect-ratio:4/3;background:${tint}}
.hero .lead{margin:1.4rem 0 2rem;font-size:1.2rem;max-width:52ch}
.hero.v-split .wrap{display:grid;grid-template-columns:1.05fr 1fr;gap:clamp(2rem,5vw,4.5rem);align-items:center}.hero.v-split .pic{aspect-ratio:1/1.05}
.hero.v-cover{position:relative;padding-block:clamp(6rem,16vw,12rem) clamp(3rem,6vw,5rem);background:${onDark};color:#fff;--ink:#fff;--soft:#fff;--link:#fff}
.hero.v-cover .pic{position:absolute;inset:0;aspect-ratio:auto;border-radius:0}.hero.v-cover .pic::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,${onDark} 8%,${onDark}b8 48%,${onDark}40)}
.hero.v-cover .words{position:relative;z-index:1;max-width:820px}.hero.v-cover .btn:not(.ghost){background:var(--a);border-color:var(--a);color:var(--on-a)}
.hero.v-statement h1{font-size:clamp(2.8rem,9vw,7rem);max-width:14ch}.hero.v-statement .words{display:grid;grid-template-columns:1fr auto;align-items:end;gap:0 3rem}.hero.v-statement h1{grid-column:1/-1}.hero.v-statement .lead{margin-bottom:0}.hero.v-statement .pic{aspect-ratio:21/9;margin-top:3rem}
.services.v-cards .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:2.5rem 1.75rem}.services.v-cards h3{margin:1.1rem 0 .35rem}
.services.v-columns .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:2.25rem 2.5rem}.services.v-columns article{border-top:3px solid var(--a);padding-top:1.1rem}.services h3+.prose{margin-top:.4rem}
.services.v-rows article{border-top:1px solid var(--line);padding:1.6rem 0}.services.v-rows article>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:1rem 3rem}.services.v-rows h3{font-size:1.6rem}.services.v-rows article:last-child{border-bottom:1px solid var(--line)}
.about .wrap{display:grid;grid-template-columns:1fr 1fr;gap:clamp(2rem,6vw,5rem);align-items:center}.about.v-left .pic{order:-1}.about .prose{margin:1.2rem 0 1.6rem}
.steps ol{counter-reset:n;display:grid;gap:2rem}.steps li{counter-increment:n;position:relative}.steps li::before{content:counter(n);display:grid;place-items:center;width:2.6rem;height:2.6rem;border-radius:50%;background:var(--a);color:var(--on-a);font-weight:700;margin-bottom:1rem}
.steps.v-line ol{grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}.steps.v-line li::after{content:"";position:absolute;top:1.3rem;left:3.2rem;right:-1.4rem;height:2px;background:var(--line)}.steps.v-line li:last-child::after{display:none}
.steps.v-stack li{padding-left:4.2rem}.steps.v-stack li::before{position:absolute;left:0}
.prices .line{display:flex;align-items:baseline;gap:.75rem}.prices .line i{flex:1;border-bottom:2px dotted var(--line)}.prices .price{font-weight:700;white-space:nowrap}
.prices.v-menu .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:1.75rem 4rem}
.prices.v-plans .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));border:1px solid var(--line);border-radius:var(--r)}.prices.v-plans article{padding:2rem}.prices.v-plans article+article{border-left:1px solid var(--line)}.prices.v-plans .line{display:block}.prices.v-plans i{display:none}.prices.v-plans .price{font-size:1.8rem;margin:.3rem 0 .8rem}
.gallery .items{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))}.gallery.v-mosaic .items{grid-template-columns:repeat(4,1fr)}.gallery.v-mosaic figure{grid-column:span 2}.gallery.v-mosaic figure:nth-child(5n+2),.gallery.v-mosaic figure:nth-child(5n+3){grid-column:span 1}.gallery.v-mosaic .pic{aspect-ratio:auto;height:320px}.gallery figcaption{margin-top:.5rem;color:var(--soft);font-size:.95rem}
.quotes blockquote{font-family:"${H.family}",serif;line-height:1.35}.quotes.v-large blockquote{font-size:clamp(1.5rem,3.2vw,2.4rem);max-width:28ch}.quotes.v-large .items{display:grid;gap:3rem}.quotes.v-grid .items{display:grid;gap:2.5rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}.quotes figcaption{margin-top:1rem;color:var(--soft)}
.facts .items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:2rem}.facts dt{font:${H.weight} clamp(2.2rem,5vw,3.6rem)/1 "${H.family}",serif}.facts dd{color:var(--soft);margin-top:.4rem}
.faq .wrap{display:grid;grid-template-columns:1fr 1.6fr;gap:2rem 4rem}.faq details{border-top:1px solid var(--line);padding:1.1rem 0}.faq details:last-child{border-bottom:1px solid var(--line)}.faq summary{cursor:pointer;font-weight:650;font-size:1.12rem}.faq details .prose{margin-top:.6rem}
.text .prose{margin-top:1.4rem}.callout .wrap{display:flex;flex-wrap:wrap;gap:2rem 4rem;align-items:center;justify-content:space-between}.callout .prose{margin-top:.8rem}
.contact .wrap{display:grid;grid-template-columns:1fr 1.1fr;gap:clamp(2rem,6vw,5rem)}.contact .words>.prose{margin:1rem 0 2rem}.details>div{display:flex;gap:.9rem;padding:.8rem 0;border-top:1px solid var(--line)}.details dt{color:var(--soft);font-size:.92rem}
.enquiry{display:grid;gap:.4rem;align-content:start}.enquiry label{font-weight:600;font-size:.95rem;margin-top:.7rem}
.enquiry input:not([type=checkbox]),.enquiry textarea,.enquiry select{width:100%;padding:.8em .9em;font:inherit;color:#15181c;background:#fff;border:1px solid ${mix(t.text, "#ffffff", 0.45)};border-radius:min(var(--r),10px)}
.enquiry .check{display:flex;gap:.6rem;align-items:start;font-weight:400;color:var(--soft)}.enquiry .check input{margin-top:.35rem;width:1.1rem;height:1.1rem;flex:none}.enquiry .btn{margin-top:1rem;justify-self:start}.trap{position:absolute;left:-9999px}.status{min-height:1.6em}
.foot{border-top:1px solid var(--line);padding-block:3rem 2rem;font-size:.98rem;color:var(--soft)}.foot .wrap{display:grid;grid-template-columns:1.4fr 1.2fr 1fr;gap:2rem 3rem}.foot .brand{color:var(--ink);font-size:1.25rem;margin-bottom:.5rem}.foot address{font-style:normal}.foot nav{display:grid;gap:.35rem;align-content:start}.foot a{color:inherit}.legal{grid-column:1/-1;font-size:.9rem}
@media(max-width:820px){
.top .wide,.top nav.wide{display:none}.menu{display:block}.menu summary{list-style:none;cursor:pointer;width:44px;height:44px;display:grid;place-items:center}.menu summary::-webkit-details-marker{display:none}.menu summary span,.menu summary span::before,.menu summary span::after{content:"";display:block;width:24px;height:2px;background:var(--ink)}.menu summary span{position:relative}.menu summary span::before{position:absolute;top:-7px}.menu summary span::after{position:absolute;top:7px}
.menu nav{position:absolute;left:0;right:0;top:100%;background:var(--bg);border-bottom:1px solid var(--line);padding:1rem 1.25rem 1.5rem;display:grid;gap:.9rem;font-size:1.1rem}.menu nav .btn{justify-self:start}
.hero.v-split .wrap,.about .wrap,.contact .wrap,.faq .wrap,.foot .wrap,.services.v-rows article>div,.hero.v-statement .words{grid-template-columns:1fr}.about.v-left .pic{order:0}.hero.v-split .pic{aspect-ratio:4/3}.hero.v-statement .btns{margin-top:1.5rem}
.steps.v-line li::after{display:none}.gallery.v-mosaic .items{grid-template-columns:1fr 1fr}.gallery.v-mosaic .pic{height:220px}.prices.v-plans article+article{border-left:0;border-top:1px solid var(--line)}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`.replace(/\n/g, "");
}
