# Jina AI Fetch Website

A standalone, 100% client-side TypeScript web studio for fetching, parsing, inspecting, chunking, diffing, and converting webpages, raw HTML, and documents into clean, LLM-ready Markdown, HTML, or plain text.

No backend server is required. The application runs entirely in the browser, calling the [Jina Reader API](https://r.jina.ai) directly with your **user-supplied Jina API key** (required) and optional BYOK keys for **Claude (Anthropic)**, **OpenAI**, **DeepSeek**, and **Kimi (Moonshot)**, bundling `marked` and `dompurify` locally, and persisting extraction history in IndexedDB.

---

## Table of Contents

- [Screenshots](#screenshots)
- [Architecture Overview](#architecture-overview)
- [Tech Stack & Project Structure](#tech-stack--project-structure)
- [Getting Started](#getting-started)
- [Deployment](#deployment)
- [Input Sources & Extraction Pipeline](#input-sources--extraction-pipeline)
- [Jina Reader API Integration](#jina-reader-api-integration)
- [Document Model, Quality Checks & Preview](#document-model-quality-checks--preview)
- [LLM Workflow Tools](#llm-workflow-tools)
- [Local History, Diffing & Shareable State](#local-history-diffing--shareable-state)
- [Security & Privacy Model](#security--privacy-model)
- [Keyboard Shortcuts](#keyboard-shortcuts)

---

## Screenshots

### Split View — Document Reader & Extraction Controls
![Split View — Document Reader and Extraction Controls](docs/screenshots/split-view-document.png)

### Multi-LLM Prompt Composer (`Prompt` Tab)
![Multi-LLM Prompt Composer and Demo Streaming Output](docs/screenshots/prompt-composer.png)

### Full-Width Output View
![Full-Width Output View](docs/screenshots/output-full-width.png)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Browser (Vite + TypeScript)                     │
│                                                                         │
│  ┌───────────────────────────┐       ┌───────────────────────────────┐  │
│  │  Input Panel (src/app.ts) │       │   Output Studio (src/app.ts)  │  │
│  │  • Single URL / Batch     │       │   • Outline & Section Filter  │  │
│  │  • Pasted HTML / Files    │       │   • Rendered / Sandboxed HTML │  │
│  │  • Cleaning & Jina Params │       │   • Raw / Links / Images      │  │
│  └─────────────┬─────────────┘       │   • Chunks (JSONL) / Prompt   │  │
│                │                     │   • Myers Diff / Export (.zip)│  │
│                ▼                     └───────────────▲───────────────┘  │
│  ┌───────────────────────────┐                       │                  │
│  │  Pure Helpers (src/lib.ts)│───────────────────────┘                  │
│  │  • Myers Line/Word Diff   │                                          │
│  │  • Chunk Packer & URLs    │       ┌───────────────────────────────┐  │
│  │  • Stored ZIP Writer      │       │  Browser Persistence          │  │
│  │  • IndexedDB Store        │◄─────►│  • IndexedDB (fetch-website)  │  │
│  └───────────────────────────┘       │  • localStorage (preferences) │  │
│                                      │  • sessionStorage (API keys)  │  │
└────────────────┬─────────────────────┴───────────────┬──────────────────┘
                 │ HTTPS (fetch + AbortController)     │ HTTPS (optional BYOK)
                 ▼                                     ▼
     https://r.jina.ai                      Claude / OpenAI / DeepSeek / Kimi
     (GET /<url> or POST /)                 (Prompt Runner & Token Counting)
```

Key architectural characteristics:

- **Zero backend**: All parsing, Markdown tokenization, HTML sanitization, chunking, ZIP archiving, and diffing happen client-side.
- **Bundled runtime dependencies**: `marked` (`^15.0.7`) and `dompurify` (`^3.2.4`) are bundled via Vite in `src/globals.ts` (with a fallback CDN script in `index.html`). Syntax highlighting (`highlight.js` v11.12.0) is lazy-loaded with Subresource Integrity (SRI) only when code blocks are present.
- **Pure-function core**: Algorithmic helpers (Myers diff, CRC32/ZIP encoder, chunk packer, URL/sitemap extractor, IndexedDB wrapper) are isolated with zero DOM dependencies in `src/lib.ts`.

---

## Tech Stack & Project Structure

- **Language**: TypeScript (`ES2022`, `strict: true`, `moduleResolution: bundler`)
- **Bundler**: Vite (`^6.0.7`)
- **Dependencies**: `marked` (`^15.0.7`), `dompurify` (`^3.2.4`)
- **Persistence**: IndexedDB, `localStorage`, `sessionStorage`, URL fragment state

```text
.
├── index.html          # Application shell, split-pane layout, drawers, and About <dialog>
├── netlify.toml        # Build configuration and SPA fallback rewrite (/* -> /index.html)
├── package.json        # Dependencies and npm scripts
├── tsconfig.json       # Strict TypeScript compiler configuration
├── vite.config.ts      # Vite dev server configuration (port 5173)
├── docs/
│   └── screenshots/    # UI screenshots embedded in README.md
└── src/
    ├── main.ts         # Entry point; imports CSS/modules and wires the About modal
    ├── globals.ts      # Bundles marked & DOMPurify onto window before app initialization
    ├── types.ts        # TypeScript interfaces (FetchStudioLibApi, Window globals)
    ├── lib.ts          # DOM-free utilities: Myers diff, ZIP writer, chunk packer, URL parser, IndexedDB store
    ├── app.ts          # Studio controller: Jina client, document model, quality diagnostics, search, batch, prompt, export
    ├── styles.css      # Monochrome frost full-width dark studio UI, reading themes, and responsive layout
    └── vite-env.d.ts   # Vite client type definitions
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+ and **npm**

### Local Development

```bash
npm install
npm run dev
```

Vite serves the app at `http://localhost:5173`.

### Available Scripts

| Command | Action |
| --- | --- |
| `npm run dev` | Starts the Vite development server on port `5173`. |
| `npm run typecheck` | Runs `tsc --noEmit` to validate TypeScript types. |
| `npm run build` | Runs `tsc --noEmit` and builds production static assets into `dist/`. |
| `npm run preview` | Serves the production build from `dist/` locally. |

---

## Deployment

The repository ships with `netlify.toml` configured for static hosting on Netlify:

```toml
[build]
  command = "npm run build"
  publish = "dist"

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

Because there is no server component, `dist/` can be deployed to any static host (Netlify, Cloudflare Pages, GitHub Pages, Vercel, S3, or opened locally via preview).

---

## Input Sources & Extraction Pipeline

The left input panel supports four source modes (`SOURCE_MODES`):

1. **Web page (`url`)**:
   - Normalises missing schemes to `https://` and validates with `new URL(...)`.
   - Sends `GET https://r.jina.ai/<encodeURIComponent(url)>`.
   - Includes clipboard paste, clear, visit link, and built-in live/demo sample URLs.
   - **Zero-Key Demo Mode**: Clicking **Try Demo** (in the header, key banner, empty state, or Samples dropdown) loads rich built-in test documents (`guide` and `release`) so you can explore the Outline rail, Preview/Raw views, Links/Images, Chunks (JSONL), Prompt Composer, simulated streaming LLM responses, and exports without entering any API keys.
2. **Batch (`batch`)**:
   - `extractUrls()` in `src/lib.ts` parses either sitemap XML (`<loc>...</loc>` with XML entity decoding) or free-form/line-delimited URLs and bare hostnames, preserving Wikipedia-style balanced parentheses while trimming trailing punctuation.
   - Deduplicates and validates `http:`/`https:` URLs up to **100 URLs** (`MAX_BATCH_URLS`).
   - Executes fetches with **concurrency 2** (`BATCH_CONCURRENCY`), up to **3 attempts** (`BATCH_ATTEMPTS`) with automatic retry backoff on rate limits.
   - Supports combined LLM-tagged copy, combined file download, or multi-file `.zip` export.
3. **HTML (`html`)**:
   - Accepts pasted HTML snippets plus an optional base URL for resolving relative links/images.
   - Sends `POST https://r.jina.ai/` with `Content-Type: application/json` and body `{ html }`.
4. **File (`file`)**:
   - Drag-and-drop or file picker up to **10 MB** (`MAX_UPLOAD_BYTES`).
   - **Documents** (`.pdf`, `.doc`, `.docx`, `.xls`, `.xlsx`, `.ppt`, `.pptx`): Base64-encoded and sent via `POST https://r.jina.ai/` as `{ pdf }` or `{ file }`, with optional `X-Page` range (e.g. `1-5, 8`, up to 35 pages).
   - **HTML files** (`.html`, `.htm`): Sent to Jina Reader via `{ html }`.
   - **Local Markdown / Plain text** (`.md`, `.markdown`, `.txt`): Loaded directly in-browser with zero network calls.

---

## Jina Reader API Integration

### Request Headers

All options in the Cleaning and Fetching accordions are snapshotted per request and mapped to Jina Reader HTTP headers (`buildHeaders()` in `src/app.ts`):

| UI Option | Header | Values / Behaviour |
| --- | --- | --- |
| Output Format | `X-Return-Format` | `markdown` \| `html` \| `text` |
| Timeout | `X-Timeout` | `1`–`180` seconds (default `15`) |
| Keep only (CSS selector) | `X-Target-Selector` | CSS selector string |
| Remove (CSS selector) | `X-Remove-Selector` | CSS selector string (quick-add chips for `nav`, `header`, `footer`, `aside`) |
| Wait for element | `X-Wait-For-Selector` | CSS selector string for JS-rendered pages |
| Images | `X-Retain-Images` | Sent when not `all`: `alt` \| `none` |
| Links | `X-Md-Link-Style` / `X-Retain-Links` | `end` → `X-Md-Link-Style: referenced`; `text` or `none` → `X-Retain-Links` |
| Remove overlays | `X-Remove-Overlay` | `true` when enabled |
| Max tokens | `X-Max-Tokens` | Integer `>= 500` (`MIN_MAX_TOKENS`), omitted when `0` |
| Reader engine | `X-Engine` | Sent when not `auto`: `browser` \| `direct` |
| Skip cache | `X-No-Cache` | `true` when enabled or during cache-bypass retry |
| Jina API key | `Authorization` | `Bearer <key>` (**required** for all Jina Reader requests) |
| File page range | `X-Page` | Optional page range string on document uploads |
| Summaries | `X-With-Links-Summary`, `X-With-Images-Summary` | Always `true` with `Accept: application/json` |

### Timeouts, Cancellation & Parsing

- **Abort & Superseding**: Every fetch uses an `AbortController`. Starting a new request immediately aborts any in-flight request (`superseded`).
- **Timeout Grace**: Browser-side abort fires at `X-Timeout * 1000 + 30000` ms (`CLIENT_TIMEOUT_GRACE_MS`) so Jina's own server-side page timeout can complete and return diagnostic details first.
- **Response Parsing (`parseReaderResponse`)**:
  - Primarily parses Jina's JSON envelope (`data.content` / `markdown` / `html` / `text`, `title`, `description`, `publishedTime`, `warning`, `usage.tokens`, `links`, `images`).
  - Falls back to `text/plain` preamble parsing (`Title:`, `URL Source:`, `Published Time:`, `Warning:`, `Description:`, `Content:`).
  - Strips trailing `Links/Buttons:` / `Images:` Markdown summary blocks from the body when structured summaries are present, and falls back to extracting links/images from `marked.lexer` tokens, `DOMParser`, or URL regexes when absent.

---

## Document Model, Quality Checks & Preview

### Section Model & Curation

For Markdown results, `buildDocModel()` uses `marked.lexer()` to split the document at top-level headings into a hierarchical section tree (`sections`, parent/child pointers, and token estimates).

- **Outline Rail**: Displays the heading hierarchy with scroll-spy highlighting (`Intersection`/scroll tracking) and per-section checkboxes.
- **Non-destructive Filtering**: Unchecking a section excludes it (and its subsections) from Copy, Export, Chunks, Prompt generation, and word/token stats, while dimming it in Raw view and collapsing it to an expandable placeholder in Preview.

### Automated Quality Diagnostics

`analyseQuality()` inspects every fetched result and surfaces actionable warning banners:

- **Bot check / Access block**: Matches `BOT_WALL_PATTERN` (e.g., Cloudflare/CAPTCHA/security check phrasing) in the first 4,000 characters when word count `< 500`, suggesting `X-Wait-For-Selector` or `X-No-Cache`.
- **Low content yield**: Flags results with `< 80` words, suggesting clearing an overly narrow `X-Target-Selector` or waiting for dynamic JS content.
- **Navigation-heavy extraction**: Flags Markdown documents with `>= 80` words where `linkTextRatio > 0.55`, offering a one-click retry with `nav, header, footer, aside` added to `X-Remove-Selector`.
- **Reader warnings**: Surfaces Jina's `warning` field with a cache-bypass retry action.

### Viewing, Reading & Search

- **Views**: Rendered Preview vs. Raw Source (with line numbers, toggleable line wrap, and lightweight inline URL/Markdown syntax colouring).
- **Reader Settings**: Theme (`Night`, `Paper`, `Sepia`), single typeface (`Inter`), font size (`14`–`22` px), line length (`Narrow`, `Medium`, `Full` — defaulting to `Full`), and inline image visibility (`Show` / `Hide`).
- **Links & Images Tabs**: Filterable tables/grids of deduplicated links and images extracted from the document or Jina summaries.
- **In-Document Search**: Debounced (`120` ms) incremental DOM text-node highlighter capped at `2,000` matches (`MAX_SEARCH_HIGHLIGHTS`) with match stepping.

---

## LLM Workflow Tools

### Token Estimation & Exact Provider Counting

- **Local Estimation**: Fast word/character-based token range estimation shown in the studio header and masthead.
- **Exact Counting (BYOK)**: Supported for **Claude (Anthropic)** via `POST https://api.anthropic.com/v1/messages/count_tokens` (`anthropic-dangerous-direct-browser-access: true`, `anthropic-version: 2023-06-01`) and **Kimi (Moonshot)** via `POST https://api.moonshot.ai/v1/tokenizers/estimate-token-count`. Results are cached in memory by `(provider, model, length, hash)`.

### Retrieval Chunking (`Chunks` tab)

`computeChunks()` + `Lib.packChunks()` produce RAG-ready chunks from the curated document:

1. Iterates included Markdown sections (or plain-text paragraphs for HTML/Text).
2. Splits sections exceeding the target token size (`250`, `500`, `1000`, or `2000`) at `marked.lexer` block boundaries, then line boundaries, then character slices (`splitOversized`).
3. Greedily packs consecutive units up to the token budget without crossing it, labelling each chunk with the heading path of the largest contributing unit.
4. Exports as **JSON Lines (`.jsonl`)** with `{ id, source, title, chunk, of, headings, tokens_estimate, text }`.

### Multi-LLM Prompt Composer & Runner (`Prompt` tab)

- **Supported LLM Providers (BYOK)**: Selected via fixed, read-only `Model` dropdowns synced between the left settings panel and the `Prompt` tab:
  - **Claude (Anthropic)**: `https://api.anthropic.com/v1/messages` (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`, `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-haiku-4-5`; SSE streaming, thinking/text deltas, input/output token usage)
  - **OpenAI**: `https://api.openai.com/v1/chat/completions` (`gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6-luna`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.4`, `gpt-5.4-mini`; SSE streaming + usage)
  - **DeepSeek**: `https://api.deepseek.com/chat/completions` (`deepseek-flash`, `deepseek-v4-pro` with reasoning display)
  - **Kimi (Moonshot)**: `https://api.moonshot.ai/v1/chat/completions` (`kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`, `kimi-k3`)
- Built-in templates: `Summarise`, `Extract key facts`, `Q&A flashcards`, `Translate`, `Ask a question`, and `Custom`.
- Supports dynamic variables: `{{title}}`, `{{url}}`, `{{question}}`, and `{{language}}`.
- Configurable ordering (`Document first, then instructions` or `Instructions first`) and optional `<document>` XML wrapper tags.
- Custom templates persist in `localStorage`; streamed responses render as sanitized Markdown with copy and stop controls.

### Copy, Export & ZIP Writer

Split-button Copy and Export menus support format-aware outputs:

| Format ID | Copy | Export | Description |
| --- | --- | --- | --- |
| `source` | Yes | Yes | Raw curated Markdown, HTML, or Plain text |
| `frontmatter` | Yes | Yes | Markdown prepended with YAML front matter (`title`, `source`, dates) |
| `llm` | Yes | Yes | Content wrapped in `<document>` tags with source & title metadata |
| `plain` | Yes | Yes | Stripped plain text with formatting and link URLs removed |
| `rich` | Yes | — | HTML clipboard payload for Docs, Word, or email |
| `page` | — | Yes | Standalone styled HTML document |
| `json` | — | Yes | Structured JSON containing content, sections, links, and images |
| `chunks` | — | Yes | JSON Lines (`.jsonl`) retrieval chunks |

Batch downloads use `Lib.createZip()`, a dependency-free ZIP archive writer implementing CRC-32 (`0xedb88320`) and stored-mode (`0`) local/central headers with UTF-8 filename flags (`0x0800`) and collision deduplication.

---

## Local History, Diffing & Shareable State

### IndexedDB History (`createHistoryStore`)

- Database: `fetch-website` (version `1`), with object stores `entries` (indexed by `byKey` and `byTime`) and `bodies`.
- Deduplicates consecutive identical fetches using FNV-1a content hashing (`fnv1a()`), incrementing a `checks` counter rather than duplicating storage.
- Capped at `200` entries (`HISTORY_LIMIT`) and skips saving bodies larger than `5 MB` (`MAX_HISTORY_CHARS`).
- Supports metadata filtering and full-body cursor search (`searchBodies()`).

### Snapshot Comparison (`Compare`)

- Implements **Myers O((N+M)D) diffing** (`diffSequences`, `diffLines`) with common prefix/suffix trimming and an edit budget (`maxEdits = 2000`).
- Paired delete/insert lines compute **word-level diffs** (`diffWords`, `maxEdits = 400`) when line similarity is at least 30%.
- `collapseRows()` collapses unchanged runs into expandable context gaps (`context = 3` lines).

### Shareable Hash URLs & Bookmarklet

- Active web-page fetches synchronize extraction parameters to the URL hash (`#url=...&format=...&keep=...&remove=...&wait=...&images=...&links=...&overlay=1&max=...&engine=...`), excluding secrets, cache flags, and timeouts.
- Includes a draggable browser **Bookmarklet** in the History drawer for one-click extraction of the active tab when hosted over HTTP/HTTPS.

---

## Security & Privacy Model

- **API Key Isolation**: Your Jina API key (`fetch-website:apiKey`) and LLM provider keys (`fetch-website:anthropicKey`, `fetch-website:openaiKey`, `fetch-website:deepseekKey`, `fetch-website:kimiKey`) are stored in `sessionStorage` by default and cleared when the tab closes, unless you explicitly enable *"Remember API keys on this device"* to persist them in `localStorage`. No API keys are bundled with the application; a user-supplied Jina API key is required for all Jina Reader requests.
- **Markdown Sanitization**: Rendered Markdown passes through `DOMPurify` with an `afterSanitizeAttributes` hook (`installSanitizerHooks`) that resolves relative URLs against the source URL, restricts links to `http:`, `https:`, `mailto:`, `tel:` (forcing `target="_blank" rel="noopener noreferrer"`), and restricts images to `http:`, `https:`, `data:` with `loading="lazy"` and `referrerpolicy="no-referrer"`.
- **HTML Preview Sandboxing**: HTML results render inside a sandboxed `<iframe>` via `srcdoc` with a strict Content Security Policy:
  `default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https: http:; font-src https: http: data:; media-src https: http:` — blocking all script execution, form submissions, and same-origin access.

---

## Keyboard Shortcuts

| Context | Shortcut | Action |
| --- | --- | --- |
| URL input | `Enter` | Fetch the entered URL |
| Document tabs | `ArrowLeft` / `ArrowRight` | Cycle between Document, Links, Images, Chunks, and Prompt tabs |
| Search input | `Enter` / `Shift+Enter` | Flush search or jump to next / previous match |
| Search input | `Escape` | Clear search query and highlights |
| Global | `Escape` | Layered dismiss: History drawer → Format menus → Reader settings → Narrow outline overlay → Cancel active fetch |
