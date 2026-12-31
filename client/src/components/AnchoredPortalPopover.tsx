import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface PopoverCoords {
  top: number;
  left: number;
}

export function computeAnchoredPopoverCoords({
  anchorRect,
  viewportWidth,
  viewportHeight,
  popoverWidth,
  popoverHeight = 320,
  align = "right",
  offset = 8,
  margin = 8,
}: {
  anchorRect: Pick<DOMRect, "top" | "bottom" | "left" | "right">;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight?: number;
  align?: "right" | "left";
  offset?: number;
  margin?: number;
}): PopoverCoords {
  const effectiveWidth = Math.min(popoverWidth, Math.max(200, viewportWidth - margin * 2));
  const preferredLeft =
    align === "right" ? anchorRect.right - effectiveWidth : anchorRect.left;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.min(maxLeft, Math.max(margin, preferredLeft));

  const preferredTop = anchorRect.bottom + offset;
  const fitsBelow = preferredTop + popoverHeight <= viewportHeight - margin;
  const top = fitsBelow
    ? preferredTop
    : Math.max(margin, Math.min(preferredTop, viewportHeight - margin - Math.min(popoverHeight, viewportHeight - margin * 2)));

  return { top, left };
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function AnchoredPortalPopover({
  open,
  anchorRef,
  onClose,
  align = "right",
  width = 320,
  className = "",
  testId,
  children,
}: {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: "right" | "left";
  width?: number;
  className?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<PopoverCoords>({ top: 52, left: 16 });

  useIsomorphicLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const popRect = popoverRef.current?.getBoundingClientRect();
      setCoords(
        computeAnchoredPopoverCoords({
          anchorRect: rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          popoverWidth: popRect?.width || width,
          popoverHeight: popRect?.height || 320,
          align,
        })
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, align, width]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  const content = (
    <div
      ref={popoverRef}
      dir="rtl"
      data-testid={testId}
      className={`fixed z-[150] max-w-[calc(100vw-16px)] ${className}`}
      style={{
        top: coords.top,
        left: coords.left,
        width,
      }}
    >
      {children}
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(content, document.body);
  }
  return content;
}
