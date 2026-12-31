import { themeFrom, uid, type Item, type Page, type Section, type SectionType, type SiteDoc } from "./model";

type Pair = [title: string, text: string];
export type Industry = {
  key: string; label: string; match: RegExp; theme: string; hero: "split" | "cover" | "statement"; schema: string;
  headline: (n: string, c: string) => string; sub: string; action: string;
  servicesTitle: string; servicesStyle: "cards" | "rows" | "columns"; services: Pair[];
  about: string; steps?: Pair[]; prices?: { title: string; style: "menu" | "plans"; items: Pair[] }; gallery?: string; faq: Pair[]; hours: string;
};

const at = (c: string) => (c ? ` in ${c}` : "");

/** Starting points by trade. Copy makes no claims about awards, years or numbers: owners add those facts themselves. */
export const INDUSTRIES: Industry[] = [
  { key: "restaurant", label: "Restaurant or café", match: /restaurant|cafe|café|dhaba|bistro|food|kitchen|eatery|pizz|biryani|coffee/i, theme: "bazaar", hero: "cover", schema: "Restaurant",
    headline: (n, c) => `Come hungry${c ? `, ${c}` : ""}`, sub: "Fresh food cooked to order, a table when you want one, and takeaway when you don't.", action: "Reserve a table",
    servicesTitle: "Ways to eat with us", servicesStyle: "cards", services: [["Dine in", "Walk in or book ahead. Large tables are easier to arrange with a day's notice."], ["Takeaway", "Call ahead and your order will be packed and waiting."], ["Parties and catering", "Tell us the date, the number of guests and what they like. We will send a menu."]],
    about: "The kitchen is the centre of the place. We buy in the morning, cook through the day and stop when we run out.\n\nIf you have an allergy or you eat a particular way, tell us. We would rather change a dish than have you skip it.",
    prices: { title: "From the menu", style: "menu", items: [["Starter of the day", "Ask us what came in fresh this morning."], ["House special", "The dish regulars come back for."], ["Something for sharing", "Enough for the middle of the table."], ["Dessert", "Made here, in small batches."]] },
    faq: [["Do I need to book?", "Weekday lunches are usually fine without a booking. We suggest one for evenings and weekends."], ["Can you cook for dietary needs?", "Yes. Tell us when you book or order and the kitchen will plan for it."], ["Do you cater events?", "Yes. Send the date and guest count through the form and we will reply with options."]], hours: "Tuesday to Sunday, 12 pm to 11 pm" },
  { key: "bakery", label: "Bakery or sweet shop", match: /bakery|baker|cake|patisserie|sourdough|sweet shop|mithai|confection|dessert/i, theme: "bazaar", hero: "split", schema: "Bakery",
    headline: () => "Baked this morning, gone by evening", sub: "Fresh bread, cakes and small treats. Come early, or order ahead and we will keep yours aside.", action: "Order ahead",
    servicesTitle: "What we bake", servicesStyle: "cards", services: [["Everyday bakes", "Bread, buns and biscuits, made fresh each day."], ["Celebration cakes", "Tell us the date, the number of guests and the flavour. We will suggest the rest."], ["Bulk and events", "Boxes for offices, weddings and festivals, packed and labelled."]],
    about: "We bake in small batches, through the day, and sell what we made that morning. When something runs out, it runs out.\n\nTell us about allergies before you order. We will say plainly what we can and cannot make safely.",
    steps: [["Tell us", "The date, the flavour and how many people."], ["Confirm", "We send a price and a sketch or photo."], ["Collect or receive", "Fresh, boxed and ready at the time you chose."]], gallery: "From the counter",
    faq: [["How early should I order a cake?", "Two or three days is comfortable. Ask us about shorter notice."], ["Do you make eggless cakes?", "Tell us what you need when you order and we will confirm what is possible."], ["Do you deliver?", "Send your address and we will confirm the cost and timing."]], hours: "Tuesday to Sunday, 8 am to 8 pm" },
  { key: "clinic", label: "Clinic or dentist", match: /clinic|dent|doctor|hospital|physio|medical|health|dermat|ortho|eye care/i, theme: "clinic", hero: "split", schema: "MedicalClinic",
    headline: (n, c) => `Clear answers and careful treatment${at(c)}`, sub: "Book a time that suits you, meet the person treating you, and leave knowing what happens next.", action: "Book an appointment",
    servicesTitle: "What we treat", servicesStyle: "columns", services: [["Consultation", "An unhurried first visit to understand what is wrong and what your options are."], ["Routine check-ups", "Regular visits that catch small problems early."], ["Treatment plans", "Each step, its cost and its timing explained before we begin."], ["Follow-up care", "A named person to call if something does not feel right."]],
    about: "Good care starts with listening. We explain findings in plain language, show you what we see, and never start treatment you have not agreed to.\n\nYour records stay private and are available to you whenever you ask.",
    steps: [["Book", "Choose a time by phone, WhatsApp or the form below."], ["Meet", "We review your history and examine you."], ["Decide", "You get a written plan with costs, and time to think."], ["Follow up", "We check how you are doing after treatment."]],
    faq: [["What should I bring?", "Any earlier reports or prescriptions, and a list of medicines you take."], ["Can I get a same-day appointment?", "Often, yes. Call us and we will tell you the next free time."], ["Is this for emergencies?", "No. For an emergency, call your local emergency number or go to the nearest hospital."]], hours: "Monday to Saturday, 9 am to 7 pm" },
  { key: "salon", label: "Salon or spa", match: /salon|spa|beauty|hair|nail|makeup|barber|grooming/i, theme: "plum", hero: "split", schema: "BeautySalon",
    headline: () => "Leave feeling like yourself, only better", sub: "Hair, skin and nails by people who ask what you want before they start.", action: "Book a visit",
    servicesTitle: "At the salon", servicesStyle: "cards", services: [["Hair", "Cuts, colour and styling, with an honest talk about upkeep first."], ["Skin", "Facials and treatments matched to your skin on the day."], ["Nails", "Neat, lasting work with properly cleaned tools."]],
    about: "We keep the diary loose enough that nobody is rushed. Your stylist will talk through what suits you, what it costs and how long it lasts, before picking up the scissors.",
    prices: { title: "Popular services", style: "menu", items: [["Cut and finish", "Consultation, wash, cut and blow-dry."], ["Full colour", "Patch test required two days before."], ["Facial", "Cleansing, treatment and massage."], ["Manicure", "Shape, cuticle care and polish."]] },
    faq: [["Do you take walk-ins?", "When a chair is free, yes. Booking is the sure way to get your time."], ["Do I need a patch test?", "Yes, for colour and some skin treatments, at least 48 hours before."], ["What if I need to cancel?", "Tell us the day before and we will move your visit."]], hours: "Every day except Monday, 10 am to 8 pm" },
  { key: "fitness", label: "Gym or studio", match: /gym|fitness|yoga|pilates|crossfit|martial|dance|training studio|swim/i, theme: "volt", hero: "statement", schema: "ExerciseGym",
    headline: () => "Show up. We'll handle the plan.", sub: "Coached sessions for beginners and regulars, with a programme built around your week.", action: "Try a session",
    servicesTitle: "Train with us", servicesStyle: "rows", services: [["Small-group classes", "A coach who knows your name and corrects your form."], ["Personal training", "One to one, planned around your goal and any injuries."], ["Open floor", "Train on your own with help close by."]],
    about: "Nobody starts fit. Your first session is a conversation and a gentle assessment, so we know where to begin.\n\nAfter that, small steps, every week.",
    prices: { title: "Membership", style: "plans", items: [["Drop in", "One session, no commitment."], ["Monthly", "Unlimited classes and open floor."], ["Personal", "Coaching sessions plus full access."]] },
    faq: [["I have never trained before. Is that a problem?", "Not at all. Most people begin that way."], ["What should I bring?", "Comfortable clothes, clean shoes, water and a towel."], ["Can I pause my membership?", "Yes. Tell us before the next billing date."]], hours: "Monday to Saturday, 6 am to 10 pm" },
  { key: "property", label: "Property and interiors", match: /real estate|property|realt|builder|interior|architect|construction|apartment|flats/i, theme: "slate", hero: "cover", schema: "RealEstateAgent",
    headline: (n, c) => `Find the right place${at(c)}`, sub: "Straight advice on buying, selling, renting and fitting out, from people who know the streets.", action: "Talk to us",
    servicesTitle: "How we can help", servicesStyle: "rows", services: [["Buying", "A shortlist that matches your brief, with paperwork checked before you visit."], ["Selling", "Realistic pricing, good photographs and vetted visitors."], ["Renting", "Agreements, deposits and handover managed for both sides."], ["Interiors", "Drawings, costs and site work under one roof."]],
    about: "Property decisions are large and rarely quick. We tell you what we would tell family: what a place is worth, what will need fixing, and when to walk away.",
    steps: [["Brief", "Tell us what you need and what you can spend."], ["Shortlist", "We send a few good options, not fifty."], ["Visit", "See them with someone who will point out the flaws."], ["Close", "We stay through paperwork and handover."]], gallery: "Recent projects",
    faq: [["What do you charge?", "It depends on the service. We put the fee in writing before we start."], ["Do you check documents?", "We review the basics and recommend a lawyer for title checks."], ["Can you work with overseas owners?", "Yes, by video call and with an authorised representative here."]], hours: "Monday to Saturday, 10 am to 7 pm" },
  { key: "education", label: "School or coaching", match: /school|coaching|tuition|academy|institute|education|classes|tutor|preschool|course/i, theme: "coast", hero: "split", schema: "EducationalOrganization",
    headline: () => "Lessons that make sense the first time", sub: "Small batches, regular feedback and teachers who notice when someone is stuck.", action: "Book a free trial class",
    servicesTitle: "What we teach", servicesStyle: "columns", services: [["Foundation", "Core concepts, taught slowly enough to stick."], ["Exam preparation", "Past papers, timed practice and review of every mistake."], ["One-to-one help", "Extra sessions on the topics that need them."]],
    about: "Marks follow understanding. We keep batches small, set work that is worth doing, and speak to parents before small gaps become large ones.",
    steps: [["Trial class", "Sit in on a session, free of charge."], ["Assessment", "A short test shows where to begin."], ["Join a batch", "Grouped by level and by timing."], ["Track progress", "A written update every month."]],
    faq: [["How large are the batches?", "Small enough for every student to be asked a question in each class."], ["Do you teach online?", "Ask us about current online timings."], ["Can we join mid-term?", "Yes. We plan catch-up sessions to cover what was missed."]], hours: "Monday to Saturday, 8 am to 8 pm" },
  { key: "professional", label: "Law, tax or consulting", match: /law|legal|advocate|account|tax|consult|audit|insurance|finance|ca firm|chartered/i, theme: "slate", hero: "statement", schema: "ProfessionalService",
    headline: () => "Advice you can act on", sub: "We read the detail, tell you where you stand, and set out your options in plain language.", action: "Arrange a call",
    servicesTitle: "Practice areas", servicesStyle: "rows", services: [["Advice", "A clear written opinion on one question."], ["Documents and filings", "Drafted, checked and submitted on time."], ["Representation", "Someone prepared to speak for you."], ["Ongoing support", "A monthly arrangement for businesses that need regular help."]],
    about: "Clients come to us with a problem and a deadline. We begin by finding out what matters most to you, then say honestly what can be done, how long it may take and what it will cost.",
    faq: [["Is the first conversation confidential?", "Yes. Please do not send sensitive documents until we confirm we can act for you."], ["How do you charge?", "Fixed fees where possible, otherwise an hourly rate agreed in writing."], ["Do you work remotely?", "Yes. Most matters can be handled by phone and email."]], hours: "Monday to Friday, 10 am to 6 pm" },
  { key: "home", label: "Home services", match: /plumb|electric|clean|repair|carpent|paint|pest|ac service|hvac|moving|packers|garden|landscap|handyman/i, theme: "garden", hero: "split", schema: "HomeAndConstructionBusiness",
    headline: (n, c) => `Fixed properly, the first time${c ? `, across ${c}` : ""}`, sub: "Tell us what is wrong. You get a time, a price and someone who turns up.", action: "Request a visit",
    servicesTitle: "Jobs we take on", servicesStyle: "columns", services: [["Repairs", "Leaks, faults and breakages, with parts priced before fitting."], ["Installations", "New fittings done neatly and tested before we leave."], ["Maintenance", "Scheduled visits that prevent the emergency call."]],
    about: "We work in people's homes, so we arrive when we said, cover the floor and clear up after. If a job is not worth doing, we will say so.",
    steps: [["Describe the problem", "A photo on WhatsApp helps."], ["Get a price", "An estimate before anyone visits."], ["We do the work", "At the agreed time."], ["Pay when it works", "And call us if it stops."]],
    faq: [["Do you charge for estimates?", "Phone and WhatsApp estimates are free."], ["Which areas do you cover?", "Send your address and we will confirm."], ["Is the work guaranteed?", "Ask for the guarantee on your job. We write it on the invoice."]], hours: "Every day, 8 am to 8 pm" },
  { key: "retail", label: "Shop or brand", match: /shop|store|boutique|jewel|fashion|cloth|furniture|retail|brand|handmade|craft|florist|book/i, theme: "bazaar", hero: "cover", schema: "Store",
    headline: () => "Chosen with care, made to keep", sub: "Visit the shop, or send a message and we will tell you what is in stock.", action: "Ask about an item",
    servicesTitle: "In the shop", servicesStyle: "cards", services: [["New arrivals", "What came in this week."], ["Favourites", "Pieces we reorder because people keep asking."], ["Made to order", "Your size, colour or design, with a clear timeline."]],
    about: "We stock things we would buy ourselves and can tell you where each one came from. If it is not right, bring it back and we will sort it out.", gallery: "A look around",
    faq: [["Do you deliver?", "Yes. Send your address for the cost and timing."], ["Can I return something?", "Bring it back unused with the bill and we will exchange it."], ["Do you take custom orders?", "Yes. Send a photo or a sketch of what you have in mind."]], hours: "Every day, 11 am to 9 pm" },
  { key: "startup", label: "Software or startup", match: /saas|software|app|startup|platform|tech|ai |product launch/i, theme: "volt", hero: "statement", schema: "Organization",
    headline: (n) => `${n} takes the busywork off your team`, sub: "Set it up in an afternoon, connect the tools you already use, and see where the hours were going.", action: "Request a demo",
    servicesTitle: "What it does", servicesStyle: "columns", services: [["Connects", "Brings the information you already have into one place."], ["Automates", "Handles the repeated steps, and asks when it is not sure."], ["Reports", "Shows what changed, in a form you can forward."]],
    about: "We built this because we needed it. It does a small number of things well, keeps your data yours, and gets out of the way.",
    steps: [["Connect", "Link your existing tools."], ["Set the rules", "Choose what should happen and when."], ["Watch it work", "Review results from one screen."]],
    faq: [["How long does setup take?", "Most teams finish in one sitting."], ["Can we export our data?", "Yes, at any time."], ["Do you offer support?", "Yes, by email and scheduled calls."]], hours: "" },
  { key: "agency", label: "Agency or studio", match: /agency|marketing|design studio|creative|photograph|film|video|event|wedding|freelanc|portfolio/i, theme: "studio", hero: "statement", schema: "ProfessionalService",
    headline: () => "Good work, delivered on the day we said", sub: "Strategy, design and production by one small team that stays on the project from start to finish.", action: "Tell us about your project",
    servicesTitle: "What we do", servicesStyle: "rows", services: [["Strategy", "What to say, to whom, and how you will know it worked."], ["Design", "Identity, websites and campaigns that belong together."], ["Production", "Photography, film and print, managed end to end."]],
    about: "The people you meet at the start are the people who do the work. We take on a few projects at a time so each one gets proper attention.", gallery: "Selected work",
    faq: [["What does a project cost?", "Share your budget and goal, and we will say what is possible."], ["How soon can you start?", "Usually within a few weeks. Ask about urgent work."], ["Who owns the files?", "You do, once the project is paid for."]], hours: "Monday to Friday, 10 am to 7 pm" },
  { key: "travel", label: "Hotel or travel", match: /hotel|travel|tour|homestay|resort|hostel|trek|villa|guest house/i, theme: "coast", hero: "cover", schema: "LodgingBusiness",
    headline: (n, c) => (c ? `Your base in ${c}` : "Stay a little longer"), sub: "Comfortable rooms, local advice and someone to help when plans change.", action: "Check dates",
    servicesTitle: "Your stay", servicesStyle: "cards", services: [["Rooms", "Quiet, clean and ready when you arrive."], ["Meals", "Breakfast each morning, other meals on request."], ["Day trips", "Routes and drivers we trust, arranged the evening before."]],
    about: "We live here, so we can tell you which road floods, which viewpoint is worth the early start, and where to eat afterwards.", gallery: "Around the place",
    faq: [["What are the check-in times?", "Tell us your arrival time and we will do our best to have the room ready."], ["Do you arrange pick-up?", "Yes, from the station or airport, at cost."], ["What is the cancellation policy?", "We send it in writing before you pay."]], hours: "Reception open all day" },
];

export type Brief = { name: string; city: string; industry: Industry; phone?: string; email?: string; address?: string; theme?: string; hero?: string };

const sec = (type: SectionType, variant: string, tone: Section["tone"], props: Record<string, string | Pair[]>): Section => ({
  id: uid(), type, variant, tone,
  props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, Array.isArray(v) ? v.map(([title, text]) => ({ id: uid(), title, text, image: "", price: "", role: "" }) as Item) : v])),
});

/** Assemble a complete multi-page site from an industry template. */
export function buildFromTemplate(b: Brief): SiteDoc {
  const { industry: i, name, city } = b;
  const place = at(city);
  const contact = () => sec("contact", "split", "plain", { heading: "Get in touch", text: "Send a message and we will reply as soon as we can.", topics: [...i.services.map((x) => x[0]), "Something else"].join(", "), button: "Send enquiry" });
  const page = (slug: string, title: string, description: string, sections: Section[]): Page => ({ id: uid(), slug, title, nav: true, seo: { title: slug ? `${title} | ${name}` : `${name}${place ? `, ${i.label.split(/ or | and |,/)[0].toLowerCase()}${place}` : ""}`, description }, sections });
  const services = (tone: Section["tone"]) => sec("services", i.servicesStyle, tone, { heading: i.servicesTitle, text: "", items: i.services });
  const callout = () => sec("callout", "band", "dark", { heading: "Ready when you are", text: "Tell us what you need and we will take it from there.", button: i.action, buttonLink: "#contact" });

  const home = page("", "Home", `${name}${place}. ${i.sub}`.slice(0, 158), [
    sec("hero", b.hero ?? i.hero, "plain", { heading: i.headline(name, city), text: i.sub, button: i.action, buttonLink: "#contact", button2: i.servicesTitle, button2Link: "page:services", image: "" }),
    services("plain"),
    sec("about", "right", "tint", { heading: `About ${name}`, text: i.about, button: "More about us", buttonLink: "page:about", image: "" }),
    ...(i.steps ? [sec("steps", "line", "plain", { heading: "How it works", items: i.steps })] : []),
    ...(i.prices ? [sec("prices", i.prices.style, "plain", { heading: i.prices.title, text: "", items: i.prices.items })] : []),
    ...(i.gallery ? [sec("gallery", "mosaic", "plain", { heading: i.gallery, items: [["", ""], ["", ""], ["", ""], ["", ""], ["", ""]] })] : []),
    callout(), contact(),
  ]);
  const about = page("about", "About", `Who we are and how ${name} works${place}.`, [
    sec("text", "page", "plain", { heading: `About ${name}`, text: i.about }),
    ...(i.steps ? [sec("steps", "stack", "tint", { heading: "How we work", items: i.steps })] : []), callout(),
  ]);
  const svc = page("services", "Services", `${i.services.map((x) => x[0]).join(", ")} from ${name}${place}.`.slice(0, 158), [
    services("plain"), sec("faq", "list", "tint", { heading: "Common questions", items: i.faq }), callout(),
  ]);
  const con = page("contact", "Contact", `Contact ${name}${place} by phone, WhatsApp or email.`, [contact()]);
  return {
    theme: themeFrom(b.theme ?? i.theme),
    business: { name, tagline: i.sub, phone: b.phone ?? "", email: b.email ?? "", whatsapp: b.phone ?? "", address: b.address ?? city, hours: i.hours, type: i.schema },
    pages: [home, svc, about, con],
  };
}

export const matchIndustry = (text: string) => {
  const scored = INDUSTRIES.map((i) => ({ i, at: text.search(i.match) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  return scored[0]?.i ?? INDUSTRIES.find((i) => i.key === "professional")!;
};

/** Pull the obvious facts out of a sentence, for when no name or city was typed separately. */
export function readPrompt(prompt: string) {
  const name = prompt.match(/\b(?:called|named)\s+["“']?([A-Z][\w&'’.-]*(?:\s+(?:[A-Z&][\w&'’.-]*|of|and|the))*)/)?.[1]?.replace(/[.,]$/, "").trim();
  const city = prompt.match(/\b(?:in|at|near|from)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/)?.[1];
  return { name, city };
}
