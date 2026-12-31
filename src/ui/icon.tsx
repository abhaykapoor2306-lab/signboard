import { ICONS, type IconName } from "./icon-data";

export type { IconName };
export function Icon({ name, size = 18, className = "" }: { name: IconName; size?: number; className?: string }) {
  const { d, t, f } = ICONS[name];
  return <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size >= 30 ? 1.4 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {t && <path className="tint" d={t} stroke="none" />}{d && <path d={d} />}{f && <path d={f} fill="currentColor" stroke="none" />}
  </svg>;
}
