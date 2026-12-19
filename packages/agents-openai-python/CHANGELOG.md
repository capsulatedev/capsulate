# Changelog

`capsulate-openai-agents` on PyPI: Capsulate sandboxes for the OpenAI Agents SDK. Its version is its own.

## 0.1.0 (2026-12-20)

The first release (FEAT-119).

- `CapsulateSandboxClient` and `CapsulateSandboxClientOptions`: a `SandboxAgent` runs its commands and file edits on
  a Capsulate capsule. Sessions launch from the warm pool, reattach on resume (waking a suspended capsule), launch a
  new capsule and restore the workspace when the old one is gone, and destroy the capsule when they end.
- Commands run through the exec API in the workspace root, with the options' and the manifest's environment, up to
  600 seconds. Files go through the files API (32 MiB a file); files written outside `/home` are handed to the
  command user. The workspace is saved and restored as a tar archive checked by the SDK's own tar rules.
- `capsule_of(session)`: the full `capsulate` handle for a console link, a screenshot or a checkpoint.
- Built and tested against `openai-agents` 0.28; the dependency allows 0.28 only until a newer minor is tested.
