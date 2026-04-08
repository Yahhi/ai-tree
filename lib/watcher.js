import { readFile, writeFile, readdir, stat, open } from "fs/promises";
import { join } from "path";
import { homedir } from "os";
import { randomBytes } from "crypto";

const CLAUDE_DIR = join(homedir(), ".claude");
const PROJECTS_DIR = join(CLAUDE_DIR, "projects");

function generateId() {
  return "n-" + randomBytes(4).toString("hex");
}

function simplifyTree(node) {
  if (!node) return null;
  return {
    id: node.id,
    content: node.content?.substring(0, 120),
    status: node.status,
    summary: node.summary,
    children: (node.children || []).map(simplifyTree),
  };
}

function findActiveNode(node) {
  if (!node) return null;
  for (const child of node.children || []) {
    const found = findActiveNode(child);
    if (found) return found;
  }
  if (node.status === "exploring") return node;
  return null;
}

function findNodeById(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children || []) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
}

/** Detect numbered/bulleted option lists in assistant text */
function detectOptions(text) {
  // Pattern 1: numbered lists (1. / 1) / 1:)
  const numberedPattern = /^\s*(\d+)[.)]\s+\*{0,2}(.+?)\*{0,2}\s*$/gm;
  const matches = [...text.matchAll(numberedPattern)];
  if (matches.length >= 2) {
    return matches.map((m) => m[2].replace(/\*{1,2}/g, "").trim());
  }

  // Pattern 2: bullet lists with a preamble suggesting options
  const bulletPattern = /^\s*[-*]\s+\*{0,2}(.+?)\*{0,2}\s*$/gm;
  const bulletMatches = [...text.matchAll(bulletPattern)];
  if (bulletMatches.length >= 3 && bulletMatches.length <= 12) {
    const firstMatch = bulletMatches[0][0];
    const idx = text.indexOf(firstMatch);
    const preamble = text.substring(Math.max(0, idx - 300), idx).toLowerCase();
    const triggers = [
      "here are", "options", "approaches", "strategies", "ways to",
      "consider", "recommend", "could", "alternatives", "pillars",
      "channels", "suggest", "paths", "directions", "choices",
    ];
    if (triggers.some((t) => preamble.includes(t))) {
      return bulletMatches.map((m) => m[1].replace(/\*{1,2}/g, "").trim());
    }
  }

  return null;
}

/** Detect user selecting an existing option by number or keyword */
function detectSelectionRegex(userText, tree) {
  if (!tree?.root) return null;
  const lower = userText.toLowerCase();

  const activeNode = findActiveNode(tree.root) || tree.root;
  const options = activeNode?.children || [];
  if (options.length === 0) return null;

  // Match by number: "option 2", "#3", "let's explore 1", "go with 2"
  const numMatch = lower.match(
    /(?:option|#|number|explore|go\s+with|try|look\s+at|dive\s+into|let'?s?\s+(?:go\s+with|try|explore|look\s+at|do))\s*(\d+)/
  );
  if (numMatch) {
    const idx = parseInt(numMatch[1]) - 1;
    if (idx >= 0 && idx < options.length) return options[idx];
  }

  // Match by keyword overlap
  for (const opt of options) {
    const words = opt.content
      .toLowerCase()
      .split(/[\s\-—,]+/)
      .filter((w) => w.length > 4);
    if (words.length === 0) continue;
    const matchCount = words.filter((w) => lower.includes(w)).length;
    if (matchCount >= 2 || (words.length <= 2 && matchCount >= 1)) {
      return opt;
    }
  }

  return null;
}

function ts() {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export class SessionWatcher {
  constructor(projectRoot, { log = console.log } = {}) {
    this.projectRoot = projectRoot;
    this.projectHash = projectRoot.replaceAll("/", "-");
    this.sessionDir = join(PROJECTS_DIR, this.projectHash);
    this.treePath = join(projectRoot, ".ai-tree", "tree.json");
    this.log = log;
    this.anthropic = null;

    // State
    this.sessionFile = null;
    this.bytesRead = 0;
    this.assistantBuffer = "";
    this.lastUserMessage = "";
    this.pollTimer = null;
    this.sessionTimer = null;
    this.debounceTimer = null;
  }

  async init() {
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        const mod = await import("@anthropic-ai/sdk");
        const Anthropic = mod.default || mod.Anthropic;
        this.anthropic = new Anthropic();
        this.log("  Mode: LLM (Haiku)");
      } catch {
        this.log("  Mode: regex (run: npm i @anthropic-ai/sdk for LLM mode)");
      }
    } else {
      this.log("  Mode: regex (set ANTHROPIC_API_KEY for LLM mode)");
    }
  }

  async findLatestSession() {
    let entries;
    try {
      entries = await readdir(this.sessionDir);
    } catch {
      return null;
    }

    const jsonlFiles = entries.filter((f) => f.endsWith(".jsonl"));
    let newest = null;
    let newestTime = 0;

    for (const f of jsonlFiles) {
      const s = await stat(join(this.sessionDir, f));
      if (s.mtimeMs > newestTime) {
        newestTime = s.mtimeMs;
        newest = join(this.sessionDir, f);
      }
    }
    return newest;
  }

  async start() {
    await this.init();

    const session = await this.findLatestSession();
    if (!session) {
      this.log("  No active session found. Start Claude Code first.");
      this.log("  Waiting for a session...\n");

      // Wait for a session to appear
      return new Promise((resolve) => {
        const check = setInterval(async () => {
          const s = await this.findLatestSession();
          if (s) {
            clearInterval(check);
            this.sessionFile = s;
            await this._startWatching();
            resolve(true);
          }
        }, 2000);
      });
    }

    this.sessionFile = session;
    await this._startWatching();
    return true;
  }

  async _startWatching() {
    const sessionId = this.sessionFile.split("/").pop().replace(".jsonl", "");
    this.log(`  Session: ${sessionId.substring(0, 8)}...`);

    // Skip existing content — only process new messages
    try {
      const content = await readFile(this.sessionFile, "utf-8");
      this.bytesRead = Buffer.byteLength(content);
    } catch {
      this.bytesRead = 0;
    }

    this.pollTimer = setInterval(() => this.poll(), 1000);
    this.sessionTimer = setInterval(() => this.checkNewSession(), 5000);

    this.log("  Listening for new messages...\n");
  }

  stop() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.sessionTimer) clearInterval(this.sessionTimer);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
  }

  async checkNewSession() {
    const latest = await this.findLatestSession();
    if (latest && latest !== this.sessionFile) {
      this.sessionFile = latest;
      const sessionId = latest.split("/").pop().replace(".jsonl", "");
      this.log(`\n[${ts()}] Switched to session: ${sessionId.substring(0, 8)}...`);
      try {
        const content = await readFile(latest, "utf-8");
        this.bytesRead = Buffer.byteLength(content);
      } catch {
        this.bytesRead = 0;
      }
      this.assistantBuffer = "";
      this.lastUserMessage = "";
    }
  }

  async poll() {
    try {
      const s = await stat(this.sessionFile);
      if (s.size <= this.bytesRead) return;

      const fh = await open(this.sessionFile, "r");
      const buffer = Buffer.alloc(s.size - this.bytesRead);
      await fh.read(buffer, 0, buffer.length, this.bytesRead);
      await fh.close();

      this.bytesRead = s.size;
      const newContent = buffer.toString("utf-8");

      const lines = newContent.split("\n").filter((l) => l.trim());
      for (const line of lines) {
        try {
          await this.handleEntry(JSON.parse(line));
        } catch {}
      }
    } catch {}
  }

  async handleEntry(entry) {
    // User message → previous assistant turn is complete
    if (entry.type === "user" && typeof entry.message?.content === "string") {
      if (this.assistantBuffer.trim()) {
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        await this.analyzeTurn(this.lastUserMessage, this.assistantBuffer.trim());
      }

      this.lastUserMessage = entry.message.content;
      this.assistantBuffer = "";

      const preview = this.lastUserMessage.substring(0, 80);
      this.log(
        `[${ts()}] << "${preview}${this.lastUserMessage.length > 80 ? "..." : ""}"`
      );
    }

    // Assistant text block → buffer it
    if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const block of entry.message.content) {
        if (block.type === "text" && block.text) {
          this.assistantBuffer += block.text + "\n";
        }
      }

      // Debounce: trigger analysis 3s after last assistant content
      // (handles the case where assistant finishes but no new user message follows)
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(async () => {
        if (this.assistantBuffer.trim()) {
          await this.analyzeTurn(this.lastUserMessage, this.assistantBuffer.trim());
          this.assistantBuffer = "";
        }
      }, 3000);
    }
  }

  async analyzeTurn(userMsg, assistantMsg) {
    let tree;
    try {
      tree = JSON.parse(await readFile(this.treePath, "utf-8"));
    } catch {
      return; // tree.json not found or invalid
    }

    if (this.anthropic) {
      await this.analyzeLLM(tree, userMsg, assistantMsg);
    } else {
      await this.analyzeRegex(tree, userMsg, assistantMsg);
    }
  }

  async analyzeRegex(tree, userMsg, assistantMsg) {
    let changed = false;

    // 1. Detect user selection
    if (userMsg) {
      const selected = detectSelectionRegex(userMsg, tree);
      if (selected && selected.status === "untouched") {
        selected.status = "exploring";
        selected.messages.push(
          { role: "user", content: userMsg },
          { role: "assistant", content: assistantMsg.substring(0, 2000) }
        );
        changed = true;
        this.log(
          `[${ts()}]    => Selected: "${selected.content.substring(0, 60)}"`
        );
      }
    }

    // 2. Detect options in assistant response
    const options = detectOptions(assistantMsg);
    if (options && options.length >= 2) {
      // Ensure root exists
      if (!tree.root) {
        tree.root = {
          id: "root",
          type: "question",
          content: userMsg || "Conversation",
          summary: null,
          status: "exploring",
          createdAt: new Date().toISOString(),
          children: [],
          messages: [
            { role: "user", content: userMsg },
            { role: "assistant", content: assistantMsg.substring(0, 2000) },
          ],
        };
        changed = true;
        this.log(`[${ts()}]    * Root: "${tree.root.content.substring(0, 60)}"`);
      }

      const parent = findActiveNode(tree.root) || tree.root;
      const existing = new Set(
        parent.children.map((c) => c.content.substring(0, 30))
      );
      const newOpts = options.filter((o) => !existing.has(o.substring(0, 30)));

      if (newOpts.length > 0) {
        for (const opt of newOpts) {
          parent.children.push({
            id: generateId(),
            type: "option",
            content: opt,
            summary: null,
            status: "untouched",
            createdAt: new Date().toISOString(),
            children: [],
            messages: [],
          });
        }
        changed = true;

        this.log(
          `[${ts()}]    + ${newOpts.length} options -> "${parent.content?.substring(0, 40)}":`
        );
        for (let i = 0; i < newOpts.length; i++) {
          const prefix = i === newOpts.length - 1 ? "    └" : "    ├";
          this.log(`           ${prefix} ${newOpts[i].substring(0, 70)}`);
        }
      }
    }

    if (changed) {
      tree.updatedAt = new Date().toISOString();
      await writeFile(this.treePath, JSON.stringify(tree, null, 2));
    }
  }

  async analyzeLLM(tree, userMsg, assistantMsg) {
    try {
      const simplified = simplifyTree(tree.root);

      const response = await this.anthropic.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: `Analyze this conversation turn for a tree navigator. Return ONLY valid JSON, no markdown fences.

Current tree:
${JSON.stringify(simplified, null, 2) || "null (empty)"}

Latest turn:
USER: ${userMsg?.substring(0, 1500) || "(none)"}
ASSISTANT: ${assistantMsg.substring(0, 4000)}

Return:
{
  "root_topic": "main topic if tree is empty, else null",
  "options": ["opt1", "opt2", ...] if assistant presented distinct choices/approaches (2+), else null,
  "selection_id": "node_id" if user chose an existing tree option, else null,
  "completed": {"node_id": "...", "summary": "1-2 sentences"} if a branch was fully discussed, else null,
  "dismissed_id": "node_id" if user rejected an option, else null
}`,
          },
        ],
      });

      const text = response.content[0]?.text;
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return;

      const analysis = JSON.parse(jsonMatch[0]);
      let changed = false;

      // Apply: root topic
      if (analysis.root_topic && !tree.root) {
        tree.root = {
          id: "root",
          type: "question",
          content: analysis.root_topic,
          summary: null,
          status: "exploring",
          createdAt: new Date().toISOString(),
          children: [],
          messages: [
            { role: "user", content: userMsg },
            { role: "assistant", content: assistantMsg.substring(0, 2000) },
          ],
        };
        changed = true;
        this.log(`[${ts()}]    * Root: "${analysis.root_topic}"`);
      }

      // Apply: selection
      if (analysis.selection_id && tree.root) {
        const node = findNodeById(tree.root, analysis.selection_id);
        if (node && node.status !== "exploring" && node.status !== "done") {
          node.status = "exploring";
          node.messages.push(
            { role: "user", content: userMsg },
            { role: "assistant", content: assistantMsg.substring(0, 2000) }
          );
          changed = true;
          this.log(
            `[${ts()}]    => Selected: "${node.content.substring(0, 60)}"`
          );
        }
      }

      // Apply: options
      if (analysis.options?.length >= 2 && tree.root) {
        const parent = findActiveNode(tree.root) || tree.root;
        if (parent) {
          const existing = new Set(
            parent.children.map((c) => c.content.substring(0, 30))
          );
          const newOpts = analysis.options.filter(
            (o) => !existing.has(o.substring(0, 30))
          );

          if (newOpts.length > 0) {
            for (const opt of newOpts) {
              parent.children.push({
                id: generateId(),
                type: "option",
                content: opt,
                summary: null,
                status: "untouched",
                createdAt: new Date().toISOString(),
                children: [],
                messages: [],
              });
            }
            changed = true;
            this.log(
              `[${ts()}]    + ${newOpts.length} options -> "${parent.content?.substring(0, 40)}":`
            );
            for (let i = 0; i < newOpts.length; i++) {
              const prefix = i === newOpts.length - 1 ? "    └" : "    ├";
              this.log(`           ${prefix} ${newOpts[i].substring(0, 70)}`);
            }
          }
        }
      }

      // Apply: completed
      if (analysis.completed?.node_id && tree.root) {
        const node = findNodeById(tree.root, analysis.completed.node_id);
        if (node) {
          node.status = "done";
          node.summary = analysis.completed.summary;
          changed = true;
          this.log(
            `[${ts()}]    v Done: "${node.content.substring(0, 50)}"`
          );
          this.log(`           "${analysis.completed.summary}"`);
        }
      }

      // Apply: dismissed
      if (analysis.dismissed_id && tree.root) {
        const node = findNodeById(tree.root, analysis.dismissed_id);
        if (node) {
          node.status = "dismissed";
          changed = true;
          this.log(
            `[${ts()}]    x Dismissed: "${node.content.substring(0, 60)}"`
          );
        }
      }

      if (changed) {
        tree.updatedAt = new Date().toISOString();
        await writeFile(this.treePath, JSON.stringify(tree, null, 2));
      }
    } catch (err) {
      this.log(`[${ts()}]    ! LLM error: ${err.message?.substring(0, 80)}`);
      // Fall back to regex
      await this.analyzeRegex(tree, userMsg, assistantMsg);
    }
  }
}
