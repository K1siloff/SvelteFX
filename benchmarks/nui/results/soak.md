# Long session: examples/phone

500 cycles after 50 warm-up cycles: 4,000 page changes driven by `router:navigate` messages, two frames apart (transitions cut short), and 500 incoming `messages:new` (notifications). Each cycle opens Messages, a conversation, Messages, Bank, Settings, Home, another conversation and Home. Conversations are created and destroyed every time; Messages, Bank and Settings are kept alive.

Every step was checked to show its page (`/messages` Messages, `/messages/alex` Alex, `/messages` Messages, `/bank` Bank, `/settings` Settings, `/` home, `/messages/sam` Sam, `/` home).

Counted after the page settled for 4 s and two forced garbage collections (Chrome DevTools Protocol `Memory.getDOMCounters`, `Runtime.getHeapUsage`).

| After cycle | JS heap (MB) | DOM nodes | JS event listeners |
| ----------- | ------------ | --------- | ------------------ |
| 50 | 3.33 | 586 | 64 |
| 100 | 3.43 | 586 | 64 |
| 150 | 3.47 | 586 | 64 |
| 200 | 3.49 | 586 | 64 |
| 250 | 3.52 | 586 | 64 |
| 300 | 3.64 | 586 | 64 |
| 350 | 3.63 | 586 | 64 |
| 400 | 3.64 | 586 | 64 |
| 450 | 3.65 | 586 | 64 |
| 500 | 3.67 | 586 | 64 |
| 550 | 3.66 | 586 | 64 |

Heap snapshots of the first and the last sample, compared: objects of the page +9 (+4 KB); what V8 compiled meanwhile (optimized functions, its internal tables) +338 KB. The JS heap figure includes both.

From the first to the last sample: DOM nodes +0, listeners +0, JS heap +0.33 MB. Page errors: 0.

Production build, Chromium 151.0.7922.34 (headless, Playwright), AMD Ryzen 7 9800X3D 8-Core Processor, Windows_NT 10.0.26300, Node v26.11.1. 191 s. Run it with `pnpm bench:soak`.
