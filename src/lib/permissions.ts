import type { Role } from "@/db/schema";

export const PERMISSIONS = {
  "site.read": "View websites",
  "site.write": "Create and edit websites",
  "site.publish": "Publish, restore and export websites",
  "domain.manage": "Connect domains",
  "lead.read": "View leads",
  "lead.write": "Add and update leads",
  "lead.assign": "Assign leads",
  "lead.export": "Export leads",
  "wa.read": "View WhatsApp conversations",
  "wa.send": "Send WhatsApp messages",
  "wa.manage": "Manage templates, automations and chatbots",
  "seo.read": "View SEO reports",
  "seo.manage": "Run audits and track keywords",
  "ads.read": "View ad reports",
  "ads.manage": "Propose campaign changes",
  "ads.approve": "Approve campaign changes",
  "studio.use": "Use the marketing studio",
  "billing.read": "View credits, usage and invoices",
  "billing.manage": "Buy credits and set limits",
  "team.manage": "Manage team members",
  "clients.manage": "Manage agency clients",
  "settings.manage": "Edit business profile and branding",
  "integrations.manage": "Connect accounts and API keys",
  "audit.read": "View the activity log",
  "data.export": "Export workspace data",
  "workspace.delete": "Delete the workspace",
} as const;
export type Permission = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as Permission[];
const without = (...p: Permission[]) => ALL.filter((x) => !p.includes(x));
const STAFF: Permission[] = [
  "site.read", "site.write", "lead.read", "lead.write", "wa.read", "wa.send",
  "seo.read", "seo.manage", "ads.read", "ads.manage", "studio.use",
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  agency_owner: ALL,
  agency_admin: without("workspace.delete", "billing.manage"),
  agency_employee: STAFF,
  agency_client: ["site.read", "lead.read", "lead.write", "wa.read", "seo.read", "ads.read", "ads.approve", "billing.read"],
  business_owner: without("clients.manage"),
  business_employee: STAFF,
};

export const ROLE_LABELS: Record<Role | "super_admin" | "ops_admin", string> = {
  super_admin: "Platform super administrator",
  ops_admin: "Platform operations administrator",
  agency_owner: "Agency owner",
  agency_admin: "Agency administrator",
  agency_employee: "Agency employee",
  agency_client: "Agency client",
  business_owner: "Business owner",
  business_employee: "Business employee",
};

/** Roles that can be granted inside each kind of workspace. Ownership is never granted by invite. */
export function invitableRoles(ws: { type: string; parentId: string | null }): Role[] {
  if (ws.type === "agency") return ["agency_admin", "agency_employee"];
  return ws.parentId ? ["agency_client"] : ["business_employee"];
}
