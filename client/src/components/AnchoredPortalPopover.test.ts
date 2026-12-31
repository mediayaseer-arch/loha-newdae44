import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AnchoredPortalPopover,
  computeAnchoredPopoverCoords,
} from "./AnchoredPortalPopover";

describe("AnchoredPortalPopover", () => {
  it("clamps popover coordinates inside narrow viewports so nav dropdowns stay visible", () => {
    const coordsRightClipped = computeAnchoredPopoverCoords({
      anchorRect: { top: 8, bottom: 36, left: 4, right: 32 },
      viewportWidth: 390,
      viewportHeight: 844,
      popoverWidth: 320,
      align: "right",
    });
    expect(coordsRightClipped.top).toBe(44);
    expect(coordsRightClipped.left).toBe(8);

    const coordsLeftOverflow = computeAnchoredPopoverCoords({
      anchorRect: { top: 8, bottom: 36, left: 1320, right: 1400 },
      viewportWidth: 1440,
      viewportHeight: 900,
      popoverWidth: 320,
      align: "left",
    });
    expect(coordsLeftOverflow.left).toBe(1112);
    expect(coordsLeftOverflow.top).toBe(44);
  });

  it("renders high-z-index fixed wrapper when open and nothing when closed", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(AnchoredPortalPopover, {
        open: false,
        anchorRef: { current: null },
        onClose: () => {},
        children: React.createElement("div", null, "Hidden"),
      })
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      React.createElement(AnchoredPortalPopover, {
        open: true,
        anchorRef: { current: null },
        onClose: () => {},
        testId: "nav-popover-test",
        children: React.createElement("div", null, "Visible Settings"),
      })
    );
    expect(openHtml).toContain('data-testid="nav-popover-test"');
    expect(openHtml).toContain("z-[150]");
    expect(openHtml).toContain("Visible Settings");
  });
});
