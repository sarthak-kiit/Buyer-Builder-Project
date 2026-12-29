import { listings } from "../../functions/listings";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(listings, vpcServices, ensureUser);
