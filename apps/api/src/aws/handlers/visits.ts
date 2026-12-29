import { visits } from "../../functions/visits";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(visits, vpcServices, ensureUser);
