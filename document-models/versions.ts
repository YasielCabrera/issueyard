// Every version of every model, the latest first. codegen's documentModels
// has only the latest, and a reactor that runs in the page registers what
// the package exports: without the older versions it can't replay a document
// that started on one.
import type { DocumentModelModule } from "document-model";
import { documentModels as latest } from "./document-models.js";
import * as versions from "./index.js";

export const documentModels = [
  ...new Set<unknown>([
    ...latest,
    ...Object.values(versions).filter((model) => "documentModel" in model),
  ]),
] as DocumentModelModule[];
