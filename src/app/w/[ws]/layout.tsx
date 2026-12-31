import type { ReactNode } from "react";
import { Shell } from "@/ui/shell";

export default function Layout({ children }: { children: ReactNode }) { return <Shell>{children}</Shell>; }
