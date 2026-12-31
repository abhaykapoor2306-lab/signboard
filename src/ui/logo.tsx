import { MARK, SMALL_MARK, WORDMARK } from "./logo-data";

/** The product logo. With a different PLATFORM_NAME the plate stays and the new name is set beside it. */
export function Logo({ name = "Signboard", height = 36, dark = false }: { name?: string; height?: number; dark?: boolean }) {
  const ink = dark ? "#ffffff" : "#13203a", own = name === "Signboard";
  const mark = dark ? MARK("#ffffff", "#1b3fa0", "#f3b21b", "#ffffff") : MARK("#1b3fa0", "#ffffff", "#f3b21b", "#13203a");
  return <span className="logo" style={{ color: ink }}>
    <svg height={height} width={own ? (height * 160) / 48 : height} viewBox={own ? "0 0 160 48" : "0 0 48 48"} role="img" aria-label={name}>
      <g dangerouslySetInnerHTML={{ __html: mark }} />{own && <path transform="translate(56 38)" fill={ink} d={WORDMARK} />}
    </svg>{!own && <strong style={{ fontSize: height * 0.72 }}>{name}</strong>}
  </span>;
}
export const LogoMark = ({ size = 20 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SMALL_MARK("#1b3fa0", "#ffffff", "#f3b21b") }} />;
