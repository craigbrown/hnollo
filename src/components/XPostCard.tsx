import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowUpRight,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Heart,
  MessageCircle,
  Play,
  Repeat2,
} from "lucide-react";
import { getXPost, nitterUrl } from "../xPosts";
import type { XArticle, XPost } from "../xPosts";
import { number, timeAgo } from "../utils";
import { useScrollSurface } from "./ScrollSurface";

type Link = (path: string) => string;

/**
 * Shows a post on X as a card, with its full text one tap away. Links open on
 * the chosen Nitter instance, or on X if none is set.
 */
export function XPostCard({ id, instance, detail, fallback, onFailure }: {
  id: string;
  instance: string;
  detail: boolean;
  fallback: ReactNode;
  onFailure: () => void;
}) {
  const { active } = useScrollSurface();
  const root = useRef<HTMLDivElement>(null);
  const [post, setPost] = useState<XPost>();

  useEffect(() => {
    if (!active || post || !root.current) return;
    let cancelled = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      getXPost(id).then((result) => {
        if (cancelled) return;
        if (result) setPost(result);
        else onFailure();
      });
    }, { root: null, rootMargin: "350px 0px" });
    observer.observe(root.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [active, id, post, onFailure]);

  if (!post) return <div ref={root} className="x-post-pending">{fallback}</div>;
  const site = instance || "x.com";
  const link: Link = (path) => `https://${site}${path}`;
  const postUrl = link(`/${post.handle}/status/${post.id}`);
  const lines = detail ? 12 : 6;
  return (
    <div className="x-post-card">
      <PostHeader post={post} link={link} />
      {post.text && (
        <Expandable lines={lines} label="Show full post">
          {linkify(post.text, link, instance)}
        </Expandable>
      )}
      {post.media.length > 0 && <Media post={post} href={postUrl} />}
      {post.article && (
        <Article
          article={post.article}
          href={postUrl}
          lines={lines}
          link={link}
          instance={instance}
        />
      )}
      {post.quote && (
        <div className="x-post-quote">
          <PostHeader post={post.quote} link={link} compact />
          {post.quote.text && (
            <Expandable lines={4} label="Show full post">
              {linkify(post.quote.text, link, instance)}
            </Expandable>
          )}
        </div>
      )}
      <div className="x-post-footer">
        <span className="x-post-stats">
          <span>
            <MessageCircle size={14} strokeWidth={1.5} aria-hidden="true" />
            {number(post.replies)}
            <span className="sr-only"> replies,</span>
          </span>
          <span>
            <Repeat2 size={15} strokeWidth={1.5} aria-hidden="true" />
            {number(post.reposts)}
            <span className="sr-only"> reposts,</span>
          </span>
          <span>
            <Heart size={14} strokeWidth={1.5} aria-hidden="true" />
            {number(post.likes)}
            <span className="sr-only"> likes</span>
          </span>
        </span>
        <a
          className="x-post-open"
          href={postUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`View post and replies on ${site}`}
        >
          <span>{site}</span>
          <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

function PostHeader({ post, link, compact = false }: {
  post: XPost;
  link: Link;
  compact?: boolean;
}) {
  const created = new Date(post.created * 1000);
  return (
    <div className={`x-post-header ${compact ? "compact" : ""}`}>
      {post.avatar && (
        <img className="x-post-avatar" src={post.avatar} alt="" loading="lazy" />
      )}
      <a
        className="x-post-author"
        href={link(`/${post.handle}`)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className="x-post-name">
          {post.name}
          {post.verified && (
            <>
              <BadgeCheck size={compact ? 13 : 15} aria-hidden="true" />
              <span className="sr-only"> (verified)</span>
            </>
          )}
        </span>
        <span className="x-post-handle">@{post.handle}</span>
      </a>
      <a
        className="x-post-time"
        href={link(`/${post.handle}/status/${post.id}`)}
        target="_blank"
        rel="noopener noreferrer"
        title={created.toLocaleString()}
      >
        {timeAgo(post.created)}
      </a>
    </div>
  );
}

// Long text is clamped to a few lines and expands in place, so reading all of
// it never means leaving the discussion.
function Expandable({ lines, label, className = "", children }: {
  lines: number;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Hiding only a line or two would cost a tap to save almost no space.
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      setLong(element.scrollHeight > lineHeight * (lines + 2));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children, lines]);
  return (
    <>
      <div
        ref={ref}
        className={`x-post-text ${className} ${long && !expanded ? "clamped" : ""}`}
        style={{ "--lines": lines } as CSSProperties}
      >
        {children}
      </div>
      {long && (
        <button
          className="x-post-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : label}
          {expanded
            ? <ChevronUp size={15} aria-hidden="true" />
            : <ChevronDown size={15} aria-hidden="true" />}
        </button>
      )}
    </>
  );
}

function Article({ article, href, lines, link, instance }: {
  article: XArticle;
  href: string;
  lines: number;
  link: Link;
  instance: string;
}) {
  let count = 0;
  return (
    <div className="x-post-article">
      {article.cover && (
        <a href={href} target="_blank" rel="noopener noreferrer" tabIndex={-1}>
          <img className="x-post-article-cover" src={article.cover} alt="" loading="lazy" />
        </a>
      )}
      <h3 className="x-post-article-title">{article.title}</h3>
      <Expandable lines={lines} label="Read full article" className="x-post-article-body">
        {article.blocks.map((block, index) => {
          count = block.type === "number" ? count + 1 : 0;
          if (block.type === "heading") return <h4 key={index}>{block.text}</h4>;
          const marker = block.type === "bullet" ? "• "
            : block.type === "number" ? `${count}. `
            : "";
          return <p key={index}>{marker}{linkify(block.text, link, instance)}</p>;
        })}
      </Expandable>
    </div>
  );
}

function Media({ post, href }: { post: XPost; href: string }) {
  const items = post.media.slice(0, 4);
  const videos = items.filter((item) => item.video).length;
  const label = videos === items.length
    ? (videos === 1 ? "Play video" : "Play videos")
    : "View media";
  return (
    <a
      className={`x-post-media count-${items.length}`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
    >
      {items.map((item) => (
        <span key={item.url} className="x-post-media-item">
          <img
            src={item.url}
            alt=""
            loading="lazy"
            style={items.length === 1
              ? { aspectRatio: `${item.width} / ${item.height}` }
              : undefined}
          />
          {item.video && (
            <span className="x-post-play" aria-hidden="true">
              <Play size={20} fill="currentColor" />
            </span>
          )}
        </span>
      ))}
    </a>
  );
}

// Links URLs, @mentions and #hashtags in a post. Links to X open on the
// Nitter instance when one is set, like the rest of the card.
function linkify(text: string, link: Link, instance: string) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(
    /https?:\/\/[^\s]*[^\s.,;:!?'")\]]|@\w{1,15}|#\w*[A-Za-z]\w*/g,
  )) {
    const part = match[0];
    // Skip email addresses and HTML entities. (Lookbehind would do this, but
    // older Safari versions can't parse it.)
    if (!part.startsWith("http") && /[\w@&]/.test(text[match.index - 1] ?? ""))
      continue;
    let href = part;
    let label = part;
    if (part.startsWith("@")) href = link(`/${part.slice(1)}`);
    else if (part.startsWith("#")) href = link(`/search?q=${encodeURIComponent(part)}`);
    else {
      href = nitterUrl(part, instance) ?? part;
      label = part.replace(/^https?:\/\/(?:www\.)?/, "");
      if (label.length > 40) label = `${label.slice(0, 39)}…`;
    }
    parts.push(
      text.slice(last, match.index),
      <a key={match.index} href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>,
    );
    last = match.index + part.length;
  }
  parts.push(text.slice(last));
  return parts;
}
