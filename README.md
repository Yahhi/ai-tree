# ai-tree

Turn flat AI conversations into navigable tree structures. When Claude suggests 5 options, ai-tree auto-detects them, creates branches, and lets you explore, park, or dismiss each one — all visualized in a local browser page.

```
Marketing strategies for my-saas
│
├─ ● SEO content strategy
│  ├─ ● Programmatic pages
│  ├─ ◉ Blog content
│  └─ ◎ Comparison pages (agent researching...)
│
├─ ● Paid acquisition
│  ├─ ◐ Set up Google Ads — pending
│  └─ ◐ Meta retargeting — pending
│
├─ ● Referral program — dismissed
├─ ○ Community building
└─ ○ Partnerships
```

`○` untouched · `◉` exploring · `●` done · `◐` pending · `◎` agent working · `●` dismissed

## Install

```bash
git clone <repo-url> ai-tree
cd ai-tree
npm link
```

This makes `ai-tree` available globally in your terminal.

## Usage

### 1. Enable in your project

```bash
cd ~/projects/my-saas
ai-tree enable
```

Creates `.ai-tree/` folder with `tree.json` and a viewer.

### 2. Open the tree viewer

```bash
ai-tree open
```

Starts a local server and opens your browser. The viewer auto-refreshes every 5 seconds when `tree.json` changes.

### 3. Check status in terminal

```bash
ai-tree status
```

Prints a colored tree summary directly in your terminal.

## Browser viewer

Click any node to see:
- **Summary** — AI-generated description of what was explored
- **Branches** — child options you can dive into
- **Conversation** — the messages exchanged at this node
- **Continue from here** — copies full branch context to clipboard, paste into Claude Code to resume

Mark nodes as done or dismissed directly in the viewer.

## How auto-detection works

ai-tree includes a Claude Code hook (`hooks/detect-options.js`) that parses AI responses for numbered or bulleted option lists and adds them as branches to the tree.

To wire it up, add to your Claude Code settings:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "AssistantMessage",
        "command": "node /absolute/path/to/ai-tree/hooks/detect-options.js"
      }
    ]
  }
}
```

The hook:
- Detects numbered lists (`1. ...`, `2. ...`) and bullet lists (`- ...`) with 3+ items
- Only triggers when preamble contains phrases like "here are", "approaches", "strategies"
- Adds detected options as child nodes under the currently active branch
- Skips duplicates

## Data format

All state lives in `.ai-tree/tree.json` in your project. Each node has:

```json
{
  "id": "n-a1b2c3d4",
  "type": "option | question | action",
  "content": "Full text of the option",
  "summary": "AI-generated one-liner (or null)",
  "status": "untouched | exploring | done | pending | agent-working | dismissed",
  "children": [],
  "messages": [
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ]
}
```

## Project structure

```
ai-tree/
├── bin/ai-tree.js          # CLI entry point
├── lib/tree.js             # Tree data operations
├── src/viewer.html         # Browser viewer (single-file HTML/CSS/JS)
├── hooks/detect-options.js # Claude Code post-response hook
└── example/.ai-tree/       # Demo data
    └── tree.json
```

## Status

Early prototype. Built as a concept for tree-structured AI exploration.
