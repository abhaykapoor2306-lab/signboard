/** Importing a module registers its routes and scheduled jobs. */
import "./auth";
import "./workspaces";
import "./sites";
import "./growth";
import "./integrations";
import "./billing";
import "./public";
import "./admin";

export { dispatch } from "@/lib/http";
