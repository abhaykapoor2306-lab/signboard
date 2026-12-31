"use client";
import { useState } from "react";
import { Icon } from "@/ui/icon";
import { Dialog, Field, Form, Loading, Tabs, api, useApi, useToast } from "@/ui/kit";

type Asset = { id: string; name: string; url: string };

export async function upload(base: string, file: File): Promise<string> {
  if (file.size > 4_000_000) throw new Error("Images can be up to 4 MB. Resize this one and try again.");
  const res = await fetch(`/api${base}/assets`, { method: "POST", headers: { "x-file-name": encodeURIComponent(file.name) }, body: file });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  return data.id;
}

export function ImagePicker({ base, open, onClose, onPick, current, hint }: { base: string; open: boolean; onClose: () => void; onPick: (id: string) => void; current?: string; hint?: string }) {
  const { data, error, reload } = useApi<{ assets: Asset[] }>(open ? `${base}/assets` : null);
  const [tab, setTab] = useState<"library" | "make">("library"), [busy, setBusy] = useState(false), toast = useToast();
  const done = (id: string) => { onPick(id); onClose(); };
  return <Dialog open={open} onClose={onClose} title="Choose an image" wide>
    <Tabs tabs={[["library", "Your images"], ["make", "Generate with AI"]] as const} value={tab} onChange={setTab} />
    {tab === "library" ? <div className="stack">
      <div className="row"><label className="btn primary"><Icon name="upload" />{busy ? "Uploading..." : "Upload an image"}<input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" className="sr" disabled={busy} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setBusy(true); try { done(await upload(base, f)); } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); } }} /></label>
        {current && <button className="btn" onClick={() => done("")}>Use placeholder artwork</button>}<span className="muted small">PNG, JPEG, WebP, AVIF or GIF, up to 4 MB</span></div>
      {!data ? <Loading error={error} what="images" /> : data.assets.length ? <div className="thumbs">{data.assets.map((a) => <button key={a.id} onClick={() => done(a.id)} title={a.name}><img src={a.url} alt={a.name} loading="lazy" /></button>)}</div> : <p className="muted">Nothing here yet. Upload a photo of your business to begin.</p>}
    </div> : <Form submit="Generate image" onSubmit={async (v) => { const r = await api(`${base}/assets/generate`, "POST", v); await reload(); done(r.id); }}>
      <Field label="Describe the picture" hint="Uses 10 credits. Generated pictures suit moods and backgrounds; use real photos for your people, place and products."><textarea name="prompt" required maxLength={1000} defaultValue={hint} /></Field>
      <Field label="Shape"><select name="size" defaultValue="1536x1024"><option value="1536x1024">Wide</option><option value="1024x1024">Square</option><option value="1024x1536">Tall</option></select></Field>
    </Form>}
  </Dialog>;
}
