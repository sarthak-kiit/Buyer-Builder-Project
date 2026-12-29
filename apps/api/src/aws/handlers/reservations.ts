import { reservations } from "../../functions/reservations";
import { createHandler } from "../../lib/http";
import { ensureUser } from "../../lib/people";
import { vpcServices } from "../services";

export const handler = createHandler(reservations, vpcServices, ensureUser);
