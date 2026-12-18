// @ts-nocheck
/**
 * Fetch Website Studio — Application Logic
 * Standalone vanilla implementation of https://mikehiggins.me.uk/tools/fetch-website
 * Optimised for LLM extraction, scraping, and inspection.
 *
 * single-file.html is generated from this file by build.mjs. Edit here, then run `node build.mjs`.
 *
 * Sections in this file:
 *   Constants · DOM · State · Helpers · Layout · Input panel · Reader settings
 *   Reader API response parsing · Document model · Quality checks · Rendering
 *   Links & Images · Errors · Fetching · Output actions · Search · Scroll spy
 *   Resizer · Events · Init
 */

(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------------
  // Pure helpers (diff, ZIP, chunk packing, URL extraction, history store) live in lib.js.
  let Lib = window.FetchStudioLib || null;

  const STORAGE_KEY = 'fetch-website';
  const JINA_READER_ENDPOINT = 'https://r.jina.ai';

  const DEFAULT_SPLIT = 36;
  const DEFAULT_TIMEOUT = 15;
  const MIN_TIMEOUT = 1;
  const MAX_TIMEOUT = 180; // Jina Reader's documented maximum for X-Timeout
  // X-Timeout covers page loading on Jina's side; allow extra time for conversion and transfer
  // before the browser gives up on its own.
  const CLIENT_TIMEOUT_GRACE_MS = 30000;

  const MAX_SEARCH_HIGHLIGHTS = 2000;
  const SEARCH_DEBOUNCE_MS = 120;

  const NARROW_OUTPUT_PX = 760; // below this the outline becomes an overlay and Prompt stacks
  const TALL_TABLE_ROWS = 20;
  const HIGHLIGHT_MAX_CHARS = 20000; // skip syntax highlighting for very large code blocks
  const AUTODETECT_MAX_CHARS = 4000; // only guess the language of smaller blocks
  const AUTODETECT_MIN_RELEVANCE = 5;

  // Syntax highlighting loads lazily, only when a document contains code blocks.
  const HLJS_SRC = 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/highlight.min.js';
  const HLJS_INTEGRITY = 'sha384-wjfDDhOPPdjtva8vWBhWeVprSpmxisEu5aYT3q1JyACqXpdKpo3PWZTMVq24MBix';

  const FORMAT_LABELS = { markdown: 'Markdown', html: 'HTML', text: 'Plain text' };
  const FORMAT_EXTENSIONS = { markdown: 'md', html: 'html', text: 'txt' };
  const FORMAT_MIME_TYPES = { markdown: 'text/markdown', html: 'text/html', text: 'text/plain' };

  const DEFAULT_HEADER_META = 'URL to LLM-Optimised Markdown, HTML & Text';

  const READER_DEFAULTS = { theme: 'night', font: 'sans', size: 16, width: 'wide', images: 'show' };
  const READER_CHOICES = {
    theme: ['night', 'paper', 'sepia'],
    font: ['sans'],
    width: ['narrow', 'medium', 'wide'],
    images: ['show', 'hide'],
  };
  const READER_SIZE_MIN = 14;
  const READER_SIZE_MAX = 22;

  // Built-in test data so users can explore every studio feature without API keys.
  const DEMO_DOCUMENTS = {
    guide: {
      id: 'guide',
      url: 'https://docs.example.com/guides/context-engineering',
      title: 'Context Engineering & Structured Extraction Guide',
      description: 'How to convert noisy web pages into clean, deterministic Markdown chunks and structured LLM prompts.',
      publishedTime: '2026-11-12T10:00:00Z',
      links: [
        { text: 'Markdown specification', url: 'https://spec.commonmark.org/' },
        { text: 'Retrieval chunking patterns', url: 'https://docs.example.com/guides/chunking' },
        { text: 'HTML sanitization reference', url: 'https://docs.example.com/security/sanitization' },
        { text: 'Prompt template syntax', url: 'https://docs.example.com/prompts/templates' },
      ],
      images: [
        { alt: 'Pipeline diagram: URL extraction to chunked JSONL', url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#0d0d10"/><rect x="44" y="130" width="140" height="90" rx="10" fill="#17171b" stroke="rgba(255,255,255,0.2)"/><rect x="250" y="130" width="140" height="90" rx="10" fill="#17171b" stroke="rgba(123,208,255,0.45)"/><rect x="456" y="130" width="140" height="90" rx="10" fill="#17171b" stroke="rgba(78,222,163,0.45)"/><text x="114" y="180" fill="#fcfdff" font-family="sans-serif" font-size="16" text-anchor="middle">Raw HTML</text><text x="320" y="180" fill="#7bd0ff" font-family="sans-serif" font-size="16" text-anchor="middle">Clean Markdown</text><text x="526" y="180" fill="#4edea3" font-family="sans-serif" font-size="16" text-anchor="middle">JSONL Chunks</text><path d="M188 175h56M394 175h56" stroke="#a1a4a5" stroke-width="2"/></svg>') },
      ],
      content: `# Context Engineering & Structured Extraction Guide

Modern LLM pipelines perform significantly better when fed clean, hierarchically structured Markdown rather than raw HTML or unparsed DOM trees. Removing navigation chrome, cookie banners, and duplicate footers often cuts token usage by 45% to 70% while improving retrieval precision.

## Why Clean Markdown Beats Raw HTML

Raw webpages mix primary prose with sidebars, tracking scripts, inline SVGs, and boilerplate links. When embedded directly into vector stores or long-context prompts, that noise dilutes semantic similarity and wastes context budget.

### Key Signal-to-Noise Improvements

- **Strip chrome early**: Exclude \`nav, header, footer, aside\` selectors before generating embeddings.
- **Preserve heading hierarchy**: Keep \`H1\` through \`H3\` structure intact so retrieval chunks carry clear provenance.
- **Normalise links and images**: Move dense reference links to the bottom or strip decorative image URLs when only prose is needed.

## Section-Aware Chunking for Retrieval

Fixed character-window chunking frequently slices mid-sentence or mid-code-block. Splitting at Markdown heading boundaries first — and only subdividing oversized sections at paragraph or block boundaries — keeps each retrieval unit self-contained.

\`\`\`json
{
  "id": "context-engineering#1",
  "source": "https://docs.example.com/guides/context-engineering",
  "headings": ["Section-Aware Chunking for Retrieval"],
  "tokens_estimate": 248,
  "text": "Context Engineering & Structured Extraction Guide > Section-Aware Chunking..."
}
\`\`\`

### Choosing a Target Chunk Size

| Target Tokens | Best Use Case | Trade-off |
| --- | --- | --- |
| 250 tokens | High-precision FAQ & entity lookup | Less surrounding context per hit |
| 500 tokens | General RAG & documentation search | Balanced precision and recall |
| 1,000–2,000 tokens | Synthesis, code review & reasoning | Fewer chunks, broader context |

## Structuring Prompts with XML Boundaries

When combining retrieved documents with task instructions, place long reference documents above the instructions and wrap them in explicit \`<document>\` tags. This reduces instruction injection risk and helps models separate source facts from output formatting rules.

\`\`\`xml
<document title="Context Engineering Guide" source="https://docs.example.com/guides/context-engineering">
  ...curated Markdown sections...
</document>

Summarise the document in five bullet points using only facts from the source.
\`\`\`

## Next Steps

Use the **Outline** rail on the left to toggle sections on or off, inspect **Chunks** to preview JSONL splits, or open the **Prompt** tab to test templates directly against Claude, OpenAI, DeepSeek, or Kimi.`,
    },
    release: {
      id: 'release',
      url: 'https://changelog.example.com/v2-4-streaming',
      title: 'Platform v2.4: Streaming Responses & Multi-Provider Routing',
      description: 'Release notes covering SSE streaming, token accounting, and browser-direct BYOK execution.',
      publishedTime: '2026-12-04T14:30:00Z',
      links: [
        { text: 'SSE protocol specification', url: 'https://html.spec.whatwg.org/multipage/server-sent-events.html' },
        { text: 'Token counting endpoints', url: 'https://docs.example.com/api/tokens' },
      ],
      images: [],
      content: `# Platform v2.4: Streaming Responses & Multi-Provider Routing

Version 2.4 introduces unified Server-Sent Events (SSE) streaming across four model families, enabling side-by-side prompt evaluation directly inside the browser without proxy servers.

## Streaming Architecture

All chat completion calls share a single incremental SSE decoder. Incoming \`data:\` frames are parsed as UTF-8 chunks, appending text deltas and optional reasoning deltas on every animation frame.

\`\`\`ts
const response = await fetch(provider.chatUrl, {
  method: 'POST',
  headers,
  body: JSON.stringify({ model, stream: true, messages }),
  signal: controller.signal,
});
\`\`\`

### Supported Model Families

1. **Claude (Anthropic)**: Native \`/v1/messages\` streaming and exact \`/v1/messages/count_tokens\` support.
2. **OpenAI**: Standard \`/v1/chat/completions\` streaming with \`include_usage\` token reporting.
3. **DeepSeek**: Supports both \`deepseek-flash\` and \`deepseek-v4-pro\` with collapsible reasoning traces.
4. **Kimi (Moonshot)**: Supports \`/v1/chat/completions\` and Moonshot's tokenizer estimation endpoint.

## Security & Client Isolation

- API keys default to \`sessionStorage\` and clear automatically when the browser tab closes.
- All Markdown output passes through \`DOMPurify\` before rendering in the preview pane.
- HTML previews render inside a sandboxed \`iframe\` with \`default-src 'none'\` CSP restrictions.`,
    },
  };

  // Phrases that suggest a bot check or block page came back instead of the real content.
  const BOT_WALL_PATTERN = /\b(just a moment|checking (if the site connection is secure|your browser)|enable javascript and cookies|verify (that )?you are (a )?human|are you a robot|access denied|attention required|complete the security check|unusual traffic|request blocked|captcha)\b/i;

  // Supported LLM providers for prompt execution and token counting ("bring your own key").
  const ANTHROPIC_VERSION = '2023-06-01';
  const DEFAULT_LLM_PROVIDER = 'claude';
  const LLM_PROVIDERS = {
    claude: {
      id: 'claude',
      name: 'Claude (Anthropic)',
      shortName: 'Claude',
      keyStorage: 'anthropicKey',
      keyLabel: 'Anthropic API key (optional)',
      keyPlaceholder: 'sk-ant-...',
      endpointHost: 'api.anthropic.com',
      chatUrl: 'https://api.anthropic.com/v1/messages',
      countUrl: 'https://api.anthropic.com/v1/messages/count_tokens',
      defaultModel: 'claude-sonnet-5-5',
      models: [
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (claude-sonnet-5-5)', reasoning: true },
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (claude-opus-5-5)', reasoning: true },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (claude-haiku-5-5)', reasoning: false },
        { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (claude-fable-5-2)', reasoning: true },
        { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (claude-sonnet-4-6)', reasoning: true },
        { id: 'claude-opus-4-6', label: 'Claude Opus 4.6 (claude-opus-4-6)', reasoning: true },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (claude-haiku-4-5)', reasoning: false },
      ],
      supportsExactCount: true,
    },
    openai: {
      id: 'openai',
      name: 'OpenAI',
      shortName: 'OpenAI',
      keyStorage: 'openaiKey',
      keyLabel: 'OpenAI API key (optional)',
      keyPlaceholder: 'sk-...',
      endpointHost: 'api.openai.com',
      chatUrl: 'https://api.openai.com/v1/chat/completions',
      countUrl: null,
      defaultModel: 'gpt-6.2-sol',
      models: [
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (gpt-6.2-sol)', reasoning: true },
        { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (gpt-6.3-astra)', reasoning: true },
        { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol (gpt-6.1-sol)', reasoning: true },
        { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (gpt-6.1-terra)', reasoning: false },
        { id: 'gpt-6-luna', label: 'GPT-6 Luna (gpt-6-luna)', reasoning: false },
        { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol (gpt-5.6-sol)', reasoning: true },
        { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra (gpt-5.6-terra)', reasoning: false },
        { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna (gpt-5.6-luna)', reasoning: false },
        { id: 'gpt-5.4', label: 'GPT-5.4 (gpt-5.4)', reasoning: false },
        { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini (gpt-5.4-mini)', reasoning: false },
      ],
      supportsExactCount: false,
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek',
      shortName: 'DeepSeek',
      keyStorage: 'deepseekKey',
      keyLabel: 'DeepSeek API key (optional)',
      keyPlaceholder: 'sk-...',
      endpointHost: 'api.deepseek.com',
      chatUrl: 'https://api.deepseek.com/chat/completions',
      countUrl: null,
      defaultModel: 'deepseek-flash',
      models: [
        { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash (deepseek-flash)', reasoning: true },
        { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro (deepseek-v4-pro)', reasoning: true },
      ],
      supportsExactCount: false,
    },
    kimi: {
      id: 'kimi',
      name: 'Kimi (Moonshot)',
      shortName: 'Kimi',
      keyStorage: 'kimiKey',
      keyLabel: 'Kimi (Moonshot) API key (optional)',
      keyPlaceholder: 'sk-...',
      endpointHost: 'api.moonshot.ai',
      chatUrl: 'https://api.moonshot.ai/v1/chat/completions',
      countUrl: 'https://api.moonshot.ai/v1/tokenizers/estimate-token-count',
      defaultModel: 'kimi-k3.1-pro',
      models: [
        { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro (kimi-k3.1-pro)', reasoning: true },
        { id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro Highspeed (kimi-k3.1-pro-highspeed)', reasoning: true },
        { id: 'kimi-k3', label: 'Kimi K3 (kimi-k3)', reasoning: true },
      ],
      supportsExactCount: true,
    },
  };
  const DEFAULT_COUNT_MODEL = LLM_PROVIDERS[DEFAULT_LLM_PROVIDER].defaultModel;

  // Fetch options. Every non-default value shows as a chip under the Fetch button.
  const OPTION_DEFAULTS = {
    targetSelector: '',
    removeSelector: '',
    waitForSelector: '',
    images: 'all', // all | alt | none            -> X-Retain-Images
    links: 'inline', // inline | end | text | none -> X-Md-Link-Style / X-Retain-Links
    removeOverlay: false, //                       -> X-Remove-Overlay
    maxTokens: 0, // 0 = no limit, else >= 500     -> X-Max-Tokens
    timeout: DEFAULT_TIMEOUT,
    engine: 'auto', // auto | browser | direct     -> X-Engine
    noCache: false, //                             -> X-No-Cache
  };
  const OPTION_CHOICES = {
    images: ['all', 'alt', 'none'],
    links: ['inline', 'end', 'text', 'none'],
    engine: ['auto', 'browser', 'direct'],
  };
  const MIN_MAX_TOKENS = 500; // Jina's lower bound for X-Max-Tokens
  const BOILERPLATE_SELECTOR = 'nav, header, footer, aside';

  // Prompt templates. Wording is order-neutral ("the document") because the document can go
  // before or after the instructions. {{language}} and {{question}} add a field; {{title}} and
  // {{url}} fill in automatically.
  const PROMPT_TEMPLATES = [
    { id: 'summary', name: 'Summarise', text: 'Summarise the document in five to seven bullet points, then give a one-sentence takeaway. Use only information from the document, and say so if something important is unclear.' },
    { id: 'facts', name: 'Extract key facts', text: 'List the key facts in the document: names, dates, figures, claims and conclusions. Keep numbers exactly as written and note which section each fact comes from.' },
    { id: 'flashcards', name: 'Q&A flashcards', text: 'Write ten question-and-answer flashcards that test understanding of the document. Keep each answer to one or two sentences and base it only on the document.' },
    { id: 'translate', name: 'Translate', text: 'Translate the document into {{language}}. Keep the Markdown structure, links and code blocks exactly as they are, and translate only the prose.' },
    { id: 'question', name: 'Ask a question', text: 'Answer the question below using only the document. First quote the passages you rely on, then give your answer. If the document doesn’t contain the answer, say so.\n\nQuestion: {{question}}' },
    { id: 'custom', name: 'Custom', text: '' },
  ];
  const PROMPT_PREVIEW_HEAD_LINES = 8;
  const PROMPT_PREVIEW_TAIL_LINES = 3;

  // Copy and Export formats. Each applies to some result formats; some are copy- or export-only.
  const OUTPUT_FORMATS = [
    { id: 'source', copy: true, export: true, for: ['markdown', 'html', 'text'] },
    { id: 'frontmatter', name: 'Markdown with front matter', hint: 'YAML header with title, source and dates', copy: true, export: true, for: ['markdown'], ext: 'md', mime: 'text/markdown' },
    { id: 'llm', name: 'Tagged for an LLM', hint: 'Wrapped in <document> with its source and title', copy: true, export: true, for: ['markdown', 'html', 'text'], ext: 'txt', suffix: '-for-llm', mime: 'text/plain' },
    { id: 'plain', name: 'Plain text', hint: 'Formatting and link URLs removed', copy: true, export: true, for: ['markdown', 'html'], ext: 'txt', mime: 'text/plain' },
    { id: 'rich', name: 'Rich text', hint: 'For pasting into Docs, Word or email', copy: true, export: false, for: ['markdown', 'html'] },
    { id: 'page', name: 'Web page', hint: 'Standalone, readable HTML file', copy: false, export: true, for: ['markdown'], ext: 'html', mime: 'text/html' },
    { id: 'json', name: 'JSON with metadata', hint: 'Content, sections, links and images', copy: false, export: true, for: ['markdown', 'html', 'text'], ext: 'json', mime: 'application/json' },
    { id: 'chunks', name: 'Chunks for retrieval', hint: 'JSON Lines, one chunk per line (see the Chunks tab)', copy: false, export: true, for: ['markdown', 'html', 'text'], ext: 'jsonl', mime: 'application/x-ndjson' },
  ];

  // Phase 3: sources, history, batch, chunks
  const SOURCE_MODES = ['url', 'batch', 'html', 'file'];
  const SOURCE_TITLES = { url: 'Target URL', batch: 'Batch', html: 'Paste HTML', file: 'Upload file' };
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  const DOCUMENT_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'];
  const LOCAL_TEXT_EXTENSIONS = { md: 'markdown', markdown: 'markdown', txt: 'text' };
  const HTML_EXTENSIONS = ['html', 'htm'];
  const MAX_BATCH_URLS = 100;
  const BATCH_CONCURRENCY = 2;
  const BATCH_ATTEMPTS = 3;
  const HISTORY_LIMIT = 200;
  const MAX_HISTORY_CHARS = 5 * 1024 * 1024;
  const CHUNK_SIZES = [250, 500, 1000, 2000];
  // Shareable links carry the extraction recipe (not timeout, cache or keys).
  const SHARE_OPTION_PARAMS = ['keep', 'remove', 'wait', 'images', 'links', 'overlay', 'max', 'engine'];

  const HTTP_PROTOCOLS = ['http:', 'https:'];
  const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];
  const IMAGE_PROTOCOLS = ['http:', 'https:', 'data:'];

  // ---------------------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------------------
  const $id = (id) => document.getElementById(id);
  const elements = {};
  function populateElements() {
    Object.assign(elements, {
      // Header & Views
      headerMeta: $id('header-meta'),
      btnHistory: $id('btn-history'),
      historyCount: $id('history-count'),
      viewSplitBtn: $id('view-split-btn'),
      viewInputBtn: $id('view-input-btn'),
      viewOutputBtn: $id('view-output-btn'),
      statusToast: $id('status-toast'),

      // Workspace & Resizer
      workspace: $id('workspace'),
      panelInput: $id('panel-input'),
      panelOutput: $id('panel-output'),
      resizer: $id('resizer'),

      // Input Controls
      panelInputTitle: $id('panel-input-title'),
      urlTools: $id('url-tools'),
      sourceModeButtons: document.querySelectorAll('[data-source-mode]'),
      sourceSections: { url: $id('source-url'), batch: $id('source-batch'), html: $id('source-html'), file: $id('source-file') },
      batchInput: $id('batch-input'),
      batchSummary: $id('batch-summary'),
      htmlInput: $id('html-input'),
      htmlBaseInput: $id('html-base-input'),
      fileDrop: $id('file-drop'),
      fileInput: $id('file-input'),
      btnChooseFile: $id('btn-choose-file'),
      fileInfo: $id('file-info'),
      filePagesGroup: $id('file-pages-group'),
      filePagesInput: $id('file-pages-input'),
      urlInput: $id('url-input'),
      urlLengthTag: $id('url-length-tag'),
      urlVisitLink: $id('url-visit-link'),
      btnPaste: $id('btn-paste'),
      sampleSelect: $id('sample-select'),
      btnClearUrl: $id('btn-clear-url'),
      formatButtons: document.querySelectorAll('.format-btn'),
      formatHint: $id('format-hint'),
      btnFetch: $id('btn-fetch'),
      btnFetchText: $id('btn-fetch-text'),
      btnTryDemo: $id('btn-try-demo'),
      btnBannerDemo: $id('btn-banner-demo'),
      btnEmptyDemo: $id('btn-empty-demo'),
      jinaKeyBanner: $id('jina-key-banner'),
      btnFocusJinaKey: $id('btn-focus-jina-key'),
      emptyKeyNote: $id('empty-key-note'),
      btnEmptyEnterKey: $id('btn-empty-enter-key'),

      // Fetch options
      backLink: $id('back-link'),
      optionChips: $id('option-chips'),
      optionsEmpty: $id('options-empty'),
      btnResetOptions: $id('btn-reset-options'),
      cleaningToggle: $id('cleaning-toggle'),
      cleaningBody: $id('cleaning-body'),
      advancedToggle: $id('advanced-toggle'),
      advancedBody: $id('advanced-body'),
      targetSelectorInput: $id('target-selector-input'),
      removeSelectorInput: $id('remove-selector-input'),
      maxTokensInput: $id('max-tokens-input'),
      removeOverlayInput: $id('remove-overlay-input'),
      waitSelectorInput: $id('wait-selector-input'),
      timeoutInput: $id('timeout-input'),
      engineSelect: $id('engine-select'),
      noCacheInput: $id('no-cache-input'),
      apiKeyInput: $id('api-key-input'),
      btnToggleJinaKey: $id('btn-toggle-jina-key'),
      llmProviderButtons: document.querySelectorAll('[data-llm-provider]'),
      llmKeyLabel: $id('llm-key-label'),
      savedKeysHint: $id('saved-keys-hint'),
      llmKeyInput: $id('llm-key-input'),
      btnToggleLlmKey: $id('btn-toggle-llm-key'),
      llmKeyHelp: $id('llm-key-help'),
      countModelInput: $id('count-model-input'),
      llmModelHelp: $id('llm-model-help'),
      rememberKeysInput: $id('remember-keys-input'),
      apiStatus: $id('api-status'),
      apiStatusText: $id('api-status-text'),

      // Output header
      searchWrap: $id('search-wrap'),
      searchInput: $id('search-input'),
      searchCount: $id('search-count'),
      searchPrevBtn: $id('search-prev-btn'),
      searchNextBtn: $id('search-next-btn'),
      btnCopy: $id('btn-copy'),
      btnCopyMenu: $id('btn-copy-menu'),
      copyMenu: $id('copy-menu'),
      btnExport: $id('btn-export'),
      btnExportMenu: $id('btn-export-menu'),
      exportMenu: $id('export-menu'),
      btnClearOutput: $id('btn-clear-output'),
      btnShare: $id('btn-share'),

      // Document toolbar
      docToolbar: $id('doc-toolbar'),
      tabDocument: $id('tab-document'),
      tabLinks: $id('tab-links'),
      tabImages: $id('tab-images'),
      tabPrompt: $id('tab-prompt'),
      tabChunks: $id('tab-chunks'),
      btnBackToBatch: $id('btn-back-to-batch'),
      backToBatchLabel: $id('back-to-batch-label'),
      linksCount: $id('links-count'),
      imagesCount: $id('images-count'),
      btnOutline: $id('btn-outline'),
      outputViewToggle: $id('output-view-toggle'),
      togglePreview: $id('toggle-preview'),
      toggleRaw: $id('toggle-raw'),
      btnWrap: $id('btn-wrap'),
      btnReaderSettings: $id('btn-reader-settings'),
      readerSettings: $id('reader-settings'),
      readerSizeValue: $id('reader-size-value'),

      // Error Banner (output panel)
      outputError: $id('output-error'),
      errorTitle: $id('error-title'),
      errorHint: $id('error-hint'),
      errorDetail: $id('error-detail'),
      errorStale: $id('error-stale'),
      btnRetry: $id('btn-retry'),
      btnDismissError: $id('btn-dismiss-error'),

      // Output states
      emptyState: $id('empty-state'),
      loadingState: $id('loading-state'),
      loadingText: $id('loading-text'),
      loadingElapsed: $id('loading-elapsed'),
      btnCancelFetch: $id('btn-cancel-fetch'),

      // Output content
      outputContent: $id('output-content'),
      docLayout: $id('doc-layout'),
      outline: $id('outline'),
      outlineSummary: $id('outline-summary'),
      btnIncludeAll: $id('btn-include-all'),
      outlineList: $id('outline-list'),
      readerScroll: $id('reader-scroll'),
      reader: $id('reader'),
      masthead: $id('doc-masthead'),
      notices: $id('doc-notices'),
      markdownPreview: $id('markdown-preview'),
      htmlPreview: $id('html-preview'),
      rawPre: $id('raw-pre'),
      linksView: $id('links-view'),
      imagesView: $id('images-view'),

      // Chunks tab, batch and compare screens
      chunksView: $id('chunks-view'),
      chunksSummary: $id('chunks-summary'),
      chunkSize: $id('chunk-size'),
      chunkHeadings: $id('chunk-headings'),
      chunkList: $id('chunk-list'),
      batchView: $id('batch-view'),
      compareView: $id('compare-view'),
      bookmarkletLinks: document.querySelectorAll('.bookmarklet-link'),
      bookmarkletLocal: document.querySelector('.bookmarklet-local'),

      // History drawer
      historyDrawer: $id('history-drawer'),
      historyBackdrop: $id('history-backdrop'),
      btnCloseHistory: $id('btn-close-history'),
      historySearch: $id('history-search'),
      historySearchBodies: $id('history-search-bodies'),
      historySummary: $id('history-summary'),
      historyUnavailable: $id('history-unavailable'),
      historyList: $id('history-list'),
      historyEnabled: $id('history-enabled'),
      btnClearHistory: $id('btn-clear-history'),

      // Prompt tab
      promptView: $id('prompt-view'),
      promptTemplate: $id('prompt-template'),
      promptProvider: $id('prompt-provider'),
      promptModel: $id('prompt-model'),
      promptInstructions: $id('prompt-instructions'),
      btnPromptReset: $id('btn-prompt-reset'),
      promptLanguageField: $id('prompt-language-field'),
      promptLanguage: $id('prompt-language'),
      promptQuestionField: $id('prompt-question-field'),
      promptQuestion: $id('prompt-question'),
      promptXml: $id('prompt-xml'),
      promptSaveName: $id('prompt-save-name'),
      btnPromptSave: $id('btn-prompt-save'),
      btnPromptDelete: $id('btn-prompt-delete'),
      promptTokens: $id('prompt-tokens'),
      btnCountPrompt: $id('btn-count-prompt'),
      btnCopyPrompt: $id('btn-copy-prompt'),
      btnRunPrompt: $id('btn-run-prompt'),
      promptPreview: $id('prompt-preview'),
      promptXmlTag: $id('prompt-xml-tag'),
      promptResponseWrap: $id('prompt-response-wrap'),
      promptResponseTitle: $id('prompt-response-title'),
      promptResponseUsage: $id('prompt-response-usage'),
      btnCopyResponse: $id('btn-copy-response'),
      btnClearResponse: $id('btn-clear-response'),
      promptResponseReasoningWrap: $id('prompt-response-reasoning-wrap'),
      promptResponseReasoning: $id('prompt-response-reasoning'),
      promptResponseBody: $id('prompt-response-body'),

      // Footer
      outputSource: $id('output-source'),
      outputStats: $id('output-stats'),
    });
  }
  populateElements();

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    url: readStorage('url') || '',
    format: normaliseFormat(readStorage('format')),
    options: loadOptions(),
    rememberKeys: loadRememberKeys(),
    keys: { jina: '', claude: '', openai: '', deepseek: '', kimi: '' }, // filled in init from session or local storage
    llmProvider: normaliseLlmProvider(readStorage('llmProvider')),
    llmModels: loadLlmModels(),
    countModel: DEFAULT_COUNT_MODEL,
    promptRun: {
      running: false,
      controller: null,
      providerId: '',
      model: '',
      text: '',
      reasoning: '',
      error: '',
      usage: null,
    },
    copyFormat: readStorage('copyFormat') || 'source',
    exportFormat: readStorage('exportFormat') || 'source',
    prompt: loadPromptSettings(),
    savedTemplates: loadSavedTemplates(),
    tokenCounts: new Map(), // exact counts, keyed by model + content hash
    countsInFlight: new Set(),
    viewMode: 'split', // 'split' | 'input' | 'output'
    outputView: 'preview', // 'preview' | 'raw' (preview = rendered Markdown, or sandboxed page for HTML)
    activeTab: 'document', // 'document' | 'links' | 'images' | 'chunks' | 'prompt'
    screen: 'document', // 'document' | 'batch' | 'compare'
    sourceMode: SOURCE_MODES.includes(readStorage('sourceMode')) ? readStorage('sourceMode') : 'url',
    batchText: '',
    batchParse: null, // cached extractUrls() for batchText
    htmlInput: '',
    htmlBase: '',
    file: null, // { name, size, kind: 'document' | 'html' | 'local', ... }
    lastPayload: null, // last request, for Try again
    batch: null,
    batchSeq: 0,
    compare: null,
    earlierCopies: [], // other saved copies of the current page
    history: {
      store: Lib ? Lib.createHistoryStore() : null,
      available: false,
      enabled: readStorage('historyEnabled') !== 'false',
      entries: [],
      query: '',
      searchBodies: false,
      bodyMatches: null,
      open: false,
      confirmClear: null,
    },
    chunk: {
      size: CHUNK_SIZES.includes(Number(readStorage('chunkSize'))) ? Number(readStorage('chunkSize')) : 500,
      headings: readStorage('chunkHeadings') !== 'false',
    },
    chunkCache: null,
    splitPercent: parseSplit(readStorage('splitPercent')),

    // Presentation preferences
    reader: loadReaderSettings(),
    railOpen: readStorage('railOpen') !== 'false',
    railOverlayOpen: false,
    rawWrap: readStorage('rawWrap') !== 'false',
    isNarrow: false,

    // Fetching
    isLoading: false,
    request: null, // { id, controller, timer, reason, url, startedAt }
    requestSeq: 0,
    lastAttemptUrl: null,
    loadingTicker: null,

    // The last successful fetch. Its format and URL belong to the content, not to the
    // current form controls, so changing the format selector never relabels it.
    result: null,
    model: null, // section model for Markdown results
    excluded: new Set(), // section ids left out of copy and export
    exclusionVersion: 0,
    curatedCache: null,
    error: null, // { title, hint, detail }
    renderSeq: 0,

    // Search
    searchQuery: '',
    searchMatches: [],
    searchTruncated: false,
    activeMatchIndex: 0,
    activeMark: null,
    searchTimer: null,

    // Links tab
    linksFilter: '',

    scrollSpyFrame: 0,
    toastTimer: null,
  };

  // URL currently being sanitised, so the DOMPurify hook can resolve relative links.
  let sanitizeBaseUrl = null;
  let highlighterPromise = null;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function readStorage(key) {
    try {
      return localStorage.getItem(`${STORAGE_KEY}:${key}`);
    } catch {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      if (value === null || value === undefined || value === '') {
        localStorage.removeItem(`${STORAGE_KEY}:${key}`);
      } else {
        localStorage.setItem(`${STORAGE_KEY}:${key}`, value);
      }
    } catch {
      // Ignore quota and privacy-mode errors
    }
  }

  function parseSplit(storedVal) {
    if (storedVal) {
      const val = parseFloat(storedVal);
      if (!Number.isNaN(val) && val >= 20 && val <= 80) return val;
    }
    return DEFAULT_SPLIT;
  }

  function normaliseFormat(format) {
    return Object.prototype.hasOwnProperty.call(FORMAT_LABELS, format) ? format : 'markdown';
  }

  function loadReaderSettings() {
    let saved = {};
    try {
      saved = JSON.parse(readStorage('reader') || '{}') || {};
    } catch {
      saved = {};
    }
    const settings = { ...READER_DEFAULTS };
    Object.keys(READER_CHOICES).forEach((key) => {
      if (READER_CHOICES[key].includes(saved[key])) settings[key] = saved[key];
    });
    const size = Number(saved.size);
    if (Number.isFinite(size)) settings.size = clamp(Math.round(size), READER_SIZE_MIN, READER_SIZE_MAX);
    return settings;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function readJson(key, fallback) {
    try {
      const value = JSON.parse(readStorage(key) || 'null');
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  // Validates stored options so a bad or outdated value can never reach a request.
  function normaliseOptions(raw) {
    const o = { ...OPTION_DEFAULTS };
    if (!raw || typeof raw !== 'object') return o;
    ['targetSelector', 'removeSelector', 'waitForSelector'].forEach((key) => {
      if (typeof raw[key] === 'string') o[key] = raw[key].trim();
    });
    Object.keys(OPTION_CHOICES).forEach((key) => {
      if (OPTION_CHOICES[key].includes(raw[key])) o[key] = raw[key];
    });
    o.removeOverlay = raw.removeOverlay === true;
    o.noCache = raw.noCache === true;
    const maxTokens = Math.round(Number(raw.maxTokens));
    o.maxTokens = Number.isFinite(maxTokens) && maxTokens > 0 ? Math.max(MIN_MAX_TOKENS, maxTokens) : 0;
    const timeout = Math.round(Number(raw.timeout));
    o.timeout = Number.isFinite(timeout) && timeout > 0 ? clamp(timeout, MIN_TIMEOUT, MAX_TIMEOUT) : DEFAULT_TIMEOUT;
    return o;
  }

  function loadOptions() {
    const saved = readJson('options', null);
    if (saved) return normaliseOptions(saved);
    // Earlier versions stored only the target selector, under its own key.
    return normaliseOptions({ targetSelector: readStorage('targetSelector') || '' });
  }

  function saveOptions() {
    const changed = {};
    Object.keys(OPTION_DEFAULTS).forEach((key) => {
      if (state.options[key] !== OPTION_DEFAULTS[key]) changed[key] = state.options[key];
    });
    writeStorage('options', Object.keys(changed).length ? JSON.stringify(changed) : null);
    writeStorage('targetSelector', null); // retire the old key
  }

  function normaliseLlmProvider(id) {
    return Object.prototype.hasOwnProperty.call(LLM_PROVIDERS, id) ? id : DEFAULT_LLM_PROVIDER;
  }

  function findProviderModel(provider, modelId) {
    if (!provider || !Array.isArray(provider.models)) return null;
    const trimmed = (modelId || '').trim();
    return provider.models.find((entry) => entry.id === trimmed) || null;
  }

  function normaliseModelForProvider(provider, modelId) {
    const match = findProviderModel(provider, modelId);
    return match ? match.id : provider.defaultModel;
  }

  function loadLlmModels() {
    const saved = readJson('llmModels', {});
    const models = saved && typeof saved === 'object' ? { ...saved } : {};
    const legacyModel = readStorage('countModel');
    if (legacyModel && !models.claude) models.claude = legacyModel;
    Object.values(LLM_PROVIDERS).forEach((provider) => {
      models[provider.id] = normaliseModelForProvider(provider, models[provider.id]);
    });
    return models;
  }

  function activeProvider() {
    return LLM_PROVIDERS[normaliseLlmProvider(state.llmProvider)];
  }

  function activeCountModel() {
    if (elements.promptXmlTag) elements.promptXmlTag.textContent = state.prompt.xml ? 'XML Structured' : 'Plain Text';
    const provider = activeProvider();
    return normaliseModelForProvider(provider, state.llmModels[provider.id]);
  }

  // API keys stay in this tab's session unless the user asks to remember them.
  function loadRememberKeys() {
    const stored = readStorage('rememberKeys');
    if (stored !== null) return stored === 'true';
    return Boolean(readStorage('apiKey'));
  }

  function sessionGet(key) {
    try {
      return sessionStorage.getItem(`${STORAGE_KEY}:${key}`);
    } catch {
      return null;
    }
  }

  function sessionSet(key, value) {
    try {
      if (value) sessionStorage.setItem(`${STORAGE_KEY}:${key}`, value);
      else sessionStorage.removeItem(`${STORAGE_KEY}:${key}`);
    } catch {
      // ignore
    }
  }

  function readSecret(key) {
    return sessionGet(key) || readStorage(key) || '';
  }

  function writeSecret(key, value) {
    const trimmed = (value || '').trim();
    if (state.rememberKeys) {
      writeStorage(key, trimmed || null);
      sessionSet(key, null);
    } else {
      sessionSet(key, trimmed || null);
      writeStorage(key, null);
    }
  }

  function loadPromptSettings() {
    const saved = readJson('prompt', {});
    return {
      templateId: typeof saved.templateId === 'string' ? saved.templateId : 'summary',
      order: saved.order === 'instructions-first' ? 'instructions-first' : 'doc-first',
      xml: saved.xml !== false,
      language: typeof saved.language === 'string' && saved.language.trim() ? saved.language : 'Spanish',
      question: '',
      instructions: null, // null = use the template's text
    };
  }

  function savePromptSettings() {
    const { templateId, order, xml, language } = state.prompt;
    writeStorage('prompt', JSON.stringify({ templateId, order, xml, language }));
  }

  function loadSavedTemplates() {
    const saved = readJson('promptTemplates', []);
    return Array.isArray(saved)
      ? saved.filter((t) => t && typeof t.name === 'string' && typeof t.text === 'string').map((t) => ({ id: `saved:${t.name}`, name: t.name, text: t.text, saved: true }))
      : [];
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[m]));
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function truncate(str, max) {
    return str.length > max ? `${str.slice(0, max - 1)}…` : str;
  }

  function asString(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function displayHost(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  }

  function formatCount(n) {
    return Number(n).toLocaleString();
  }

  // 940 → "940", 1234 → "1.2k", 25300 → "25k"
  function formatCompact(n) {
    if (n < 1000) return String(n);
    if (n < 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return `${Math.round(n / 1000)}k`;
  }

  function plural(n, one, many) {
    return `${formatCount(n)} ${n === 1 ? one : many}`;
  }

  // Token estimates are a range, not a number. Latin-script text runs at roughly three to four
  // characters per token across current tokenizers (newer Claude tokenizers sit at the high
  // end); Chinese, Japanese and Korean run at about one token per character or more.
  const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
  function estimateTokenRange(text) {
    const value = text || '';
    const cjk = (value.match(CJK_PATTERN) || []).length;
    const rest = value.length - cjk;
    return { low: Math.round(rest / 4 + cjk * 0.8), high: Math.round(rest / 3 + cjk * 1.5) };
  }

  // A single central figure, used for relative measures such as the outline's share bars.
  function estimateTokens(text) {
    const { low, high } = estimateTokenRange(text);
    return Math.round((low + high) / 2);
  }

  function formatTokenRange(range, compact = false) {
    const fmt = compact ? formatCompact : formatCount;
    if (range.high <= 0) return '0';
    if (range.low === range.high) return fmt(range.low);
    return `${fmt(range.low)}–${fmt(range.high)}`;
  }

  // FNV-1a: a quick, stable fingerprint for caching exact token counts.
  function hashString(text) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  function fillPlaceholders(template, values) {
    return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match));
  }

  // Human-readable labels for every non-default fetch option (chips and the masthead).
  function describeOptions(o) {
    const items = [];
    if (o.targetSelector) items.push({ key: 'targetSelector', label: `Keep only ${o.targetSelector}` });
    if (o.removeSelector) items.push({ key: 'removeSelector', label: `Remove ${o.removeSelector}` });
    if (o.images === 'alt') items.push({ key: 'images', label: 'Images as alt text' });
    if (o.images === 'none') items.push({ key: 'images', label: 'No images' });
    if (o.links === 'end') items.push({ key: 'links', label: 'Links listed at end' });
    if (o.links === 'text') items.push({ key: 'links', label: 'Link text only' });
    if (o.links === 'none') items.push({ key: 'links', label: 'No links' });
    if (o.removeOverlay) items.push({ key: 'removeOverlay', label: 'Pop-ups removed' });
    if (o.maxTokens) items.push({ key: 'maxTokens', label: `Max ${formatCount(o.maxTokens)} tokens` });
    if (o.waitForSelector) items.push({ key: 'waitForSelector', label: `Wait for ${o.waitForSelector}` });
    if (o.timeout !== DEFAULT_TIMEOUT) items.push({ key: 'timeout', label: `Timeout ${o.timeout} s` });
    if (o.engine === 'browser') items.push({ key: 'engine', label: 'Browser engine' });
    if (o.engine === 'direct') items.push({ key: 'engine', label: 'Direct engine' });
    if (o.noCache) items.push({ key: 'noCache', label: 'Skip cache' });
    return items;
  }

  function formatDateTime(date) {
    try {
      return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return date.toISOString();
    }
  }

  // "40 seconds ago", "3 hours ago", then a date: copies of a page are often minutes apart.
  function timeAgo(date) {
    const seconds = Math.round((Date.now() - date.getTime()) / 1000);
    if (seconds < 10) return 'a moment ago';
    if (seconds < 60) return `${seconds} seconds ago`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes === 1 ? 'a minute ago' : `${minutes} minutes ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
    return formatDateTime(date);
  }

  // Two moments, with seconds shown if they fall in the same minute.
  function formatMoments(a, b) {
    const sameMinute = Math.floor(a.getTime() / 60000) === Math.floor(b.getTime() / 60000);
    const format = (date) => (sameMinute ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : formatDateTime(date));
    return [format(a), format(b)];
  }

  function formatPublished(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    try {
      return date.toLocaleDateString(undefined, { dateStyle: 'long' });
    } catch {
      return value;
    }
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.entries(attrs).forEach(([key, value]) => {
        if (value === null || value === undefined || value === false) return;
        if (key === 'className') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key === 'style') Object.entries(value).forEach(([prop, v]) => node.style.setProperty(prop, v));
        else node.setAttribute(key, value === true ? '' : value);
      });
    }
    children.flat().forEach((child) => {
      if (child === null || child === undefined || child === false) return;
      node.append(child instanceof Node ? child : String(child));
    });
    return node;
  }

  // Resolve a URL from the scraped document against the page it came from, so relative
  // links and images point at the original site rather than at this app.
  function resolveDocumentUrl(value, baseUrl, allowedProtocols) {
    if (!value || typeof value !== 'string') return null;
    try {
      const resolved = new URL(value.trim(), baseUrl);
      return allowedProtocols.includes(resolved.protocol) ? resolved.href : null;
    } catch {
      return null;
    }
  }

  function csvCell(value) {
    const text = String(value).replace(/\s+/g, ' ').trim();
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through to the legacy path (e.g. some file:// contexts)
    }
    try {
      const area = el('textarea', { readonly: true, style: { position: 'fixed', opacity: '0', top: '0', left: '0' } });
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Toast
  // ---------------------------------------------------------------------------
  function showStatus(text, tone = 'ok') {
    if (!elements.statusToast) return;
    clearTimeout(state.toastTimer);
    elements.statusToast.textContent = text;
    elements.statusToast.className = `status-toast ${tone}`;
    state.toastTimer = setTimeout(() => {
      elements.statusToast.className = 'status-toast hidden';
    }, tone === 'error' ? 5000 : 2500);
  }

  // ---------------------------------------------------------------------------
  // Statistics
  // ---------------------------------------------------------------------------
  function calculateStats(text) {
    if (!text) return { chars: 0, words: 0, tokens: 0, tokenRange: { low: 0, high: 0 }, readTime: 0 };
    const chars = text.length;
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    const tokenRange = estimateTokenRange(text);
    const tokens = Math.round((tokenRange.low + tokenRange.high) / 2);
    const readTime = Math.max(1, Math.round(words / 200));
    return { chars, words, tokens, tokenRange, readTime };
  }

  // ---------------------------------------------------------------------------
  // Layout: split & view modes
  // ---------------------------------------------------------------------------
  function applySplit(percent) {
    state.splitPercent = clamp(percent, 20, 80);
    if (state.viewMode === 'split') {
      elements.panelInput.style.width = `calc(${state.splitPercent}% - 4px)`;
    }
    writeStorage('splitPercent', Math.abs(state.splitPercent - DEFAULT_SPLIT) < 0.5 ? null : state.splitPercent.toFixed(2));
  }

  function setViewMode(mode) {
    state.viewMode = mode;
    [elements.viewSplitBtn, elements.viewInputBtn, elements.viewOutputBtn].forEach((btn) => {
      const active = btn.dataset.view === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    if (mode === 'split') {
      elements.panelInput.classList.remove('hidden');
      elements.panelInput.style.width = `calc(${state.splitPercent}% - 4px)`;
      elements.resizer.classList.remove('hidden');
      elements.panelOutput.classList.remove('hidden');
      elements.panelOutput.style.width = '';
    } else if (mode === 'input') {
      elements.panelInput.classList.remove('hidden');
      elements.panelInput.style.width = '100%';
      elements.resizer.classList.add('hidden');
      elements.panelOutput.classList.add('hidden');
    } else if (mode === 'output') {
      elements.panelInput.classList.add('hidden');
      elements.resizer.classList.add('hidden');
      elements.panelOutput.classList.remove('hidden');
      elements.panelOutput.style.width = '100%';
    }
  }

  // ---------------------------------------------------------------------------
  // Input panel
  // ---------------------------------------------------------------------------
  function updateUrlUI() {
    const trimmed = state.url.trim();
    elements.urlInput.value = state.url;
    elements.urlLengthTag.textContent = trimmed.length > 0 ? `${trimmed.length} chars` : 'empty';
    elements.btnClearUrl.disabled = trimmed.length === 0;

    if (trimmed.length > 0) {
      elements.urlVisitLink.classList.remove('hidden');
      elements.urlVisitLink.href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    } else {
      elements.urlVisitLink.classList.add('hidden');
      elements.urlVisitLink.href = '#';
    }
    writeStorage('url', trimmed);
    updateFetchButton();
  }

  function updateFormatUI(format) {
    state.format = normaliseFormat(format);
    elements.formatButtons.forEach((btn) => {
      const active = btn.dataset.format === state.format;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    writeStorage('format', state.format);
    // Changing the format affects the *next* fetch only. The current result keeps its own format.
    updateFetchButton();
    updateFormatHint();
  }

  function formatMismatch() {
    return Boolean(state.result && state.result.format !== state.format);
  }

  function updateFetchButton() {
    const btn = elements.btnFetch;
    if (state.isLoading) {
      btn.disabled = false;
      btn.classList.add('is-busy');
      elements.btnFetchText.textContent = 'Cancel';
      btn.title = 'Cancel the current fetch (Esc)';
      return;
    }
    const mode = state.sourceMode;
    const batchRunning = Boolean(state.batch && state.batch.running);
    btn.classList.toggle('is-busy', mode === 'batch' && batchRunning);
    btn.title = '';
    const missingKey = !hasJinaKey();
    let label;
    let enabled;
    if (mode === 'batch') {
      const count = Math.min(batchParse().urls.length, MAX_BATCH_URLS);
      label = batchRunning ? 'Stop batch' : (count ? `Fetch ${plural(count, 'page', 'pages')}` : 'Fetch pages');
      enabled = batchRunning || (count > 0 && !missingKey);
    } else if (mode === 'html') {
      label = 'Convert HTML';
      enabled = state.htmlInput.trim().length > 0 && !missingKey;
    } else if (mode === 'file') {
      const { file } = state;
      label = !file ? 'Choose a file first' : (file.kind === 'local' ? `Open ${truncate(file.name, 28)}` : 'Convert file');
      enabled = Boolean(file) && (file.kind === 'local' || !missingKey);
    } else {
      label = formatMismatch() ? `Fetch as ${FORMAT_LABELS[state.format]}` : 'Fetch Website';
      enabled = state.url.trim().length > 0 && !missingKey;
    }
    if (!enabled && missingKey && !(mode === 'file' && state.file && state.file.kind === 'local')) {
      btn.title = 'Enter your Jina API key under Fetching & API keys first';
    }
    btn.disabled = !enabled;
    elements.btnFetchText.textContent = label;
  }

  function updateFormatHint() {
    const show = formatMismatch() && !state.isLoading;
    elements.formatHint.classList.toggle('hidden', !show);
    if (show) {
      elements.formatHint.textContent = `The output shown is ${FORMAT_LABELS[state.result.format]}. Fetch again to get ${FORMAT_LABELS[state.format]}.`;
    }
  }

  function setAccordionOpen(toggle, body, open) {
    toggle.setAttribute('aria-expanded', String(open));
    body.classList.toggle('hidden', !open);
  }

  // Opens the accordion that holds `focusTarget` (switching back from Output-only view) and focuses it.
  function revealOption(focusTarget) {
    if (state.viewMode === 'output') setViewMode('split');
    const inCleaning = elements.cleaningBody.contains(focusTarget);
    setAccordionOpen(inCleaning ? elements.cleaningToggle : elements.advancedToggle, inCleaning ? elements.cleaningBody : elements.advancedBody, true);
    focusTarget.focus();
    if (typeof focusTarget.scrollIntoView === 'function') focusTarget.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------------------
  // Fetch options: form controls <-> state.options, plus the chips that summarise them
  // ---------------------------------------------------------------------------
  function renderOptionControls() {
    const o = state.options;
    const setValue = (input, value) => {
      if (document.activeElement !== input) input.value = value;
    };
    setValue(elements.targetSelectorInput, o.targetSelector);
    setValue(elements.removeSelectorInput, o.removeSelector);
    setValue(elements.waitSelectorInput, o.waitForSelector);
    setValue(elements.timeoutInput, String(o.timeout));
    setValue(elements.maxTokensInput, o.maxTokens ? String(o.maxTokens) : '');
    elements.removeOverlayInput.checked = o.removeOverlay;
    elements.noCacheInput.checked = o.noCache;
    elements.engineSelect.value = o.engine;
    document.querySelectorAll('[data-option-choice]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(o[btn.dataset.optionChoice] === btn.dataset.value));
    });
  }

  function renderOptionChips() {
    const items = describeOptions(state.options);
    elements.optionChips.replaceChildren(...items.map((item) => el('li', { className: 'option-chip' },
      el('span', { className: 'option-chip-label', title: item.label }, item.label),
      el('button', { type: 'button', className: 'option-chip-clear', dataset: { clearOption: item.key }, 'aria-label': `Clear option: ${item.label}`, title: 'Clear' }, '×'))));
    elements.optionChips.classList.toggle('hidden', !items.length);
    elements.optionsEmpty.classList.toggle('hidden', items.length > 0);
    elements.btnResetOptions.classList.toggle('hidden', items.length < 2);
  }

  function setOption(key, value, { render = true } = {}) {
    state.options = normaliseOptions({ ...state.options, [key]: value });
    saveOptions();
    renderOptionChips();
    if (render) renderOptionControls();
  }

  function resetOption(key) {
    setOption(key, OPTION_DEFAULTS[key]);
  }

  function resetAllOptions() {
    state.options = { ...OPTION_DEFAULTS };
    saveOptions();
    renderOptionChips();
    renderOptionControls();
    showStatus('Fetch options reset to defaults');
  }

  // ---------------------------------------------------------------------------
  // API keys & LLM provider selection
  // ---------------------------------------------------------------------------
  function hasJinaKey() {
    return state.keys.jina.trim().length > 0;
  }

  function updateJinaKeyGate() {
    const missing = !hasJinaKey();
    if (elements.jinaKeyBanner) elements.jinaKeyBanner.classList.toggle('hidden', !missing);
    if (elements.emptyKeyNote) elements.emptyKeyNote.classList.toggle('hidden', !missing);
    updateFetchButton();
  }

  function requireJinaKey() {
    if (hasJinaKey()) return true;
    revealOption(elements.apiKeyInput);
    showStatus('Enter your Jina API key under Fetching & API keys first', 'error');
    return false;
  }

  function setKey(name, value) {
    state.keys[name] = value;
    if (name === 'jina') {
      writeSecret('apiKey', value);
      updateJinaKeyGate();
      return;
    }
    const provider = LLM_PROVIDERS[name];
    if (provider) writeSecret(provider.keyStorage, value);
    renderSavedKeysHint();
  }

  function setRememberKeys(remember) {
    state.rememberKeys = remember;
    writeStorage('rememberKeys', String(remember));
    writeSecret('apiKey', state.keys.jina);
    Object.values(LLM_PROVIDERS).forEach((provider) => {
      writeSecret(provider.keyStorage, state.keys[provider.id]);
    });
  }

  function renderSavedKeysHint() {
    if (!elements.savedKeysHint) return;
    const saved = Object.values(LLM_PROVIDERS)
      .filter((provider) => state.keys[provider.id].trim().length > 0)
      .map((provider) => provider.shortName);
    elements.savedKeysHint.textContent = saved.length ? `Saved: ${saved.join(', ')}` : '';
  }

  function renderLlmSettings() {
    if (elements.promptXmlTag) elements.promptXmlTag.textContent = state.prompt.xml ? 'XML Structured' : 'Plain Text';
    const provider = activeProvider();
    const model = activeCountModel();
    state.countModel = model;

    elements.llmProviderButtons?.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.llmProvider === provider.id));
    });
    if (elements.promptProvider) elements.promptProvider.value = provider.id;
    if (elements.llmKeyLabel) elements.llmKeyLabel.textContent = provider.keyLabel;
    if (elements.llmKeyInput) {
      elements.llmKeyInput.placeholder = provider.keyPlaceholder;
      if (document.activeElement !== elements.llmKeyInput) {
        elements.llmKeyInput.value = state.keys[provider.id] || '';
      }
    }
    if (elements.llmKeyHelp) {
      elements.llmKeyHelp.textContent = provider.supportsExactCount
        ? `Used to run prompts and count tokens. Sent only to ${provider.endpointHost}.`
        : `Used to run prompts directly. Sent only to ${provider.endpointHost}.`;
    }
    const populateModelSelect = (selectEl) => {
      if (!selectEl) return;
      selectEl.replaceChildren(...provider.models.map((entry) => el('option', { value: entry.id }, entry.label)));
      selectEl.value = model;
    };
    populateModelSelect(elements.countModelInput);
    populateModelSelect(elements.promptModel);
    if (elements.llmModelHelp) {
      elements.llmModelHelp.textContent = provider.supportsExactCount
        ? `Used for running prompts and exact ${provider.shortName} token counts.`
        : `Used for running prompts with ${provider.shortName} (token counts are estimated locally).`;
    }
    renderSavedKeysHint();
  }

  function setLlmProvider(providerId) {
    state.llmProvider = normaliseLlmProvider(providerId);
    writeStorage('llmProvider', state.llmProvider === DEFAULT_LLM_PROVIDER ? null : state.llmProvider);
    renderLlmSettings();
    if (state.result) {
      renderMasthead();
      if (state.activeTab === 'prompt') renderPromptView();
    }
  }

  function setCountModel(value) {
    if (elements.promptXmlTag) elements.promptXmlTag.textContent = state.prompt.xml ? 'XML Structured' : 'Plain Text';
    const provider = activeProvider();
    const validId = normaliseModelForProvider(provider, value);
    state.llmModels[provider.id] = validId;
    state.countModel = validId;
    writeStorage('llmModels', JSON.stringify(state.llmModels));
    writeStorage('countModel', null);
    renderLlmSettings();
    if (state.result) {
      renderMasthead();
      if (state.activeTab === 'prompt') renderPromptView();
    }
  }

  // ---------------------------------------------------------------------------
  // Footer status: what actually happened on the last request
  // ---------------------------------------------------------------------------
  function setApiStatus(tone, text) {
    elements.apiStatus.dataset.tone = tone; // idle | busy | ok | error
    elements.apiStatusText.textContent = text;
  }

  // ---------------------------------------------------------------------------
  // Reader settings (theme, typeface, size, width, images)
  // ---------------------------------------------------------------------------
  function applyReaderSettings() {
    const { reader } = state;
    const target = elements.outputContent;
    target.dataset.readerTheme = reader.theme;
    target.dataset.readerFont = reader.font;
    target.dataset.readerWidth = reader.width;
    target.dataset.readerImages = reader.images;
    target.style.setProperty('--reader-size', `${reader.size}px`);

    elements.readerSettings.querySelectorAll('[data-setting]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(reader[btn.dataset.setting] === btn.dataset.value));
    });
    elements.readerSizeValue.textContent = `${reader.size}px`;
    elements.readerSettings.querySelector('[data-size-step="-1"]').disabled = reader.size <= READER_SIZE_MIN;
    elements.readerSettings.querySelector('[data-size-step="1"]').disabled = reader.size >= READER_SIZE_MAX;
    writeStorage('reader', JSON.stringify(reader));
  }

  function setReaderSetting(key, value) {
    if (!READER_CHOICES[key] || !READER_CHOICES[key].includes(value)) return;
    state.reader[key] = value;
    applyReaderSettings();
  }

  function stepReaderSize(step) {
    state.reader.size = clamp(state.reader.size + step, READER_SIZE_MIN, READER_SIZE_MAX);
    applyReaderSettings();
  }

  function setReaderSettingsOpen(open) {
    elements.readerSettings.classList.toggle('hidden', !open);
    elements.btnReaderSettings.setAttribute('aria-expanded', String(open));
    if (open) {
      const first = elements.readerSettings.querySelector('[aria-pressed="true"]') || elements.readerSettings.querySelector('button');
      if (first) first.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Reader API response parsing
  // ---------------------------------------------------------------------------

  // Accepts Jina's JSON envelope ({ data: { content, title, url, links, images, ... } }) and
  // falls back to plain text, including the "Title: / URL Source: / Markdown Content:" preamble
  // that the text/plain response uses.
  function parseReaderResponse(bodyText, contentType, requestedUrl) {
    const parsed = {
      content: '',
      url: requestedUrl,
      title: '',
      description: '',
      publishedTime: '',
      warning: '',
      links: null,
      images: null,
      jinaTokens: null,
    };

    let json = null;
    if (/json/i.test(contentType || '') || /^\s*\{/.test(bodyText)) {
      try {
        json = JSON.parse(bodyText);
      } catch {
        json = null;
      }
    }

    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const data = json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : json;
      const content = [data.content, data.markdown, data.html, data.text].find((value) => typeof value === 'string');
      parsed.title = asString(data.title);
      parsed.description = asString(data.description);
      parsed.publishedTime = asString(data.publishedTime || data.published_time);
      parsed.warning = asString(data.warning) || (typeof content === 'string' ? '' : asString(json.readableMessage || json.message));
      const finalUrl = resolveDocumentUrl(asString(data.url), requestedUrl, HTTP_PROTOCOLS);
      if (finalUrl) parsed.url = finalUrl;
      const tokens = data.usage && Number(data.usage.tokens);
      if (Number.isFinite(tokens) && tokens > 0) parsed.jinaTokens = tokens;
      if (data.links) parsed.links = normaliseLinkList(data.links, parsed.url);
      if (data.images) parsed.images = normaliseImageList(data.images, parsed.url);
      parsed.content = typeof content === 'string' ? content : '';
      if (parsed.links || parsed.images) parsed.content = stripSummarySections(parsed.content);
      return parsed;
    }

    return parseTextPreamble(bodyText, parsed);
  }

  function parseTextPreamble(text, parsed) {
    parsed.content = text;
    if (!/^Title:/.test(text)) return parsed;
    const lines = text.split('\n');
    const meta = {};
    for (let i = 0; i < Math.min(lines.length, 40); i++) {
      const line = lines[i].replace(/\r$/, '');
      if (!line.trim()) continue;
      if (/^(?:Markdown |HTML |Text )?Content:\s*$/i.test(line)) {
        parsed.content = lines.slice(i + 1).join('\n');
        parsed.title = meta.Title || '';
        parsed.description = meta.Description || '';
        parsed.publishedTime = meta['Published Time'] || '';
        parsed.warning = (meta.Warning || []).join(' ');
        const source = resolveDocumentUrl(meta['URL Source'], parsed.url, HTTP_PROTOCOLS);
        if (source) parsed.url = source;
        return parsed;
      }
      const match = line.match(/^(Title|URL Source|Published Time|Warning|Description):\s?(.*)$/);
      if (!match) return parsed; // not a preamble after all
      if (match[1] === 'Warning') (meta.Warning = meta.Warning || []).push(match[2].trim());
      else meta[match[1]] = match[2].trim();
    }
    return parsed;
  }

  // If the summaries were also appended to the content, drop them: they have their own tabs.
  function stripSummarySections(content) {
    return content.replace(/(?:\n+(?:Links\/Buttons|Buttons & Links|Images):[ \t]*\n(?:[ \t]*[-*] !?\[.*\]\(.*\)[ \t]*(?:\n|$))+)+\s*$/, '\n');
  }

  // Jina documents links/images as an object map ({ "label": "url" }); arrays are accepted too.
  function summaryEntries(raw) {
    if (Array.isArray(raw)) {
      return raw.map((item) => {
        if (Array.isArray(item)) return [item[0], item[1]];
        if (typeof item === 'string') return ['', item];
        if (item && typeof item === 'object') {
          return [item.text || item.title || item.alt || item.label || '', item.url || item.href || item.src || ''];
        }
        return ['', ''];
      });
    }
    if (raw && typeof raw === 'object') {
      return Object.entries(raw).map(([label, value]) => [label, typeof value === 'string' ? value : (value && (value.url || value.href || value.src)) || '']);
    }
    return [];
  }

  function dedupeByUrl(items, labelKey) {
    const byUrl = new Map();
    items.forEach((item) => {
      if (!item.url) return;
      const existing = byUrl.get(item.url);
      if (!existing) byUrl.set(item.url, item);
      else if (!existing[labelKey] && item[labelKey]) existing[labelKey] = item[labelKey];
    });
    return [...byUrl.values()];
  }

  function normaliseLinkList(raw, baseUrl) {
    return dedupeByUrl(summaryEntries(raw).map(([label, url]) => ({
      text: asString(String(label || '')).replace(/\s+/g, ' '),
      url: resolveDocumentUrl(url, baseUrl, HTTP_PROTOCOLS),
    })), 'text');
  }

  function normaliseImageList(raw, baseUrl) {
    return dedupeByUrl(summaryEntries(raw).map(([label, url]) => ({
      // Jina numbers images ("Image 3: alt text", or just "Image 3" when there's no alt).
      alt: asString(String(label || '')).replace(/^Image \d+(?::\s*|\s*$)/i, '').replace(/\s+/g, ' '),
      url: resolveDocumentUrl(url, baseUrl, IMAGE_PROTOCOLS),
    })), 'alt');
  }

  // When Jina's summaries are missing (or the response was plain text), find links and images
  // in the document itself.
  function deriveLinksAndImages(result, model) {
    const links = [];
    const images = [];
    if (result.format === 'markdown' && model && typeof marked.walkTokens === 'function') {
      marked.walkTokens(model.tokens, (token) => {
        if (token.type === 'link') links.push({ text: inlinePlainText(token.tokens) || '', url: resolveDocumentUrl(token.href, result.url, HTTP_PROTOCOLS) });
        if (token.type === 'image') images.push({ alt: token.text || '', url: resolveDocumentUrl(token.href, result.url, IMAGE_PROTOCOLS) });
      });
    } else if (result.format === 'html' && typeof DOMParser !== 'undefined') {
      // DOMParser documents are inert: no scripts run and no images load.
      const doc = new DOMParser().parseFromString(result.content, 'text/html');
      doc.querySelectorAll('a[href]').forEach((a) => links.push({ text: a.textContent.replace(/\s+/g, ' ').trim(), url: resolveDocumentUrl(a.getAttribute('href'), result.url, HTTP_PROTOCOLS) }));
      doc.querySelectorAll('img[src]').forEach((img) => images.push({ alt: (img.getAttribute('alt') || '').trim(), url: resolveDocumentUrl(img.getAttribute('src'), result.url, IMAGE_PROTOCOLS) }));
    } else {
      (result.content.match(/https?:\/\/[^\s<>"')\]]+/g) || []).forEach((url) => links.push({ text: '', url: resolveDocumentUrl(url, result.url, HTTP_PROTOCOLS) }));
    }
    return { links: dedupeByUrl(links, 'text'), images: dedupeByUrl(images, 'alt') };
  }

  // ---------------------------------------------------------------------------
  // Document model: splits Markdown into sections at top-level headings.
  // marked's top-level tokens carry their exact source text (`raw`), so sections are exact
  // slices of the original document and leaving one out never alters the rest.
  // ---------------------------------------------------------------------------
  function inlinePlainText(tokens) {
    if (!Array.isArray(tokens)) return '';
    return tokens.map((token) => {
      if (token.tokens && token.tokens.length) return inlinePlainText(token.tokens);
      if (token.type === 'image') return token.text || '';
      if (token.type === 'br') return ' ';
      return token.text || '';
    }).join('').replace(/\s+/g, ' ').trim();
  }

  function buildDocModel(markdown) {
    if (typeof marked === 'undefined' || typeof marked.lexer !== 'function') return null;
    let tokens;
    try {
      tokens = marked.lexer(markdown);
    } catch (err) {
      console.warn('Could not split document into sections', err);
      return null;
    }

    const headings = [];
    const defs = [];
    let offset = 0;
    tokens.forEach((token) => {
      if (token.type === 'heading') headings.push({ level: token.depth, title: inlinePlainText(token.tokens) || token.text, offset });
      if (token.type === 'def') defs.push({ offset, raw: token.raw.trim() });
      offset += token.raw.length;
    });
    const offsetsReliable = offset === markdown.length;
    if (!offsetsReliable) headings.length = 0;

    const sections = [];
    const firstOffset = headings.length ? headings[0].offset : markdown.length;
    if (firstOffset > 0) {
      sections.push({ level: 0, title: 'Start of page', start: 0, end: firstOffset, isPreamble: true });
    }
    headings.forEach((heading, i) => {
      sections.push({
        level: heading.level,
        title: heading.title.trim() || 'Untitled section',
        start: heading.offset,
        end: i + 1 < headings.length ? headings[i + 1].offset : markdown.length,
        isPreamble: false,
      });
    });

    sections.forEach((section, index) => {
      section.id = `s${index}`;
      section.index = index;
      section.text = markdown.slice(section.start, section.end);
      section.hasText = section.text.trim().length > 0;
      section.tokens = estimateTokens(section.text);
      section.parent = null;
      section.children = [];
      section.html = null; // rendered lazily, then cached
    });

    // Hierarchy: a heading owns everything until the next heading of the same or higher level.
    const stack = [];
    sections.forEach((section) => {
      if (section.isPreamble) return;
      while (stack.length && stack[stack.length - 1].level >= section.level) stack.pop();
      section.parent = stack.length ? stack[stack.length - 1] : null;
      if (section.parent) section.parent.children.push(section);
      stack.push(section);
    });
    for (let i = sections.length - 1; i >= 0; i--) {
      const section = sections[i];
      section.subtreeTokens = section.tokens + section.children.reduce((sum, child) => sum + child.subtreeTokens, 0);
      section.lastIndex = section.children.length ? section.children[section.children.length - 1].lastIndex : section.index;
    }

    defs.forEach((def) => {
      def.section = sections.find((section) => def.offset >= section.start && def.offset < section.end) || null;
    });

    // Rough share of the text that is link labels, for the "mostly links" check.
    let linkChars = 0;
    if (typeof marked.walkTokens === 'function') {
      marked.walkTokens(tokens, (token) => {
        if (token.type === 'link') linkChars += inlinePlainText(token.tokens).length;
      });
    }
    const plainChars = markdown
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\]\([^)]*\)/g, ']')
      .replace(/[#>*_`|[\]-]/g, '')
      .replace(/\s+/g, ' ')
      .trim().length;

    return {
      tokens,
      sections,
      defs,
      refDefsText: defs.map((def) => def.raw).join('\n'),
      totalTokens: estimateTokens(markdown),
      linkTextRatio: plainChars ? linkChars / plainChars : 0,
      titleSectionId: null,
    };
  }

  function outlineSections(model) {
    return model ? model.sections.filter((section) => !section.isPreamble || section.hasText) : [];
  }

  function hasOutline() {
    return Boolean(state.result && state.result.format === 'markdown' && state.model && outlineSections(state.model).length >= 2);
  }

  function isExcluded(section) {
    for (let node = section; node; node = node.parent) {
      if (state.excluded.has(node.id)) return true;
    }
    return false;
  }

  function sectionById(id) {
    return state.model ? state.model.sections.find((section) => section.id === id) || null : null;
  }

  function subtreeOf(section) {
    return state.model.sections.slice(section.index, section.lastIndex + 1);
  }

  // The text that Copy and Export produce: the document minus excluded sections. Reference-style
  // link definitions that lived in excluded sections are kept so the remaining links still work.
  function getCurated() {
    const { result, model } = state;
    if (!result) return null;
    if (state.curatedCache && state.curatedCache.version === state.exclusionVersion && state.curatedCache.result === result) {
      return state.curatedCache;
    }

    let content = result.content;
    let includedSections = 0;
    let totalSections = 0;
    if (model && result.format === 'markdown') {
      const visible = outlineSections(model);
      totalSections = visible.length;
      includedSections = visible.filter((section) => !isExcluded(section)).length;
      if (state.excluded.size) {
        content = model.sections.filter((section) => !isExcluded(section)).map((section) => section.text).join('');
        const orphanedDefs = model.defs.filter((def) => def.section && isExcluded(def.section));
        if (orphanedDefs.length) {
          content = `${content.replace(/\s*$/, '')}\n\n${orphanedDefs.map((def) => def.raw).join('\n')}\n`;
        }
      }
    }

    state.curatedCache = {
      version: state.exclusionVersion,
      result,
      content,
      stats: calculateStats(content),
      includedSections,
      totalSections,
      isPartial: state.excluded.size > 0,
    };
    return state.curatedCache;
  }

  function sectionMarkdown(section) {
    const parts = subtreeOf(section).filter((s) => !isExcluded(s));
    let text = parts.map((s) => s.text).join('');
    const outsideDefs = state.model.defs.filter((def) => !parts.includes(def.section));
    if (outsideDefs.length) text = `${text.replace(/\s*$/, '')}\n\n${outsideDefs.map((def) => def.raw).join('\n')}\n`;
    return text;
  }

  function setSectionIncluded(id, included) {
    if (included) state.excluded.delete(id);
    else state.excluded.add(id);
    state.exclusionVersion += 1;
    renderChrome();
    renderDocument({ preserveScroll: true, preserveSearchIndex: true });
  }

  function includeAllSections() {
    if (!state.excluded.size) return;
    state.excluded.clear();
    state.exclusionVersion += 1;
    renderChrome();
    renderDocument({ preserveScroll: true, preserveSearchIndex: true });
  }

  // The page title usually repeats as the document's first heading. When it does, the masthead
  // shows it once and the duplicate heading is hidden in the preview (it stays in copies).
  function resolveDisplayTitle(result, model) {
    const normalise = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim();
    let title = result.title;
    const first = model && model.sections.find((section) => !section.isPreamble);
    if (first && first.level <= 2 && first.start < 6000) {
      const heading = normalise(first.title);
      const pageTitle = normalise(title);
      const duplicate = !pageTitle
        || pageTitle === heading
        || (heading && pageTitle.startsWith(heading) && /^[\s\-–—|:·•]+/.test(pageTitle.slice(heading.length)));
      if (heading && duplicate) {
        title = first.title;
        model.titleSectionId = first.id;
      }
    }
    return title || displayHost(result.url) || result.sourceLabel || 'Untitled';
  }

  // ---------------------------------------------------------------------------
  // Quality checks: flag results that probably aren't what the user wanted.
  // ---------------------------------------------------------------------------
  function analyseQuality(result, model) {
    const notices = [];
    const stats = calculateStats(result.content);
    const selector = result.options.targetSelector;
    if (result.source !== 'url') {
      if (result.warning) notices.push({ title: 'The reader reported a problem with this document', text: result.warning, actions: [] });
      return notices;
    }

    if (result.warning) {
      notices.push({
        title: 'The reader reported a problem with this page',
        text: result.warning,
        actions: ['retry-nocache'],
      });
    }

    const looksBlocked = BOT_WALL_PATTERN.test(result.content.slice(0, 4000)) && stats.words < 500;
    if (looksBlocked) {
      notices.push({
        title: 'This looks like a bot check or access block, not the page itself',
        text: 'The site may be blocking automated readers. Waiting for a specific element, allowing more time, or skipping the cache sometimes gets through.',
        actions: ['open-wait-for', 'retry-nocache'],
      });
    } else if (stats.words < 80) {
      notices.push({
        title: 'Very little text came back',
        text: selector
          ? `Only content matching the target selector “${selector}” was kept. It may be too narrow.`
          : 'The page may build its content with JavaScript after it loads. Try waiting for a specific element.',
        actions: selector ? ['clear-selector-retry'] : ['open-wait-for', 'retry-nocache'],
      });
    }

    if (result.format === 'markdown' && model && stats.words >= 80 && model.linkTextRatio > 0.55) {
      notices.push({
        title: 'Mostly links',
        text: 'More than half of the text is link labels, so this may be a navigation or index page. Use the outline to leave out sections you don’t need, or have the reader drop navigation, headers, footers and sidebars.',
        actions: result.options.removeSelector.includes('nav') ? [] : ['remove-boilerplate-retry'],
      });
    }
    return notices;
  }

  // ---------------------------------------------------------------------------
  // Rendering: chrome (cheap, call often)
  // ---------------------------------------------------------------------------
  function effectiveView() {
    const { result } = state;
    if (!result) return null;
    if (result.format === 'text') return 'raw';
    if (state.outputView === 'raw') return 'raw';
    return result.format === 'html' ? 'html' : 'markdown';
  }

  function railVisible() {
    if (!hasOutline() || state.activeTab !== 'document') return false;
    return state.isNarrow ? state.railOverlayOpen : state.railOpen;
  }

  function renderChrome() {
    const { result, isLoading } = state;
    const hasResult = Boolean(result);
    if (state.screen === 'batch' && !state.batch) state.screen = 'document';
    if (state.screen === 'compare' && (!state.compare || !hasResult)) state.screen = 'document';
    const showBatch = !isLoading && state.screen === 'batch';
    const showCompare = !isLoading && state.screen === 'compare';
    const showDoc = hasResult && !isLoading && state.screen === 'document';

    elements.loadingState.classList.toggle('hidden', !isLoading);
    elements.emptyState.classList.toggle('hidden', isLoading || showDoc || showBatch || showCompare);
    elements.outputContent.classList.toggle('hidden', !(showDoc || showBatch || showCompare));
    elements.docToolbar.classList.toggle('hidden', !showDoc);
    elements.batchView.classList.toggle('hidden', !showBatch);
    elements.compareView.classList.toggle('hidden', !showCompare);
    updateBackToBatch();

    // Tabs
    const tabs = [[elements.tabDocument, 'document'], [elements.tabLinks, 'links'], [elements.tabImages, 'images'], [elements.tabChunks, 'chunks'], [elements.tabPrompt, 'prompt']];
    tabs.forEach(([tab, name]) => {
      const selected = state.activeTab === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    elements.linksCount.textContent = hasResult ? formatCount(result.links.length) : '';
    elements.imagesCount.textContent = hasResult ? formatCount(result.images.length) : '';
    const onDocument = state.activeTab === 'document';
    elements.docLayout.classList.toggle('hidden', !showDoc || !onDocument);
    elements.linksView.classList.toggle('hidden', !showDoc || state.activeTab !== 'links');
    elements.imagesView.classList.toggle('hidden', !showDoc || state.activeTab !== 'images');
    elements.chunksView.classList.toggle('hidden', !showDoc || state.activeTab !== 'chunks');
    elements.promptView.classList.toggle('hidden', !showDoc || state.activeTab !== 'prompt');

    // Document tools
    const view = effectiveView();
    elements.searchWrap.classList.toggle('hidden', !showDoc || !onDocument);
    elements.btnOutline.classList.toggle('hidden', !onDocument || !hasOutline());
    elements.btnOutline.setAttribute('aria-pressed', String(railVisible()));
    const canToggleView = showDoc && onDocument && result.format !== 'text';
    elements.outputViewToggle.classList.toggle('hidden', !canToggleView);
    [[elements.togglePreview, 'preview'], [elements.toggleRaw, 'raw']].forEach(([btn, name]) => {
      const active = state.outputView === name;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    elements.btnWrap.classList.toggle('hidden', !onDocument || view !== 'raw');
    elements.btnWrap.setAttribute('aria-pressed', String(state.rawWrap));
    elements.btnReaderSettings.closest('.reader-settings-wrap').classList.toggle('hidden', !onDocument);

    updateLayoutClasses();

    const canExport = hasResult && state.screen === 'document';
    elements.btnCopy.disabled = !canExport;
    elements.btnExport.disabled = !canExport;
    elements.btnCopyMenu.disabled = !canExport;
    elements.btnExportMenu.disabled = !canExport;
    elements.btnShare.disabled = !canExport || result.source !== 'url';
    elements.btnShare.title = hasResult && result.source !== 'url'
      ? 'Only web pages can be shared as a link'
      : 'Copy a link that reopens this page with the same options';
    [['copy', elements.btnCopy], ['export', elements.btnExport]].forEach(([kind, btn]) => {
      const badge = btn.querySelector('.btn-badge');
      const f = hasResult ? currentFormat(kind) : null;
      const label = f && FORMAT_BADGES[f.id];
      badge.textContent = label || '';
      badge.classList.toggle('hidden', !label);
    });
    if (!hasResult) closeFormatMenus();

    elements.btnClearOutput.disabled = !hasResult && !state.error && !showBatch;
    elements.btnClearOutput.title = showBatch ? 'Clear this batch' : 'Clear output';
    elements.btnClearOutput.setAttribute('aria-label', elements.btnClearOutput.title);
    if (showBatch) {
      const counts = batchCounts(state.batch);
      elements.headerMeta.textContent = DEFAULT_HEADER_META;
      elements.outputSource.innerHTML = `<span>Batch of <strong>${formatCount(state.batch.items.length)}</strong> pages</span>`;
      elements.outputStats.innerHTML = `<span>${formatCount(counts.done)} fetched</span>${counts.failed ? ` &bull; <span>${formatCount(counts.failed)} failed</span>` : ''} &bull; <span>${escapeHtml(FORMAT_LABELS[state.batch.format])}</span>`;
    } else if (isLoading && state.request) {
      elements.headerMeta.textContent = DEFAULT_HEADER_META;
      elements.outputSource.innerHTML = `<span>Fetching <strong>${escapeHtml(state.request.url)}</strong></span>`;
      elements.outputStats.innerHTML = '';
    } else if (hasResult) {
      const curated = getCurated();
      const { stats } = curated;
      const scope = curated.isPartial ? ' in selected sections' : '';
      elements.headerMeta.textContent = `${formatCount(stats.words)} words, ~${formatTokenRange(stats.tokenRange)} tokens (est.)${scope}, ${stats.readTime} min read`;
      elements.outputSource.innerHTML = `<span>Source: <strong>${escapeHtml(result.source === 'url' ? result.url : result.sourceLabel)}</strong></span>`;
      const sectionNote = curated.isPartial ? `<span>${curated.includedSections} of ${curated.totalSections} sections</span> &bull; ` : '';
      elements.outputStats.innerHTML = `${sectionNote}<span>${formatCount(result.content.length)} chars</span> &bull; <span>${escapeHtml(FORMAT_LABELS[result.format])}</span>`;
      const sectionsTitle = curated.isPartial ? ` (${curated.includedSections} of ${curated.totalSections} sections)` : '';
      elements.btnCopy.title = `Copy as ${formatName(currentFormat('copy'))}${sectionsTitle}`;
      elements.btnExport.title = `Download as ${formatName(currentFormat('export'))}${sectionsTitle}`;
    } else {
      elements.headerMeta.textContent = DEFAULT_HEADER_META;
      elements.outputSource.innerHTML = '<span>Waiting for target URL</span>';
      elements.outputStats.innerHTML = '';
      elements.btnCopy.title = 'Copy content to clipboard';
      elements.btnExport.title = 'Download formatted document';
    }

    renderError();
    updateFetchButton();
    updateFormatHint();
  }

  function updateLayoutClasses() {
    const visible = railVisible();
    elements.docLayout.classList.toggle('has-rail', visible && !state.isNarrow);
    elements.docLayout.classList.toggle('rail-overlay', visible && state.isNarrow);
    elements.outline.classList.toggle('hidden', !visible);
  }

  // ---------------------------------------------------------------------------
  // Rendering: the document (expensive, call when the result, view or exclusions change)
  // ---------------------------------------------------------------------------
  function renderDocument({ preserveSearchIndex = false, preserveScroll = false } = {}) {
    const { result } = state;
    const scroller = elements.readerScroll;
    const previousScroll = scroller.scrollTop;
    state.renderSeq += 1;
    resetSearchMatches();

    if (!result) {
      elements.masthead.replaceChildren();
      elements.notices.replaceChildren();
      elements.rawPre.replaceChildren();
      elements.markdownPreview.replaceChildren();
      elements.htmlPreview.removeAttribute('srcdoc');
      elements.outlineList.replaceChildren();
      elements.linksView.replaceChildren();
      elements.imagesView.replaceChildren();
      updateSearchUI();
      return;
    }

    const view = effectiveView();
    elements.reader.classList.toggle('is-raw', view === 'raw');
    elements.reader.classList.toggle('is-html', view === 'html');
    elements.markdownPreview.classList.toggle('hidden', view !== 'markdown');
    elements.htmlPreview.classList.toggle('hidden', view !== 'html');
    elements.rawPre.classList.toggle('hidden', view !== 'raw');

    renderMasthead();
    renderNotices();

    if (view === 'markdown') {
      renderMarkdownPreview();
      elements.rawPre.replaceChildren();
    } else if (view === 'html') {
      renderHtmlPreview();
      elements.markdownPreview.replaceChildren();
      elements.rawPre.replaceChildren();
    } else {
      renderRaw();
      elements.markdownPreview.replaceChildren();
    }
    if (view !== 'html') elements.htmlPreview.removeAttribute('srcdoc');

    renderOutline();
    scroller.scrollTop = preserveScroll ? previousScroll : 0;

    if (state.searchQuery && view !== 'html') {
      applySearch({ preserveIndex: preserveSearchIndex, scroll: !preserveScroll });
    } else {
      updateSearchUI();
    }
    scheduleScrollSpy();
  }

  function renderMasthead() {
    const { result } = state;
    const curated = getCurated();
    const { stats } = curated;
    const container = elements.masthead;
    let path = '';
    try {
      const u = new URL(result.url);
      path = truncate(decodeURI(u.pathname + u.search), 80);
    } catch {
      path = '';
    }

    const meta = [];
    if (result.publishedTime) meta.push(['Published', formatPublished(result.publishedTime)]);
    meta.push(['Fetched', formatDateTime(result.fetchedAt)]);
    meta.push(['Length', `${plural(stats.words, 'word', 'words')}, ${stats.readTime} min read`]);
    let estimate = `≈ ${formatTokenRange(stats.tokenRange)} estimated`;
    if (curated.isPartial) estimate += ` for ${curated.includedSections} of ${curated.totalSections} sections`;
    else if (result.jinaTokens) estimate += `; Jina counted ${formatCount(result.jinaTokens)}`;
    if (elements.promptXmlTag) elements.promptXmlTag.textContent = state.prompt.xml ? 'XML Structured' : 'Plain Text';
    const provider = activeProvider();
    const exact = cachedCount(curated.content);
    meta.push(['Tokens', [
      estimate,
      ' ',
      exact
        ? el('span', { className: 'token-exact', title: `Counted by ${provider.name}’s token-counting API; may include a few tokens of message overhead` }, `${formatCount(exact.tokens)} with ${exact.model}`)
        : (provider.supportsExactCount
          ? el('button', { type: 'button', className: 'reader-btn reader-btn-sm token-count-btn', dataset: { countDoc: '' }, title: result.source === 'demo' ? `Preview token count with ${state.countModel}` : `Exact count with ${state.countModel} (needs a ${provider.name} API key)` }, `Count with ${provider.shortName}`)
          : null),
    ]]);
    meta.push(['Format', FORMAT_LABELS[result.format]]);

    const hasWebAddress = /^https?:/.test(result.url);
    const siteLine = result.source === 'url'
      ? el('p', { className: 'doc-site' },
        el('a', { href: result.url, target: '_blank', rel: 'noopener noreferrer' }, displayHost(result.url)),
        path && path !== '/' ? el('span', { className: 'doc-site-path' }, path) : null)
      : el('p', { className: 'doc-site' },
        el('span', { className: result.source === 'demo' ? 'demo-pill' : 'doc-source-kind' }, result.source === 'demo' ? 'Demo data' : (result.source === 'file' ? 'File' : 'HTML')),
        el('span', null, result.sourceLabel),
        hasWebAddress ? el('a', { href: result.url, target: '_blank', rel: 'noopener noreferrer' }, displayHost(result.url)) : null);
    const children = [siteLine, el('h1', { className: 'doc-title' }, result.displayTitle)];
    if (result.description && result.description !== result.displayTitle) {
      children.push(el('p', { className: 'doc-description' }, result.description));
    }
    children.push(el('dl', { className: 'doc-meta' }, meta.map(([label, value]) => el('div', null, el('dt', null, label), el('dd', null, value)))));

    const requested = result.requestedUrl.replace(/\/$/, '');
    if (result.source === 'url' && requested !== result.url.replace(/\/$/, '')) {
      children.push(el('p', { className: 'doc-aside' }, 'Redirected from ', el('span', { className: 'doc-aside-url' }, result.requestedUrl)));
    }
    const used = describeOptions(result.options).map((item) => item.label);
    if (used.length) {
      children.push(el('p', { className: 'doc-aside' }, 'Fetched with: ', used.join(', '), '.'));
    }
    if (result.fromHistory) {
      children.push(el('p', { className: 'doc-aside doc-history-note' },
        `Saved copy from ${formatDateTime(result.fetchedAt)}. `,
        result.source === 'url' ? el('button', { type: 'button', className: 'reader-btn reader-btn-sm', dataset: { fetchFresh: '' } }, 'Fetch a fresh copy') : null));
    }
    if (state.earlierCopies.length) {
      const latest = state.earlierCopies[0];
      children.push(el('p', { className: 'doc-aside' },
        `${plural(state.earlierCopies.length, 'other copy', 'other copies')} of this page in History. `,
        el('button', { type: 'button', className: 'reader-btn reader-btn-sm', dataset: { compareWith: String(latest.id) }, title: formatDateTime(new Date(latest.fetchedAt)) }, `Compare with the copy from ${timeAgo(new Date(latest.fetchedAt))}`)));
    }
    container.replaceChildren(...children);
  }

  const NOTICE_ACTIONS = {
    'retry-nocache': 'Retry without cache',
    'open-wait-for': 'Set a Wait For selector',
    'remove-boilerplate-retry': 'Remove navigation and retry',
    'clear-selector-retry': 'Clear selector and retry',
  };

  function renderNotices() {
    const notices = state.result.notices || [];
    elements.notices.replaceChildren(...notices.map((notice) => el('div', { className: 'doc-notice', role: 'note' },
      el('p', { className: 'doc-notice-title' }, notice.title),
      el('p', { className: 'doc-notice-text' }, notice.text),
      notice.actions.length
        ? el('div', { className: 'doc-notice-actions' }, notice.actions.map((action) => el('button', { type: 'button', className: 'reader-btn', dataset: { noticeAction: action } }, NOTICE_ACTIONS[action])))
        : null)));
  }

  // --- Markdown preview -------------------------------------------------------
  function librariesMissingMessage() {
    if (typeof marked === 'undefined' || typeof marked.parse !== 'function') {
      return 'The Markdown renderer didn’t load, so the raw text is shown instead. Check your connection or content blocker, then reload the page.';
    }
    if (typeof DOMPurify === 'undefined' || typeof DOMPurify.sanitize !== 'function') {
      return 'The HTML sanitiser didn’t load, so the preview is turned off for safety and the raw text is shown instead. Reload the page to try again.';
    }
    return null;
  }

  function previewFallback(text, reason) {
    return `<p class="preview-notice">${escapeHtml(reason)}</p><pre class="preview-fallback">${escapeHtml(text)}</pre>`;
  }

  // Fail closed: parsed HTML is only ever inserted after DOMPurify has sanitised it.
  function renderMarkdownToSafeHtml(markdown, baseUrl) {
    try {
      const html = marked.parse(markdown);
      sanitizeBaseUrl = baseUrl;
      return DOMPurify.sanitize(html);
    } catch (err) {
      console.error('Markdown render failed', err);
      return previewFallback(markdown, 'This part of the document couldn’t be rendered as Markdown, so its raw text is shown instead.');
    } finally {
      sanitizeBaseUrl = null;
    }
  }

  function renderMarkdownPreview() {
    const { result, model } = state;
    const container = elements.markdownPreview;
    const missing = librariesMissingMessage();
    if (missing) {
      container.innerHTML = previewFallback(result.content, missing);
      return;
    }
    if (!model) {
      container.innerHTML = renderMarkdownToSafeHtml(result.content, result.url);
      enhancePreview(container);
      return;
    }

    const fragment = document.createDocumentFragment();
    const defsSuffix = model.refDefsText ? `\n\n${model.refDefsText}\n` : '';
    model.sections.forEach((section) => {
      if (section.isPreamble && !section.hasText) return;
      if (isExcluded(section)) {
        // One placeholder for the top-most excluded section; its descendants are covered by it.
        if (!section.parent || !isExcluded(section.parent)) fragment.appendChild(buildExcludedPlaceholder(section));
        return;
      }
      if (section.html === null) section.html = renderMarkdownToSafeHtml(section.text + defsSuffix, result.url);
      const wrapper = el('section', { className: 'doc-section', id: `doc-${section.id}`, dataset: { sectionId: section.id } });
      wrapper.innerHTML = section.html; // sanitised above
      wrapper.prepend(el('div', { className: 'section-tools', 'data-search-skip': true },
        el('button', {
          type: 'button',
          className: 'section-copy',
          dataset: { copySection: section.id },
          title: 'Copy this section as Markdown',
          'aria-label': `Copy section “${section.title}”`,
        }, copyIcon())));
      if (section.id === model.titleSectionId) {
        const heading = wrapper.querySelector('h1, h2');
        if (heading) {
          heading.classList.add('is-duplicate-title');
          heading.setAttribute('data-search-skip', '');
        }
      }
      fragment.appendChild(wrapper);
    });
    container.replaceChildren(fragment);
    enhancePreview(container);
  }

  function buildExcludedPlaceholder(section) {
    const descendants = section.lastIndex - section.index;
    const subsections = descendants ? ` and ${plural(descendants, 'subsection', 'subsections')}` : '';
    return el('div', { className: 'doc-section is-excluded', id: `doc-${section.id}`, dataset: { sectionId: section.id }, 'data-search-skip': true },
      el('p', null, 'Left out of copy and export: ', el('strong', null, section.title), `${subsections}, about ${formatCount(section.subtreeTokens)} tokens.`),
      el('button', { type: 'button', className: 'reader-btn', dataset: { includeSection: section.id } }, 'Include'));
  }

  function copyIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<rect x="9" y="9" width="13" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="2"/>';
    return svg;
  }

  // Tables scroll sideways and can be copied as CSV; code blocks get a language label, a copy
  // button and syntax highlighting; broken images show their alt text instead of an icon.
  function enhancePreview(container) {
    container.querySelectorAll('table').forEach((table) => {
      if (table.closest('.table-block')) return;
      const rows = table.querySelectorAll('tr').length;
      const wrap = el('div', { className: `table-wrap${rows > TALL_TABLE_ROWS ? ' is-tall' : ''}`, tabindex: '0', role: 'region', 'aria-label': 'Table' });
      const block = el('div', { className: 'table-block' },
        wrap,
        el('div', { className: 'block-tools', 'data-search-skip': true },
          el('button', { type: 'button', className: 'reader-btn reader-btn-sm', dataset: { copyTable: '' } }, 'Copy as CSV')));
      table.replaceWith(block);
      wrap.appendChild(table);
    });

    const codeBlocks = [];
    container.querySelectorAll('pre > code').forEach((code) => {
      const pre = code.parentElement;
      if (pre.closest('.code-block') || pre.classList.contains('preview-fallback')) return;
      const langMatch = (code.className || '').match(/language-([\w+#.-]+)/);
      const label = el('span', { className: 'code-lang' }, langMatch ? langMatch[1] : 'code');
      const block = el('div', { className: 'code-block' },
        el('div', { className: 'block-tools', 'data-search-skip': true },
          label,
          el('button', { type: 'button', className: 'reader-btn reader-btn-sm', dataset: { copyCode: '' } }, 'Copy')));
      pre.replaceWith(block);
      block.appendChild(pre);
      codeBlocks.push({ code, label, lang: langMatch ? langMatch[1].toLowerCase() : null });
    });

    container.querySelectorAll('img').forEach((img) => {
      img.addEventListener('error', () => {
        const alt = img.getAttribute('alt');
        const src = img.getAttribute('src');
        const placeholder = el('span', { className: 'img-missing' },
          alt ? `Image didn’t load: ${alt}` : 'Image didn’t load',
          src ? ' ' : null,
          src ? el('a', { href: src, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : null);
        img.replaceWith(placeholder);
      }, { once: true });
    });

    if (codeBlocks.length) highlightCodeBlocks(codeBlocks, state.renderSeq);
  }

  function loadHighlighter() {
    if (window.hljs) return Promise.resolve(window.hljs);
    if (!highlighterPromise) {
      highlighterPromise = new Promise((resolve, reject) => {
        const script = el('script', { src: HLJS_SRC, integrity: HLJS_INTEGRITY, crossorigin: 'anonymous' });
        script.async = true;
        script.onload = () => (window.hljs ? resolve(window.hljs) : reject(new Error('Highlighter loaded without hljs')));
        script.onerror = () => reject(new Error('Highlighter failed to load'));
        document.head.appendChild(script);
      }).catch((err) => {
        console.warn(`${err.message}; code blocks will stay plain.`);
        return null;
      });
    }
    return highlighterPromise;
  }

  function highlightCodeBlocks(blocks, renderSeq) {
    const apply = (hljs) => {
      if (!hljs || renderSeq !== state.renderSeq) return; // a newer render replaced these blocks
      blocks.forEach(({ code, label, lang }) => {
        const source = code.textContent;
        if (!code.isConnected || source.length > HIGHLIGHT_MAX_CHARS) return;
        try {
          if (lang && hljs.getLanguage(lang)) {
            code.innerHTML = hljs.highlight(source, { language: lang, ignoreIllegals: true }).value;
            code.classList.add('hljs');
          } else if (!lang && source.length <= AUTODETECT_MAX_CHARS) {
            const guess = hljs.highlightAuto(source);
            if (guess.language && guess.relevance >= AUTODETECT_MIN_RELEVANCE) {
              code.innerHTML = guess.value;
              code.classList.add('hljs');
              label.textContent = `${guess.language} (detected)`;
            }
          }
        } catch (err) {
          console.warn('Highlighting failed for a code block', err);
        }
      });
      // Highlighting rebuilt the code's text nodes, so re-apply any active search.
      if (state.searchQuery && renderSeq === state.renderSeq) applySearch({ preserveIndex: true, scroll: false });
    };
    if (window.hljs) apply(window.hljs);
    else loadHighlighter().then(apply);
  }

  // --- HTML preview -------------------------------------------------------------
  // Rendered in a sandboxed iframe: no scripts, no same-origin access, no forms. A CSP blocks
  // anything but images, styles and fonts, and links open in a new tab.
  function buildHtmlSrcdoc(html, baseUrl) {
    const head = [
      '<meta charset="utf-8">',
      '<meta name="referrer" content="no-referrer">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: http: data:; style-src \'unsafe-inline\' https: http:; font-src https: http: data:; media-src https: http:">',
      `<base href="${escapeHtml(baseUrl)}" target="_blank">`,
    ].join('');
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (tag) => tag + head);
    if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (tag) => `${tag}<head>${head}</head>`);
    return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
  }

  function renderHtmlPreview() {
    const { result } = state;
    const srcdoc = buildHtmlSrcdoc(result.content, result.url);
    if (elements.htmlPreview.getAttribute('srcdoc') !== srcdoc) elements.htmlPreview.setAttribute('srcdoc', srcdoc);
  }

  // --- Raw view -------------------------------------------------------------------
  // Line numbers, optional wrapping and light syntax colouring. Excluded Markdown sections are
  // dimmed so the view matches what Copy produces.
  function splitLines(text) {
    const lines = text.split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  function appendMarkdownInline(line, text) {
    const pattern = /\]\((?:[^()\n]|\([^()\n]*\))*\)|<https?:\/\/[^>\s]+>/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      let start = match.index;
      let urlPart = match[0];
      if (urlPart[0] === ']') {
        start += 1;
        urlPart = urlPart.slice(1);
      }
      if (start > last) line.append(text.slice(last, start));
      line.append(el('span', { className: 'md-url' }, urlPart));
      last = start + urlPart.length;
    }
    if (last < text.length) line.append(text.slice(last));
  }

  function createMarkdownLineRenderer() {
    let fence = null;
    let previous = null;
    return (text) => {
      const line = el('span', { className: 'raw-line' });
      const fenceMatch = text.match(/^\s{0,3}(`{3,}|~{3,})/);
      let plainParagraph = false;
      if (fence) {
        line.classList.add('md-code');
        if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length && /^\s{0,3}(`{3,}|~{3,})\s*$/.test(text)) {
          line.classList.add('md-fence');
          fence = null;
        }
        line.textContent = text;
      } else if (fenceMatch) {
        fence = fenceMatch[1];
        line.classList.add('md-code', 'md-fence');
        line.textContent = text;
      } else if (/^\s{0,3}#{1,6}(\s|$)/.test(text)) {
        line.classList.add('md-heading');
        appendMarkdownInline(line, text);
      } else if (/^\s{0,3}(=+|-+)\s*$/.test(text) && previous && previous.plainParagraph) {
        line.classList.add('md-heading', 'md-setext');
        previous.line.classList.add('md-heading');
        line.textContent = text;
      } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(text)) {
        line.classList.add('md-hr');
        line.textContent = text;
      } else if (/^\s{0,3}>/.test(text)) {
        line.classList.add('md-quote');
        appendMarkdownInline(line, text);
      } else {
        const list = text.match(/^(\s*)([-*+]|\d{1,9}[.)])(\s+)/);
        if (list) {
          line.append(list[1], el('span', { className: 'md-marker' }, list[2]), list[3]);
          appendMarkdownInline(line, text.slice(list[0].length));
        } else {
          appendMarkdownInline(line, text);
          plainParagraph = text.trim().length > 0 && !/^\s*\|/.test(text);
        }
      }
      previous = { line, plainParagraph };
      return line;
    };
  }

  function createHtmlLineRenderer() {
    return (text) => {
      const line = el('span', { className: 'raw-line' });
      const pattern = /<!--.*?-->|<\/?[a-zA-Z][^>]*>/g;
      let last = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) line.append(text.slice(last, match.index));
        line.append(el('span', { className: match[0].startsWith('<!--') ? 'html-comment' : 'html-tag' }, match[0]));
        last = match.index + match[0].length;
      }
      if (last < text.length) line.append(text.slice(last));
      return line;
    };
  }

  function createPlainLineRenderer() {
    return (text) => el('span', { className: 'raw-line' }, text);
  }

  function renderRaw() {
    const { result, model } = state;
    const pre = elements.rawPre;
    pre.dataset.wrap = state.rawWrap ? 'on' : 'off';
    pre.dataset.format = result.format;
    const lineCount = splitLines(result.content).length;
    pre.style.setProperty('--gutter', `${String(lineCount).length + 2}ch`);

    const renderLine = result.format === 'markdown'
      ? createMarkdownLineRenderer()
      : result.format === 'html' ? createHtmlLineRenderer() : createPlainLineRenderer();
    const fragment = document.createDocumentFragment();

    if (model && result.format === 'markdown') {
      model.sections.forEach((section) => {
        const excluded = isExcluded(section);
        const group = el('div', {
          className: `raw-section${excluded ? ' is-excluded' : ''}`,
          dataset: { sectionId: section.id },
          title: excluded ? 'Left out of copy and export' : null,
          'data-search-skip': excluded ? true : null,
        });
        splitLines(section.text).forEach((text) => group.appendChild(renderLine(text)));
        fragment.appendChild(group);
      });
    } else {
      splitLines(result.content).forEach((text) => fragment.appendChild(renderLine(text)));
    }
    pre.replaceChildren(fragment);
  }

  // --- Outline rail -------------------------------------------------------------------
  function renderOutline() {
    const { model } = state;
    if (!hasOutline()) {
      elements.outlineList.replaceChildren();
      return;
    }
    const focused = document.activeElement;
    const focusId = focused && elements.outlineList.contains(focused) ? focused.dataset.sectionId : null;
    const focusIsCheckbox = focused && focused.type === 'checkbox';

    const items = outlineSections(model);
    const levels = items.filter((s) => !s.isPreamble).map((s) => s.level);
    const minLevel = levels.length ? Math.min(...levels) : 1;
    const total = Math.max(1, model.totalTokens);

    const rows = items.map((section) => {
      const excluded = isExcluded(section);
      const byParent = excluded && !state.excluded.has(section.id);
      const depth = section.isPreamble ? 0 : Math.min(section.level - minLevel, 4);
      const share = Math.max(0.004, section.subtreeTokens / total);
      return el('li', {
        className: `outline-item${excluded ? ' is-excluded' : ''}${section.isPreamble ? ' is-preamble' : ''}`,
        dataset: { sectionId: section.id },
        style: { '--depth': String(depth) },
      },
      el('input', {
        type: 'checkbox',
        className: 'outline-check',
        checked: !excluded,
        disabled: byParent,
        dataset: { sectionId: section.id },
        title: byParent ? 'Left out along with its parent section' : 'Include in copy and export',
        'aria-label': `Include “${section.title}” in copy and export`,
      }),
      el('button', { type: 'button', className: 'outline-link', dataset: { sectionId: section.id }, title: section.title }, section.title),
      el('span', { className: 'outline-tokens', title: `About ${formatCount(section.subtreeTokens)} tokens` }, formatCompact(section.subtreeTokens)),
      el('span', { className: 'outline-bar', 'aria-hidden': 'true' }, el('span', { style: { '--share': share.toFixed(4) } })));
    });
    elements.outlineList.replaceChildren(...rows);

    const curated = getCurated();
    elements.outlineSummary.textContent = curated.isPartial
      ? `≈ ${formatTokenRange(curated.stats.tokenRange, true)} of ${formatTokenRange(estimateTokenRange(state.result.content), true)}`
      : `≈ ${formatTokenRange(curated.stats.tokenRange, true)} tokens`;
    elements.btnIncludeAll.classList.toggle('hidden', !curated.isPartial);

    if (focusId) {
      const selector = focusIsCheckbox ? `.outline-check[data-section-id="${focusId}"]` : `.outline-link[data-section-id="${focusId}"]`;
      const target = elements.outlineList.querySelector(selector);
      if (target) target.focus();
    }
  }

  function scrollToSection(id) {
    let section = sectionById(id);
    // A section inside an excluded parent is represented by the parent's placeholder.
    while (section && section.parent && isExcluded(section.parent)) section = section.parent;
    if (!section) return;
    const target = elements.readerScroll.querySelector(`.doc-section[data-section-id="${section.id}"], .raw-section[data-section-id="${section.id}"]`);
    if (!target) return;
    const delta = target.getBoundingClientRect().top - elements.readerScroll.getBoundingClientRect().top;
    elements.readerScroll.scrollTop += delta - 12;
    setActiveOutlineItem(id);
    if (state.isNarrow) {
      state.railOverlayOpen = false;
      renderChrome();
    }
  }

  function setActiveOutlineItem(id) {
    elements.outlineList.querySelectorAll('.outline-item.is-active').forEach((item) => item.classList.remove('is-active'));
    const item = id ? elements.outlineList.querySelector(`.outline-item[data-section-id="${id}"]`) : null;
    if (!item) return;
    item.classList.add('is-active');
    // Keep the active entry visible inside the rail without scrolling anything else.
    const rail = elements.outline;
    const itemTop = item.offsetTop;
    if (itemTop < rail.scrollTop + 40 || itemTop > rail.scrollTop + rail.clientHeight - 40) {
      rail.scrollTop = Math.max(0, itemTop - rail.clientHeight / 3);
    }
  }

  // ---------------------------------------------------------------------------
  // Links & Images tabs
  // ---------------------------------------------------------------------------
  function sourceNote(result, kind) {
    return result.summarySource === 'jina' ? `from Jina’s ${kind} summary` : 'found in the document';
  }

  function renderLinksView() {
    const { result } = state;
    const container = elements.linksView;
    if (!result) {
      container.replaceChildren();
      return;
    }
    const filterInput = el('input', {
      type: 'search',
      className: 'list-filter',
      placeholder: 'Filter links',
      'aria-label': 'Filter links',
      value: state.linksFilter,
    });
    const listHost = el('div', { className: 'link-groups' });
    const header = el('div', { className: 'list-header' },
      el('p', { className: 'list-summary' }, `${plural(result.links.length, 'link', 'links')}, ${sourceNote(result, 'link')}.`),
      el('div', { className: 'list-actions' },
        filterInput,
        el('button', { type: 'button', className: 'reader-btn', dataset: { copyLinks: 'urls' } }, 'Copy URLs'),
        el('button', { type: 'button', className: 'reader-btn', dataset: { copyLinks: 'markdown' } }, 'Copy as Markdown list')));
    container.replaceChildren(header, listHost);
    renderLinkGroups(listHost);
    filterInput.addEventListener('input', () => {
      state.linksFilter = filterInput.value;
      renderLinkGroups(listHost);
    });
  }

  function filteredLinks() {
    const query = state.linksFilter.trim().toLowerCase();
    const links = state.result ? state.result.links : [];
    return query ? links.filter((link) => `${link.text} ${link.url}`.toLowerCase().includes(query)) : links;
  }

  function renderLinkGroups(host) {
    const links = filteredLinks();
    if (!links.length) {
      host.replaceChildren(el('p', { className: 'list-empty' }, state.result.links.length ? 'No links match the filter.' : 'No links were found on this page.'));
      return;
    }
    const pageHost = /^https?:/.test(state.result.url) ? displayHost(state.result.url) : '';
    const groups = !pageHost ? [['Links', links]] : [
      [`On ${pageHost}`, links.filter((link) => displayHost(link.url) === pageHost)],
      ['Other sites', links.filter((link) => displayHost(link.url) !== pageHost)],
    ].filter(([, items]) => items.length);

    host.replaceChildren(...groups.map(([title, items]) => el('section', { className: 'link-group' },
      el('h3', { className: 'list-group-title' }, `${title} `, el('span', null, formatCount(items.length))),
      el('ul', { className: 'link-list' }, items.map((link) => el('li', null,
        el('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, link.text || link.url),
        link.text ? el('span', { className: 'link-url' }, link.url) : null))))));
  }

  function renderImagesView() {
    const { result } = state;
    const container = elements.imagesView;
    if (!result) {
      container.replaceChildren();
      return;
    }
    const images = result.images;
    const missingAlt = images.filter((image) => !image.alt).length;
    const summary = `${plural(images.length, 'image', 'images')}, ${sourceNote(result, 'image')}.${missingAlt ? ` ${formatCount(missingAlt)} without alt text.` : ''}`;
    const header = el('div', { className: 'list-header' },
      el('p', { className: 'list-summary' }, summary),
      images.length ? el('div', { className: 'list-actions' }, el('button', { type: 'button', className: 'reader-btn', dataset: { copyImages: '' } }, 'Copy URLs')) : null);
    const body = images.length
      ? el('ul', { className: 'image-grid' }, images.map((image) => {
        const img = el('img', { src: image.url, alt: image.alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
        const figure = el('figure', null,
          el('a', { className: 'image-frame', href: image.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open image' }, img),
          el('figcaption', { className: image.alt ? null : 'no-alt' }, image.alt || 'No alt text'));
        img.addEventListener('error', () => figure.classList.add('is-broken'), { once: true });
        return el('li', null, figure);
      }))
      : el('p', { className: 'list-empty' }, 'No images were found on this page.');
    container.replaceChildren(header, body);
  }

  function setActiveTab(tab) {
    if (state.activeTab === tab) return;
    state.activeTab = tab;
    if (tab === 'links') renderLinksView();
    if (tab === 'images') renderImagesView();
    if (tab === 'prompt') renderPromptView();
    if (tab === 'chunks') renderChunksView();
    renderChrome();
    if (tab === 'document') scheduleScrollSpy();
  }

  // ---------------------------------------------------------------------------
  // Errors
  // ---------------------------------------------------------------------------
  function setError(error) {
    state.error = error;
    showStatus(error.title, 'error');
  }

  function clearError() {
    state.error = null;
  }

  function renderError() {
    const { error } = state;
    const visible = Boolean(error) && !state.isLoading;
    elements.outputError.classList.toggle('hidden', !visible);
    if (!visible) return;

    elements.errorTitle.textContent = error.title;
    elements.errorHint.textContent = error.hint || '';
    elements.errorHint.classList.toggle('hidden', !error.hint);
    elements.errorDetail.textContent = error.detail || '';
    elements.errorDetail.classList.toggle('hidden', !error.detail);

    const stale = Boolean(state.result);
    elements.errorStale.classList.toggle('hidden', !stale);
    if (stale) {
      elements.errorStale.textContent = `Still showing the previous result from ${displayHost(state.result.url)}.`;
    }
    elements.btnRetry.classList.toggle('hidden', !state.lastPayload && !state.lastAttemptUrl);
  }

  function extractErrorMessage(bodyText) {
    if (!bodyText) return '';
    try {
      const json = JSON.parse(bodyText);
      const candidates = [json.readableMessage, json.message, json.detail, json.error, json.data && json.data.message];
      const message = candidates.find((value) => typeof value === 'string' && value.trim());
      if (message) return truncate(message.trim(), 400);
    } catch {
      // Not JSON; fall through to plain text
    }
    const plain = bodyText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return truncate(plain, 400);
  }

  function describeHttpError(status, bodyText) {
    const message = extractErrorMessage(bodyText);
    const detail = message ? `HTTP ${status}: ${message}` : `HTTP ${status}`;
    const hasKey = state.keys.jina.trim().length > 0;

    if (status === 400) {
      return { title: 'The Reader API rejected the request', hint: 'Check the URL and any CSS selectors under Cleaning, then try again.', detail };
    }
    if (status === 401) {
      return { title: 'Your Jina API key wasn’t accepted', hint: 'Check your Jina API key under Fetching & API keys, then try again.', detail };
    }
    if (status === 402) {
      return { title: 'Your Jina account is out of credit', hint: 'Top up your Jina balance or switch to another Jina API key under Fetching & API keys.', detail };
    }
    if (status === 403) {
      return { title: 'The Reader API refused this request', hint: 'Your Jina plan may not allow this request. Check your Jina account and API key.', detail };
    }
    if (status === 422) {
      return { title: 'The page couldn’t be read', hint: 'The site may be down or blocking automated readers, or your target selector may not match anything. Try a Wait For selector, a longer timeout, or no selector.', detail };
    }
    if (status === 429) {
      return {
        title: 'Too many requests',
        hint: 'Your Jina API key hit its rate limit. Wait a minute, then try again.',
        detail,
      };
    }
    if (status === 451) {
      return { title: 'This site can’t be read for legal reasons', hint: 'The Reader API won’t fetch this domain. Try another source for the same content.', detail };
    }
    if (status >= 500) {
      return { title: 'The Reader API had a problem', hint: 'The error is on Jina’s side. Try again in a moment.', detail };
    }
    return { title: `The request failed (HTTP ${status})`, hint: 'Check the URL and try again.', detail };
  }

  // ---------------------------------------------------------------------------
  // Fetching
  // ---------------------------------------------------------------------------
  // Maps fetch options to Jina Reader headers (see README > API & Integration Specifications).
  function buildHeaders(o, { noCache = false, format = state.format } = {}) {
    const headers = {
      Accept: 'application/json',
      'X-With-Links-Summary': 'true',
      'X-With-Images-Summary': 'true',
      'X-Return-Format': format,
      'X-Timeout': String(o.timeout),
    };
    const key = state.keys.jina.trim();
    if (!key) throw new Error('Jina API key is required');
    headers.Authorization = `Bearer ${key}`;
    if (o.targetSelector) headers['X-Target-Selector'] = o.targetSelector;
    if (o.removeSelector) headers['X-Remove-Selector'] = o.removeSelector;
    if (o.waitForSelector) headers['X-Wait-For-Selector'] = o.waitForSelector;
    if (o.images !== 'all') headers['X-Retain-Images'] = o.images;
    if (o.links === 'end') headers['X-Md-Link-Style'] = 'referenced';
    if (o.links === 'text' || o.links === 'none') headers['X-Retain-Links'] = o.links;
    if (o.removeOverlay) headers['X-Remove-Overlay'] = 'true';
    if (o.maxTokens) headers['X-Max-Tokens'] = String(o.maxTokens);
    if (o.engine !== 'auto') headers['X-Engine'] = o.engine;
    if (o.noCache || noCache) headers['X-No-Cache'] = 'true';
    return headers;
  }

  function setLoading(isLoading) {
    state.isLoading = isLoading;
    clearInterval(state.loadingTicker);
    state.loadingTicker = null;
    if (isLoading) {
      updateLoadingElapsed();
      state.loadingTicker = setInterval(updateLoadingElapsed, 1000);
    }
    renderChrome();
  }

  function updateLoadingElapsed() {
    const request = state.request;
    if (!request) return;
    const seconds = Math.floor((Date.now() - request.startedAt) / 1000);
    const limit = Math.round(request.clientTimeoutMs / 1000);
    elements.loadingElapsed.textContent = `${seconds} s elapsed. Pages that build their content with JavaScript take longer; this stops after ${limit} s.`;
  }

  function abortActiveRequest(reason) {
    const request = state.request;
    if (!request) return;
    request.reason = reason;
    clearTimeout(request.timer);
    request.controller.abort();
  }

  function cancelFetch() {
    if (!state.isLoading) return;
    abortActiveRequest('cancelled');
  }

  // A result is everything known about one document, whichever way it arrived: a fetch, a
  // batch, an upload or History. `source` is 'url', 'html' or 'file'.
  function createResult(parsed, {
    format, requestedUrl, options, source = 'url', sourceLabel = '', fetchedAt = new Date(), fromHistory = false, historyId = null, payload = null,
  }) {
    const result = {
      ...parsed,
      format,
      requestedUrl,
      fetchedAt,
      options,
      source,
      sourceLabel: sourceLabel || requestedUrl,
      fromHistory,
      historyId,
      payload, // kept for non-URL sources so Try again can resend them
    };
    const model = format === 'markdown' ? buildDocModel(result.content) : null;
    result.summarySource = parsed.links || parsed.images ? 'jina' : 'document';
    if (!parsed.links || !parsed.images) {
      const derived = deriveLinksAndImages(result, model);
      result.links = parsed.links || derived.links;
      result.images = parsed.images || derived.images;
    }
    result.displayTitle = resolveDisplayTitle(result, model);
    result.notices = analyseQuality(result, model);
    return { result, model };
  }

  function installResult({ result, model }) {
    state.result = result;
    state.model = model;
    abortPromptRun();
    state.promptRun = { running: false, controller: null, providerId: '', model: '', text: '', reasoning: '', error: '', usage: null };
    state.screen = 'document';
    state.compare = null;
    state.earlierCopies = [];
    state.chunkCache = null;
    state.excluded = new Set();
    state.exclusionVersion += 1;
    state.curatedCache = null;
    state.activeTab = 'document';
    state.railOverlayOpen = false;
    state.linksFilter = '';
  }

  async function fetchWebsite(targetUrl = state.url, { noCache = false } = {}) {
    if (!requireJinaKey()) return;
    let finalUrl = (targetUrl || '').trim();
    if (!finalUrl) {
      showStatus('Enter a website URL first', 'error');
      return;
    }

    // Normalise protocol
    if (!/^https?:\/\//i.test(finalUrl)) {
      finalUrl = `https://${finalUrl}`;
    }
    if (finalUrl !== state.url) {
      state.url = finalUrl;
      updateUrlUI();
    }

    state.lastAttemptUrl = finalUrl;
    state.lastPayload = { kind: 'url', url: finalUrl };

    // The newest request always wins: abort anything still in flight.
    abortActiveRequest('superseded');

    try {
      // eslint-disable-next-line no-new
      new URL(finalUrl);
    } catch {
      state.request = null;
      setLoading(false);
      setError({ title: 'That isn’t a valid web address', hint: 'Enter a full URL, such as https://example.com/article.' });
      renderChrome();
      return;
    }

    return runFetch({ kind: 'url', url: finalUrl }, { noCache });
  }

  // Builds the Reader request: GET with the URL in the path, or POST with HTML or a base64 file.
  function buildReaderRequest(payload, format, options, { noCache = false } = {}) {
    const headers = buildHeaders(options, { noCache, format });
    if (payload.kind === 'url') {
      return { url: `${JINA_READER_ENDPOINT}/${encodeURIComponent(payload.url)}`, init: { method: 'GET', headers } };
    }
    let body;
    if (payload.kind === 'html') {
      body = { html: payload.html };
    } else {
      body = payload.isPdf ? { pdf: payload.base64 } : { file: payload.base64 };
      if (payload.pages) headers['X-Page'] = payload.pages;
    }
    headers['Content-Type'] = 'application/json';
    return { url: `${JINA_READER_ENDPOINT}/`, init: { method: 'POST', headers, body: JSON.stringify(body) } };
  }

  function payloadLabel(payload) {
    if (payload.kind === 'url') return payload.url;
    if (payload.kind === 'html') return payload.label || 'Pasted HTML';
    return payload.name;
  }

  async function runFetch(payload, { noCache = false } = {}) {
    if (!requireJinaKey()) return;
    state.lastPayload = payload;
    abortActiveRequest('superseded');

    const format = state.format;
    const options = { ...state.options }; // snapshot: the result records what it was fetched with
    const controller = new AbortController();
    const clientTimeoutMs = options.timeout * 1000 + CLIENT_TIMEOUT_GRACE_MS;
    const label = payloadLabel(payload);
    const request = {
      id: ++state.requestSeq, controller, timer: null, reason: null, url: label, startedAt: Date.now(), clientTimeoutMs,
    };
    state.request = request;

    request.timer = setTimeout(() => {
      request.reason = 'timeout';
      controller.abort();
    }, clientTimeoutMs);

    clearError();
    const formatLabel = FORMAT_LABELS[format];
    elements.loadingText.textContent = payload.kind === 'url'
      ? `Jina Reader is loading ${displayHost(payload.url)} and converting it to ${formatLabel}.`
      : `Jina Reader is converting ${payload.kind === 'html' ? 'the HTML' : payload.name} to ${formatLabel}.`;
    setLoading(true);
    setApiStatus('busy', payload.kind === 'url' ? 'Fetching…' : 'Converting…');

    let succeeded = false;
    try {
      const { url, init } = buildReaderRequest(payload, format, options, { noCache });
      const response = await fetch(url, { ...init, signal: controller.signal });
      const body = await response.text();

      if (request !== state.request) return; // superseded while reading the body

      if (!response.ok) {
        setError(response.status === 413
          ? { title: 'That’s too large for the Reader API', hint: 'Try a smaller file, or select fewer pages.', detail: `HTTP 413` }
          : describeHttpError(response.status, body));
        setApiStatus('error', `Last ${payload.kind === 'url' ? 'fetch' : 'conversion'} failed (HTTP ${response.status})`);
        return;
      }

      const requestedUrl = payload.kind === 'url' ? payload.url : (payload.baseUrl || '');
      const contentType = response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-type') : '';
      const parsed = parseReaderResponse(body, contentType, requestedUrl || 'about:blank');
      if (!parsed.content.trim()) {
        setError({
          title: payload.kind === 'url' ? 'The page came back empty' : 'Nothing came back from the conversion',
          hint: options.targetSelector
            ? 'Your target selector may not match anything here. Clear it under Cleaning and try again.'
            : (payload.kind === 'url'
              ? 'The page may load its content with JavaScript. Try a Wait For selector or a longer timeout under Fetching & API keys.'
              : 'The file may be scanned images or protected. Try another file or a page range.'),
          detail: parsed.warning || '',
        });
        setApiStatus('error', 'Last fetch came back empty');
        return;
      }

      const built = createResult(parsed, {
        format,
        requestedUrl,
        options,
        source: payload.kind,
        sourceLabel: label,
        payload: payload.kind === 'url' ? null : payload,
      });
      installResult(built);
      succeeded = true;
      const seconds = ((Date.now() - request.startedAt) / 1000).toFixed(1);
      setApiStatus('ok', `Last ${payload.kind === 'url' ? 'fetch' : 'conversion'} took ${seconds} s`);
      showStatus(`${payload.kind === 'url' ? 'Fetched' : 'Converted'} ${formatCount(parsed.content.length)} characters`);
    } catch (err) {
      // A newer request owns the UI now (or this one was replaced by an invalid URL).
      if (request !== state.request || request.reason === 'superseded') return;

      if (request.reason === 'cancelled') {
        showStatus('Fetch cancelled');
        setApiStatus('idle', 'Fetch cancelled');
      } else if (request.reason === 'timeout') {
        setApiStatus('error', 'Last fetch timed out');
        setError({
          title: 'The fetch took too long',
          hint: `No response after ${Math.round(clientTimeoutMs / 1000)} seconds. Increase the timeout under Fetching & API keys, or try again.`,
        });
      } else if (err && err.name === 'TypeError') {
        // fetch() rejects with a TypeError for network failures, CORS blocks and DNS errors
        setApiStatus('error', 'Couldn’t reach the Reader API');
        setError({
          title: 'Couldn’t reach the Reader API',
          hint: 'Check your internet connection. Browser extensions, ad blockers or firewalls can also block r.jina.ai.',
          detail: err.message,
        });
      } else {
        setApiStatus('error', 'Last fetch failed');
        setError({
          title: 'Something went wrong while fetching',
          hint: 'Try again. If it keeps happening, check the browser console for details.',
          detail: err && err.message ? err.message : String(err),
        });
        console.error(err);
      }
    } finally {
      clearTimeout(request.timer);
      if (request === state.request) {
        state.request = null;
        setLoading(false);
        if (succeeded) afterResultShown({ save: true });
      }
    }
  }

  // Shared follow-up whenever a document becomes the current result.
  function afterResultShown({ save = false } = {}) {
    renderChrome();
    renderDocument({ preserveSearchIndex: false });
    writeHashState(state.result);
    if (save) saveToHistory(state.result).then(refreshEarlierCopies);
    else refreshEarlierCopies();
  }

  // Re-run whatever produced a result: a URL fetch, or a resend of the HTML or file.
  function refetchResult(result, { noCache = false } = {}) {
    if (result.source === 'url') fetchWebsite(result.requestedUrl, { noCache });
    else if (result.payload) runFetch(result.payload, { noCache });
    else showStatus('This copy came from History. Paste or upload it again to convert it afresh.', 'error');
  }

  function retryLastAttempt() {
    const payload = state.lastPayload;
    if (!payload) return;
    if (payload.kind === 'url') fetchWebsite(payload.url);
    else runFetch(payload);
  }

  function handleNoticeAction(action) {
    const { result } = state;
    if (!result) return;
    if (action === 'retry-nocache') {
      refetchResult(result, { noCache: true });
    } else if (action === 'open-wait-for') {
      revealOption(elements.waitSelectorInput);
    } else if (action === 'clear-selector-retry') {
      setOption('targetSelector', '');
      refetchResult(result);
    } else if (action === 'remove-boilerplate-retry') {
      const current = state.options.removeSelector;
      setOption('removeSelector', current ? `${current}, ${BOILERPLATE_SELECTOR}` : BOILERPLATE_SELECTOR);
      refetchResult(result);
    }
  }

  // ---------------------------------------------------------------------------
  // Output actions
  // ---------------------------------------------------------------------------
  function handleCopy() {
    if (state.result) copyAs(currentFormat('copy').id);
  }

  function buildFileBaseName(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '');
      const path = u.pathname
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
      return path ? `${host}-${path}` : host;
    } catch {
      return 'website';
    }
  }

  function fileBaseFor(result) {
    if (result.source === 'url') return buildFileBaseName(result.requestedUrl);
    if (result.source === 'html' && /^https?:/.test(result.url)) return `${buildFileBaseName(result.url)}-pasted`;
    if (result.source === 'html' && /^Pasted HTML/.test(result.sourceLabel)) return 'pasted-html';
    const name = (result.sourceLabel || 'document').replace(/\.[^.]+$/, '');
    return name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'document';
  }

  function handleExport() {
    if (state.result) exportAs(currentFormat('export').id);
  }

  function downloadFile(fileName, content, mime) {
    const blob = new Blob([content], { type: content instanceof Uint8Array ? mime : `${mime};charset=utf-8` });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Revoking immediately can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  function clearBatch() {
    cancelBatch({ quiet: true });
    state.batch = null;
    state.screen = 'document';
    renderChrome();
    elements.batchView.replaceChildren();
    showStatus('Cleared batch');
  }

  function handleClearOutput() {
    if (state.screen === 'batch') {
      clearBatch();
      return;
    }
    abortPromptRun();
    state.promptRun = { running: false, controller: null, providerId: '', model: '', text: '', reasoning: '', error: '', usage: null };
    state.result = null;
    state.model = null;
    state.excluded = new Set();
    state.curatedCache = null;
    state.activeTab = 'document';
    state.compare = null;
    state.earlierCopies = [];
    state.screen = state.batch ? 'batch' : 'document';
    writeHashState(null);
    closeFormatMenus();
    clearError();
    clearTimeout(state.searchTimer);
    state.searchQuery = '';
    elements.searchInput.value = '';
    state.activeMatchIndex = 0;
    renderChrome();
    renderDocument();
    if (state.screen === 'batch') renderBatchView();
    showStatus('Cleared output');
  }

  async function copyWithToast(text, message) {
    const ok = await copyText(text);
    showStatus(ok ? message : 'Couldn’t copy. Your browser blocked clipboard access.', ok ? 'ok' : 'error');
  }

  function tableToCsv(table) {
    return [...table.querySelectorAll('tr')]
      .map((row) => [...row.querySelectorAll('th, td')].map((cell) => csvCell(cell.textContent)).join(','))
      .join('\n');
  }

  // Clicks inside the reading surface (delegated so re-renders don't need rebinding).
  function handleReaderClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const { dataset } = target;
    if (dataset.copySection) {
      const section = sectionById(dataset.copySection);
      if (section) copyWithToast(sectionMarkdown(section), `Copied “${truncate(section.title, 40)}”, about ${formatCount(estimateTokens(sectionMarkdown(section)))} tokens`);
    } else if (dataset.includeSection) {
      setSectionIncluded(dataset.includeSection, true);
    } else if (dataset.copyTable !== undefined) {
      const table = target.closest('.table-block').querySelector('table');
      copyWithToast(tableToCsv(table), `Copied table as CSV (${plural(table.querySelectorAll('tr').length, 'row', 'rows')})`);
    } else if (dataset.copyCode !== undefined) {
      const code = target.closest('.code-block').querySelector('code');
      copyWithToast(code.textContent, 'Copied code');
    } else if (dataset.noticeAction) {
      handleNoticeAction(dataset.noticeAction);
    } else if (dataset.countDoc !== undefined) {
      countDocumentTokens(target);
    } else if (dataset.fetchFresh !== undefined) {
      refetchResult(state.result);
    } else if (dataset.compareWith) {
      openCompare(Number(dataset.compareWith));
    }
  }

  function handleListsClick(event) {
    const target = event.target.closest('button');
    if (!target || !state.result) return;
    if (target.dataset.copyLinks) {
      const links = filteredLinks();
      const text = target.dataset.copyLinks === 'markdown'
        ? links.map((link) => `- [${(link.text || link.url).replace(/[[\]]/g, '\\$&')}](${link.url})`).join('\n')
        : links.map((link) => link.url).join('\n');
      copyWithToast(text, `Copied ${plural(links.length, 'link', 'links')}`);
    } else if (target.dataset.copyImages !== undefined) {
      copyWithToast(state.result.images.map((image) => image.url).join('\n'), `Copied ${plural(state.result.images.length, 'image URL', 'image URLs')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Output formats for Copy and Export. All of them use the curated content, so excluded
  // sections stay out whichever format is chosen.
  // ---------------------------------------------------------------------------
  const FORMAT_BADGES = { frontmatter: 'YAML', llm: 'LLM', plain: 'Text', rich: 'Rich', page: 'Page', json: 'JSON', chunks: 'Chunks' };

  function availableFormats(kind) {
    const { result } = state;
    return OUTPUT_FORMATS.filter((f) => f[kind] && (!result || f.for.includes(result.format)));
  }

  function currentFormat(kind) {
    const id = kind === 'copy' ? state.copyFormat : state.exportFormat;
    const list = availableFormats(kind);
    return list.find((f) => f.id === id) || list[0];
  }

  function formatName(f) {
    if (f.id !== 'source') return f.name;
    return state.result && state.result.format !== 'markdown' ? `As fetched (${FORMAT_LABELS[state.result.format]})` : 'Markdown';
  }

  function formatHint(f) {
    if (f.id !== 'source') return f.hint;
    return 'Exactly as fetched, minus any sections you left out';
  }

  // Sanitised HTML for the curated content (used by rich text, plain text and the web page).
  function renderCuratedHtml() {
    const { result } = state;
    const { content } = getCurated();
    if (result.format === 'text') return `<pre>${escapeHtml(content)}</pre>`;
    if (typeof DOMPurify === 'undefined' || typeof DOMPurify.sanitize !== 'function') return `<pre>${escapeHtml(content)}</pre>`;
    if (result.format === 'html') {
      try {
        sanitizeBaseUrl = result.url;
        return DOMPurify.sanitize(content);
      } finally {
        sanitizeBaseUrl = null;
      }
    }
    if (librariesMissingMessage()) return `<pre>${escapeHtml(content)}</pre>`;
    return renderMarkdownToSafeHtml(content, result.url);
  }

  const TEXT_BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'TABLE', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'HR']);

  // Readable plain text from sanitised HTML: paragraphs, list bullets and table rows survive;
  // formatting and link URLs don't.
  function htmlToPlainText(html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    const walk = (node, inPre) => {
      if (node.nodeType === Node.TEXT_NODE) return inPre ? node.nodeValue : node.nodeValue.replace(/\s+/g, ' ');
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return '';
      if (tag === 'BR') return '\n';
      if (tag === 'IMG') return node.getAttribute('alt') ? `[Image: ${node.getAttribute('alt')}]` : '';
      if (tag === 'PRE') return `\n\n${node.textContent.replace(/\n$/, '')}\n\n`;
      const inner = [...node.childNodes].map((child) => walk(child, inPre)).join('');
      if (tag === 'LI') {
        const list = node.parentElement;
        const marker = list && list.tagName === 'OL' ? `${[...list.children].indexOf(node) + 1}. ` : '- ';
        return `\n${marker}${inner.trim()}`;
      }
      if (tag === 'TR') return `\n${[...node.children].map((cell) => walk(cell, false).trim()).join('\t')}`;
      if (TEXT_BLOCKS.has(tag)) return `\n\n${inner}\n\n`;
      return inner;
    };
    return walk(doc.body, false)
      .split('\n').map((line) => line.replace(/[ \t]+$/g, '').replace(/^ +/, '')).join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n';
  }

  function wrapForLlm(content, result) {
    return [
      '<document>',
      `<source>${result.url}</source>`,
      `<title>${result.displayTitle}</title>`,
      '<document_content>',
      content.trim(),
      '</document_content>',
      '</document>',
    ].join('\n');
  }

  // JSON strings are valid YAML double-quoted scalars, so JSON.stringify quotes values safely.
  function buildFrontMatter(result) {
    const curated = getCurated();
    const lines = ['---', `title: ${JSON.stringify(result.displayTitle)}`, `source: ${JSON.stringify(result.url)}`];
    if (result.description) lines.push(`description: ${JSON.stringify(result.description)}`);
    if (result.publishedTime) lines.push(`published: ${JSON.stringify(result.publishedTime)}`);
    lines.push(`fetched: ${JSON.stringify(result.fetchedAt.toISOString())}`);
    if (curated.isPartial) lines.push(`sections: ${JSON.stringify(`${curated.includedSections} of ${curated.totalSections}`)}`);
    lines.push('---', '');
    return lines.join('\n');
  }

  function buildStandalonePage(result, bodyHtml) {
    const titleInBody = state.model && state.model.titleSectionId && !isExcluded(sectionById(state.model.titleSectionId));
    const published = result.publishedTime ? `, published ${escapeHtml(formatPublished(result.publishedTime))}` : '';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(result.displayTitle)}</title>
<style>
:root { color-scheme: light dark; --bg: #fafaf8; --text: #1d1e21; --muted: #55575e; --rule: #e2e2dd; --link: #0d6b63; }
@media (prefers-color-scheme: dark) { :root { --bg: #131416; --text: #e6e4df; --muted: #a3a19b; --rule: rgba(255,255,255,.12); --link: #5eead4; } }
body { margin: 0; background: var(--bg); color: var(--text); font: 17px/1.7 Georgia, 'Times New Roman', serif; }
main { max-width: 68ch; margin: 0 auto; padding: 48px 24px 96px; }
header { margin-bottom: 2em; padding-bottom: 1.2em; border-bottom: 1px solid var(--rule); font-family: system-ui, sans-serif; }
header p { margin: .3em 0; color: var(--muted); font-size: .85em; }
header h1 { font: 600 2em/1.15 Georgia, serif; margin: .25em 0; }
a { color: var(--link); } img { max-width: 100%; height: auto; }
pre { overflow-x: auto; padding: 12px; border: 1px solid var(--rule); border-radius: 6px; }
code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .88em; }
table { border-collapse: collapse; display: block; overflow-x: auto; font: .9em/1.45 system-ui, sans-serif; }
th, td { border: 1px solid var(--rule); padding: 6px 10px; text-align: left; vertical-align: top; }
blockquote { margin: 1.2em 0; padding-left: 1em; border-left: 3px solid var(--rule); color: var(--muted); }
</style>
</head>
<body>
<main>
<header>
<p><a href="${escapeHtml(result.url)}">${escapeHtml(displayHost(result.url))}</a></p>
${titleInBody ? '' : `<h1>${escapeHtml(result.displayTitle)}</h1>\n`}<p>Fetched ${escapeHtml(formatDateTime(result.fetchedAt))}${published}</p>
</header>
<article>
${bodyHtml}
</article>
</main>
</body>
</html>
`;
  }

  function buildJsonExport(result) {
    const curated = getCurated();
    const exact = cachedCount(curated.content);
    return {
      title: result.displayTitle,
      url: result.url,
      requestedUrl: result.requestedUrl,
      description: result.description || null,
      publishedTime: result.publishedTime || null,
      fetchedAt: result.fetchedAt.toISOString(),
      format: result.format,
      fetchOptions: describeOptions(result.options).map((item) => item.label),
      tokens: {
        estimate: curated.stats.tokenRange,
        jina: result.jinaTokens || null,
        claude: exact ? { model: exact.model, tokens: exact.tokens } : null,
      },
      sections: state.model
        ? outlineSections(state.model).map((section) => ({ title: section.title, level: section.level, included: !isExcluded(section), tokensEstimate: section.subtreeTokens }))
        : [],
      warnings: (result.notices || []).map((notice) => notice.title),
      content: curated.content,
      links: result.links,
      images: result.images,
    };
  }

  function buildOutput(id) {
    const { result } = state;
    const { content } = getCurated();
    switch (id) {
      case 'frontmatter': return `${buildFrontMatter(result)}\n${content.replace(/^\s+/, '')}`;
      case 'llm': return wrapForLlm(content, result);
      case 'plain': return htmlToPlainText(renderCuratedHtml());
      case 'page': return buildStandalonePage(result, renderCuratedHtml());
      case 'json': return `${JSON.stringify(buildJsonExport(result), null, 2)}\n`;
      case 'chunks': return chunksToJsonl();
      default: return content;
    }
  }

  async function copyRichText(html, plain) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem === 'function') {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })]);
        return true;
      }
    } catch {
      // fall through to the selection-based copy
    }
    try {
      const holder = el('div', { contenteditable: 'true', style: { position: 'fixed', left: '-9999px', top: '0', opacity: '0' } });
      holder.innerHTML = html; // already sanitised
      document.body.appendChild(holder);
      const range = document.createRange();
      range.selectNodeContents(holder);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const ok = document.execCommand('copy');
      selection.removeAllRanges();
      holder.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyAs(id) {
    const curated = getCurated();
    const f = OUTPUT_FORMATS.find((item) => item.id === id) || OUTPUT_FORMATS[0];
    let ok;
    let tokensNote = '';
    if (id === 'rich') {
      const html = renderCuratedHtml();
      ok = await copyRichText(html, htmlToPlainText(html));
    } else {
      const text = buildOutput(id);
      ok = await copyText(text);
      tokensNote = `, about ${formatTokenRange(estimateTokenRange(text))} tokens`;
    }
    if (!ok) {
      showStatus('Couldn’t copy. Your browser blocked clipboard access.', 'error');
      return;
    }
    const sections = curated.isPartial ? `${curated.includedSections} of ${curated.totalSections} sections` : '';
    if (id === 'source') {
      showStatus(`Copied ${sections || 'document'}${tokensNote}`);
    } else {
      showStatus(`Copied as ${f.name.toLowerCase()}${sections ? ` (${sections})` : ''}${tokensNote}`);
    }
  }

  function exportAs(id) {
    const { result } = state;
    const curated = getCurated();
    const f = OUTPUT_FORMATS.find((item) => item.id === id) || OUTPUT_FORMATS[0];
    const ext = id === 'source' ? FORMAT_EXTENSIONS[result.format] : f.ext;
    const mime = id === 'source' ? FORMAT_MIME_TYPES[result.format] : f.mime;
    const fileName = `${fileBaseFor(result)}${f.suffix || ''}.${ext}`;
    downloadFile(fileName, buildOutput(id), mime);
    showStatus(curated.isPartial ? `Downloaded ${fileName} (${curated.includedSections} of ${curated.totalSections} sections)` : `Downloaded ${fileName}`);
  }

  // --- Format menus (split buttons) ---------------------------------------------------
  function menuParts(kind) {
    return kind === 'copy'
      ? { menu: elements.copyMenu, toggle: elements.btnCopyMenu }
      : { menu: elements.exportMenu, toggle: elements.btnExportMenu };
  }

  function closeFormatMenus({ restoreFocus = null } = {}) {
    ['copy', 'export'].forEach((kind) => {
      const { menu, toggle } = menuParts(kind);
      menu.classList.add('hidden');
      toggle.setAttribute('aria-expanded', 'false');
    });
    if (restoreFocus) restoreFocus.focus();
  }

  function openFormatMenu(kind) {
    const { menu, toggle } = menuParts(kind);
    const wasOpen = !menu.classList.contains('hidden');
    closeFormatMenus();
    if (wasOpen || !state.result) return;
    const current = currentFormat(kind);
    menu.replaceChildren(
      el('p', { className: 'menu-label' }, kind === 'copy' ? 'Copy as' : 'Export as'),
      ...availableFormats(kind).map((f) => el('button', {
        type: 'button',
        className: 'menu-item',
        role: 'menuitemradio',
        'aria-checked': String(f.id === current.id),
        dataset: { format: f.id, kind },
      },
      el('span', { className: 'menu-item-name' }, formatName(f)),
      el('span', { className: 'menu-item-hint' }, formatHint(f)))),
    );
    menu.classList.remove('hidden');
    toggle.setAttribute('aria-expanded', 'true');
    (menu.querySelector('[aria-checked="true"]') || menu.querySelector('.menu-item')).focus();
  }

  function chooseFormat(kind, id) {
    if (kind === 'copy') {
      state.copyFormat = id;
      writeStorage('copyFormat', id === 'source' ? null : id);
    } else {
      state.exportFormat = id;
      writeStorage('exportFormat', id === 'source' ? null : id);
    }
    closeFormatMenus({ restoreFocus: kind === 'copy' ? elements.btnCopy : elements.btnExport });
    renderChrome();
    if (kind === 'copy') copyAs(id);
    else exportAs(id);
  }

  function handleMenuKeydown(event) {
    const menu = event.currentTarget;
    const items = [...menu.querySelectorAll('.menu-item')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeFormatMenus({ restoreFocus: menu === elements.copyMenu ? elements.btnCopyMenu : elements.btnExportMenu });
    } else if (event.key === 'Tab') {
      closeFormatMenus();
    }
  }

  // ---------------------------------------------------------------------------
  // Exact token counts & prompt execution across Claude, OpenAI, DeepSeek, Kimi
  // ---------------------------------------------------------------------------
  function countCacheKey(text) {
    return `${state.llmProvider}|${state.countModel}|${text.length}|${hashString(text)}`;
  }

  function cachedCount(text) {
    return state.tokenCounts.get(countCacheKey(text)) || null;
  }

  function extractLlmErrorMessage(body) {
    try {
      const json = JSON.parse(body);
      return (json.error && json.error.message) || json.message || '';
    } catch {
      return '';
    }
  }

  function describeLlmError(provider, status, body, actionLabel = 'request') {
    const message = extractLlmErrorMessage(body);
    if (status === 401) return `${provider.name} didn’t accept the API key. Check it under Fetching & API keys.`;
    if (status === 402) return `${provider.name} reported insufficient credit or quota.`;
    if (status === 403) return `This ${provider.name} API key isn’t allowed to perform this ${actionLabel}.`;
    if (status === 404 || (status === 400 && /model/i.test(message))) {
      return `${provider.name} doesn’t recognise the model “${state.countModel}”. Check the model name.`;
    }
    if (status === 413) return 'This text is too large for one request.';
    if (status === 429) return `${provider.name}’s rate limit was reached. Try again in a moment.`;
    return message ? `${provider.shortName} ${actionLabel} failed: ${truncate(message, 160)}` : `${provider.shortName} ${actionLabel} failed (HTTP ${status}).`;
  }

  async function countTokensExactly(text) {
    const provider = activeProvider();
    if (!provider.supportsExactCount || !provider.countUrl) {
      showStatus(`Exact token counting API isn’t available for ${provider.shortName}; showing estimate.`);
      return null;
    }
    const key = (state.keys[provider.id] || '').trim();
    if (!key) {
      if (state.result && state.result.source === 'demo') {
        const cacheKey = countCacheKey(text);
        const counted = { tokens: estimateTokens(text), model: `${state.countModel} (demo)` };
        state.tokenCounts.set(cacheKey, counted);
        return counted;
      }
      revealOption(elements.llmKeyInput);
      showStatus(`Add a ${provider.name} API key to count tokens exactly`, 'error');
      return null;
    }
    const cacheKey = countCacheKey(text);
    if (state.tokenCounts.has(cacheKey)) return state.tokenCounts.get(cacheKey);
    if (state.countsInFlight.has(cacheKey)) return null;
    state.countsInFlight.add(cacheKey);
    try {
      const headers = provider.id === 'claude'
        ? {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_VERSION,
          'anthropic-dangerous-direct-browser-access': 'true',
        }
        : {
          'content-type': 'application/json',
          Authorization: `Bearer ${key}`,
        };
      const response = await fetch(provider.countUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: state.countModel, messages: [{ role: 'user', content: text }] }),
      });
      const body = await response.text();
      if (!response.ok) {
        showStatus(describeLlmError(provider, response.status, body, 'token count'), 'error');
        return null;
      }
      let tokens = NaN;
      try {
        const parsed = JSON.parse(body);
        tokens = Number(
          provider.id === 'claude'
            ? parsed.input_tokens
            : (parsed.data && parsed.data.total_tokens !== undefined ? parsed.data.total_tokens : parsed.total_tokens),
        );
      } catch {
        tokens = NaN;
      }
      if (!Number.isFinite(tokens)) {
        showStatus(`${provider.shortName} returned an unexpected response to the token count.`, 'error');
        return null;
      }
      const counted = { tokens, model: state.countModel, provider: provider.shortName };
      state.tokenCounts.set(cacheKey, counted);
      return counted;
    } catch {
      showStatus(`Couldn’t reach ${provider.endpointHost}. Check your connection or content blocker.`, 'error');
      return null;
    } finally {
      state.countsInFlight.delete(cacheKey);
    }
  }

  async function runCount(button, text, onDone) {
    if (!text.trim()) return;
    if (button) {
      button.disabled = true;
      button.textContent = 'Counting…';
    }
    const counted = await countTokensExactly(text);
    if (counted) showStatus(`${formatCount(counted.tokens)} tokens with ${counted.model}`);
    onDone();
  }

  function countDocumentTokens(button) {
    runCount(button, getCurated().content, () => {
      if (state.result) renderMasthead();
    });
  }

  async function readSseStream(response, onEvent) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        const dataLines = block.split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart());
        if (!dataLines.length) continue;
        const payload = dataLines.join('\n').trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          onEvent(JSON.parse(payload));
        } catch {
          // Ignore malformed/keepalive SSE frames
        }
      }
    }
  }

  function abortPromptRun() {
    if (state.promptRun && state.promptRun.controller) {
      try {
        state.promptRun.controller.abort();
      } catch {
        // ignore
      }
      state.promptRun.controller = null;
      state.promptRun.running = false;
    }
  }

  function renderPromptResponse() {
    const run = state.promptRun;
    const hasOutput = Boolean(run.running || run.text || run.reasoning || run.error);
    elements.promptResponseWrap.classList.toggle('hidden', !hasOutput);
    if (!hasOutput) return;

    const providerLabel = LLM_PROVIDERS[run.providerId] ? LLM_PROVIDERS[run.providerId].shortName : 'LLM';
    elements.promptResponseTitle.textContent = run.running
      ? `Running with ${providerLabel} (${run.model})…`
      : `${providerLabel} (${run.model})`;

    const usageParts = [];
    if (run.usage) {
      if (Number.isFinite(run.usage.input)) usageParts.push(`${formatCount(run.usage.input)} in`);
      if (Number.isFinite(run.usage.output)) usageParts.push(`${formatCount(run.usage.output)} out`);
    }
    elements.promptResponseUsage.textContent = usageParts.join(' / ');

    elements.promptResponseWrap.dataset.status = run.error ? 'error' : (run.running ? 'running' : 'done');
    elements.promptResponseReasoningWrap?.classList.toggle('hidden', !run.reasoning);
    if (run.reasoning) elements.promptResponseReasoning.textContent = run.reasoning;

    elements.promptResponseBody.classList.toggle('is-error', Boolean(run.error));
    if (run.error) {
      elements.promptResponseBody.textContent = run.error;
    } else if (run.text) {
      elements.promptResponseBody.innerHTML = renderMarkdownToSafeHtml(run.text, 'about:blank');
    } else {
      elements.promptResponseBody.textContent = 'Waiting for response…';
    }
    elements.btnCopyResponse.disabled = !run.text;
  }

  async function runPromptWithLlm() {
    if (state.promptRun.running) {
      abortPromptRun();
      renderPromptPreview();
      renderPromptResponse();
      showStatus('Prompt run stopped');
      return;
    }
    if (!state.result) return;
    if (usesPlaceholder(promptInstructions(), 'question') && !state.prompt.question.trim()) {
      elements.promptQuestion.focus();
      showStatus('Add your question first', 'error');
      return;
    }
    const provider = activeProvider();
    const key = (state.keys[provider.id] || '').trim();
    if (!key) {
      if (state.result && state.result.source === 'demo') {
        await runDemoPrompt(provider, activeCountModel());
        return;
      }
      revealOption(elements.llmKeyInput);
      showStatus(`Enter your ${provider.name} API key under Fetching & API keys first`, 'error');
      return;
    }

    const prompt = buildPrompt();
    const model = activeCountModel();
    const controller = new AbortController();
    state.promptRun = {
      running: true,
      controller,
      providerId: provider.id,
      model,
      text: '',
      reasoning: '',
      error: '',
      usage: null,
    };
    renderPromptPreview();
    renderPromptResponse();

    let renderPending = false;
    const scheduleResponseRender = () => {
      if (renderPending) return;
      renderPending = true;
      requestAnimationFrame(() => {
        renderPending = false;
        renderPromptResponse();
      });
    };

    try {
      const headers = provider.id === 'claude'
        ? {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_VERSION,
          'anthropic-dangerous-direct-browser-access': 'true',
        }
        : {
          'content-type': 'application/json',
          Authorization: `Bearer ${key}`,
        };
      const payload = provider.id === 'claude'
        ? { model, max_tokens: 4096, stream: true, messages: [{ role: 'user', content: prompt }] }
        : {
          model,
          stream: true,
          ...(provider.id === 'openai' || provider.id === 'deepseek' ? { stream_options: { include_usage: true } } : {}),
          messages: [{ role: 'user', content: prompt }],
        };

      const response = await fetch(provider.chatUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text();
        state.promptRun.error = describeLlmError(provider, response.status, body, 'request');
        showStatus(state.promptRun.error, 'error');
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && response.body) {
        await readSseStream(response, (ev) => {
          if (provider.id === 'claude') {
            if (ev.type === 'message_start' && ev.message && ev.message.usage) {
              state.promptRun.usage = { input: Number(ev.message.usage.input_tokens) };
            } else if (ev.type === 'content_block_delta' && ev.delta) {
              if (ev.delta.type === 'text_delta' && ev.delta.text) state.promptRun.text += ev.delta.text;
              if (ev.delta.type === 'thinking_delta' && ev.delta.thinking) state.promptRun.reasoning += ev.delta.thinking;
            } else if (ev.type === 'message_delta' && ev.usage) {
              state.promptRun.usage = { ...(state.promptRun.usage || {}), output: Number(ev.usage.output_tokens) };
            } else if (ev.type === 'error' && ev.error && ev.error.message) {
              state.promptRun.error = ev.error.message;
            }
          } else {
            const choice = ev.choices && ev.choices[0];
            if (choice && choice.delta) {
              if (choice.delta.content) state.promptRun.text += choice.delta.content;
              const deltaReasoning = choice.delta.reasoning_content || choice.delta.reasoning;
              if (deltaReasoning) state.promptRun.reasoning += deltaReasoning;
            }
            if (ev.usage) {
              state.promptRun.usage = {
                input: Number(ev.usage.prompt_tokens),
                output: Number(ev.usage.completion_tokens),
              };
            }
          }
          scheduleResponseRender();
        });
      } else {
        const json = await response.json();
        if (provider.id === 'claude') {
          state.promptRun.text = (json.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
          state.promptRun.reasoning = (json.content || []).filter((b) => b.type === 'thinking').map((b) => b.thinking).join('');
          if (json.usage) state.promptRun.usage = { input: Number(json.usage.input_tokens), output: Number(json.usage.output_tokens) };
        } else {
          const msg = json.choices && json.choices[0] && json.choices[0].message;
          state.promptRun.text = (msg && msg.content) || '';
          state.promptRun.reasoning = (msg && (msg.reasoning_content || msg.reasoning)) || '';
          if (json.usage) state.promptRun.usage = { input: Number(json.usage.prompt_tokens), output: Number(json.usage.completion_tokens) };
        }
      }
      if (!state.promptRun.error && state.promptRun.text) {
        showStatus(`Completed with ${provider.shortName} (${model})`);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      state.promptRun.error = `Couldn’t reach ${provider.endpointHost}. Check your connection or browser content blocker.`;
      showStatus(state.promptRun.error, 'error');
    } finally {
      if (state.promptRun.controller === controller) {
        state.promptRun.running = false;
        state.promptRun.controller = null;
        renderPromptPreview();
        renderPromptResponse();
      }
    }
  }

  function buildDemoReply(provider, model) {
    const title = state.result ? state.result.displayTitle : 'Demo Document';
    const templateId = state.prompt.templateId;
    const modelMeta = findProviderModel(provider, model);
    const isReasoningModel = modelMeta ? Boolean(modelMeta.reasoning) : /reasoner|thinking|fable|astra|pro|sonnet|opus/i.test(model);
    const reasoning = isReasoningModel
      ? `1. Reviewed curated Markdown from "${title}".\n2. Matched prompt template "${templateId}" for ${provider.shortName} (${model}).\n3. Grounded response strictly in extracted sections without external knowledge.`
      : '';

    let text;
    if (templateId === 'facts') {
      text = `### Key Facts (${provider.shortName} Demo)\n\n- **Document**: ${title}\n- **Primary recommendation**: Clean Markdown outperforms raw HTML by trimming navigation/footer boilerplate (45%–70% token savings).\n- **Chunking presets**: 250 tokens (precision lookup), 500 tokens (general RAG), 1,000–2,000 tokens (synthesis).\n- **Boundary format**: Place long documents above instructions inside \`<document>\` tags.`;
    } else if (templateId === 'flashcards') {
      text = `### Q&A Flashcards (${provider.shortName} Demo)\n\n1. **Q:** Why strip navigation and footers before embedding?\n   **A:** Boilerplate dilutes semantic similarity and wastes context window budget.\n2. **Q:** When should you choose 500-token chunks?\n   **A:** For general RAG and documentation search balancing precision and recall.\n3. **Q:** Why place long documents before instructions?\n   **A:** It keeps task formatting rules fresh at the end of the prompt.`;
    } else if (templateId === 'translate') {
      const lang = state.prompt.language.trim() || 'Spanish';
      text = `### Demo Translation (${lang})\n\n*Simulated output for **${title}** translated into **${lang}** while preserving Markdown headings, tables, and code blocks.*\n\nEnter a ${provider.name} API key under **Fetching & API keys** to run a live translation.`;
    } else if (templateId === 'question') {
      const q = state.prompt.question.trim() || 'What are the main takeaways?';
      text = `### Answer (${provider.shortName} Demo)\n\n> *"Removing navigation chrome, cookie banners, and duplicate footers often cuts token usage by 45% to 70% while improving retrieval precision."*\n\nFor your question (**"${q}"**): the extracted document highlights section-aware chunking, clean Markdown hierarchy, and XML prompt boundaries as the core workflow improvements.`;
    } else {
      text = `### Summary (${provider.shortName} Demo)\n\n- **Clean input first**: Stripping navigation, headers, and footers cuts token overhead by 45%–70%.\n- **Heading-aware chunking**: Splitting on Markdown headings keeps code blocks and paragraphs intact.\n- **Right-sized chunks**: Choose 250, 500, or 1,000–2,000 tokens depending on lookup vs. synthesis.\n- **XML boundaries**: Wrapping long documents in \`<document>\` tags above instructions improves adherence.\n- **Local privacy**: API keys stay in \`sessionStorage\` and HTML previews are sandboxed.\n\n**Takeaway:** Structured Markdown extraction turns noisy webpages into deterministic, RAG-ready context.\n\n*Simulated demo response — enter a ${provider.name} API key under **Fetching & API keys** to run live models.*`;
    }
    return { text, reasoning };
  }

  async function runDemoPrompt(provider, model) {
    const prompt = buildPrompt();
    const controller = new AbortController();
    const { text, reasoning } = buildDemoReply(provider, model);
    state.promptRun = {
      running: true,
      controller,
      providerId: provider.id,
      model: `${model} (demo)`,
      text: '',
      reasoning,
      error: '',
      usage: { input: estimateTokens(prompt), output: 0 },
    };
    renderPromptPreview();
    renderPromptResponse();

    const words = text.split(/(\s+)/);
    const step = Math.max(4, Math.ceil(words.length / 18));
    for (let i = 0; i < words.length; i += step) {
      if (controller.signal.aborted) return;
      state.promptRun.text += words.slice(i, i + step).join('');
      state.promptRun.usage.output = estimateTokens(state.promptRun.text);
      renderPromptResponse();
      await pause(35, controller.signal);
    }
    if (controller.signal.aborted) return;
    state.promptRun.running = false;
    state.promptRun.controller = null;
    renderPromptPreview();
    renderPromptResponse();
    showStatus(`Demo completed with ${provider.shortName} (simulated — no API key used)`);
  }

  function loadDemoDocument(demoId = 'guide') {
    const demo = DEMO_DOCUMENTS[demoId] || DEMO_DOCUMENTS.guide;
    abortActiveRequest('superseded');
    state.request = null;
    if (state.isLoading) setLoading(false);
    clearError();
    state.lastPayload = null;
    const parsed = {
      content: demo.content,
      url: demo.url,
      title: demo.title,
      description: demo.description,
      publishedTime: demo.publishedTime,
      warning: '',
      links: demo.links,
      images: demo.images,
      jinaTokens: null,
    };
    const built = createResult(parsed, {
      format: 'markdown',
      requestedUrl: demo.url,
      options: { ...OPTION_DEFAULTS },
      source: 'demo',
      sourceLabel: `Demo: ${demo.title}`,
    });
    updateFormatUI('markdown');
    installResult(built);
    setApiStatus('ok', 'Loaded demo test data');
    showStatus('Loaded demo document (no API keys required)');
    afterResultShown({ save: true });
  }

  // ---------------------------------------------------------------------------
  // Prompt tab: wrap the document in a task-specific prompt for an LLM
  // ---------------------------------------------------------------------------
  function allTemplates() {
    return [...PROMPT_TEMPLATES, ...state.savedTemplates];
  }

  function templateById(id) {
    return allTemplates().find((template) => template.id === id) || PROMPT_TEMPLATES[0];
  }

  function promptInstructions() {
    return state.prompt.instructions !== null ? state.prompt.instructions : templateById(state.prompt.templateId).text;
  }

  function usesPlaceholder(text, name) {
    return new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(text);
  }

  function promptPieces() {
    const { result } = state;
    const { content } = getCurated();
    const instructions = fillPlaceholders(promptInstructions(), {
      title: result.displayTitle,
      url: result.url,
      language: state.prompt.language.trim() || 'English',
      question: state.prompt.question.trim() || '[your question]',
    }).trim();
    const doc = state.prompt.xml ? wrapForLlm(content, result) : content.trim();
    return { instructions, doc };
  }

  // Long documents work best above the instructions, so that's the default order.
  function buildPrompt() {
    const { instructions, doc } = promptPieces();
    const ordered = state.prompt.order === 'doc-first' ? [doc, instructions] : [instructions, doc];
    return ordered.filter(Boolean).join('\n\n');
  }

  function renderPromptTemplateOptions() {
    const groups = [el('optgroup', { label: 'Built-in' }, PROMPT_TEMPLATES.map((t) => el('option', { value: t.id }, t.name)))];
    if (state.savedTemplates.length) {
      groups.push(el('optgroup', { label: 'Saved' }, state.savedTemplates.map((t) => el('option', { value: t.id }, t.name))));
    }
    elements.promptTemplate.replaceChildren(...groups);
    elements.promptTemplate.value = templateById(state.prompt.templateId).id;
  }

  function renderPromptView() {
    if (!state.result) return;
    const raw = promptInstructions();
    if (document.activeElement !== elements.promptInstructions) elements.promptInstructions.value = raw;
    if (document.activeElement !== elements.promptLanguage) elements.promptLanguage.value = state.prompt.language;
    elements.promptLanguageField.classList.toggle('hidden', !usesPlaceholder(raw, 'language'));
    elements.promptQuestionField.classList.toggle('hidden', !usesPlaceholder(raw, 'question'));
    elements.promptXml.checked = state.prompt.xml;
    document.querySelectorAll('input[name="prompt-order"]').forEach((radio) => {
      radio.checked = radio.value === state.prompt.order;
    });
    elements.btnPromptReset.classList.toggle('hidden', state.prompt.instructions === null);
    elements.btnPromptDelete.classList.toggle('hidden', !templateById(state.prompt.templateId).saved);
    renderPromptPreview();
  }

  function renderPromptPreview() {
    const { instructions, doc } = promptPieces();
    const lines = doc.split('\n');
    const head = PROMPT_PREVIEW_HEAD_LINES;
    const tail = PROMPT_PREVIEW_TAIL_LINES;
    const docNodes = lines.length > head + tail + 3
      ? [
        `${lines.slice(0, head).join('\n')}\n`,
        el('span', { className: 'prompt-elided' }, `… ${formatCount(lines.length - head - tail)} more lines of the document …`),
        `\n${lines.slice(-tail).join('\n')}`,
      ]
      : [doc];
    const instructionNode = instructions
      ? el('span', { className: 'prompt-instructions-text' }, instructions)
      : el('span', { className: 'prompt-elided' }, 'No instructions yet. Choose a task or write your own.');
    const children = state.prompt.order === 'doc-first'
      ? [...docNodes, '\n\n', instructionNode]
      : [instructionNode, '\n\n', ...docNodes];
    elements.promptPreview.replaceChildren(...children);

    if (elements.promptXmlTag) elements.promptXmlTag.textContent = state.prompt.xml ? 'XML Structured' : 'Plain Text';
    const provider = activeProvider();
    const prompt = buildPrompt();
    const exact = cachedCount(prompt);
    const tokenNodes = [el('span', null, `≈ ${formatTokenRange(estimateTokenRange(prompt))} tokens (estimate)`)];
    if (exact) tokenNodes.push(el('span', { className: 'token-exact' }, `${formatCount(exact.tokens)} with ${exact.model}`));
    elements.promptTokens.replaceChildren(...tokenNodes);
    const hasKey = Boolean((state.keys[provider.id] || '').trim());
    const isDemo = Boolean(state.result && state.result.source === 'demo');
    elements.btnCountPrompt.classList.toggle('hidden', !provider.supportsExactCount || Boolean(exact));
    elements.btnCountPrompt.disabled = false;
    elements.btnCountPrompt.textContent = `Count with ${provider.shortName}`;
    elements.btnRunPrompt.textContent = state.promptRun.running
      ? 'Stop'
      : (!hasKey && isDemo ? `Run Demo (${provider.shortName})` : `Run with ${provider.shortName}`);
    renderPromptResponse();
  }

  function updatePrompt(changes, { save = false } = {}) {
    Object.assign(state.prompt, changes);
    if (save) savePromptSettings();
    renderPromptView();
  }

  function saveCurrentTemplate() {
    const name = elements.promptSaveName.value.trim();
    if (!name) {
      elements.promptSaveName.focus();
      showStatus('Give the template a name first', 'error');
      return;
    }
    const text = promptInstructions();
    const existing = state.savedTemplates.find((t) => t.name === name);
    if (existing) existing.text = text;
    else state.savedTemplates.push({ id: `saved:${name}`, name, text, saved: true });
    writeStorage('promptTemplates', JSON.stringify(state.savedTemplates.map(({ name: n, text: t }) => ({ name: n, text: t }))));
    elements.promptSaveName.value = '';
    state.prompt.templateId = `saved:${name}`;
    state.prompt.instructions = null;
    savePromptSettings();
    renderPromptTemplateOptions();
    renderPromptView();
    showStatus(existing ? `Updated template “${name}”` : `Saved template “${name}”`);
  }

  function deleteCurrentTemplate() {
    const template = templateById(state.prompt.templateId);
    if (!template.saved) return;
    state.savedTemplates = state.savedTemplates.filter((t) => t.id !== template.id);
    writeStorage('promptTemplates', state.savedTemplates.length ? JSON.stringify(state.savedTemplates.map(({ name, text }) => ({ name, text }))) : null);
    state.prompt.templateId = 'summary';
    state.prompt.instructions = null;
    savePromptSettings();
    renderPromptTemplateOptions();
    renderPromptView();
    showStatus(`Deleted template “${template.name}”`);
  }

  async function copyPrompt() {
    if (usesPlaceholder(promptInstructions(), 'question') && !state.prompt.question.trim()) {
      elements.promptQuestion.focus();
      showStatus('Add your question first', 'error');
      return;
    }
    const prompt = buildPrompt();
    const ok = await copyText(prompt);
    showStatus(ok ? `Copied prompt, about ${formatTokenRange(estimateTokenRange(prompt))} tokens` : 'Couldn’t copy. Your browser blocked clipboard access.', ok ? 'ok' : 'error');
  }

  // ---------------------------------------------------------------------------
  // Sources: web page, batch, pasted HTML, file
  // ---------------------------------------------------------------------------
  function setSourceMode(mode) {
    if (!SOURCE_MODES.includes(mode)) return;
    state.sourceMode = mode;
    writeStorage('sourceMode', mode === 'url' ? null : mode);
    renderSourceMode();
  }

  function renderSourceMode() {
    const mode = state.sourceMode;
    elements.sourceModeButtons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.sourceMode === mode)));
    Object.entries(elements.sourceSections).forEach(([name, section]) => section.classList.toggle('hidden', name !== mode));
    elements.panelInputTitle.textContent = SOURCE_TITLES[mode];
    elements.urlTools.classList.toggle('hidden', mode !== 'url');
    elements.urlLengthTag.classList.toggle('hidden', mode !== 'url');
    if (mode === 'batch') renderBatchSummary();
    updateFetchButton();
  }

  function batchParse() {
    if (!state.batchParse || state.batchParse.text !== state.batchText) {
      const parsed = Lib ? Lib.extractUrls(state.batchText) : { urls: [], duplicates: 0, invalid: 0, fromSitemap: false };
      state.batchParse = { text: state.batchText, ...parsed };
    }
    return state.batchParse;
  }

  function renderBatchSummary() {
    if (!state.batchText.trim()) {
      elements.batchSummary.textContent = `Up to ${MAX_BATCH_URLS} pages, fetched ${BATCH_CONCURRENCY} at a time.`;
      return;
    }
    const { urls, duplicates, fromSitemap } = batchParse();
    const parts = [`${plural(urls.length, 'URL', 'URLs')} found${fromSitemap ? ' in the sitemap' : ''}`];
    if (duplicates) parts.push(`${plural(duplicates, 'duplicate', 'duplicates')} skipped`);
    if (urls.length > MAX_BATCH_URLS) parts.push(`only the first ${MAX_BATCH_URLS} will be fetched`);
    elements.batchSummary.textContent = `${parts.join(', ')}.`;
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function readFileAs(file, how) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
      if (how === 'text') reader.readAsText(file);
      else reader.readAsDataURL(file);
    });
  }

  const FILE_KIND_NOTES = {
    document: 'Will be converted by Jina',
    html: 'HTML, will be converted by Jina',
    local: 'Opens directly, nothing is uploaded',
  };

  async function selectFile(file) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      showStatus(`That file is ${formatBytes(file.size)}. Files can be up to 10 MB.`, 'error');
      return;
    }
    const match = file.name.match(/\.([^.]+)$/);
    const ext = match ? match[1].toLowerCase() : '';
    const info = { name: file.name, size: file.size, ext };
    try {
      if (LOCAL_TEXT_EXTENSIONS[ext]) {
        info.kind = 'local';
        info.format = LOCAL_TEXT_EXTENSIONS[ext];
        info.text = await readFileAs(file, 'text');
      } else if (HTML_EXTENSIONS.includes(ext)) {
        info.kind = 'html';
        info.text = await readFileAs(file, 'text');
      } else if (DOCUMENT_EXTENSIONS.includes(ext) || file.type === 'application/pdf') {
        info.kind = 'document';
        info.isPdf = ext === 'pdf' || file.type === 'application/pdf';
        info.base64 = String(await readFileAs(file, 'dataURL')).split(',')[1] || '';
      } else {
        showStatus(`.${ext || 'unknown'} files can’t be converted. Use PDF, Word, Excel, PowerPoint, HTML, Markdown or text.`, 'error');
        return;
      }
    } catch {
      showStatus('Couldn’t read that file.', 'error');
      return;
    }
    state.file = info;
    renderFileInfo();
    updateFetchButton();
  }

  function renderFileInfo() {
    const { file } = state;
    elements.fileInfo.classList.toggle('hidden', !file);
    elements.filePagesGroup.classList.toggle('hidden', !file || file.kind !== 'document');
    if (!file) {
      elements.fileInfo.replaceChildren();
      return;
    }
    elements.fileInfo.replaceChildren(
      el('div', { className: 'file-info-text' },
        el('strong', null, file.name),
        el('span', null, `${formatBytes(file.size)}. ${FILE_KIND_NOTES[file.kind]}.`)),
      el('button', { type: 'button', className: 'btn btn-sm', dataset: { clearFile: '' } }, 'Remove'),
    );
  }

  function clearFile() {
    state.file = null;
    elements.fileInput.value = '';
    renderFileInfo();
    updateFetchButton();
  }

  function convertHtml() {
    if (!state.htmlInput.trim()) return;
    if (!requireJinaKey()) return;
    let baseUrl = state.htmlBase.trim();
    if (baseUrl) {
      if (!/^https?:\/\//i.test(baseUrl)) baseUrl = `https://${baseUrl}`;
      try {
        // eslint-disable-next-line no-new
        new URL(baseUrl);
      } catch {
        showStatus('The page address isn’t a valid URL, so relative links won’t be resolved.', 'error');
        baseUrl = '';
      }
    }
    runFetch({ kind: 'html', html: state.htmlInput, baseUrl, label: baseUrl ? `Pasted HTML from ${displayHost(baseUrl)}` : 'Pasted HTML' });
  }

  function convertFile() {
    const { file } = state;
    if (!file) return;
    if (file.kind === 'local') openLocalFile(file);
    else if (!requireJinaKey()) return;
    else if (file.kind === 'html') runFetch({ kind: 'html', html: file.text, baseUrl: '', label: file.name });
    else runFetch({ kind: 'file', name: file.name, size: file.size, isPdf: file.isPdf, base64: file.base64, pages: elements.filePagesInput.value.trim() });
  }

  // Markdown and text files skip the network entirely.
  function openLocalFile(file) {
    if (!file.text.trim()) {
      showStatus('That file is empty.', 'error');
      return;
    }
    abortActiveRequest('superseded');
    state.request = null;
    if (state.isLoading) setLoading(false);
    const parsed = {
      content: file.text, url: 'about:blank', title: '', description: '', publishedTime: '', warning: '', links: null, images: null, jinaTokens: null,
    };
    const built = createResult(parsed, { format: file.format, requestedUrl: '', options: { ...OPTION_DEFAULTS }, source: 'file', sourceLabel: file.name });
    clearError();
    state.lastPayload = null;
    installResult(built);
    setApiStatus('ok', `Opened ${file.name}`);
    showStatus(`Opened ${file.name}`);
    afterResultShown({ save: true });
  }

  function startFromInput() {
    if (state.isLoading) {
      cancelFetch();
      return;
    }
    if (state.sourceMode === 'batch' && state.batch && state.batch.running) {
      cancelBatch();
      return;
    }
    if (state.sourceMode === 'batch') startBatch();
    else if (state.sourceMode === 'html') convertHtml();
    else if (state.sourceMode === 'file') convertFile();
    else fetchWebsite();
  }

  // ---------------------------------------------------------------------------
  // Shareable links and the bookmarklet. The address bar always reflects the current page:
  // #url=…&format=…&keep=… reopens it with the same extraction options.
  // ---------------------------------------------------------------------------
  function appBaseUrl() {
    return window.location.href.split('#')[0];
  }

  function shareParams(result) {
    const params = new URLSearchParams();
    params.set('url', result.requestedUrl);
    if (result.format !== 'markdown') params.set('format', result.format);
    const o = result.options;
    if (o.targetSelector) params.set('keep', o.targetSelector);
    if (o.removeSelector) params.set('remove', o.removeSelector);
    if (o.waitForSelector) params.set('wait', o.waitForSelector);
    if (o.images !== 'all') params.set('images', o.images);
    if (o.links !== 'inline') params.set('links', o.links);
    if (o.removeOverlay) params.set('overlay', '1');
    if (o.maxTokens) params.set('max', String(o.maxTokens));
    if (o.engine !== 'auto') params.set('engine', o.engine);
    return params;
  }

  function shareLink(result) {
    return `${appBaseUrl()}#${shareParams(result).toString()}`;
  }

  function writeHashState(result) {
    try {
      const target = result && result.source === 'url' ? shareLink(result) : appBaseUrl();
      if (window.location.href !== target) window.history.replaceState(null, '', target);
    } catch {
      // Some file:// contexts refuse replaceState; the share button still works.
    }
  }

  function readHashState() {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return null;
    const params = new URLSearchParams(raw);
    const url = params.get('url');
    if (!url) return null;
    // Links that carry options reproduce them exactly; plain links (the bookmarklet) keep yours.
    const hasOptions = SHARE_OPTION_PARAMS.some((key) => params.has(key));
    const options = hasOptions ? normaliseOptions({
      ...OPTION_DEFAULTS,
      timeout: state.options.timeout,
      noCache: state.options.noCache,
      targetSelector: params.get('keep') || '',
      removeSelector: params.get('remove') || '',
      waitForSelector: params.get('wait') || '',
      images: params.get('images') || 'all',
      links: params.get('links') || 'inline',
      removeOverlay: params.get('overlay') === '1',
      maxTokens: params.get('max') || 0,
      engine: params.get('engine') || 'auto',
    }) : null;
    return { url, format: params.get('format'), options };
  }

  function applyHashState() {
    const shared = readHashState();
    if (!shared) return false;
    if (state.result && state.result.source === 'url' && shareLink(state.result) === window.location.href) return false;
    setSourceMode('url');
    if (shared.format) updateFormatUI(shared.format);
    if (shared.options) {
      state.options = shared.options;
      saveOptions();
      renderOptionChips();
      renderOptionControls();
    }
    state.url = shared.url;
    updateUrlUI();
    fetchWebsite(shared.url);
    return true;
  }

  async function copyShareLink() {
    const { result } = state;
    if (!result || result.source !== 'url') return;
    const ok = await copyText(shareLink(result));
    if (!ok) showStatus('Couldn’t copy. Your browser blocked clipboard access.', 'error');
    else if (window.location.protocol === 'file:') showStatus('Copied link. It only works on this computer while the app is opened as a local file.');
    else showStatus('Copied a link that reopens this page with the same options');
  }

  function setupBookmarklet() {
    const hosted = /^https?:$/.test(window.location.protocol);
    const code = `javascript:(()=>{window.open(${JSON.stringify(`${appBaseUrl()}#url=`)}+encodeURIComponent(location.href),'_blank')})()`;
    elements.bookmarkletLinks.forEach((link) => {
      link.setAttribute('href', code);
      link.addEventListener('click', (e) => {
        e.preventDefault();
        showStatus('Drag this link to your bookmarks bar, then click it on any page.');
      });
    });
    document.querySelectorAll('.bookmarklet-hosted, .drawer-bookmarklet').forEach((node) => node.classList.toggle('hidden', !hosted));
    if (elements.bookmarkletLocal) elements.bookmarkletLocal.classList.toggle('hidden', hosted);
  }

  // ---------------------------------------------------------------------------
  // History: every fetch is saved locally (IndexedDB) unless turned off
  // ---------------------------------------------------------------------------
  function historyKey(result) {
    return result.source === 'url'
      ? `url|${result.format}|${result.requestedUrl}`
      : `${result.source}|${result.format}|${result.sourceLabel}`;
  }

  async function initHistory() {
    const { store } = state.history;
    state.history.available = Boolean(store && (await store.open()));
    elements.historyEnabled.checked = state.history.enabled;
    if (state.history.available) await loadHistoryEntries();
    renderHistoryDrawer();
  }

  async function loadHistoryEntries() {
    if (!state.history.available) return;
    state.history.entries = await state.history.store.list();
    renderHistoryCount();
    if (state.history.open) renderHistoryList();
  }

  function renderHistoryCount() {
    const count = state.history.entries.length;
    elements.historyCount.textContent = count ? formatCount(count) : '';
    elements.historyCount.classList.toggle('hidden', !count);
  }

  async function saveToHistory(result) {
    const { history } = state;
    if (!result || !history.available || !history.enabled || result.fromHistory) return;
    if (result.content.length > MAX_HISTORY_CHARS) return;
    const stats = calculateStats(result.content);
    const entry = {
      key: historyKey(result),
      source: result.source,
      sourceLabel: result.sourceLabel,
      requestedUrl: result.requestedUrl,
      url: result.url,
      title: result.displayTitle,
      format: result.format,
      fetchedAt: result.fetchedAt.getTime(),
      words: stats.words,
      chars: stats.chars,
      hash: `${Lib.fnv1a(result.content)}:${result.content.length}`,
      options: { ...result.options },
      publishedTime: result.publishedTime || '',
    };
    const body = {
      content: result.content,
      title: result.title,
      description: result.description,
      links: result.links,
      images: result.images,
      warning: result.warning,
      jinaTokens: result.jinaTokens,
      summarySource: result.summarySource,
    };
    try {
      const saved = await history.store.save(entry, body, { maxEntries: HISTORY_LIMIT });
      if (saved) result.historyId = saved.id;
      await loadHistoryEntries();
    } catch (err) {
      console.warn('Could not save to History', err);
    }
  }

  async function refreshEarlierCopies() {
    const { result } = state;
    if (!result || !state.history.available) return;
    const copies = (await state.history.store.findByKey(historyKey(result))).filter((entry) => entry.id !== result.historyId);
    if (state.result !== result) return;
    state.earlierCopies = copies;
    if (state.screen === 'document') renderMasthead();
    if (state.history.open) renderHistoryList();
  }

  function openHistory() {
    state.history.open = true;
    elements.historyDrawer.classList.remove('hidden');
    elements.historyBackdrop.classList.remove('hidden');
    elements.btnHistory.setAttribute('aria-expanded', 'true');
    renderHistoryDrawer();
    loadHistoryEntries();
    (state.history.available ? elements.historySearch : elements.btnCloseHistory).focus();
  }

  function closeHistory({ restoreFocus = true } = {}) {
    if (!state.history.open) return;
    state.history.open = false;
    elements.historyDrawer.classList.add('hidden');
    elements.historyBackdrop.classList.add('hidden');
    elements.btnHistory.setAttribute('aria-expanded', 'false');
    clearTimeout(state.history.confirmClear);
    state.history.confirmClear = null;
    if (restoreFocus) elements.btnHistory.focus();
  }

  function renderHistoryDrawer() {
    const { available } = state.history;
    elements.historyUnavailable.classList.toggle('hidden', available);
    elements.historySearch.disabled = !available;
    elements.historySearchBodies.disabled = !available;
    elements.historyEnabled.disabled = !available;
    renderHistoryList();
  }

  function dayLabel(time) {
    const date = new Date(time);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    const daysAgo = Math.round((today - day) / 86400000);
    if (daysAgo <= 0) return 'Today';
    if (daysAgo === 1) return 'Yesterday';
    if (daysAgo < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
    return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
  }

  function entrySubtitle(entry) {
    if (entry.source !== 'url') return entry.sourceLabel;
    try {
      const u = new URL(entry.requestedUrl);
      return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : truncate(decodeURI(u.pathname), 48)}`;
    } catch {
      return entry.requestedUrl;
    }
  }

  function renderHistoryList() {
    const { entries, query, bodyMatches, available } = state.history;
    renderClearHistoryButton();
    if (!available) {
      elements.historyList.replaceChildren();
      elements.historySummary.textContent = '';
      return;
    }
    const q = query.trim().toLowerCase();
    const shown = q
      ? entries.filter((e) => `${e.title} ${e.requestedUrl} ${e.sourceLabel}`.toLowerCase().includes(q) || (bodyMatches && bodyMatches.has(e.id)))
      : entries;
    const totalChars = entries.reduce((sum, e) => sum + (e.chars || 0), 0);
    if (!entries.length) elements.historySummary.textContent = '';
    else if (q) elements.historySummary.textContent = `${plural(shown.length, 'match', 'matches')} of ${formatCount(entries.length)}`;
    else elements.historySummary.textContent = `${plural(entries.length, 'saved page', 'saved pages')}, about ${formatBytes(totalChars)} of text`;

    if (!entries.length) {
      elements.historyList.replaceChildren(el('p', { className: 'drawer-empty' }, state.history.enabled
        ? 'Pages you fetch will appear here, so you can reopen them without fetching again.'
        : 'Saving is off. Turn it on below to keep the pages you fetch.'));
      return;
    }
    if (!shown.length) {
      elements.historyList.replaceChildren(el('p', { className: 'drawer-empty' }, 'Nothing matches.'));
      return;
    }

    const currentKey = state.result ? historyKey(state.result) : null;
    const groups = new Map();
    shown.forEach((entry) => {
      const label = dayLabel(entry.fetchedAt);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(entry);
    });
    elements.historyList.replaceChildren(...[...groups].map(([label, items]) => el('section', { className: 'history-group' },
      el('h3', { className: 'history-day' }, label),
      el('ul', { className: 'history-items' }, items.map((entry) => {
        const isCurrent = Boolean(state.result && state.result.historyId === entry.id);
        const canCompare = Boolean(state.result && currentKey === entry.key && !isCurrent);
        const time = new Date(entry.fetchedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        const unchanged = entry.checks > 1 ? `, unchanged across ${entry.checks} fetches` : '';
        return el('li', { className: `history-item${isCurrent ? ' is-current' : ''}` },
          el('button', { type: 'button', className: 'history-open', dataset: { historyOpen: String(entry.id) }, title: entry.requestedUrl || entry.sourceLabel },
            el('span', { className: 'history-title' }, entry.title || entrySubtitle(entry)),
            el('span', { className: 'history-meta' }, entrySubtitle(entry)),
            el('span', { className: 'history-meta' }, `${time}, ${FORMAT_LABELS[entry.format]}, ${plural(entry.words || 0, 'word', 'words')}${unchanged}`)),
          el('div', { className: 'history-actions' },
            isCurrent ? el('span', { className: 'history-current' }, 'Showing') : null,
            canCompare ? el('button', { type: 'button', className: 'link-btn', dataset: { historyCompare: String(entry.id) } }, 'Compare') : null,
            el('button', {
              type: 'button', className: 'history-delete', dataset: { historyDelete: String(entry.id) }, 'aria-label': `Delete “${entry.title || entrySubtitle(entry)}” from History`, title: 'Delete',
            }, '×')));
      })))));
  }

  function renderClearHistoryButton() {
    const count = state.history.entries.length;
    const confirming = Boolean(state.history.confirmClear);
    elements.btnClearHistory.textContent = confirming ? `Click again to delete ${plural(count, 'page', 'pages')}` : 'Clear history';
    elements.btnClearHistory.classList.toggle('is-danger', confirming);
    elements.btnClearHistory.disabled = !count || !state.history.available;
  }

  let historySearchTimer = null;
  function scheduleHistorySearch() {
    clearTimeout(historySearchTimer);
    historySearchTimer = setTimeout(async () => {
      const q = state.history.query.trim();
      state.history.bodyMatches = state.history.searchBodies && q.length >= 2 ? await state.history.store.searchBodies(q) : null;
      renderHistoryList();
    }, 150);
  }

  async function openFromHistory(id) {
    const record = await state.history.store.get(id);
    if (!record) {
      showStatus('That saved page is no longer available.', 'error');
      loadHistoryEntries();
      return;
    }
    const { entry, body } = record;
    abortActiveRequest('superseded');
    state.request = null;
    if (state.isLoading) setLoading(false);
    const parsed = {
      content: body.content,
      url: entry.url || entry.requestedUrl || 'about:blank',
      title: body.title || '',
      description: body.description || '',
      publishedTime: entry.publishedTime || '',
      warning: body.warning || '',
      links: body.links || null,
      images: body.images || null,
      jinaTokens: body.jinaTokens || null,
    };
    const built = createResult(parsed, {
      format: entry.format,
      requestedUrl: entry.requestedUrl || '',
      options: normaliseOptions(entry.options),
      source: entry.source || 'url',
      sourceLabel: entry.sourceLabel,
      fetchedAt: new Date(entry.fetchedAt),
      fromHistory: true,
      historyId: entry.id,
    });
    if (body.summarySource) built.result.summarySource = body.summarySource;
    clearError();
    installResult(built);
    closeHistory({ restoreFocus: false });
    if (entry.source === 'url') {
      state.url = entry.requestedUrl;
      updateUrlUI();
    }
    afterResultShown();
    showStatus(`Opened the copy saved ${formatDateTime(new Date(entry.fetchedAt))}`);
  }

  async function deleteHistoryEntry(id) {
    await state.history.store.remove([id]);
    if (state.result && state.result.historyId === id) state.result.historyId = null;
    await loadHistoryEntries();
    await refreshEarlierCopies();
    if (!state.earlierCopies.length && state.result && state.screen === 'document') renderMasthead();
    showStatus('Deleted from History');
  }

  async function clearHistory() {
    const { history } = state;
    if (!history.confirmClear) {
      history.confirmClear = setTimeout(() => {
        history.confirmClear = null;
        renderClearHistoryButton();
      }, 4000);
      renderClearHistoryButton();
      return;
    }
    clearTimeout(history.confirmClear);
    history.confirmClear = null;
    await history.store.clear();
    if (state.result) state.result.historyId = null;
    state.earlierCopies = [];
    await loadHistoryEntries();
    renderHistoryList();
    if (state.result && state.screen === 'document') renderMasthead();
    showStatus('History cleared');
  }

  function handleHistoryClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const { dataset } = target;
    if (dataset.historyOpen) openFromHistory(Number(dataset.historyOpen));
    else if (dataset.historyCompare) openCompare(Number(dataset.historyCompare));
    else if (dataset.historyDelete) deleteHistoryEntry(Number(dataset.historyDelete));
  }

  // ---------------------------------------------------------------------------
  // Batch: fetch many pages, two at a time, backing off when rate-limited
  // ---------------------------------------------------------------------------
  const BATCH_STATUS_LABELS = {
    queued: 'Queued', fetching: 'Fetching', waiting: 'Waiting', done: 'Done', failed: 'Failed', cancelled: 'Stopped',
  };

  function batchCounts(batch) {
    const counts = { queued: 0, fetching: 0, waiting: 0, done: 0, failed: 0, cancelled: 0 };
    batch.items.forEach((item) => {
      counts[item.status] += 1;
    });
    return counts;
  }

  function startBatch() {
    if (!requireJinaKey()) return;
    const { urls } = batchParse();
    if (!urls.length) {
      showStatus('Add at least one URL to fetch', 'error');
      return;
    }
    if (state.batch && state.batch.running) cancelBatch({ quiet: true });
    const batch = {
      id: ++state.batchSeq,
      items: urls.slice(0, MAX_BATCH_URLS).map((url, index) => ({ index, url, status: 'queued', result: null, model: null, stats: null, error: '', note: '' })),
      running: false,
      format: state.format,
      options: { ...state.options },
      controller: new AbortController(),
      startedAt: Date.now(),
    };
    state.batch = batch;
    state.screen = 'batch';
    renderChrome();
    renderBatchView();
    runBatchQueue(batch, batch.items);
  }

  async function runBatchQueue(batch, items) {
    batch.running = true;
    updateFetchButton();
    setApiStatus('busy', `Batch: 0 of ${batch.items.length}`);
    const queue = items.slice();
    const worker = async () => {
      while (queue.length && !batch.controller.signal.aborted) {
        const item = queue.shift();
        await fetchBatchItem(batch, item);
        batchProgress(batch);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, queue.length) }, worker));
    batch.items.forEach((item) => {
      if (item.status === 'queued' || item.status === 'waiting') item.status = 'cancelled';
    });
    batch.running = false;
    if (state.batch !== batch) return;
    const counts = batchCounts(batch);
    const summary = `${counts.done} fetched${counts.failed ? `, ${counts.failed} failed` : ''}`;
    setApiStatus(counts.failed && !counts.done ? 'error' : 'ok', `Batch: ${summary}`);
    if (!batch.cancelledQuietly) {
      showStatus(batch.controller.signal.aborted ? `Batch stopped: ${counts.done} fetched` : `Batch finished: ${summary}`, counts.failed && !counts.done ? 'error' : 'ok');
    }
    renderChrome();
    if (state.screen === 'batch') renderBatchView();
  }

  function batchProgress(batch) {
    if (state.batch !== batch) return;
    if (batch.running) {
      const counts = batchCounts(batch);
      setApiStatus('busy', `Batch: ${counts.done + counts.failed} of ${batch.items.length}`);
    }
    if (state.screen === 'batch' && !state.isLoading) renderBatchView();
    updateBackToBatch();
  }

  function pause(ms, signal) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }

  async function fetchBatchItem(batch, item) {
    for (let attempt = 1; attempt <= BATCH_ATTEMPTS; attempt++) {
      if (batch.controller.signal.aborted) {
        item.status = 'cancelled';
        return;
      }
      item.status = 'fetching';
      item.note = attempt > 1 ? `Attempt ${attempt} of ${BATCH_ATTEMPTS}` : '';
      batchProgress(batch);

      const controller = new AbortController();
      const stop = () => controller.abort();
      batch.controller.signal.addEventListener('abort', stop);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, batch.options.timeout * 1000 + CLIENT_TIMEOUT_GRACE_MS);
      let retryIn = 0;
      try {
        const { url, init } = buildReaderRequest({ kind: 'url', url: item.url }, batch.format, batch.options);
        const response = await fetch(url, { ...init, signal: controller.signal });
        const body = await response.text();
        if ((response.status === 429 || response.status >= 500) && attempt < BATCH_ATTEMPTS) {
          retryIn = 2000 * 2 ** (attempt - 1);
        } else if (!response.ok) {
          item.status = 'failed';
          item.error = describeHttpError(response.status, body).title;
          return;
        } else {
          const contentType = response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-type') : '';
          const parsed = parseReaderResponse(body, contentType, item.url);
          if (!parsed.content.trim()) {
            item.status = 'failed';
            item.error = 'The page came back empty';
            return;
          }
          const built = createResult(parsed, { format: batch.format, requestedUrl: item.url, options: batch.options, source: 'url' });
          item.result = built.result;
          item.model = built.model;
          item.stats = calculateStats(parsed.content);
          item.status = 'done';
          item.error = '';
          item.note = '';
          saveToHistory(built.result);
          return;
        }
      } catch (err) {
        if (batch.controller.signal.aborted) {
          item.status = 'cancelled';
          return;
        }
        if (attempt < BATCH_ATTEMPTS && !timedOut) {
          retryIn = 2000 * 2 ** (attempt - 1);
        } else {
          item.status = 'failed';
          item.error = timedOut ? 'Timed out' : 'Couldn’t reach the Reader API';
          return;
        }
      } finally {
        clearTimeout(timer);
        batch.controller.signal.removeEventListener('abort', stop);
      }
      item.status = 'waiting';
      item.note = `Retrying in ${Math.round(retryIn / 1000)} s`;
      batchProgress(batch);
      await pause(retryIn, batch.controller.signal);
    }
  }

  function cancelBatch({ quiet = false } = {}) {
    const { batch } = state;
    if (!batch || !batch.running) return;
    batch.cancelledQuietly = quiet;
    batch.controller.abort();
  }

  function retryBatch() {
    if (!requireJinaKey()) return;
    const { batch } = state;
    if (!batch || batch.running) return;
    const again = batch.items.filter((item) => item.status === 'failed' || item.status === 'cancelled');
    if (!again.length) return;
    again.forEach((item) => {
      item.status = 'queued';
      item.error = '';
      item.note = '';
    });
    batch.controller = new AbortController();
    batch.cancelledQuietly = false;
    renderBatchView();
    runBatchQueue(batch, again);
  }

  function openBatchItem(index) {
    const item = state.batch && state.batch.items[index];
    if (!item || !item.result) return;
    clearError();
    installResult({ result: item.result, model: item.model });
    state.url = item.url;
    updateUrlUI();
    afterResultShown();
  }

  function updateBackToBatch() {
    const { batch } = state;
    const show = Boolean(batch) && state.screen === 'document';
    elements.btnBackToBatch.classList.toggle('hidden', !show);
    if (show) {
      const counts = batchCounts(batch);
      elements.backToBatchLabel.textContent = `Batch (${counts.done}/${batch.items.length})`;
    }
  }

  function batchDoneItems() {
    return state.batch ? state.batch.items.filter((item) => item.status === 'done') : [];
  }

  // Several documents in Anthropic's recommended multi-document structure.
  function batchAsLlm(items) {
    return [
      '<documents>',
      ...items.map((item, i) => [
        `<document index="${i + 1}">`,
        `<source>${item.result.url}</source>`,
        `<title>${item.result.displayTitle}</title>`,
        '<document_content>',
        item.result.content.trim(),
        '</document_content>',
        '</document>',
      ].join('\n')),
      '</documents>',
    ].join('\n');
  }

  function batchAsMarkdown(items) {
    return items.map((item) => `# ${item.result.displayTitle}\n\nSource: <${item.result.url}>\n\n${item.result.content.trim()}\n`).join('\n---\n\n');
  }

  function batchZip(items) {
    const ext = FORMAT_EXTENSIONS[state.batch.format];
    const used = new Map();
    const names = items.map((item) => {
      const base = buildFileBaseName(item.url);
      const n = (used.get(base) || 0) + 1;
      used.set(base, n);
      return n === 1 ? `${base}.${ext}` : `${base}-${n}.${ext}`;
    });
    const files = items.map((item, i) => ({ name: names[i], data: item.result.content }));
    files.push({
      name: 'index.json',
      data: `${JSON.stringify(items.map((item, i) => ({
        file: names[i],
        url: item.url,
        finalUrl: item.result.url,
        title: item.result.displayTitle,
        fetchedAt: item.result.fetchedAt.toISOString(),
        words: item.stats.words,
        tokensEstimate: item.stats.tokenRange,
      })), null, 2)}\n`,
    });
    return Lib.createZip(files, new Date());
  }

  function batchFileStem() {
    const date = new Date(state.batch.startedAt);
    const pad = (n) => String(n).padStart(2, '0');
    return `batch-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  }

  async function handleBatchClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const { dataset } = target;
    const items = batchDoneItems();
    if (dataset.batchOpen) {
      openBatchItem(Number(dataset.batchOpen));
    } else if (dataset.batchAction === 'cancel') {
      cancelBatch();
    } else if (dataset.batchAction === 'retry') {
      retryBatch();
    } else if (dataset.batchAction === 'copy-llm') {
      const text = batchAsLlm(items);
      copyWithToast(text, `Copied ${plural(items.length, 'page', 'pages')} for an LLM, about ${formatTokenRange(estimateTokenRange(text))} tokens`);
    } else if (dataset.batchAction === 'download-combined') {
      const ext = FORMAT_EXTENSIONS[state.batch.format];
      downloadFile(`${batchFileStem()}.${ext}`, batchAsMarkdown(items), FORMAT_MIME_TYPES[state.batch.format]);
      showStatus(`Downloaded ${plural(items.length, 'page', 'pages')} as one file`);
    } else if (dataset.batchAction === 'download-zip') {
      downloadFile(`${batchFileStem()}.zip`, batchZip(items), 'application/zip');
      showStatus(`Downloaded ${plural(items.length, 'page', 'pages')} as a .zip`);
    }
  }

  function renderBatchView() {
    const { batch } = state;
    if (!batch) {
      elements.batchView.replaceChildren();
      return;
    }
    const focusKey = document.activeElement && elements.batchView.contains(document.activeElement)
      ? (document.activeElement.dataset.batchAction || `open-${document.activeElement.dataset.batchOpen}`)
      : null;
    const counts = batchCounts(batch);
    const total = batch.items.length;
    const doneItems = batchDoneItems();
    const tokenRange = doneItems.reduce((acc, item) => ({ low: acc.low + item.stats.tokenRange.low, high: acc.high + item.stats.tokenRange.high }), { low: 0, high: 0 });
    const summary = [`${counts.done} of ${total} fetched`];
    if (counts.failed) summary.push(`${counts.failed} failed`);
    if (counts.cancelled) summary.push(`${counts.cancelled} stopped`);
    if (batch.running) summary.push(`${counts.queued + counts.fetching + counts.waiting} to go`);
    const actionButton = (action, label, primary = false) => el('button', { type: 'button', className: `reader-btn${primary ? ' reader-btn-primary' : ''}`, dataset: { batchAction: action } }, label);

    const header = el('div', { className: 'batch-header' },
      el('div', { className: 'batch-heading' },
        el('h2', { className: 'batch-title' }, `Batch of ${plural(total, 'page', 'pages')}`),
        el('p', { className: 'list-summary' }, `${summary.join(', ')}.${doneItems.length ? ` About ${formatTokenRange(tokenRange)} tokens in total.` : ''}`)),
      el('div', {
        className: 'batch-progress', role: 'progressbar', 'aria-label': 'Batch progress', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(counts.done + counts.failed + counts.cancelled),
      },
      el('span', { className: 'bar-done', style: { width: `${(counts.done / total) * 100}%` } }),
      el('span', { className: 'bar-failed', style: { width: `${((counts.failed + counts.cancelled) / total) * 100}%` } })),
      el('div', { className: 'list-actions' },
        batch.running ? actionButton('cancel', 'Stop') : null,
        !batch.running && counts.failed + counts.cancelled ? actionButton('retry', `Retry ${counts.failed + counts.cancelled}`) : null,
        doneItems.length ? actionButton('copy-llm', 'Copy all for an LLM') : null,
        doneItems.length && batch.format !== 'html' ? actionButton('download-combined', 'Download as one file') : null,
        doneItems.length ? actionButton('download-zip', 'Download .zip', true) : null));

    const list = el('ol', { className: 'batch-list' }, batch.items.map((item) => el('li', { className: 'batch-item', dataset: { status: item.status } },
      el('span', { className: 'batch-status' }, BATCH_STATUS_LABELS[item.status]),
      el('div', { className: 'batch-main' },
        item.status === 'done'
          ? el('button', { type: 'button', className: 'batch-open', dataset: { batchOpen: String(item.index) } }, item.result.displayTitle)
          : el('span', { className: 'batch-name' }, displayHost(item.url)),
        el('span', { className: 'batch-url' }, item.url),
        item.error ? el('span', { className: 'batch-error' }, item.error) : null,
        item.note && item.status !== 'done' ? el('span', { className: 'batch-note' }, item.note) : null),
      item.status === 'done'
        ? el('span', { className: 'batch-stats' }, `${plural(item.stats.words, 'word', 'words')}`, el('br'), `≈ ${formatTokenRange(item.stats.tokenRange, true)} tokens`)
        : null)));
    elements.batchView.replaceChildren(header, list);

    if (focusKey) {
      const selector = focusKey.startsWith('open-') ? `[data-batch-open="${focusKey.slice(5)}"]` : `[data-batch-action="${focusKey}"]`;
      const again = elements.batchView.querySelector(selector);
      if (again) again.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Chunks for retrieval: split the curated document at headings, near a token target
  // ---------------------------------------------------------------------------
  function headingPath(section) {
    const path = [];
    for (let node = section; node; node = node.parent) {
      if (!node.isPreamble) path.unshift(node.title);
    }
    return path;
  }

  function splitOversized(text, target) {
    const pieces = [];
    let current = '';
    const flush = () => {
      if (current.trim()) pieces.push(current.trim());
      current = '';
    };
    text.split('\n').forEach((line) => {
      if (estimateTokens(line) > target) {
        flush();
        const size = Math.max(200, Math.floor(target * 3.4));
        for (let i = 0; i < line.length; i += size) pieces.push(line.slice(i, i + size));
        return;
      }
      if (current && estimateTokens(`${current}\n${line}`) > target) flush();
      current = current ? `${current}\n${line}` : line;
    });
    flush();
    return pieces;
  }

  function blocksOf(text, isMarkdown) {
    if (isMarkdown && typeof marked !== 'undefined' && typeof marked.lexer === 'function') {
      try {
        return marked.lexer(text).map((token) => token.raw).filter((raw) => raw.trim());
      } catch {
        // fall back to paragraphs
      }
    }
    return text.split(/\n{2,}/).filter((block) => block.trim());
  }

  function addUnits(units, text, headings, target, isMarkdown) {
    const tokens = estimateTokens(text);
    if (tokens <= target) {
      units.push({ text, headings, tokens });
      return;
    }
    blocksOf(text, isMarkdown).forEach((block) => {
      const blockTokens = estimateTokens(block);
      if (blockTokens <= target) units.push({ text: block, headings, tokens: blockTokens });
      else splitOversized(block, target).forEach((piece) => units.push({ text: piece, headings, tokens: estimateTokens(piece) }));
    });
  }

  function computeChunks() {
    const { result, model } = state;
    const target = state.chunk.size;
    const cache = state.chunkCache;
    if (cache && cache.result === result && cache.version === state.exclusionVersion && cache.size === target) return cache.chunks;
    const units = [];
    const title = (result.displayTitle || '').trim().toLowerCase();
    if (result.format === 'markdown' && model) {
      model.sections.forEach((section) => {
        if (isExcluded(section) || !section.text.trim()) return;
        let headings = headingPath(section);
        // The page title already leads every chunk, so don't repeat it as the first heading.
        if (headings[0] && headings[0].trim().toLowerCase() === title) headings = headings.slice(1);
        addUnits(units, section.text, headings, target, true);
      });
    } else {
      const text = result.format === 'html' ? htmlToPlainText(renderCuratedHtml()) : getCurated().content;
      addUnits(units, text, [], target, false);
    }
    const chunks = (Lib ? Lib.packChunks(units, target) : []).map((chunk) => ({ ...chunk, tokens: estimateTokens(chunk.text) }));
    state.chunkCache = { result, version: state.exclusionVersion, size: target, chunks };
    return chunks;
  }

  function chunkText(chunk, result) {
    if (!state.chunk.headings) return chunk.text;
    return `${[result.displayTitle, ...chunk.headings].filter(Boolean).join(' > ')}\n\n${chunk.text}`;
  }

  function chunksToJsonl() {
    const { result } = state;
    const chunks = computeChunks();
    const base = fileBaseFor(result);
    const source = result.source === 'url' ? result.url : result.sourceLabel;
    return `${chunks.map((chunk, i) => {
      const text = chunkText(chunk, result);
      return JSON.stringify({
        id: `${base}#${i + 1}`,
        source,
        title: result.displayTitle,
        chunk: i + 1,
        of: chunks.length,
        headings: chunk.headings,
        tokens_estimate: estimateTokens(text),
        text,
      });
    }).join('\n')}\n`;
  }

  function renderChunksView() {
    const { result } = state;
    if (!result) return;
    elements.chunkSize.value = String(state.chunk.size);
    elements.chunkHeadings.checked = state.chunk.headings;
    const chunks = computeChunks();
    const target = state.chunk.size;
    const curated = getCurated();
    if (!chunks.length) {
      elements.chunksSummary.textContent = 'Nothing to chunk.';
      elements.chunkList.replaceChildren();
      return;
    }
    const sizes = chunks.map((chunk) => chunk.tokens);
    const min = Math.min(...sizes);
    const max = Math.max(...sizes);
    const range = min === max ? `about ${formatCount(min)}` : `${formatCount(min)}–${formatCount(max)}`;
    const scope = curated.isPartial ? `, from ${curated.includedSections} of ${curated.totalSections} sections` : '';
    elements.chunksSummary.textContent = `${plural(chunks.length, 'chunk', 'chunks')}, ${range} tokens each${scope}.`;
    elements.chunkList.replaceChildren(...chunks.map((chunk, i) => el('li', { className: 'chunk-item' },
      el('div', { className: 'chunk-head' },
        el('span', { className: 'chunk-index' }, `${i + 1}`),
        el('span', { className: 'chunk-path', title: chunk.sections.join('\n') },
          chunk.headings.length ? chunk.headings.join(' › ') : 'Start of document',
          chunk.sections.length > 1 ? el('span', { className: 'chunk-more' }, ` and ${plural(chunk.sections.length - 1, 'more section', 'more sections')}`) : null),
        el('span', { className: 'chunk-tokens' }, `≈ ${formatCount(chunk.tokens)}`)),
      el('span', { className: 'chunk-bar', 'aria-hidden': 'true' }, el('span', { style: { '--fill': String(Math.min(1, chunk.tokens / target)) } })),
      el('p', { className: 'chunk-excerpt' }, truncate(chunk.text.replace(/\s+/g, ' ').trim(), 260)))));
  }

  function handleChunksClick(event) {
    const target = event.target.closest('[data-chunks]');
    if (!target || !state.result) return;
    const jsonl = chunksToJsonl();
    const count = computeChunks().length;
    if (target.dataset.chunks === 'copy') {
      copyWithToast(jsonl, `Copied ${plural(count, 'chunk', 'chunks')} as JSON Lines`);
    } else {
      const fileName = `${fileBaseFor(state.result)}-chunks.jsonl`;
      downloadFile(fileName, jsonl, 'application/x-ndjson');
      showStatus(`Downloaded ${fileName} (${plural(count, 'chunk', 'chunks')})`);
    }
  }

  // ---------------------------------------------------------------------------
  // Compare: line diff between this document and another saved copy of it
  // ---------------------------------------------------------------------------
  async function openCompare(otherId) {
    const { result } = state;
    if (!result || !state.history.available || !Lib) return;
    const record = await state.history.store.get(otherId);
    if (!record) {
      showStatus('That saved copy is no longer available.', 'error');
      return;
    }
    const other = { id: record.entry.id, content: record.body.content, fetchedAt: new Date(record.entry.fetchedAt), label: 'saved copy' };
    const current = { id: result.historyId, content: result.content, fetchedAt: result.fetchedAt, label: result.fromHistory ? 'the copy you have open' : 'this fetch' };
    const [older, newer] = other.fetchedAt <= current.fetchedAt ? [other, current] : [current, other];
    state.compare = {
      older, newer, otherId: other.id, diff: Lib.diffLines(older.content, newer.content), expanded: new Set(), showAll: false,
    };
    state.screen = 'compare';
    closeHistory({ restoreFocus: false });
    renderChrome();
    renderCompareView();
  }

  const DIFF_SIGNS = { equal: ' ', delete: '−', insert: '+' };

  function renderDiffRow(row) {
    if (row.type === 'skip') {
      return el('div', { className: 'diff-row diff-skip' },
        el('button', { type: 'button', className: 'link-btn', dataset: { expand: row.key } }, `Show ${plural(row.count, 'unchanged line', 'unchanged lines')}`));
    }
    const text = el('span', { className: 'diff-text' });
    if (row.parts) {
      row.parts.forEach((part) => {
        if (!part.changed) {
          text.append(part.text);
          return;
        }
        const [, lead, core, trail] = part.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
        if (lead) text.append(lead);
        if (core) text.append(el('mark', { className: 'diff-word' }, core));
        if (trail) text.append(trail);
      });
    }
    else text.append(row.text || '\u00a0');
    return el('div', { className: `diff-row diff-${row.type}` },
      el('span', { className: 'diff-ln' }, row.oldNo ? String(row.oldNo) : ''),
      el('span', { className: 'diff-ln' }, row.newNo ? String(row.newNo) : ''),
      el('span', { className: 'diff-sign', title: row.type === 'insert' ? 'Added' : row.type === 'delete' ? 'Removed' : null }, DIFF_SIGNS[row.type]),
      text);
  }

  function renderCompareView() {
    const cmp = state.compare;
    const { result } = state;
    if (!cmp || !result) {
      elements.compareView.replaceChildren();
      return;
    }
    const { diff } = cmp;
    const changed = diff.added || diff.removed;
    let stats;
    if (diff.tooLarge) stats = 'Too many changes to show line by line.';
    else if (changed) stats = `${plural(diff.added, 'line', 'lines')} added, ${plural(diff.removed, 'line', 'lines')} removed.`;
    else stats = 'No changes: the two copies are identical.';

    const others = state.earlierCopies;
    const header = el('div', { className: 'compare-header' },
      el('button', { type: 'button', className: 'reader-btn', dataset: { compareAction: 'back' } }, '← Back to the document'),
      el('div', { className: 'compare-heading' },
        el('h2', { className: 'batch-title' }, `Changes to ${result.displayTitle}`),
        el('p', { className: 'list-summary' },
          `From ${formatMoments(cmp.older.fetchedAt, cmp.newer.fetchedAt)[0]} (${cmp.older.label}) to ${formatMoments(cmp.older.fetchedAt, cmp.newer.fetchedAt)[1]} (${cmp.newer.label}). `,
          el('strong', null, stats))),
      el('div', { className: 'list-actions' },
        others.length > 1
          ? el('label', { className: 'inline-field' }, 'Compare with ',
            el('select', { className: 'prompt-input compact-select', dataset: { compareAction: 'pick' } },
              others.map((entry) => el('option', { value: String(entry.id), selected: entry.id === cmp.otherId }, new Date(entry.fetchedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })))))
          : null,
        changed && !diff.tooLarge
          ? el('label', { className: 'prompt-check' }, el('input', { type: 'checkbox', dataset: { compareAction: 'show-all' }, checked: cmp.showAll }), el('span', null, 'Show unchanged lines'))
          : null));

    let body;
    if (diff.tooLarge) {
      body = el('p', { className: 'list-empty' }, 'These copies differ in too many places for a line-by-line view. Try comparing copies fetched closer together.');
    } else if (!changed) {
      body = el('p', { className: 'list-empty' }, 'Nothing has changed between these copies.');
    } else {
      const rows = cmp.showAll ? diff.rows : Lib.collapseRows(diff.rows, { context: 3, expanded: cmp.expanded });
      body = el('div', { className: 'diff', role: 'region', 'aria-label': 'Line-by-line changes' }, rows.map(renderDiffRow));
    }
    elements.compareView.replaceChildren(header, body);
  }

  function handleCompareClick(event) {
    const target = event.target.closest('button');
    if (!target || !state.compare) return;
    if (target.dataset.compareAction === 'back') {
      state.screen = 'document';
      renderChrome();
      renderMasthead();
    } else if (target.dataset.expand) {
      state.compare.expanded.add(target.dataset.expand);
      renderCompareView();
    }
  }

  function handleCompareChange(event) {
    const { compareAction } = event.target.dataset;
    if (compareAction === 'pick') openCompare(Number(event.target.value));
    else if (compareAction === 'show-all') {
      state.compare.showAll = event.target.checked;
      renderCompareView();
    }
  }

  // ---------------------------------------------------------------------------
  // Search: highlights matches in whichever view is visible, so counts and navigation always
  // correspond to what's on screen. Interface elements and excluded sections are skipped.
  // ---------------------------------------------------------------------------
  function getSearchContainer() {
    if (!state.result || state.activeTab !== 'document') return null;
    const view = effectiveView();
    if (view === 'markdown') return elements.markdownPreview;
    if (view === 'raw') return elements.rawPre;
    return null; // the sandboxed HTML preview can't be searched from here
  }

  function clearHighlights(container) {
    const marks = container.querySelectorAll('mark.search-highlight');
    if (!marks.length) return;
    const parents = new Set();
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parents.add(parent);
    });
    parents.forEach((parent) => parent.normalize());
  }

  function resetSearchMatches() {
    state.searchMatches = [];
    state.searchTruncated = false;
    state.activeMark = null;
  }

  function applySearch({ preserveIndex = false, scroll = true } = {}) {
    clearHighlights(elements.rawPre);
    clearHighlights(elements.markdownPreview);
    resetSearchMatches();

    const container = getSearchContainer();
    const query = state.searchQuery;
    if (!preserveIndex) state.activeMatchIndex = 0;

    if (!query || !container) {
      updateSearchUI();
      return;
    }

    const regex = new RegExp(escapeRegExp(query), 'gi');
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        return parent && parent.closest('[data-search-skip]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (const node of textNodes) {
      const text = node.nodeValue;
      regex.lastIndex = 0;
      let match;
      let lastIndex = 0;
      let fragment = null;

      while ((match = regex.exec(text)) !== null) {
        if (state.searchMatches.length >= MAX_SEARCH_HIGHLIGHTS) {
          state.searchTruncated = true;
          break;
        }
        fragment = fragment || document.createDocumentFragment();
        if (match.index > lastIndex) {
          fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        }
        const mark = document.createElement('mark');
        mark.className = 'search-highlight';
        mark.textContent = match[0];
        fragment.appendChild(mark);
        state.searchMatches.push(mark);
        lastIndex = match.index + match[0].length;
      }

      if (fragment) {
        if (lastIndex < text.length) fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
        node.parentNode.replaceChild(fragment, node);
      }
      if (state.searchTruncated) break;
    }

    if (state.searchMatches.length) {
      state.activeMatchIndex = clamp(state.activeMatchIndex, 0, state.searchMatches.length - 1);
      setActiveMatch(state.activeMatchIndex, { scroll });
    } else {
      updateSearchUI();
    }
  }

  function setActiveMatch(index, { scroll = true } = {}) {
    if (state.activeMark) state.activeMark.classList.remove('search-highlight-active');
    state.activeMatchIndex = index;
    const mark = state.searchMatches[index];
    state.activeMark = mark || null;
    if (mark) {
      mark.classList.add('search-highlight-active');
      if (scroll && typeof mark.scrollIntoView === 'function') {
        mark.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    }
    updateSearchUI();
  }

  function stepMatch(direction) {
    const total = state.searchMatches.length;
    if (!total) return;
    setActiveMatch((state.activeMatchIndex + direction + total) % total);
  }

  function updateSearchUI() {
    const total = state.searchMatches.length;
    const hasQuery = Boolean(state.searchQuery);
    if (total) {
      elements.searchCount.textContent = `${state.activeMatchIndex + 1}/${total}${state.searchTruncated ? '+' : ''}`;
    } else {
      elements.searchCount.textContent = '0/0';
    }
    elements.searchCount.classList.toggle('no-match', hasQuery && total === 0);
    elements.searchPrevBtn.disabled = total === 0;
    elements.searchNextBtn.disabled = total === 0;
  }

  function scheduleSearch(query) {
    state.searchQuery = query;
    // The sandboxed HTML preview can't be searched, so searching switches to the raw source.
    if (query && effectiveView() === 'html') {
      setOutputView('raw');
      showStatus('Switched to Raw to search the HTML source');
    }
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      state.searchTimer = null;
      applySearch({ preserveIndex: false });
    }, SEARCH_DEBOUNCE_MS);
  }

  // ---------------------------------------------------------------------------
  // Scroll spy: highlight the outline entry for the section being read.
  // ---------------------------------------------------------------------------
  function scheduleScrollSpy() {
    if (state.scrollSpyFrame) return;
    const run = () => {
      state.scrollSpyFrame = 0;
      updateScrollSpy();
    };
    state.scrollSpyFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
  }

  function updateScrollSpy() {
    if (!railVisible()) return;
    const scroller = elements.readerScroll;
    const sections = scroller.querySelectorAll('.doc-section[data-section-id], .raw-section[data-section-id]');
    if (!sections.length) return;
    const threshold = scroller.getBoundingClientRect().top + 48;
    let activeId = sections[0].dataset.sectionId;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= threshold) activeId = section.dataset.sectionId;
      else break;
    }
    setActiveOutlineItem(activeId);
  }

  // ---------------------------------------------------------------------------
  // Resizer
  // ---------------------------------------------------------------------------
  function initResizer() {
    const resizer = elements.resizer;
    let isDragging = false;

    resizer.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || state.viewMode !== 'split') return;
      e.preventDefault();
      isDragging = true;
      resizer.classList.add('resizing');
      resizer.setPointerCapture(e.pointerId);

      const onPointerMove = (evt) => {
        if (!isDragging) return;
        const rect = elements.workspace.getBoundingClientRect();
        const rawPercent = ((evt.clientX - rect.left) / rect.width) * 100;
        applySplit(rawPercent);
      };

      const onPointerUp = (evt) => {
        isDragging = false;
        resizer.classList.remove('resizing');
        try {
          resizer.releasePointerCapture(evt.pointerId);
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    });

    resizer.addEventListener('dblclick', () => {
      applySplit(DEFAULT_SPLIT);
      showStatus(`Reset panel split to ${DEFAULT_SPLIT}%`);
    });
  }

  // The outline turns into an overlay when the output panel gets narrow.
  function observeOutputWidth() {
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0].contentRect.width;
      if (!width) return;
      const narrow = width < NARROW_OUTPUT_PX;
      if (narrow !== state.isNarrow) {
        state.isNarrow = narrow;
        elements.panelOutput.classList.toggle('is-narrow', narrow);
        state.railOverlayOpen = false;
        renderChrome();
      }
    });
    observer.observe(elements.panelOutput);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function setOutputView(view) {
    if (state.outputView === view) return;
    state.outputView = view;
    renderChrome();
    renderDocument({ preserveSearchIndex: true });
  }

  function toggleOutline() {
    if (state.isNarrow) {
      state.railOverlayOpen = !state.railOverlayOpen;
    } else {
      state.railOpen = !state.railOpen;
      writeStorage('railOpen', state.railOpen ? null : 'false');
    }
    renderChrome();
    scheduleScrollSpy();
  }

  function initOptionEvents() {
    const bindText = (input, key) => input.addEventListener('input', () => setOption(key, input.value, { render: false }));
    bindText(elements.targetSelectorInput, 'targetSelector');
    bindText(elements.removeSelectorInput, 'removeSelector');
    bindText(elements.waitSelectorInput, 'waitForSelector');

    // Numbers are validated on change and the field shows the value actually used.
    elements.timeoutInput.addEventListener('change', (e) => {
      setOption('timeout', e.target.value, { render: false });
      e.target.value = String(state.options.timeout);
    });
    elements.maxTokensInput.addEventListener('change', (e) => {
      setOption('maxTokens', e.target.value === '' ? 0 : e.target.value, { render: false });
      e.target.value = state.options.maxTokens ? String(state.options.maxTokens) : '';
    });
    elements.removeOverlayInput.addEventListener('change', (e) => setOption('removeOverlay', e.target.checked));
    elements.noCacheInput.addEventListener('change', (e) => setOption('noCache', e.target.checked));
    elements.engineSelect.addEventListener('change', (e) => setOption('engine', e.target.value));
    document.querySelectorAll('[data-option-choice]').forEach((btn) => {
      btn.addEventListener('click', () => setOption(btn.dataset.optionChoice, btn.dataset.value));
    });
    document.querySelectorAll('[data-add-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parts = state.options.removeSelector.split(',').map((part) => part.trim()).filter(Boolean);
        if (!parts.includes(btn.dataset.addRemove)) parts.push(btn.dataset.addRemove);
        setOption('removeSelector', parts.join(', '));
      });
    });

    elements.optionChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear-option]');
      if (btn) resetOption(btn.dataset.clearOption);
    });
    elements.btnResetOptions.addEventListener('click', resetAllOptions);

    [[elements.cleaningToggle, elements.cleaningBody], [elements.advancedToggle, elements.advancedBody]].forEach(([toggle, body]) => {
      toggle.addEventListener('click', () => setAccordionOpen(toggle, body, toggle.getAttribute('aria-expanded') !== 'true'));
    });

    // Keys and LLM provider / model settings
    elements.apiKeyInput.value = state.keys.jina;
    elements.apiKeyInput.addEventListener('input', (e) => setKey('jina', e.target.value));
    const bindKeyToggle = (btn, input, label) => {
      btn?.addEventListener('click', () => {
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.setAttribute('aria-label', `${showing ? 'Show' : 'Hide'} ${label}`);
        btn.classList.toggle('is-active', !showing);
      });
    };
    bindKeyToggle(elements.btnToggleJinaKey, elements.apiKeyInput, 'Jina API key');
    bindKeyToggle(elements.btnToggleLlmKey, elements.llmKeyInput, 'LLM API key');
    elements.llmProviderButtons?.forEach((btn) => {
      btn.addEventListener('click', () => setLlmProvider(btn.dataset.llmProvider));
    });
    elements.llmKeyInput.addEventListener('input', (e) => setKey(state.llmProvider, e.target.value));
    elements.rememberKeysInput.checked = state.rememberKeys;
    elements.rememberKeysInput.addEventListener('change', (e) => setRememberKeys(e.target.checked));
    elements.countModelInput.addEventListener('change', (e) => setCountModel(e.target.value));
    elements.btnFocusJinaKey?.addEventListener('click', () => revealOption(elements.apiKeyInput));
    elements.btnEmptyEnterKey?.addEventListener('click', () => revealOption(elements.apiKeyInput));
    elements.btnTryDemo?.addEventListener('click', () => loadDemoDocument('guide'));
    elements.btnBannerDemo?.addEventListener('click', () => loadDemoDocument('guide'));
    elements.btnEmptyDemo?.addEventListener('click', () => loadDemoDocument('guide'));
  }

  function initPromptEvents() {
    let previewTimer = null;
    const schedulePreview = () => {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderPromptView, 120);
    };
    elements.promptTemplate.addEventListener('change', (e) => updatePrompt({ templateId: e.target.value, instructions: null }, { save: true }));
    elements.promptProvider.addEventListener('change', (e) => setLlmProvider(e.target.value));
    elements.promptModel.addEventListener('change', (e) => setCountModel(e.target.value));
    elements.promptInstructions.addEventListener('input', (e) => {
      const text = e.target.value;
      state.prompt.instructions = text === templateById(state.prompt.templateId).text ? null : text;
      schedulePreview();
    });
    elements.btnPromptReset.addEventListener('click', () => {
      updatePrompt({ instructions: null });
      elements.promptInstructions.value = promptInstructions();
    });
    elements.promptLanguage.addEventListener('input', (e) => {
      state.prompt.language = e.target.value;
      savePromptSettings();
      schedulePreview();
    });
    elements.promptQuestion.addEventListener('input', (e) => {
      state.prompt.question = e.target.value;
      schedulePreview();
    });
    document.querySelectorAll('input[name="prompt-order"]').forEach((radio) => {
      radio.addEventListener('change', () => updatePrompt({ order: radio.value }, { save: true }));
    });
    elements.promptXml.addEventListener('change', (e) => updatePrompt({ xml: e.target.checked }, { save: true }));
    elements.btnPromptSave.addEventListener('click', saveCurrentTemplate);
    elements.promptSaveName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveCurrentTemplate();
      }
    });
    elements.btnPromptDelete.addEventListener('click', deleteCurrentTemplate);
    elements.btnCopyPrompt.addEventListener('click', copyPrompt);
    elements.btnCountPrompt.addEventListener('click', () => runCount(elements.btnCountPrompt, buildPrompt(), renderPromptView));
    elements.btnRunPrompt.addEventListener('click', runPromptWithLlm);
    elements.btnCopyResponse.addEventListener('click', async () => {
      if (!state.promptRun.text) return;
      const ok = await copyText(state.promptRun.text);
      showStatus(ok ? 'Copied response to clipboard' : 'Couldn’t copy. Your browser blocked clipboard access.', ok ? 'ok' : 'error');
    });
    elements.btnClearResponse.addEventListener('click', () => {
      abortPromptRun();
      state.promptRun = { running: false, controller: null, providerId: '', model: '', text: '', reasoning: '', error: '', usage: null };
      renderPromptPreview();
      renderPromptResponse();
    });
  }

  function initPhase3Events() {
    // Source modes and inputs
    elements.sourceModeButtons.forEach((btn) => btn.addEventListener('click', () => setSourceMode(btn.dataset.sourceMode)));
    elements.batchInput.addEventListener('input', (e) => {
      state.batchText = e.target.value;
      renderBatchSummary();
      updateFetchButton();
    });
    elements.htmlInput.addEventListener('input', (e) => {
      state.htmlInput = e.target.value;
      updateFetchButton();
    });
    elements.htmlBaseInput.addEventListener('input', (e) => {
      state.htmlBase = e.target.value;
    });
    elements.btnChooseFile.addEventListener('click', () => elements.fileInput.click());
    elements.fileInput.addEventListener('change', (e) => selectFile(e.target.files && e.target.files[0]));
    elements.fileInfo.addEventListener('click', (e) => {
      if (e.target.closest('[data-clear-file]')) clearFile();
    });
    // Dropping a file anywhere on the input panel switches to File.
    const panel = elements.panelInput;
    panel.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || ![...(e.dataTransfer.types || [])].includes('Files')) return;
      e.preventDefault();
      elements.fileDrop.classList.add('is-dragging');
    });
    panel.addEventListener('dragleave', (e) => {
      if (!panel.contains(e.relatedTarget)) elements.fileDrop.classList.remove('is-dragging');
    });
    panel.addEventListener('drop', (e) => {
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      elements.fileDrop.classList.remove('is-dragging');
      setSourceMode('file');
      selectFile(e.dataTransfer.files[0]);
    });

    // Sharing
    elements.btnShare.addEventListener('click', copyShareLink);
    window.addEventListener('hashchange', applyHashState);

    // History
    elements.btnHistory.addEventListener('click', () => (state.history.open ? closeHistory() : openHistory()));
    elements.btnCloseHistory.addEventListener('click', () => closeHistory());
    elements.historyBackdrop.addEventListener('click', () => closeHistory());
    elements.historyList.addEventListener('click', handleHistoryClick);
    elements.historySearch.addEventListener('input', (e) => {
      state.history.query = e.target.value;
      renderHistoryList();
      if (state.history.searchBodies) scheduleHistorySearch();
    });
    elements.historySearchBodies.addEventListener('change', (e) => {
      state.history.searchBodies = e.target.checked;
      state.history.bodyMatches = null;
      scheduleHistorySearch();
    });
    elements.historyEnabled.addEventListener('change', (e) => {
      state.history.enabled = e.target.checked;
      writeStorage('historyEnabled', e.target.checked ? null : 'false');
      renderHistoryList();
    });
    elements.btnClearHistory.addEventListener('click', clearHistory);
    // Keep keyboard focus inside the open drawer.
    elements.historyDrawer.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const focusable = [...elements.historyDrawer.querySelectorAll('button, input, a[href]')].filter((node) => !node.disabled && node.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    // Batch, chunks, compare
    elements.batchView.addEventListener('click', handleBatchClick);
    elements.btnBackToBatch.addEventListener('click', () => {
      state.screen = 'batch';
      renderChrome();
      renderBatchView();
    });
    elements.chunksView.addEventListener('click', handleChunksClick);
    elements.chunkSize.addEventListener('change', (e) => {
      state.chunk.size = CHUNK_SIZES.includes(Number(e.target.value)) ? Number(e.target.value) : 500;
      writeStorage('chunkSize', state.chunk.size === 500 ? null : String(state.chunk.size));
      renderChunksView();
    });
    elements.chunkHeadings.addEventListener('change', (e) => {
      state.chunk.headings = e.target.checked;
      writeStorage('chunkHeadings', e.target.checked ? null : 'false');
    });
    elements.compareView.addEventListener('click', handleCompareClick);
    elements.compareView.addEventListener('change', handleCompareChange);
  }

  function initEvents() {
    // URL input
    elements.urlInput.addEventListener('input', (e) => {
      state.url = e.target.value;
      updateUrlUI();
    });

    elements.urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        fetchWebsite();
      }
    });

    // Paste button
    elements.btnPaste.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          state.url = text.trim();
          updateUrlUI();
          showStatus('Pasted URL from clipboard');
        }
      } catch {
        showStatus('Clipboard permission denied', 'error');
      }
    });

    // Sample select
    elements.sampleSelect.addEventListener('change', (e) => {
      const selected = e.target.value;
      if (!selected) return;
      e.target.value = '';
      if (selected.startsWith('demo:')) loadDemoDocument(selected.slice(5));
      else fetchWebsite(selected);
    });

    // Clear URL button
    elements.btnClearUrl.addEventListener('click', () => {
      state.url = '';
      updateUrlUI();
      elements.urlInput.focus();
    });

    // Format buttons
    elements.formatButtons.forEach((btn) => {
      btn.addEventListener('click', () => updateFormatUI(btn.dataset.format));
    });

    // Fetch / Cancel button
    elements.btnFetch.addEventListener('click', startFromInput);
    elements.btnCancelFetch.addEventListener('click', cancelFetch);

    // Esc: close the reading settings, then the outline overlay, then cancel a fetch
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (state.history.open) {
        closeHistory();
      } else if (!elements.copyMenu.classList.contains('hidden') || !elements.exportMenu.classList.contains('hidden')) {
        closeFormatMenus();
      } else if (!elements.readerSettings.classList.contains('hidden')) {
        setReaderSettingsOpen(false);
        elements.btnReaderSettings.focus();
      } else if (state.isNarrow && state.railOverlayOpen) {
        state.railOverlayOpen = false;
        renderChrome();
      } else if (state.isLoading) {
        cancelFetch();
      }
    });

    initOptionEvents();

    // View mode switcher
    elements.viewSplitBtn.addEventListener('click', () => setViewMode('split'));
    elements.viewInputBtn.addEventListener('click', () => setViewMode('input'));
    elements.viewOutputBtn.addEventListener('click', () => setViewMode('output'));

    // Output toolbar actions
    elements.btnCopy.addEventListener('click', handleCopy);
    elements.btnExport.addEventListener('click', handleExport);
    elements.btnClearOutput.addEventListener('click', handleClearOutput);

    // Format menus
    elements.btnCopyMenu.addEventListener('click', () => openFormatMenu('copy'));
    elements.btnExportMenu.addEventListener('click', () => openFormatMenu('export'));
    [elements.copyMenu, elements.exportMenu].forEach((menu) => {
      menu.addEventListener('click', (e) => {
        const item = e.target.closest('.menu-item');
        if (item) chooseFormat(item.dataset.kind, item.dataset.format);
      });
      menu.addEventListener('keydown', handleMenuKeydown);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.split-btn')) closeFormatMenus();
    });

    initPromptEvents();
    initPhase3Events();

    // Tabs (arrow keys move between them)
    const tabs = [[elements.tabDocument, 'document'], [elements.tabLinks, 'links'], [elements.tabImages, 'images'], [elements.tabChunks, 'chunks'], [elements.tabPrompt, 'prompt']];
    tabs.forEach(([tab, name], index) => {
      tab.addEventListener('click', () => setActiveTab(name));
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const next = tabs[(index + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        setActiveTab(next[1]);
        next[0].focus();
      });
    });

    // Document tools
    elements.togglePreview.addEventListener('click', () => setOutputView('preview'));
    elements.toggleRaw.addEventListener('click', () => setOutputView('raw'));
    elements.btnOutline.addEventListener('click', toggleOutline);
    elements.btnWrap.addEventListener('click', () => {
      state.rawWrap = !state.rawWrap;
      writeStorage('rawWrap', state.rawWrap ? null : 'false');
      elements.rawPre.dataset.wrap = state.rawWrap ? 'on' : 'off';
      renderChrome();
    });

    // Reading settings popover
    elements.btnReaderSettings.addEventListener('click', () => {
      setReaderSettingsOpen(elements.readerSettings.classList.contains('hidden'));
    });
    elements.readerSettings.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.setting) setReaderSetting(btn.dataset.setting, btn.dataset.value);
      else if (btn.dataset.sizeStep) stepReaderSize(Number(btn.dataset.sizeStep));
    });
    document.addEventListener('click', (e) => {
      if (elements.readerSettings.classList.contains('hidden')) return;
      if (!e.target.closest('.reader-settings-wrap')) setReaderSettingsOpen(false);
    });

    // Outline rail
    elements.outlineList.addEventListener('change', (e) => {
      if (e.target.matches('.outline-check')) setSectionIncluded(e.target.dataset.sectionId, e.target.checked);
    });
    elements.outlineList.addEventListener('click', (e) => {
      const link = e.target.closest('.outline-link');
      if (link) scrollToSection(link.dataset.sectionId);
    });
    elements.btnIncludeAll.addEventListener('click', includeAllSections);

    // Reading surface, links and images (delegated)
    elements.readerScroll.addEventListener('click', handleReaderClick);
    elements.readerScroll.addEventListener('scroll', scheduleScrollSpy, { passive: true });
    elements.linksView.addEventListener('click', handleListsClick);
    elements.imagesView.addEventListener('click', handleListsClick);

    // Error banner actions
    elements.btnRetry.addEventListener('click', retryLastAttempt);
    elements.btnDismissError.addEventListener('click', () => {
      clearError();
      renderChrome();
    });

    // Search
    elements.searchInput.addEventListener('input', (e) => scheduleSearch(e.target.value));
    elements.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        // Flush a pending debounced search so Enter always acts on what's typed
        if (state.searchTimer) {
          clearTimeout(state.searchTimer);
          state.searchTimer = null;
          applySearch({ preserveIndex: false });
          return;
        }
        stepMatch(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.target.value = '';
        clearTimeout(state.searchTimer);
        state.searchQuery = '';
        applySearch();
      }
    });
    elements.searchPrevBtn.addEventListener('click', () => stepMatch(-1));
    elements.searchNextBtn.addEventListener('click', () => stepMatch(1));
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  function installSanitizerHooks() {
    if (typeof DOMPurify === 'undefined' || typeof DOMPurify.addHook !== 'function') return;
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (!sanitizeBaseUrl) return;

      if (node.tagName === 'A' && node.hasAttribute('href')) {
        const href = resolveDocumentUrl(node.getAttribute('href'), sanitizeBaseUrl, LINK_PROTOCOLS);
        if (href) {
          node.setAttribute('href', href);
          // Open in a new tab so following a link never navigates away from the fetched result.
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        } else {
          node.removeAttribute('href');
        }
      }

      if (node.tagName === 'IMG') {
        if (node.hasAttribute('src')) {
          const src = resolveDocumentUrl(node.getAttribute('src'), sanitizeBaseUrl, IMAGE_PROTOCOLS);
          if (src) node.setAttribute('src', src);
          else node.removeAttribute('src');
        }
        if (node.hasAttribute('srcset')) {
          const srcset = node.getAttribute('srcset')
            .split(',')
            .map((candidate) => {
              const [url, ...descriptors] = candidate.trim().split(/\s+/);
              const resolved = resolveDocumentUrl(url, sanitizeBaseUrl, HTTP_PROTOCOLS);
              return resolved ? [resolved, ...descriptors].join(' ') : null;
            })
            .filter(Boolean)
            .join(', ');
          if (srcset) node.setAttribute('srcset', srcset);
          else node.removeAttribute('srcset');
        }
        node.setAttribute('loading', 'lazy');
        node.setAttribute('decoding', 'async');
        node.setAttribute('referrerpolicy', 'no-referrer');
      }
    });
  }

  function init() {
    populateElements();
    if (!elements.workspace) return; // Not on Fetch Website page
    if (!Lib) Lib = window.FetchStudioLib || null;
    installSanitizerHooks();
    state.keys.jina = readSecret('apiKey');
    Object.values(LLM_PROVIDERS).forEach((provider) => {
      state.keys[provider.id] = readSecret(provider.keyStorage);
    });
    // Ensure "Back to Tools" link is visible
    if (elements.backLink) {
      if (window.location.protocol === 'file:') elements.backLink.classList.add('hidden');
      else elements.backLink.classList.remove('hidden');
    }
    setApiStatus('idle', 'Ready');
    renderOptionControls();
    renderOptionChips();
    renderLlmSettings();
    renderPromptTemplateOptions();
    renderSourceMode();
    setupBookmarklet();
    applyReaderSettings();
    updateUrlUI();
    updateFormatUI(state.format);
    updateJinaKeyGate();
    if (!hasJinaKey()) {
      setAccordionOpen(elements.advancedToggle, elements.advancedBody, true);
    }
    applySplit(state.splitPercent);
    initResizer();
    if (elements.workspace && !elements.workspace.dataset.eventsBound) {
      elements.workspace.dataset.eventsBound = 'true';
      initEvents();
    }
    observeOutputWidth();
    renderChrome();
    renderDocument();
    initHistory();
    applyHashState(); // opened from a shared link or the bookmarklet
  }

  function handlePageLoad() {
    if (document.getElementById('workspace')) {
      document.body.classList.add('fetch-website-active');
      document.documentElement.classList.add('fetch-website-active');
      init();
    }
  }

  function handlePageLeave() {
    document.body.classList.remove('fetch-website-active');
    document.documentElement.classList.remove('fetch-website-active');
    if (typeof cancelFetch === 'function') {
      try { cancelFetch(); } catch {}
    }
    if (typeof abortPromptRun === 'function') {
      try { abortPromptRun(); } catch {}
    }
  }

  document.addEventListener('astro:page-load', handlePageLoad);
  document.addEventListener('astro:before-swap', handlePageLeave);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', handlePageLoad);
  } else {
    handlePageLoad();
  }
})();
