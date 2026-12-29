import { z } from "zod";
import { formatLakh, parseQuestion, searchFiltersSchema, type AskResult, type FlatCard, type SearchFilters } from "@homefinder/core";
import type { Assistant } from "../ports";
import type { RouteTable } from "../lib/http";

export interface AssistantServices {
  assistant: Assistant;
  /** Calls the listings function, so the helper sees only what every visitor sees. */
  searchFlats(filters: SearchFilters): Promise<FlatCard[]>;
}
const MAX_FLATS = 12;

export function filtersToQuery(f: SearchFilters): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.bhk?.length) q.bhk = f.bhk.join(",");
  if (f.maxPrice) q.maxPrice = String(f.maxPrice);
  if (f.localities?.length) q.localities = f.localities.join(",");
  if (f.amenities?.length) q.amenities = f.amenities.join(",");
  if (f.readyOnly) q.readyOnly = "1";
  return q;
}

export const assistant: RouteTable<AssistantServices> = {
  ask: async ({ services, body }): Promise<AskResult> => {
    const { question } = body(z.object({ question: z.string().trim().min(3, "Ask a longer question").max(300, "Ask a shorter question") }));
    // The AI only fills in search filters. It never writes the answer, so it cannot invent a flat or a price.
    const ai = searchFiltersSchema.safeParse(await services.assistant.understand(question).catch(() => null));
    const filters = ai.success ? ai.data : parseQuestion(question);
    const usedAi = ai.success;
    if (Object.keys(filtersToQuery(filters)).length === 0) return { answer: "Tell me the size, area or budget you want. For example: 2 BHK in Patia under 60 lakh.", filters: {}, flats: [], usedAi };
    const found = await services.searchFlats(filters);
    const flats = found.slice(0, MAX_FLATS);
    const cheapest = flats[0];
    const answer = !cheapest
      ? "No flat fits all of that now. Try a higher budget or another area."
      : `${found.length === 1 ? "1 flat fits" : `${found.length} flats fit`}. The lowest price is ${formatLakh(cheapest.total)} at ${cheapest.projectName} in ${cheapest.locality}. With government charges it comes to about ${formatLakh(cheapest.allIn)}.`;
    return { answer, filters, flats, usedAi };
  },
};
