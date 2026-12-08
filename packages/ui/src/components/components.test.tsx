import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./empty-state";
import { PageHeader } from "./page-header";
import { StatusChip } from "./status-chip";

describe("ui components", () => {
  it("PageHeader marks the active tab", () => {
    render(
      <PageHeader
        title="Housekeeping"
        subtitle="Azure Bay Grand Resort"
        tabs={[
          { href: "/housekeeping/tasks", label: "Tasks", active: true },
          { href: "/housekeeping/maintenance", label: "Maintenance" },
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Housekeeping" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByRole("link", { name: "Maintenance" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("StatusChip exposes its tone", () => {
    render(<StatusChip tone="success">Present</StatusChip>);
    expect(screen.getByText("Present").getAttribute("data-tone")).toBe("success");
  });

  it("EmptyState renders title and action", () => {
    render(<EmptyState title="No bookings yet" action={<button>New booking</button>} />);
    expect(screen.getByText("No bookings yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New booking" })).toBeTruthy();
  });
});
