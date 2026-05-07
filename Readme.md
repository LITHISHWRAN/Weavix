# WEAVIX — Smart Context Manager for LLM Coding Tools

## Overview

WEAVIX is a VS Code plugin that acts as a smart context manager for LLM-powered coding tools.

It solves a major problem in AI-assisted development: providing the *right* code context to tools like GitHub Copilot, Cursor, or Claude Code.

Most developers currently use one of two inefficient approaches:

- Dump the entire codebase into the context window  
  - Expensive
  - Wasteful
  - High token usage

- Manually select relevant files  
  - Tedious
  - Error-prone
  - Easy to miss dependencies

WEAVIX automatically determines which files are actually relevant for a task using a real dependency graph and semantic analysis.

Instead of sending 50 unrelated files, it sends the 8 files that truly matter.

---

## Core Idea

### Traditional Workflow

When fixing or refactoring a feature, developers often provide:

- Too many files
- Missing dependencies
- No understanding of cross-file relationships

This leads to:
- Poor LLM responses
- Hallucinated changes
- Wasted tokens

---

### WEAVIX Workflow

WEAVIX intelligently builds a minimal, high-signal context bundle by analyzing:

- File dependencies
- Import relationships
- Type usage
- Call hierarchy
- Semantic similarity
- Related tests

This gives LLMs precise context instead of noisy context.

---

# Key Features

## 1. Live Dependency Graph

WEAVIX parses the entire repository using **Tree-sitter**, a real AST parser.

This is important because:
- Regex-based parsing is unreliable
- AST parsing understands actual code structure

When a user requests:

> "Refactor auth middleware"

WEAVIX does not simply search for the word `"auth"`.

Instead, it:
- Finds the middleware file
- Walks the import graph
- Detects callers
- Tracks type definitions
- Includes related tests
- Maps cross-file relationships

This produces context-aware retrieval instead of keyword matching.

---

## 2. Hybrid Retrieval Engine

WEAVIX combines two retrieval strategies:

### Graph Distance
Measures:
- How closely connected files are in the dependency graph

Example:
- Direct imports
- Function callers
- Shared types

---

### Semantic Similarity
Measures:
- Whether files discuss similar concepts

Example:
- Authentication
- Session handling
- User validation

---

### Why Hybrid Retrieval Matters

Graph retrieval alone misses conceptual relevance.

Semantic retrieval alone misses architectural relationships.

Combining both creates significantly better context selection.

---

## 3. Local-First Embeddings

WEAVIX runs embeddings entirely on-device using an ONNX model.

Example model:
- `bge-small` (~130MB)

Benefits:
- No external API calls
- No cloud dependency
- Faster local inference
- Enterprise-safe architecture

Most importantly:

> Proprietary source code never leaves the developer's machine.

This is a major advantage for:
- Enterprise teams
- Security-sensitive projects
- Closed-source repositories

---

## 4. Token Budget Visualizer

WEAVIX does not blindly dump files into the prompt.

It shows:
- Why each file was selected
- Estimated token usage
- Dependency contribution
- Semantic relevance

This allows developers to:
- Optimize prompt size
- Reduce token costs
- Remove unnecessary files
- Tune context quality

---

# Why WEAVIX Matters

Current AI coding workflows are inefficient because LLMs lack structured repository awareness.

WEAVIX bridges that gap by acting as an intelligent context orchestration layer between:
- Developers
- Large codebases
- LLM coding assistants

The result:
- Better code generation
- More accurate refactors
- Reduced token costs
- Higher developer productivity

---

# Tech Stack

## Core Technologies

- VS Code Extension API
- Tree-sitter (AST parsing)
- ONNX Runtime
- Vector embeddings
- Dependency graph analysis
- Semantic retrieval engine

---

# Analogy

Using AI coding tools without WEAVIX is like:

> Handing someone your entire codebase to fix a single bug.

Using WEAVIX is like:

> Handing them exactly the files they need, including dependencies, callers, type definitions, and tests — nothing more.

---

# Vision

WEAVIX aims to become the intelligent context layer for AI-assisted software development.

As LLMs become central to engineering workflows, context quality becomes the bottleneck.

WEAVIX solves that bottleneck.