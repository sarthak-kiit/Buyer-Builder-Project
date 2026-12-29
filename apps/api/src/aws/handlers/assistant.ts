import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { ROUTES, type FlatCard } from "@homefinder/core";
import { assistant, filtersToQuery, type AssistantServices } from "../../functions/assistant";
import { createHandler } from "../../lib/http";
import { createBedrockAssistant } from "../assistant-bedrock";
import { env, once } from "../env";
import { invoke } from "../invoke";

const services = once<AssistantServices>(async () => ({
  assistant: createBedrockAssistant(process.env.BEDROCK_MODEL_ID),
  async searchFlats(filters) {
    const { method, path } = ROUTES.listFlats;
    const res = await invoke<APIGatewayProxyStructuredResultV2>(env("LISTINGS_FUNCTION"), { version: "2.0", rawPath: path, queryStringParameters: filtersToQuery(filters), headers: {}, isBase64Encoded: false, requestContext: { http: { method, path } } });
    if (res.statusCode !== 200) throw new Error(`Search answered ${res.statusCode}`);
    return (JSON.parse(res.body ?? "{}") as { flats: FlatCard[] }).flats;
  },
}));
export const handler = createHandler(assistant, services);
