import { defineScalar } from "document-model/scalars";
import { z } from "zod";

/**
 * A JSON document carried as a string. Document models may not use
 * `JSONObject`, so every JSON-shaped field is a `JSONText` that its reducer
 * parses and validates (03 "Shared types").
 */
export const JSONText = defineScalar({
  name: "JSONText",
  description:
    "A JSON document as a string; the reducer parses and validates it.",
  schema: z.string(),
  example: "{}",
});
