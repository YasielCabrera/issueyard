import { createFileRoute } from "@tanstack/react-router";
import { MyTicketsScreen } from "../../../screens/views/screens.js";

export const Route = createFileRoute("/_app/$workspace/my")({
  component: MyTicketsScreen,
});
