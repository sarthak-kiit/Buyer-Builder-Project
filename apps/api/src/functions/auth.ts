import { z } from "zod";
import type { AuthProvider } from "../ports";
import type { RouteTable } from "../lib/http";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a full email address").max(200));
const role = z.enum(["buyer", "builder"]);

/** Runs outside the private network, because it talks to Cognito. The admin role is given by hand and never here. */
export const auth: RouteTable<{ auth: AuthProvider }> = {
  authStart: ({ services, body }) => services.auth.start(body(z.object({ email, role }))),
  authVerify: ({ services, body }) => services.auth.verify(body(z.object({ email, code: z.string().trim().regex(/^\d{4,10}$/, "The code has only digits"), session: z.string().min(1).max(4000), role }))),
};
