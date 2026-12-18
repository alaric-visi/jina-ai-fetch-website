import { marked } from 'marked';
import DOMPurify from 'dompurify';
import './types';

if (typeof window !== 'undefined') {
  window.marked = marked;
  window.DOMPurify = DOMPurify;
}
