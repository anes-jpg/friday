import type { Session } from "@friday-desktop-operator-v1-0-site/auth";
import type { Database } from "@friday-desktop-operator-v1-0-site/db";

export type Context = {
  session: Session | null;
  db: Database;
};
