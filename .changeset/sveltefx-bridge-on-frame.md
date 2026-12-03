---
'@sveltefx/fivem-bridge': minor
---

feat: `bridge.on(name, handler, { coalesce: 'frame', signal })` delivers at most once per frame, `bridge.flush()` applies pending frame updates, and `@sveltefx/fivem-bridge/testing` provides `createTestBridge()`
