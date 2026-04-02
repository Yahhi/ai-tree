import { readFile, writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { randomBytes } from "crypto";

const TREE_DIR = ".ai-tree";
const TREE_FILE = "tree.json";

function generateId() {
  return "n-" + randomBytes(4).toString("hex");
}

function createEmptyTree(projectName) {
  return {
    version: 1,
    projectName,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    root: null,
  };
}

function createNode({ type = "option", content, summary = null, status = "untouched", children = [], messages = [] }) {
  return {
    id: generateId(),
    type,
    content,
    summary,
    status,
    createdAt: new Date().toISOString(),
    children,
    messages,
  };
}

// Find a node by ID anywhere in the tree
function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children || []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// Get the path from root to a given node ID
function getPath(node, id, path = []) {
  if (!node) return null;
  path.push(node);
  if (node.id === id) return path;
  for (const child of node.children || []) {
    const found = getPath(child, id, [...path]);
    if (found) return found;
  }
  return null;
}

// Collect all messages along the path to a node (for context restoration)
function getBranchContext(tree, nodeId) {
  const path = getPath(tree.root, nodeId);
  if (!path) return [];
  return path.flatMap((n) => n.messages || []);
}

// Count nodes by status
function getStats(node) {
  const stats = { untouched: 0, exploring: 0, done: 0, dismissed: 0, pending: 0, "agent-working": 0 };
  function walk(n) {
    if (!n) return;
    stats[n.status] = (stats[n.status] || 0) + 1;
    for (const child of n.children || []) walk(child);
  }
  walk(node);
  return stats;
}

export class TreeStore {
  constructor(projectDir) {
    this.projectDir = projectDir;
    this.treeDir = join(projectDir, TREE_DIR);
    this.treePath = join(this.treeDir, TREE_FILE);
  }

  async init(projectName) {
    await mkdir(this.treeDir, { recursive: true });
    const tree = createEmptyTree(projectName || this.projectDir.split("/").pop());
    await this.save(tree);
    return tree;
  }

  async exists() {
    try {
      await readFile(this.treePath);
      return true;
    } catch {
      return false;
    }
  }

  async load() {
    const raw = await readFile(this.treePath, "utf-8");
    return JSON.parse(raw);
  }

  async save(tree) {
    tree.updatedAt = new Date().toISOString();
    await writeFile(this.treePath, JSON.stringify(tree, null, 2));
  }

  async setRoot(content) {
    const tree = await this.load();
    tree.root = createNode({ type: "question", content, status: "exploring" });
    await this.save(tree);
    return tree.root;
  }

  async addChild(parentId, { type, content, summary, status }) {
    const tree = await this.load();
    const parent = findNode(tree.root, parentId);
    if (!parent) throw new Error(`Node ${parentId} not found`);
    const child = createNode({ type, content, summary, status });
    parent.children.push(child);
    await this.save(tree);
    return child;
  }

  async updateStatus(nodeId, status) {
    const tree = await this.load();
    const node = findNode(tree.root, nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    node.status = status;
    await this.save(tree);
    return node;
  }

  async updateSummary(nodeId, summary) {
    const tree = await this.load();
    const node = findNode(tree.root, nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    node.summary = summary;
    await this.save(tree);
    return node;
  }

  async addMessage(nodeId, role, content) {
    const tree = await this.load();
    const node = findNode(tree.root, nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    node.messages.push({ role, content });
    await this.save(tree);
    return node;
  }

  async getBranchContext(nodeId) {
    const tree = await this.load();
    return getBranchContext(tree, nodeId);
  }

  async getStats() {
    const tree = await this.load();
    return getStats(tree.root);
  }

  getViewerPath() {
    return join(this.treeDir, "viewer.html");
  }
}

export { createNode, findNode, getPath, getBranchContext, getStats, generateId };
