#!/usr/bin/env node

import { readFile, writeFile, mkdir, copyFile, access } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TREE_DIR = ".ai-tree";
const TREE_FILE = "tree.json";
const VIEWER_FILE = "viewer.html";

const args = process.argv.slice(2);
const command = args[0];
const cwd = process.cwd();

const colors = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
  gray: "\x1b[90m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m",
};

const STATUS_ICONS = {
  untouched: `${colors.gray}○${colors.reset}`,
  exploring: `${colors.blue}◉${colors.reset}`,
  done: `${colors.green}●${colors.reset}`,
  dismissed: `${colors.red}●${colors.reset}`,
  pending: `${colors.yellow}◐${colors.reset}`,
  "agent-working": `${colors.magenta}◎${colors.reset}`,
};

async function fileExists(path) {
  try { await access(path); return true; } catch { return false; }
}

// === Commands ===

async function enable() {
  const treeDir = join(cwd, TREE_DIR);
  const treePath = join(treeDir, TREE_FILE);
  const viewerDest = join(treeDir, VIEWER_FILE);
  const viewerSrc = join(__dirname, "..", "src", "viewer.html");

  if (await fileExists(treePath)) {
    console.log(`${colors.yellow}ai-tree already enabled in this directory.${colors.reset}`);
    return;
  }

  await mkdir(treeDir, { recursive: true });

  const projectName = cwd.split("/").pop();
  const tree = {
    version: 1,
    projectName,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    root: null,
  };

  await writeFile(treePath, JSON.stringify(tree, null, 2));
  await copyFile(viewerSrc, viewerDest);

  // Keep detailed reference in .ai-tree/CLAUDE.md
  const detailedClaudeMdPath = join(treeDir, "CLAUDE.md");
  const detailedClaudeMd = `# ai-tree node format reference

\`\`\`json
{
  "id": "n-<8 random hex chars>",
  "type": "option | question | action",
  "content": "Full text of the option",
  "summary": "AI-generated 1-2 sentence summary (null until explored)",
  "status": "untouched | exploring | done | pending | agent-working | dismissed",
  "createdAt": "<ISO timestamp>",
  "children": [],
  "messages": [{ "role": "user|assistant", "content": "..." }]
}
\`\`\`

Tree wrapper:
\`\`\`json
{
  "version": 1,
  "projectName": "...",
  "createdAt": "...",
  "updatedAt": "...",
  "root": { <node> }
}
\`\`\`

- Root node (\`"root"\`): create on first substantive question if null.
- IDs: "n-" + 8 random hex chars.
- Always read tree.json before writing.
- Update \`updatedAt\` on every write.
`;
  await writeFile(detailedClaudeMdPath, detailedClaudeMd);

  // Append short, forceful instruction to project root CLAUDE.md
  const rootClaudeMd = join(cwd, "CLAUDE.md");
  const aiTreeBlock = `
## CRITICAL: ai-tree is active

**After EVERY substantive response, update \`.ai-tree/tree.json\`.** This is not optional.

- Present 3+ options/strategies/approaches → add each as a child node (status: "untouched")
- User picks one to explore → set status to "exploring"
- Branch fully discussed → set status to "done", write summary
- User dismisses something → set status to "dismissed"
- Delegating to subagent → set status to "agent-working"
- User says "mark X as done/red" → update status

Do this silently. Read \`.ai-tree/CLAUDE.md\` for the node format.
`;

  let existingClaudeMd = "";
  try {
    existingClaudeMd = await readFile(rootClaudeMd, "utf-8");
  } catch {}

  if (!existingClaudeMd.includes("ai-tree is active")) {
    await writeFile(rootClaudeMd, existingClaudeMd + aiTreeBlock);
  }

  // Add .ai-tree/ to .gitignore
  const gitignorePath = join(cwd, ".gitignore");
  let existingGitignore = "";
  try {
    existingGitignore = await readFile(gitignorePath, "utf-8");
  } catch {}

  if (!existingGitignore.includes(".ai-tree/")) {
    const newline = existingGitignore.length > 0 && !existingGitignore.endsWith("\n") ? "\n" : "";
    await writeFile(gitignorePath, existingGitignore + newline + "\n# ai-tree conversation data\n.ai-tree/\n");
  }

  console.log(`${colors.green}ai-tree enabled!${colors.reset}`);
  console.log(`${colors.dim}  Created ${TREE_DIR}/tree.json${colors.reset}`);
  console.log(`${colors.dim}  Created ${TREE_DIR}/CLAUDE.md (format reference)${colors.reset}`);
  console.log(`${colors.dim}  Updated ./CLAUDE.md (tree tracking rule)${colors.reset}`);
  console.log(`${colors.dim}  Updated .gitignore${colors.reset}`);
  console.log(`${colors.dim}  Created ${TREE_DIR}/viewer.html${colors.reset}`);
  console.log();
  console.log(`Run ${colors.cyan}ai-tree open${colors.reset} to view in browser.`);
}

async function open() {
  const treeDir = join(cwd, TREE_DIR);
  const treePath = join(treeDir, TREE_FILE);
  const viewerSrc = join(__dirname, "..", "src", "viewer.html");

  if (!await fileExists(treePath)) {
    console.log(`${colors.red}No ai-tree found. Run ${colors.cyan}ai-tree enable${colors.red} first.${colors.reset}`);
    process.exit(1);
  }

  // Build a self-contained HTML with tree data embedded
  const viewerTemplate = await readFile(viewerSrc, "utf-8");
  const treeJson = await readFile(treePath, "utf-8");

  // Inject tree data as a script tag before the closing </body>
  const embeddedViewer = viewerTemplate.replace(
    "</body>",
    `<script id="tree-data" type="application/json">${treeJson}</script>\n</body>`
  );

  const viewerDest = join(treeDir, VIEWER_FILE);
  await writeFile(viewerDest, embeddedViewer);

  // Also keep raw viewer + tree.json for server mode
  await copyFile(viewerSrc, join(treeDir, "_viewer.html"));

  // Try to start HTTP server for live-reload, fall back to file://
  const port = 3377;
  const http = await import("http");
  const fs = await import("fs");
  const pathMod = await import("path");

  const MIME = {
    ".html": "text/html",
    ".json": "application/json",
  };

  const server = http.createServer((req, res) => {
    let url = req.url.split("?")[0];
    if (url === "/") url = "/_viewer.html";
    const filePath = join(treeDir, url);
    const ext = pathMod.extname(filePath);

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "text/plain",
        "Cache-Control": "no-cache",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(data);
    });
  });

  server.on("error", (err) => {
    // Port in use — just open the embedded file
    console.log(`${colors.yellow}Port ${port} busy, opening standalone file...${colors.reset}`);
    openInBrowser(`file://${viewerDest}`);
  });

  server.listen(port, () => {
    const url = `http://localhost:${port}`;
    console.log(`${colors.green}ai-tree viewer${colors.reset} → ${colors.cyan}${url}${colors.reset}`);
    console.log(`${colors.dim}Auto-refreshes every 5s. Press Ctrl+C to stop.${colors.reset}`);
    openInBrowser(url);
  });
}

function openInBrowser(url) {
  try {
    if (process.platform === "darwin") execSync(`open "${url}"`);
    else if (process.platform === "linux") execSync(`xdg-open "${url}"`);
    else if (process.platform === "win32") execSync(`start "${url}"`);
  } catch {
    console.log(`Open in browser: ${url}`);
  }
}

async function status() {
  const treePath = join(cwd, TREE_DIR, TREE_FILE);

  if (!await fileExists(treePath)) {
    console.log(`${colors.red}No ai-tree found. Run ${colors.cyan}ai-tree enable${colors.red} first.${colors.reset}`);
    process.exit(1);
  }

  const raw = await readFile(treePath, "utf-8");
  const tree = JSON.parse(raw);

  if (!tree.root) {
    console.log(`${colors.dim}Tree is empty. Start a conversation to build it.${colors.reset}`);
    return;
  }

  console.log();
  console.log(`${colors.bold}${tree.projectName}${colors.reset} ${colors.dim}— ai-tree${colors.reset}`);
  console.log();

  printNode(tree.root, 0);

  console.log();
  const stats = countStats(tree.root);
  const parts = Object.entries(stats).filter(([_, v]) => v > 0)
    .map(([k, v]) => `${STATUS_ICONS[k]} ${v} ${k}`);
  console.log(parts.join("  "));
  console.log();
}

function printNode(node, depth) {
  const indent = "  ".repeat(depth);
  const icon = STATUS_ICONS[node.status] || STATUS_ICONS.untouched;
  const title = node.content.split("—")[0].split("–")[0].trim();
  const shortTitle = title.length > 60 ? title.substring(0, 57) + "..." : title;

  const childCount = (node.children || []).length;
  const childHint = childCount > 0 ? ` ${colors.dim}(${childCount})${colors.reset}` : "";

  console.log(`${indent}${icon} ${shortTitle}${childHint}`);

  if (node.summary && depth > 0) {
    const shortSummary = node.summary.length > 70 ? node.summary.substring(0, 67) + "..." : node.summary;
    console.log(`${indent}  ${colors.dim}${shortSummary}${colors.reset}`);
  }

  (node.children || []).forEach(child => printNode(child, depth + 1));
}

function countStats(node) {
  const s = { untouched: 0, exploring: 0, done: 0, dismissed: 0, pending: 0, "agent-working": 0 };
  function walk(n) {
    if (!n) return;
    s[n.status] = (s[n.status] || 0) + 1;
    (n.children || []).forEach(walk);
  }
  walk(node);
  return s;
}

function help() {
  console.log(`
${colors.bold}ai-tree${colors.reset} — Tree-structured AI conversation navigator

${colors.bold}Commands:${colors.reset}
  ${colors.cyan}enable${colors.reset}    Initialize ai-tree in current directory
  ${colors.cyan}open${colors.reset}      Open tree viewer in browser
  ${colors.cyan}status${colors.reset}    Show tree summary in terminal
  ${colors.cyan}help${colors.reset}      Show this help

${colors.bold}How it works:${colors.reset}
  1. Run ${colors.cyan}ai-tree enable${colors.reset} in your project
  2. Use Claude Code as usual — options are auto-detected
  3. Run ${colors.cyan}ai-tree open${colors.reset} to see your exploration tree
  4. Click any node to see details or continue from there
`);
}

// === Main ===
switch (command) {
  case "enable": enable(); break;
  case "open": open(); break;
  case "status": status(); break;
  case "help": case "--help": case "-h": case undefined: help(); break;
  default:
    console.log(`${colors.red}Unknown command: ${command}${colors.reset}`);
    help();
    process.exit(1);
}
