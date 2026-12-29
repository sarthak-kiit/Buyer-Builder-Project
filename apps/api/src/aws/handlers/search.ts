import { search } from "../../functions/search";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(search, vpcServices, ensureUser);
