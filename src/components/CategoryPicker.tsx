"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  filterByDirection,
  filterCategories,
  flattenGroups,
  groupCategories,
  isNewCategoryName,
  moveHighlight,
  scrollTopToReveal,
  shouldCloseOnScroll,
  type PickerCategory,
} from "@/lib/category-picker";
import { FLOW_TYPE_BADGE_CLASSES, FLOW_TYPE_LABELS, FLOW_TYPE_SHORT_LABELS } from "@/lib/flow-types";

interface Props {
  value: string;
  onChange: (name: string) => void;
  categories: PickerCategory[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  inputClassName?: string;
  /** When set, only categories accepting this direction are offered. */
  direction?: "debit" | "credit";
}

/**
 * Category combobox replacing the native <datalist> picker (which
 * failed to render its option list in the owner's browser — see
 * commit notes). Click/focus opens a popover grouped by flow type;
 * typing filters; ArrowUp/Down + Enter navigate; Esc and
 * click-outside close. The popover is fixed-positioned from the
 * input's rect so scrollable table containers cannot clip it.
 */
export default function CategoryPicker({
  value,
  onChange,
  categories: allCategories,
  placeholder,
  ariaLabel = "Category",
  disabled = false,
  inputClassName = "w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900",
  direction,
}: Props) {
  const categories = useMemo(() => filterByDirection(allCategories, direction), [allCategories, direction]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null); // null = not searching
  const [highlight, setHighlight] = useState(-1);
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = query ?? value;
  const groups = useMemo(
    () => groupCategories(filterCategories(categories, query ?? "")),
    [categories, query],
  );
  const flat = useMemo(() => flattenGroups(groups), [groups]);
  const newName = query !== null && isNewCategoryName(categories, query) ? query.trim() : null;
  const optionCount = flat.length + (newName ? 1 : 0);

  function openPopover() {
    if (disabled) return;
    const el = inputRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      // Keep the popover inside the viewport on narrow screens.
      const width = Math.min(Math.max(r.width, 240), window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setRect({ top: r.bottom + 4, left, width });
    }
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery(null);
    setHighlight(-1);
  }

  function select(name: string) {
    onChange(name);
    close();
  }

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close();
    }
    function onScroll(e: Event) {
      // Capture-phase window scroll fires for every scrollable
      // descendant, including this popover's own list. Scrolling the
      // list must scroll it, not close the dropdown — only scrolls
      // originating outside the popover close it.
      const within =
        listRef.current !== null &&
        e.target instanceof Node &&
        listRef.current.contains(e.target);
      if (shouldCloseOnScroll(within)) close();
    }
    function onResize() {
      close();
    }
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open ]);

  useEffect(() => {
    if (highlight < 0 || !listRef.current) return;
    const list = listRef.current;
    const item = list.querySelector<HTMLElement>(`[data-option-index="${highlight}"]`);
    if (!item) return;
    // Adjust only the list's own scrollTop (scrollIntoView could
    // scroll page ancestors too, detaching the fixed popover).
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const itemTop = itemRect.top - listRect.top + list.scrollTop;
    list.scrollTop = scrollTopToReveal(list.scrollTop, list.clientHeight, itemTop, itemRect.height);
  }, [highlight]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) openPopover();
      setHighlight((h) => moveHighlight(h, 1, optionCount));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openPopover();
      setHighlight((h) => moveHighlight(h, -1, optionCount));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (highlight >= 0 && highlight < flat.length) select(flat[highlight]);
      else if (newName && highlight === flat.length) select(newName);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close();
    }
  }

  let optionIndex = -1;

  return (
    <div ref={wrapRef} className="relative w-full">
      <input
        ref={inputRef}
        value={shown}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-controls="category-picker-listbox"
        onFocus={openPopover}
        onClick={openPopover}
        onChange={(e) => {
          setQuery(e.target.value);
          onChange(e.target.value);
          setHighlight(-1);
          if (!open) openPopover();
        }}
        onKeyDown={onKeyDown}
        className={inputClassName}
      />
      {open && rect && (
        <div
          ref={listRef}
          id="category-picker-listbox"
          role="listbox"
          aria-label="Categories"
          style={{ top: rect.top, left: rect.left, width: rect.width }}
          className="fixed z-50 max-h-72 overflow-y-auto overscroll-contain rounded-md border border-neutral-300 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
        >
          {groups.map((group) => (
            <div key={group.flowType ?? "all"}>
              {group.flowType && (
                <p className="px-2 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {FLOW_TYPE_LABELS[group.flowType]}
                </p>
              )}
              {group.categories.map((c) => {
                optionIndex += 1;
                const idx = optionIndex;
                return (
                  <button
                    key={c.name}
                    type="button"
                    role="option"
                    aria-selected={c.name === value}
                    data-option-index={idx}
                    onMouseEnter={() => setHighlight(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => select(c.name)}
                    className={`flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-sm ${
                      idx === highlight ? "bg-neutral-100 dark:bg-neutral-800" : ""
                    } ${c.name === value ? "font-semibold" : ""}`}
                  >
                    <span>{c.name}</span>
                    {c.flowType && (
                      <span
                        className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] ${FLOW_TYPE_BADGE_CLASSES[c.flowType]}`}
                      >
                        {FLOW_TYPE_SHORT_LABELS[c.flowType]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          {newName && (
            <button
              type="button"
              role="option"
              aria-selected={false}
              data-option-index={flat.length}
              onMouseEnter={() => setHighlight(flat.length)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(newName)}
              className={`w-full px-2 py-1.5 text-left text-sm text-green-700 dark:text-green-400 ${
                highlight === flat.length ? "bg-neutral-100 dark:bg-neutral-800" : ""
              }`}
            >
              Use “{newName}” as new category
            </button>
          )}
          {optionCount === 0 && (
            <p className="px-2 py-2 text-sm text-neutral-500 dark:text-neutral-400">No categories match.</p>
          )}
        </div>
      )}
    </div>
  );
}
