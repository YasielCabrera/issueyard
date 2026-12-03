// @vitest-environment happy-dom
// 06 "Keyboard shortcuts": Mod+B toggles the sidebar outside text fields;
// in a field or an editor it is left to the field (Bold in an editor).
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  Sidebar,
  SidebarProvider,
  useSidebar,
} from "../../ui/components/ui/sidebar.js";

const originalMatch = window.matchMedia.bind(window);
const originalWidth = window.innerWidth;

afterEach(() => {
  window.innerWidth = originalWidth;
  window.matchMedia = originalMatch;
  cleanup();
});

function Probe() {
  const { open, openMobile } = useSidebar();
  return (
    <>
      <p>{open ? "open" : "closed"}</p>
      <p>{openMobile ? "sheet-open" : "sheet-closed"}</p>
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

  it("opens the sheet when Mod+B follows a resize the layout has not caught", () => {
    window.innerWidth = 1440;
    let catchUp: (() => void) | undefined;
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: (_type: string, listener: EventListener) => {
          catchUp = () => listener(new Event("change"));
        },
        removeEventListener: () => {
          catchUp = undefined;
        },
        dispatchEvent: () => false,
      }) as MediaQueryList;

    render(
      <SidebarProvider defaultOpen>
        <Sidebar>
          <p>Navigation</p>
        </Sidebar>
        <Probe />
      </SidebarProvider>,
    );
    window.innerWidth = 700;
    press(document.body);
    expect(screen.getByText("sheet-open")).toBeTruthy();
    expect(document.querySelector("[data-mobile=true]")).toBeNull();
    act(() => catchUp?.());
    expect(
      document.querySelector("[data-mobile=true][data-sidebar=sidebar]"),
    ).toBeTruthy();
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
