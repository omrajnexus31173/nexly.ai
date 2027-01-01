"use client";

import { memo, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";
import { sanitizeStreaming } from "@/lib/markdown-streaming";
import "katex/dist/katex.min.css";
import "highlight.js/styles/github-dark.css";

/**
 * Rich Markdown renderer for chat answers (completed + streaming).
 *
 * - Full GFM: headings, tables, lists, blockquotes, strikethrough, links.
 * - Math: remark-math + rehype-katex ($...$ inline, $$...$$ block).
 * - Code: syntax highlighting (highlight.js) + copy button + language label.
 * - Images: lazy-loaded, responsive, caption + attribution from the alt text
 *   and/or title the model supplied; failed loads hide themselves.
 * - Streaming safety: an unclosed ``` fence is closed synthetically so a
 *   partial code block renders as code instead of raw text, and a trailing
 *   partial table separator row is dropped so tables never render broken
 *   mid-stream. React keys are content-derived (no duplicate-key churn).
 */
function CodeBlock({ className, children }: { className?: string; children?: React.ReactNode }) {
  const language = /language-([\w#+-]+)/.exec(className || "")?.[1] || "code";
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => {
    const collect = (node: React.ReactNode): string => {
      if (node == null || typeof node === "boolean") return "";
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (Array.isArray(node)) return node.map(collect).join("");
      if (typeof node === "object" && "props" in node) return collect((node as { props?: { children?: React.ReactNode } }).props?.children);
      return "";
    };
    return collect(children);
  }, [children]);
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span>{language}</span>
        <button
          type="button"
          className="code-copy"
          aria-label="Copy code"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}


function ChatImage({ src, alt, title }: { src?: string | Blob; alt?: string; title?: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (!src || typeof src !== "string" || failed) return null;
  const caption = title?.trim() || alt?.trim() || "";
  return (
    <figure className="chat-image">
      {/* eslint-disable-next-line @next/next/no-img-element -- external article images; next/image cannot optimize arbitrary remote hosts */}
      <img
        src={src}
        alt={alt || ""}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        style={{ opacity: loaded ? 1 : 0 }}
      />
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

const components: Components = {
  pre({ children }) {
    // rehype-highlight renders a <pre><code class="hljs ...">; unwrap it so
    // the CodeBlock owns the frame (header + copy) without nested <pre>.
    const child = Array.isArray(children) ? children[0] : children;
    if (child && typeof child === "object" && "props" in child) {
      const props = (child as { props?: { className?: string; children?: React.ReactNode } }).props;
      if (props?.className?.includes("hljs") || props?.className?.includes("language-")) {
        return <CodeBlock className={props.className}>{props.children}</CodeBlock>;
      }
    }
    return <pre>{children}</pre>;
  },
  code({ className, children }) {
    // Inline code (no language class, single line) stays inline; block code
    // is handled by the <pre> override above.
    if (className?.includes("language-")) return <code className={className}>{children}</code>;
    return <code className="inline-code">{children}</code>;
  },
  a({ href, children }) {
    const safe = href && /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined;
    return (
      <a href={safe} target={safe ? "_blank" : undefined} rel={safe ? "noopener noreferrer" : undefined}>
        {children}
      </a>
    );
  },
  img: ChatImage,
  table({ children }) {
    return (
      <div className="table-scroll" role="region" aria-label="Data table" tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
};

export const MarkdownMessage = memo(function MarkdownMessage({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const safe = useMemo(() => (streaming ? sanitizeStreaming(text) : text), [text, streaming]);
  if (!safe.trim()) return null;
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={components}
      >
        {safe}
      </ReactMarkdown>
    </div>
  );
});
