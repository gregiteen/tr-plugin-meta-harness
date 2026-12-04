export function createAlertRecorder() {
  const events = [];
  return {
    events,
    notify: async alert => {
      events.push(structuredClone(alert));
      return { ok: true, recorded: true, testSink: true, eventId: alert.eventId || null };
    },
  };
}
