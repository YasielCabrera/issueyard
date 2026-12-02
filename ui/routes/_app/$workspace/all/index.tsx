import { createFileRoute } from "@tanstack/react-router";
import { AllTicketsScreen } from "../../../../screens/views/screens.js";

export const Route = createFileRoute("/_app/$workspace/all/")({
  component: () => <AllTicketsScreen />,
});
