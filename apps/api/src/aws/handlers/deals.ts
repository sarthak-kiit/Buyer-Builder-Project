import { deals } from "../../functions/deals";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(deals, vpcServices, ensureUser);
