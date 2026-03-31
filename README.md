# 🧠 LocalMind

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Next.js](https://img.shields.io/badge/Next.js-14-black)](https://nextjs.org/)
[![Ollama](https://img.shields.io/badge/Ollama-Local_LLM-blue)](https://ollama.com/)

**LocalMind** is a high-density, local-first agentic orchestrator designed for privacy-conscious power users and developers. It transforms your local Ollama instance into a sophisticated multi-model reasoning engine capable of complex task decomposition, real-time research, and deterministic code generation.

---

## ✨ Key Features

### 🛠️ Multi-Mode Agentic Orchestration
LocalMind doesn't just "chat." It thinks in pipelines. Using a sophisticated **Planner**, it decomposes your complex queries into specialized subtasks:
- **Research Mode**: Deep-dives into web data, extracting verifiable incidents and facts.
- **Code Mode**: Specialized in implementation-oriented output with structured validation.
- **Agent Mode**: A general-purpose reasoning loop for multi-turn problem solving.

### 🚦 Dynamic Model Routing
Say goodbye to manual model switching. LocalMind automatically routes subtasks to the most capable local model:
- **Fast Verifiers**: Quick logic checks (e.g., `phi4-mini`, `smollm`).
- **Heavy Reasoners**: Deep planning and synthesis (e.g., `deepseek-r1`, `llama3`).
- **Specialized Coders**: Implementation tasks (e.g., `codestral`, `deepseek-coder`).

### 📊 Real-Time Model Telemetry
Every interaction is measured. LocalMind tracks **Success Rates**, **Average Duration (ms)**, and **Quality Scores** across all models. This data powers an adaptive routing policy that avoids failing models and optimizes for speed and reliability.

### 📚 Persistent Web Knowledge (RAG)
Integrated web search is more than just fetching URLs. LocalMind:
1.  **Caches Evidence**: Stores snippets, titles, and sources in a local SQLite knowledge base.
2.  **Context Injection**: Automatically retrieves relevant past discoveries to enrich new prompts.
3.  **Strict Evidence Mode**: Ensures research reports use only verified incidents (2024-2026) with explicit source URLs.

---

## 🚀 Tech Stack

| Category | Technology |
| :--- | :--- |
| **Framework** | Next.js 14 (App Router) |
| **LLM Provider** | Ollama (Local Execution) |
| **Database** | SQLite (via `better-sqlite3`) |
| **Styling** | Tailwind CSS + Radix UI + Framer Motion |
| **State** | Zustand |
| **Validation** | Zod |

---

## 🛠️ Getting Started

### Prerequisites
- [Ollama](https://ollama.com/) installed and running.
- [Node.js](https://nodejs.org/) v18+ installed.

### Installation
1.  **Clone the repository**:
    ```bash
    git clone https://github.com/your-username/LocalMind.git
    cd LocalMind
    ```
2.  **Install dependencies**:
    ```bash
    npm install
    ```
3.  **Configure environment**:
    Copy `.env.example` to `.env` and fill in your keys:
    ```bash
    cp .env.example .env
    ```
4.  **Launch the app**:
    ```bash
    npm run dev
    ```

---

## 📂 Project Structure

- `src/lib/orchestrator.ts`: The core logic for task decomposition and model routing.
- `src/lib/db.ts`: SQLite schema and data persistence layer.
- `src/lib/output-validator.ts`: ensures LLM outputs meet strict formatting and factual criteria.
- `src/lib/rag.ts`: Knowledge retrieval and web-search integration.

---

## 🛡️ License
Distributed under the **MIT License**. See `LICENSE` for more information.

---

### ❤️ Acknowledgments
Made with passion by **Rahul J**. 🚀
