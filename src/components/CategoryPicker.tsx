"use client";

import {
  isSystemCategory,
  sortCategoriesForPicker,
  type Category,
} from "@/lib/types";

interface CategoryPickerProps {
  categories: Category[];
  value: string | null;
  onChange: (categoryId: string | null) => void;
}

export function CategoryPicker({
  categories,
  value,
  onChange,
}: CategoryPickerProps) {
  const selected = categories.find((c) => c.id === value);
  const ordered = sortCategoriesForPicker(categories);

  return (
    <div className="relative">
      <select
        className="select !py-1.5 !pr-8 text-sm"
        value={value ?? ""}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : e.target.value)
        }
        style={
          selected
            ? {
                borderColor: selected.color,
                boxShadow: `inset 3px 0 0 ${selected.color}`,
                color: isSystemCategory(selected) ? "#1b3a4b" : undefined,
                fontWeight: isSystemCategory(selected) ? 600 : undefined,
              }
            : undefined
        }
      >
        <option value="">Uncategorized</option>
        {ordered.map((c) => (
          <option
            key={c.id}
            value={c.id}
            className={isSystemCategory(c) ? "font-semibold text-navy" : undefined}
            style={
              isSystemCategory(c)
                ? { color: "#1b3a4b", fontWeight: 600 }
                : undefined
            }
          >
            {c.name}
          </option>
        ))}
      </select>
    </div>
  );
}
