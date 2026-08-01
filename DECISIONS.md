# Decisions

## Product boundary

- Search current laws by title/abbreviation/reading or text keyword.
- Show official metadata and up to three short matching excerpts per law.
- Link every result to the official e-Gov law page.
- Keep bookmarks on the current browser only.
- Do not summarize, interpret, rank legal importance, or answer legal questions.

## Service boundary

- Proxy bounded searches through one serialized Durable Object.
- Keep only a completion timestamp in Durable Object storage.
- Keep searches and results out of D1 and request URLs.
- Add authentication only if real usage demonstrates a need for private cross-device state.
