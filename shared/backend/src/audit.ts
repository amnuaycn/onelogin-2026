// Bounded in-memory copy of audit events for the status page. Events are already sanitized at the source
// (machine codes and response shapes only), so they can be shown to signed-in users as-is.
export interface AuditEvent { event: string; status: string }
export interface AuditEntry extends AuditEvent { at: string }

export class AuditLog {
  private entries: AuditEntry[] = [];
  constructor(private limit = 50, private now = () => new Date()) {}
  record(event: AuditEvent) {
    this.entries.push({at: this.now().toISOString(), event: event.event, status: event.status});
    if (this.entries.length > this.limit) this.entries.shift();
  }
  recent(): AuditEntry[] { return [...this.entries].reverse(); }
}
