import type { marked as MarkedNamespace } from 'marked';
import type DOMPurifyNamespace from 'dompurify';

export interface FetchStudioLibApi {
  diffSequences: (...args: any[]) => any;
  diffWords: (...args: any[]) => any;
  diffLines: (...args: any[]) => any;
  collapseRows: (...args: any[]) => any;
  crc32: (...args: any[]) => any;
  createZip: (...args: any[]) => any;
  packChunks: (...args: any[]) => any;
  extractUrls: (...args: any[]) => any;
  createHistoryStore: (...args: any[]) => any;
  fnv1a: (...args: any[]) => any;
}

declare global {
  interface Window {
    marked?: typeof MarkedNamespace;
    DOMPurify?: typeof DOMPurifyNamespace;
    FetchStudioLib?: FetchStudioLibApi;
    hljs?: Record<string, any>;
  }
}
