// Cursor rules for the invalidation-token stream. `hello.seq` is the host's
// current high-water mark, NOT the last replayed frame: on a replay
// (`reset: false`) the cursor may only advance after each `change` frame is
// actually delivered. Otherwise a disconnect during replay loses events.

export function nextChangeCursor(since, frame) {
  if (!frame || typeof frame !== 'object') return since
  if (frame.type === 'change') return frame.seq
  if (frame.type === 'hello' && frame.reset === true) return frame.seq
  return since
}

export function changeFrameNeedsTopicRefresh(frame) {
  return !!frame && typeof frame === 'object' && frame.type === 'hello' && frame.reset === true
}
