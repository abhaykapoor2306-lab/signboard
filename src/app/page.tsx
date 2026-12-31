import { DEFAULT_PRICES, PACKS, WELCOME_CREDITS, formatMoney } from "@/billing/catalog";
import { Hero } from "@/ui/hero";
import { Icon } from "@/ui/icon";
import { Logo } from "@/ui/logo";

const name = process.env.PLATFORM_NAME ?? "Signboard";

export default function Landing() {
  return <div className="land">
    <header><Logo name={name} height={44} /><nav className="row"><a className="btn quiet" href="/login">Sign in</a><a className="btn" href="/signup">Create account</a></nav></header>
    <Hero />
    <section className="facts">
      <div><Icon name="website" size={40} /><h2>The website is the start</h2><p>Every page has an enquiry form that files leads in your pipeline, scored and ready to follow up.</p></div>
      <div><Icon name="chat" size={40} /><h2>Replies on WhatsApp</h2><p>Send approved templates to people who agreed to hear from you, and let a chatbot collect the first details.</p></div>
      <div><Icon name="megaphone" size={40} /><h2>Ads that wait for you</h2><p>See what Google and Meta campaigns cost and earn. Suggested changes stay suggestions until you approve them.</p></div>
      <div><Icon name="clients" size={40} /><h2>Built for agencies too</h2><p>Give each client a separate workspace under your own name, and invoice their usage with your markup.</p></div>
    </section>
    <section className="rates">
      <h2>You pay for what you use</h2>
      <p className="muted" style={{ margin: ".4rem 0 1.4rem" }}>Buy credits when you need them. There is no subscription. New accounts start with {WELCOME_CREDITS} credits.</p>
      <div className="grid2">
        <div className="panel"><table><thead><tr><th>Credit pack</th><th className="num">Credits</th><th className="num">Price before tax</th></tr></thead><tbody>{PACKS.map((p) => <tr key={p.id}><td>{p.name}</td><td className="num">{p.credits.toLocaleString("en-IN")}</td><td className="num">{formatMoney(p.price.INR, "INR")} or {formatMoney(p.price.USD, "USD")}</td></tr>)}</tbody></table></div>
        <div className="panel"><table><thead><tr><th>What it costs</th><th className="num">Credits</th></tr></thead><tbody>{DEFAULT_PRICES.map((p) => <tr key={p.feature}><td>{p.label}</td><td className="num">{p.credits}</td></tr>)}</tbody></table></div>
      </div>
    </section>
    <footer><Logo name={name} height={30} /></footer>
  </div>;
}
