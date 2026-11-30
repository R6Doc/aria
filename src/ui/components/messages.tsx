/** Transcript entries. Rendered to lines by ../lines.ts. */
export type Item =
  | { id: number; kind: 'header'; model: string; project: string; projectPath: string; session: string; serverOk: boolean; version: string; server: string }
  | { id: number; kind: 'user'; text: string }
  | { id: number; kind: 'assistant'; text: string }
  | { id: number; kind: 'thinking'; text: string }
  | { id: number; kind: 'tool'; summary: string; ok: boolean; detail: string }
  | { id: number; kind: 'info'; text: string }
  | { id: number; kind: 'error'; text: string };

export type NewItem = Item extends infer T ? (T extends Item ? Omit<T, 'id'> : never) : never;
