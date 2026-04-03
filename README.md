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

## How it works with Claude Code

`ai-tree enable` does two things:
1. Creates `.ai-tree/` with `tree.json` and a format reference in `.ai-tree/CLAUDE.md`
2. **Appends a tracking rule to your project's root `CLAUDE.md`** — this is the key part. The root CLAUDE.md gets the most attention from Claude Code, so the instruction sticks.

Claude will:
- Create branches when it presents numbered/bulleted options
- Update status when you explore, dismiss, or complete a branch
- Generate summaries when a branch is fully discussed
- Respond to "mark X as done" / "mark X as red" commands
- Track subagent delegations

All tree updates happen silently — Claude won't mention them unless you ask.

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
├── hooks/detect-options.js # Optional: standalone hook for auto-detection
└── example/.ai-tree/       # Demo data
    └── tree.json
```

When you run `ai-tree enable` in a project, it creates:
```
your-project/
├── CLAUDE.md               # Appends tree tracking rule (high visibility)
└── .ai-tree/
    ├── tree.json            # The conversation tree data
    ├── CLAUDE.md            # Node format reference
    └── viewer.html          # Local viewer (generated on ai-tree open)
```

## Status

Early prototype. Built as a concept for tree-structured AI exploration.
