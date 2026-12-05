import { createFileRoute } from "@tanstack/react-router";
import {
  InboxRoute,
  validateInboxSearch,
} from "../../../screens/inbox/route.js";

export const Route = createFileRoute("/_app/$workspace/inbox")({
  validateSearch: validateInboxSearch,
  component: InboxRoute,
});
