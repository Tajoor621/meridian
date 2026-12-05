import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { runDiscovery } from "@/lib/discovery/engine";

const schema = z.object({
  text: z.string().trim().min(2).max(180),
  radiusKm: z.number().min(1).max(40),
});

export const searchPlaces = createServerFn({ method: "POST" })
  .validator((input: unknown) => schema.parse(input))
  .handler(async ({ data }) => {
    return runDiscovery(data.text, data.radiusKm);
  });
