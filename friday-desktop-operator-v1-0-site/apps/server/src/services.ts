import { createAuth } from "@friday-desktop-operator-v1-0-site/auth";
import { createDb } from "@friday-desktop-operator-v1-0-site/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);
export const auth = createAuth(ENV, db);
