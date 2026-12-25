"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import { ModelImage } from "@/components/domain/model-image";
import { fieldClass } from "@/components/ui/input";
import { normalizeDigits } from "@/domain/core/validation";
import { cn } from "@/lib/utils";

/** Arabic-friendly search key: no diacritics, أ/إ/آ → ا, ة → ه, ى → ي, Latin digits, lower case. */
export function searchKey(s: string) {
  return normalizeDigits(s)
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

type Model = CatalogTree["models"][number];

/** Models matching every word of the query (name, code or category), best first. */
export function matchModels(tree: CatalogTree, query: string, categoryId = ""): Model[] {
  const words = searchKey(query).split(" ").filter(Boolean);
  const cat = new Map(tree.categories.map((c) => [c.id, c.name]));
  const usable = tree.models.filter((m) => tree.variants.some((v) => v.modelId === m.id) && (!categoryId || m.categoryId === categoryId));
  if (!words.length) return usable;
  const scored = usable
    .map((m) => {
      const name = searchKey(m.name);
      const hay = `${name} ${searchKey(m.code)} ${searchKey(cat.get(m.categoryId) ?? "")}`;
      if (!words.every((w) => hay.includes(w))) return null;
      // Names that contain the words (not only the category) come first.
      const score = words.filter((w) => name.includes(w)).length;
      return { m, score };
    })
    .filter((x): x is { m: Model; score: number } => !!x);
  return scored.sort((a, b) => b.score - a.score).map((x) => x.m);
}

/**
 * Type to find a model in any category, instead of scrolling a long list. With `value` it works
 * as a single picker (shows the chosen model, "غيّر" clears it); without, every pick is handed to
 * `onPick` and the box clears, so several models can be added one after another.
 */
export function ModelSearch({
  tree,
  value,
  onPick,
  onClear,
  id,
  placeholder = "اكتب اسم الموديل",
  categoryFilter = true,
}: {
  tree: CatalogTree;
  value?: string;
  onPick: (modelId: string) => void;
  onClear?: () => void;
  id?: string;
  placeholder?: string;
  categoryFilter?: boolean;
}) {
  const auto = useId();
  const inputId = id ?? auto;
  const listId = `${inputId}-list`;
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const results = useMemo(() => matchModels(tree, q, cat).slice(0, 60), [tree, q, cat]);
  const catName = new Map(tree.categories.map((c) => [c.id, c.name]));
  const chosen = value ? tree.models.find((m) => m.id === value) : undefined;

  if (chosen) {
    return (
      <div className="flex min-h-12 items-center gap-2 rounded-[10px] border border-sand bg-surface px-2 py-1.5" data-testid="model-chosen">
        <ModelImage url={chosen.imageUrl} name={chosen.name} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{chosen.name}</span>
          <span className="block text-[14px] text-ink-2">{catName.get(chosen.categoryId)}</span>
        </span>
        <button type="button" onClick={() => onClear?.()} className="rounded-full border border-sand px-3 py-1 text-[14px] hover:bg-band">
          غيّر
        </button>
      </div>
    );
  }

  function pick(m: Model) {
    onPick(m.id);
    setQ("");
    setActive(0);
    setOpen(false);
  }

  const show = open && (q.trim() !== "" || cat !== "");
  return (
    <div className="relative">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            id={inputId}
            role="combobox"
            aria-expanded={show}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            value={q}
            placeholder={placeholder}
            onChange={(e) => { setQ(e.target.value); setActive(0); setOpen(true); }}
            onFocus={() => {
              // Back in the box right after leaving it: the pending close must not shut the new list.
              if (blurTimer.current) clearTimeout(blurTimer.current);
              setOpen(true);
            }}
            onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 150); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, results.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter" && show && results[active]) { e.preventDefault(); pick(results[active]); }
              else if (e.key === "Escape") setOpen(false);
            }}
            className={cn(fieldClass, "ps-9 pe-9")}
          />
          {q ? (
            <button type="button" aria-label="امسح البحث" onClick={() => setQ("")} className="absolute end-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-2 hover:bg-band">
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {categoryFilter ? (
          <select
            aria-label="الفئة"
            value={cat}
            onChange={(e) => { setCat(e.target.value); setActive(0); setOpen(true); }}
            className={cn(fieldClass, "w-32 shrink-0 px-2 text-[15px] sm:w-40")}
          >
            <option value="">كل الفئات</option>
            {tree.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        ) : null}
      </div>
      {show ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="الموديلات"
          onMouseDown={() => { if (blurTimer.current) clearTimeout(blurTimer.current); }}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-[10px] border border-sand bg-surface shadow-lg"
        >
          {results.length === 0 ? (
            <li className="px-3 py-3 text-ink-2">مفيش موديل بالاسم ده</li>
          ) : (
            results.map((m, i) => (
              <li
                key={m.id}
                role="option"
                data-model-id={m.id}
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                // Keep focus in the box while the mouse is down, so a slow click still picks.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
                className={cn("flex cursor-pointer items-center gap-3 px-3 py-2", i === active && "bg-band")}
              >
                <ModelImage url={m.imageUrl} name={m.name} />
                <span className="min-w-0">
                  <span className="block font-medium">{m.name}</span>
                  <span className="block text-[14px] text-ink-2">{catName.get(m.categoryId)}</span>
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
