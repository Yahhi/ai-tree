#!/usr/bin/env node

/**
 * Claude Code post-response hook.
 * Detects numbered/bulleted option lists in AI responses and updates tree.json.
 *
 * Hook config (in Claude Code settings):
 * {
 *   "hooks": {
 *     "PostToolUse": [{
 *       "matcher": "AssistantMessage",
 *       "command": "node /path/to/ai-tree/hooks/detect-options.js"
 *     }]
 *   }
 * }
 *
 * The hook receives the assistant's message via stdin as JSON.
 */

import { readFile, writeFile, access, mkdir } from "fs/promises";
import { join } from "path";
import { randomBytes } from "crypto";

const TREE_DIR = ".ai-tree";
const TREE_FILE = "tree.json";
const cwd = process.cwd();

function generateId() {
  return "n-" + randomBytes(4).toString("hex");
}

/**
 * Detect numbered option lists in text.
 * Matches patterns like:
 *   1. Option one
 *   2. Option two — description
 *   1) First option
 *   - Option A
 *
 * Returns array of extracted options or null if no list found.
 */
function detectOptions(text) {
  // Pattern: lines starting with "N." or "N)" where N is a number
  const numberedPattern = /^\s*(\d+)[.)]\s+(.+)$/gm;
  const matches = [...text.matchAll(numberedPattern)];

  if (matches.length >= 3) {
    return matches.map(m => ({
      index: parseInt(m[1]),
      content: m[2].trim(),
    }));
  }

  // Pattern: lines starting with "- " (markdown bullets) that look like options
  const bulletPattern = /^\s*[-*]\s+\*?\*?(.+?)\*?\*?\s*$/gm;
  const bulletMatches = [...text.matchAll(bulletPattern)];

  // Only treat as options if there are 3+ bullets and they look like distinct choices
  if (bulletMatches.length >= 3 && bulletMatches.length <= 10) {
    // Heuristic: if the text before the bullets contains phrases like
    // "here are", "options", "approaches", "strategies", "ways to", "consider"
    const preamble = text.substring(0, text.indexOf(bulletMatches[0][0])).toLowerCase();
    const triggerPhrases = ["here are", "options", "approaches", "strategies", "ways to",
      "consider", "recommend", "could", "alternatives", "pillars", "channels"];

    if (triggerPhrases.some(p => preamble.includes(p))) {
      return bulletMatches.map((m, i) => ({
        index: i + 1,
        content: m[1].trim(),
      }));
    }
  }

  return null;
}

/**
 * Detect if user is selecting an option from the tree.
 * Matches patterns like "let's explore #2", "dive into SEO", "option 1"
 */
function detectSelection(text, existingOptions) {
  if (!existingOptions || existingOptions.length === 0) return null;

  const lower = text.toLowerCase();

  // Check for number references: "option 1", "#2", "number 3", "explore 1"
  const numMatch = lower.match(/(?:option|#|number|explore|dive into|let'?s? (?:go with|try|explore|look at))\s*(\d+)/);
  if (numMatch) {
    const idx = parseInt(numMatch[1]) - 1;
    if (idx >= 0 && idx < existingOptions.length) return existingOptions[idx].id;
  }

  // Check for text match: if user mentions significant words from an option
  for (const opt of existingOptions) {
    const optWords = opt.content.toLowerCase().split(/\s+/).filter(w => w.length > 4);
    const matchCount = optWords.filter(w => lower.includes(w)).length;
    if (matchCount >= 2 || (optWords.length <= 2 && matchCount >= 1)) {
      return opt.id;
    }
  }

  return null;
}

async function main() {
  // Read hook input from stdin
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
  }

  let hookData;
  try {
    hookData = JSON.parse(input);
  } catch {
    // Not valid JSON, skip
    process.exit(0);
  }

  const assistantMessage = hookData?.content || hookData?.message || input;
  if (typeof assistantMessage !== "string") process.exit(0);

  // Check if tree exists
  const treePath = join(cwd, TREE_DIR, TREE_FILE);
  try {
    await access(treePath);
  } catch {
    process.exit(0); // ai-tree not enabled, skip
  }

  // Load tree
  const raw = await readFile(treePath, "utf-8");
  const tree = JSON.parse(raw);

  // Detect options
  const options = detectOptions(assistantMessage);
  if (!options) process.exit(0);

  // Determine parent node (the current active/exploring node, or root)
  let parent = tree.root;
  if (!parent) {
    // First interaction — create root from the context
    tree.root = {
      id: "root",
      type: "question",
      content: "Conversation",
      summary: null,
      status: "exploring",
      createdAt: new Date().toISOString(),
      children: [],
      messages: [],
    };
    parent = tree.root;
  }

  // Find deepest "exploring" node as the parent
  function findExploring(node) {
    if (!node) return null;
    for (const child of node.children || []) {
      const found = findExploring(child);
      if (found) return found;
    }
    if (node.status === "exploring") return node;
    return null;
  }

  const activeNode = findExploring(tree.root) || tree.root;

  // Check we haven't already added these options (avoid duplicates on re-runs)
  if (activeNode.children.length > 0) {
    const existingContents = new Set(activeNode.children.map(c => c.content.substring(0, 30)));
    const newOptions = options.filter(o => !existingContents.has(o.content.substring(0, 30)));
    if (newOptions.length === 0) process.exit(0);
  }

  // Add options as children
  for (const opt of options) {
    activeNode.children.push({
      id: generateId(),
      type: "option",
      content: opt.content,
      summary: null,
      status: "untouched",
      createdAt: new Date().toISOString(),
      children: [],
      messages: [],
    });
  }

  // Save
  tree.updatedAt = new Date().toISOString();
  await writeFile(treePath, JSON.stringify(tree, null, 2));

  // Log for debugging
  console.error(`[ai-tree] Detected ${options.length} options, added to "${activeNode.content.substring(0, 40)}"`);
}

main().catch(() => process.exit(0));
