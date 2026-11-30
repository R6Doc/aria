export const outbox = [];
export async function send(template, to) {
  outbox.push({ template, to });
}
