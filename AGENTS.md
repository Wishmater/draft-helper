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
- Implementation subagents may use `opencode-go/deepseek-v4.1-flash` while the coordinating agent uses its own model.
- Built-in `general` subagents cannot use the interactive question tool. They must stop and return a clearly marked question rather than guess; the coordinating agent relays the question and resumes the same child session with the answer.
