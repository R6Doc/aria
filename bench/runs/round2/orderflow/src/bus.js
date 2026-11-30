// Minimal async event bus.
// - Middleware (use) runs for EVERY emitted event, in registration order, before any handler.
// - Handlers (on) run one after another, highest priority first; equal priorities run in registration order.
// - A handler returning { stop: true } prevents lower-priority handlers from running for that emission.
// - emit() awaits each middleware and handler, so events emitted inside a handler are fully processed
//   before the next handler of the outer event runs.
export class Bus {
  #handlers = new Map();
  #middleware = [];
  #seq = 0;
  use(fn) {
    this.#middleware.push(fn);
  }
  on(event, handler, { priority = 0 } = {}) {
    const list = this.#handlers.get(event) ?? [];
    list.push({ handler, priority, seq: this.#seq++ });
    list.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    this.#handlers.set(event, list);
  }
  async emit(event, payload) {
    for (const mw of this.#middleware) await mw(event, payload, this);
    for (const { handler } of this.#handlers.get(event) ?? []) {
      const r = await handler(payload, this);
      if (r && r.stop) break;
    }
  }
}
