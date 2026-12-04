import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";
import { usePopover } from "./use-popover.js";

export interface PickerItem {
  /** The row's name, unique in the picker. */
  name: string;
  /** One line under the name. */
  line: string;
  /** A short marker beside the name. */
  marker?: string;
  /** Why the row needs attention: a conflict, or a server that needs setup or failed. */
  reason?: string | null;
  /** What opening the row shows. */
  details?: ReactNode;
  /** Absent for a row that can't be added. */
  onAdd?: () => void;
}

/** A row's name and one line; opening it shows the rest. */
export function RowText({ name, line, marker, reason, details }: Omit<PickerItem, "onAdd">) {
  const head = (
    <>
      <strong>{name}</strong>
      {marker && <span className="marker"> {marker}</span>}
      {line && <span className="row-line">{line}</span>}
    </>
  );
  return (
    <div className="row-text">
      {details ? (
        <details>
          <summary>{head}</summary>
          <div className="row-details">{details}</div>
        </details>
      ) : (
        head
      )}
      {reason && <p className="row-reason">{reason}</p>}
    </div>
  );
}

/** The [+] button of a part of the Step panel and the searchable list it opens. */
export function Picker({
  label,
  search,
  items,
  buttonRef,
}: {
  label: string;
  search: string;
  items: PickerItem[];
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const open = query !== null;
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const { button, close, onKeyDown } = usePopover(open, () => setQuery(null));
  // The part around the picker puts focus on its button too.
  useImperativeHandle(buttonRef, () => button.current!, [button]);
  const wanted = (query ?? "").trim().toLowerCase();
  const found = items.filter((i) => `${i.name} ${i.line}`.toLowerCase().includes(wanted));
  return (
    <div className="picker" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="icon-only picker-button"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setQuery(open ? null : "")}
      >
        +
      </button>
      {open && (
        <div className="picker-list">
          <input
            ref={field}
            type="search"
            aria-label={search}
            placeholder={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {found.length === 0 && <p>Nothing to add.</p>}
          <ul className="rows">
            {found.map(({ onAdd, ...item }) => (
              <li key={item.name} aria-label={item.name}>
                <RowText {...item} />
                {onAdd && (
                  <button
                    type="button"
                    aria-label={`Add ${item.name}`}
                    onClick={() => {
                      onAdd();
                      close();
                    }}
                  >
                    Add
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
