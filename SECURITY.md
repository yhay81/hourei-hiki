# Security

Security reports can be filed privately through GitHub's security advisory feature for `yhay81/hourei-hiki`.

- Search and telemetry accept same-origin JSON POST requests only.
- Request bodies are size limited and normalized.
- Official data is rendered with DOM `textContent`; API markup is stripped, never interpreted.
- Returned links are constructed from validated e-Gov law IDs.
- Search conditions and official responses are not persisted server-side.
- Content Security Policy blocks third-party scripts and framing.
