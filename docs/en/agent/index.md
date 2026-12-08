---
title: Agent knowledge and repository actions
outline: deep
---

# Agent knowledge and repository actions

Agent is markmap++'s built-in note knowledge partner. It can read the current note, search cached repository Markdown on demand, combine notes with general model knowledge and generate reviewable file changes in Edit mode.

## Get started

1. Open the **Agent** tab in the left workspace.
2. Open settings and choose an AI provider.
3. Enter the API key, Base URL and model, or select a model from the Pi catalog.
4. Test the connection and save locally.
5. Return to the conversation, choose Chat or Edit and ask a question.

## Pi providers and models

[Pi AI](https://github.com/earendil-works/pi/blob/v1.8.0/packages/ai/README.md) supplies the model catalog, request protocols, and streaming. Model IDs can also be entered manually. Compatible gateways can select OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, or Gemini Native in advanced settings. For local Ollama, use a custom endpoint such as `http://localhost:11434/v1` and the ID of an installed model.

Requests go directly to the configured endpoint. Web connections require the provider to allow browser CORS. Desktop uses the OS secure store for its configuration. Exported configuration JSON includes API keys.

Agent can search workspace notes and read Git history. Existing conversations retain their web citations.

## Chat and Edit

| Mode | Good for | Available actions |
| --- | --- | --- |
| Chat | Questions, explanations, summaries, comparisons and cross-note connections | List, search and read notes without editing files |
| Edit | Organizing, adding content, creating notes and cross-file changes | Read real files, propose changes and review applied changes for commit |

Chat can add general knowledge, counterexamples, derivations and connections. When extra context could be confused with a note, Agent distinguishes recorded notes from general knowledge.

Edit follows an observe → propose → execute workflow. It reads current files, creates a file-by-file Diff and, by default, writes only changes that you accept into the local draft.

## Context and memory

The Agent toolbar shows the current note path, Git branch, cached note count, repository Markdown count and pending local changes. Conversations retain questions, answer versions, approved changes and recent tool operations, while file contents and Git state always come from the current workspace.

The edit scope can be:

- **Current file**: analyze only the open Markdown file.
- **Workspace notes**: search cached files; load all notes first when needed.

## Review changes and commit

Agent shows a Diff for each proposed file. Approval writes a draft in a GitHub workspace or updates the file in a local desktop workspace. Generate a fresh Diff if the original text or branch changes.

The Edit permission menu controls whether proposals are applied automatically or reviewed individually. Git always requires explicit confirmation. The dialog lists the target branch and approved files. Desktop local Git creates a local commit. Push separately from the repository panel. A remote GitHub workspace commits and pushes the listed files when confirmed.

## Conversation versions and history

- Editing an old question creates a new conversation branch.
- Regenerate stores another answer version.
- `Esc` cancels question editing; `Ctrl/⌘ + Enter` resubmits it.
- History shows Chat / Edit mode, pending review counts and update times.
- Search, rename, delete, export a conversation to Markdown, or import/export all history as JSON.

History stays in the current browser. For migration, export the Agent configuration JSON and conversation-history JSON separately.

## Output length, randomness and reasoning

Advanced settings default to **16,000 tokens** and Temperature **0.3**. Maximum tokens limit a single model response, while Temperature controls variation. Thinking shows the levels listed for the selected Pi model. Chat and Edit show available text and thinking incrementally, alongside actual tool activity.

Provider context windows, output limits, pricing and rate limits still apply. A larger token limit does not automatically improve answer quality.

In advanced settings, turn on **Customize available levels** to choose which levels appear in the conversation. Each level can override its API value for the current endpoint and model. Use a value accepted by that API. An empty value uses the model protocol default.

## Import and export

| Data | Format | Contains keys | Use |
| --- | --- | --- | --- |
| Agent configuration | JSON | Yes | Migrate providers, models and settings |
| Conversation history | JSON | No | Restore conversations and historical diffs |
| Single conversation | Markdown | No | Read, archive or place in a note repository |

Imports are read and stored by the current browser; they are not uploaded to a markmap++ server.

## FAQ

### Why does the answer only cite notes?

Ask Agent to combine the notes with general knowledge, counterexamples and other viewpoints.

### Why did Agent miss a repository note?

Check that the scope is **Workspace notes** and inspect the “loaded x/y” count. Load all notes before asking again.

### Why did a change not appear on GitHub?

Accepting a Diff updates the local draft only. Run repository sync or confirm the listed files in the Agent commit card.

### Why is my model missing from the catalog?

Pi updates the catalog with its releases. Enter the model ID directly and test the connection.
