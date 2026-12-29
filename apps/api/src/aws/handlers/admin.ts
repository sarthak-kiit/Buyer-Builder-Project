import { admin } from "../../functions/admin";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(admin, vpcServices, ensureUser);
