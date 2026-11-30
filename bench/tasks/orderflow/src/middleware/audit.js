export const auditLog = [];
export async function audit(event) {
  auditLog.push(event);
}
