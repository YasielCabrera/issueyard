// Renders an initiative screen as the routes do: a memory router, the
// workspace documents of tests/views/fixture.ts, the fake index and the fake
// reactor of tests/views/reactor-mock.ts. A test file must mock
// "@powerhousedao/reactor-browser" with mockReactorBrowser first.
import type { ReactNode } from "react";
import { Toaster } from "../../../ui/components/ui/sonner.js";
import { IndexApiProvider } from "../../../ui/lib/use-index-api.js";
import type { WorkspaceData } from "../../../ui/lib/workspace.js";
import { WorkspaceProvider } from "../../../ui/lib/workspace-context.js";
import { workspace, workspaceDataOf } from "../../views/fixture.js";
import type { ViewsWorkspace } from "../../../ui/screens/views/model/workspace.js";
import type { FakeIndexApi } from "../../../ui/screens/testing/fake-index-api.js";
import { renderInRouter } from "../../../ui/screens/testing/render.js";
import { DashboardsApiProvider } from "../../../ui/screens/dashboards/api.js";
import { FakeDashboardsApi } from "../../../ui/screens/dashboards/testing/fake-dashboards-api.js";
import { InitiativesApiProvider } from "../../../ui/screens/initiatives/api.js";
import type { FakeInitiativesApi } from "../../../ui/screens/initiatives/testing/fake-initiatives-api.js";

export function renderInitiatives(options: {
  ui: ReactNode;
  api: FakeInitiativesApi;
  index?: FakeIndexApi;
  dashboards?: FakeDashboardsApi;
  data?: ViewsWorkspace;
  tickets?: WorkspaceData["tickets"];
  path?: string;
}) {
  const data = {
    ...workspaceDataOf(options.data ?? workspace),
    ...(options.tickets && { tickets: options.tickets }),
  };
  const dashboards = options.dashboards ?? new FakeDashboardsApi();
  const body = (
    <WorkspaceProvider data={data}>
      <DashboardsApiProvider api={dashboards}>
        <InitiativesApiProvider api={options.api}>
          {options.index ? (
            <IndexApiProvider api={options.index}>
              {options.ui}
            </IndexApiProvider>
          ) : (
            options.ui
          )}
        </InitiativesApiProvider>
      </DashboardsApiProvider>
      <Toaster />
    </WorkspaceProvider>
  );
  return {
    ...renderInRouter(body, options.path ?? "/acme/initiatives"),
    dashboards,
  };
}
