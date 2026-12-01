import type { BrowserEvent, TodoInfo } from "@offdesk/shared";
import { matchesSpaceFilter } from "./draftEvents";

export type TodoSyncEvent =
  | BrowserEvent.TodoCreated
  | BrowserEvent.TodoUpdated
  | BrowserEvent.TodoDeleted;

type Listener = (event: TodoSyncEvent) => void;

const listeners = new Set<Listener>();

export function isTodoSyncEvent(event: BrowserEvent): event is TodoSyncEvent {
  return (
    event.type === "todo_created" ||
    event.type === "todo_updated" ||
    event.type === "todo_deleted"
  );
}

export function emitTodoSyncEvent(event: TodoSyncEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Never let one subscriber break others.
    }
  }
}

export function subscribeTodoSyncEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyTodoSyncEvent(
  todos: TodoInfo[],
  event: TodoSyncEvent,
  scope: { spaceId: string | null; includeUnscoped: boolean },
): TodoInfo[] {
  if (event.type === "todo_deleted") {
    if (!todos.some((t) => t.id === event.todo_id)) return todos;
    return todos.filter((t) => t.id !== event.todo_id);
  }
  const incoming = event.todo;
  const inScope = matchesSpaceFilter(incoming, scope.spaceId, scope.includeUnscoped);
  const exists = todos.some((t) => t.id === incoming.id);
  if (!inScope) {
    return exists ? todos.filter((t) => t.id !== incoming.id) : todos;
  }
  return exists
    ? todos.map((t) => (t.id === incoming.id ? incoming : t))
    : [incoming, ...todos];
}
