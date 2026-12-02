import { useCallback, useEffect, useState } from "react";
import { Check, CheckSquare, Plus } from "lucide-react";
import type { TodoInfo } from "@offdesk/shared";

import { completeTodo, createTodo, listTodos, reopenTodo } from "@/lib/api";
import { subscribeTodoSyncEvents } from "@/lib/todoEvents";
import { formatDueLabel, localTodayKey } from "@/lib/todoHelpers";
import { MONO, fieldStyle, smallBtn } from "../draftdb/ui.web";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface LinkedTodosStripProps {
  noteId: string;
  projectGroup: string;
  spaceId?: string | null;
  compact: boolean;
  /** When true, renders inline inside the scrollable article bottom (quiet link when empty). */
  inline?: boolean;
  onOpenTodos?: () => void;
}

export function LinkedTodosStrip({
  noteId,
  projectGroup,
  spaceId = null,
  compact,
  inline = false,
  onOpenTodos,
}: LinkedTodosStripProps) {
  const [todos, setTodos] = useState<TodoInfo[]>([]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await listTodos({ view: "all", draftId: noteId });
      setTodos(rows);
    } catch {
      // Older hub without /api/todos: keep empty cleanly.
    }
  }, [noteId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return subscribeTodoSyncEvents((ev) => {
      if (ev.type === "todo_deleted") {
        setTodos((prev) => prev.filter((t) => t.id !== ev.todo_id));
      } else if (ev.todo.draft_id === noteId) {
        setTodos((prev) => {
          const exists = prev.some((t) => t.id === ev.todo.id);
          return exists ? prev.map((t) => (t.id === ev.todo.id ? ev.todo : t)) : [ev.todo, ...prev];
        });
      } else {
        setTodos((prev) => prev.filter((t) => t.id !== ev.todo.id));
      }
    });
  }, [noteId]);

  const toggleTodo = async (todo: TodoInfo) => {
    const wasDone = todo.status === "done";
    setTodos((prev) =>
      prev.map((t) =>
        t.id === todo.id
          ? { ...t, status: wasDone ? "open" : "done", completed_at: wasDone ? null : Date.now() }
          : t,
      ),
    );
    try {
      const updated = wasDone ? await reopenTodo(todo.id) : await completeTodo(todo.id);
      setTodos((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch {
      void load();
    }
  };

  const handleAdd = async () => {
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const created = await createTodo({
        title: trimmed,
        draft_id: noteId,
        project_group: projectGroup || "~",
        space_id: spaceId,
      });
      setTodos((prev) => (prev.some((t) => t.id === created.id) ? prev : [created, ...prev]));
      setTitle("");
      setAdding(false);
    } finally {
      setBusy(false);
    }
  };

  const today = localTodayKey();
  const openCount = todos.filter((t) => t.status === "open").length;

  if (inline && todos.length === 0 && !adding) {
    return (
      <div
        data-testid="note-linked-todos"
        data-inline="true"
        style={{
          marginTop: 22,
          paddingTop: 14,
          borderTop: `1px solid ${colors.lineSoft}`,
          display: "flex",
          alignItems: "center",
        }}
      >
        <button
          type="button"
          data-testid="note-linked-todos-add-toggle"
          onClick={() => setAdding(true)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "4px 2px",
            border: "none",
            background: "transparent",
            color: colors.fg2,
            fontFamily: MONO,
            fontSize: rem(12),
            cursor: "pointer",
          }}
        >
          <Plus size={13} />
          Link a todo
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="note-linked-todos"
      data-inline={inline ? "true" : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        marginTop: inline ? 22 : undefined,
        padding: inline ? "12px 12px" : "8px 12px",
        borderRadius: 9,
        border: "none",
        background: "rgb(var(--color-fg-0) / 0.035)",
        flexShrink: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <CheckSquare size={12} color={colors.accent} style={{ flexShrink: 0 }} />
        <span style={{ fontFamily: MONO, fontSize: rem(11.5), fontWeight: 600, color: colors.fg1 }}>
          Linked Todos
          {todos.length > 0 && (
            <span style={{ color: colors.fg2, fontWeight: 400 }}>
              {" "}
              ({openCount}/{todos.length})
            </span>
          )}
        </span>
        <div style={{ flex: 1 }} />
        {onOpenTodos && todos.length > 0 && (
          <button
            type="button"
            onClick={onOpenTodos}
            style={{
              border: "none",
              background: "transparent",
              color: colors.fg2,
              fontFamily: MONO,
              fontSize: rem(11),
              cursor: "pointer",
            }}
          >
            All todos
          </button>
        )}
        <button
          type="button"
          data-testid="note-linked-todos-add-toggle"
          onClick={() => setAdding((v) => !v)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 3,
            padding: "2px 7px",
            borderRadius: 5,
            border: `1px solid ${adding ? colorAlpha.accentLine : colors.lineSoft}`,
            background: adding ? colorAlpha.accentSoft : colors.bg2,
            color: adding ? colors.accent : colors.fg1,
            fontFamily: MONO,
            fontSize: rem(11),
            cursor: "pointer",
          }}
        >
          <Plus size={11} />
          Add todo
        </button>
      </div>

      {adding && (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            autoFocus
            data-testid="note-linked-todo-input"
            value={title}
            placeholder="New todo linked to this note…"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAdd();
              } else if (e.key === "Escape") {
                setAdding(false);
              }
            }}
            style={{ ...fieldStyle(compact), flex: 1 }}
          />
          <button
            type="button"
            data-testid="note-linked-todo-submit"
            disabled={!title.trim() || busy}
            onClick={() => void handleAdd()}
            style={smallBtn({ compact, active: true })}
          >
            Add
          </button>
        </div>
      )}

      {todos.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 132, overflowY: "auto" }}>
          {todos.map((t) => {
            const done = t.status === "done";
            const due = formatDueLabel(t.due_date, today);
            return (
              <div
                key={t.id}
                data-testid={`note-linked-todo-${t.id}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "2px 4px",
                  borderRadius: 4,
                }}
              >
                <button
                  type="button"
                  data-testid={`note-linked-todo-check-${t.id}`}
                  role="checkbox"
                  aria-checked={done}
                  aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
                  onClick={() => void toggleTodo(t)}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 4,
                    border: `1.5px solid ${done ? colors.accent : colors.line}`,
                    background: done ? colors.accent : "transparent",
                    color: colors.onAccent,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 0,
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  {done && <Check size={10} strokeWidth={3} />}
                </button>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: rem(12.5),
                    color: done ? colors.fg2 : colors.fg0,
                    textDecoration: done ? "line-through" : "none",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {t.title}
                </span>
                {due && !done && (
                  <span
                    style={{
                      fontFamily: MONO,
                      fontSize: rem(10.5),
                      color: due.tone === "overdue" ? colors.err : due.tone === "today" ? colors.accent : colors.fg2,
                      flexShrink: 0,
                    }}
                  >
                    {due.text}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
