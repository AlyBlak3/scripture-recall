# Living Prayer Register

The app keeps the real register in the browser on each device, so that personal requests
are never committed to a public repository or sent to a voice service. This file documents
the format and the rules.

**The core rule:** an active request stays active in every lesson until the listener
explicitly changes it. Never assume someone was healed, that an issue resolved, or that a
prayer was answered.

## States

- **Active** — keep praying for this.
- **Updated** — details changed; still active, with the newest note attached.
- **Answered / gratitude** — the listener reported an answer and wants it acknowledged.
- **Paused** — temporarily left out, at the listener's instruction.
- **Closed** — the listener said to stop including it.

## Register

There are no actual named personal requests recorded in this file.

| ID | Person / need | Specific request | Date added | Status | Latest update | Include next? |
|---|---|---|---|---|---|---|
| — | *No requests recorded here* | — | — | — | — | — |

## Backing it up

Prayer → Export backup writes a JSON file holding the register and verse progress. Keep
that somewhere private — not in this repository, which is public. Clearing browser data
erases the register, and an export is the only way back.
