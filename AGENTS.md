# Project Agent Rules

## Repository permissions

- The user grants standing permission for Git commits, Git pushes, and GitHub issue actions (create, comment, edit, and close) in `Wishmater/draft-helper`. These actions do not require asking for approval each time.
- Other destructive or history-changing Git operations still require explicit approval.
- Follow the global attribution rules: commits end with `Assisted-by: OpenCode`; GitHub issues and comments end with `🤖 via OpenCode, on behalf of @Wishmater`.
- Before each commit, inspect the working tree and diffs and include only changes made for the current task.

## Dependencies

- The coordinating agent has standing permission to add dependencies and should keep them as minimal as possible because dependency cost and maintenance matter in this project.
- Subagents do not have standing dependency permission. They need the coordinating agent's explicit approval for each dependency or narrowly scoped task exception. For Task 02, the coordinator approves `cheerio` only; any other dependency requires a separate approval.

## Task coordination

- Work through GitHub task issues sequentially and keep each implementation scoped to its issue.
- **Every subagent, without exception, must use `opencode-go/deepseek-v4.1-flash`. This includes `general`, `reviewer`, `explore`, and every other current or future subagent type.**
- The coordinating agent must set that model explicitly on every new subagent launch. Never inherit the coordinator's model, never use Kimi K3.1 Pro for any subagent, and never fall back to another model without the user's explicit approval. If DeepSeek Flash is unavailable, stop and ask the user.
- Built-in `general` subagents cannot use the interactive question tool. They must stop and return a clearly marked question rather than guess; the coordinating agent relays the question and resumes the same child session with the answer.

## Manual verification data

- Use the live public GGD2L player profile
  <https://us.ggd2l.com/players/cmruytmxq00002lprmfp7fq5g>
  (id `cmruytmxq00002lprmfp7fq5g`) as the end-to-end case for roster import,
  roster completion, league series discovery and sync, evidence, and role
  inference.
- It is a live third-party page. Never commit its HTML as a fixture, and never
  assume its roster, roles, or series stay the same; treat changes as upstream
  drift.
