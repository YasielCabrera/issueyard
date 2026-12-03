// @vitest-environment happy-dom
// 06 "Keyboard shortcuts": Mod+B toggles the sidebar outside text fields;
// in a field or an editor it is left to the field (Bold in an editor).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SidebarProvider, useSidebar } from "../../ui/components/ui/sidebar.js";

afterEach(cleanup);

function Probe() {
  const { open } = useSidebar();
  return (
    <>
      <p>{open ? "open" : "closed"}</p>
      <input aria-label="Title" />
      <div aria-label="Editor" contentEditable="true" role="textbox" />
    </>
  );
}

const press = (target: Element) =>
  fireEvent.keyDown(target, { key: "b", ctrlKey: true });

describe("Mod+B", () => {
  it("toggles the sidebar from the page", () => {
    render(
      <SidebarProvider defaultOpen>
        <Probe />
      </SidebarProvider>,
    );
    press(document.body);
    expect(screen.getByText("closed")).toBeTruthy();
    press(document.body);
    expect(screen.getByText("open")).toBeTruthy();
  });

  it("is left to an input or an editor", () => {
    render(
      <SidebarProvider defaultOpen>
        <Probe />
      </SidebarProvider>,
    );
    press(screen.getByLabelText("Title"));
    expect(screen.getByText("open")).toBeTruthy();
    press(screen.getByRole("textbox", { name: "Editor" }));
    expect(screen.getByText("open")).toBeTruthy();
  });
});
