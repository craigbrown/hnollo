import { safeUrl } from "./utils";

/** A post on X, reduced to what Hnollo displays. */
export interface XPost {
  id: string;
  name: string;
  handle: string;
  avatar?: string;
  verified: boolean;
  text: string;
  created: number;
  replies: number;
  reposts: number;
  likes: number;
  media: XMedia[];
  article?: XArticle;
  quote?: XPost;
}

/** A photo, or the thumbnail of a video or GIF, attached to a post. */
export interface XMedia {
  url: string;
  width: number;
  height: number;
  video: boolean;
}

/** A long-form X Article, with its body reduced to plain text blocks. */
export interface XArticle {
  title: string;
  cover?: string;
  blocks: { type: "heading" | "paragraph" | "bullet" | "number"; text: string }[];
}

/**
 * The address of an X post, profile or search link on a Nitter instance, if
 * the link is to X and an instance is set.
 */
export function nitterUrl(raw: string | undefined, instance: string) {
  if (!instance) return;
  try {
    const url = new URL(raw ?? "");
    if (!/^https?:$/.test(url.protocol) ||
        !/^(?:(?:www|mobile|m)\.)?(?:twitter\.com|x\.com)$/.test(url.hostname))
      return;
    return `https://${instance}${url.pathname}${url.search}`;
  } catch {
    return;
  }
}

/** Whether a value is a plausible host name, with an optional port, for a Nitter instance. */
export function isNitterInstance(value: string) {
  return /^(?=[^:]{1,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?$/i
    .test(value);
}

// X's API needs paid keys, and Nitter instances don't send CORS headers and sit
// behind bot checks, so neither can be read from the browser. FxTwitter's public
// API can, and includes the full text of long posts and articles.
const requests = new Map<string, Promise<XPost | undefined>>();
export function getXPost(id: string): Promise<XPost | undefined> {
  if (!/^[1-9]\d{0,19}$/.test(id)) return Promise.resolve(undefined);
  const existing = requests.get(id);
  if (existing) return existing;
  const request = fetch(`https://api.fxtwitter.com/i/status/${id}`, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8000),
  })
    .then((response) => response.ok ? response.json() : undefined)
    .then((data) => parsePost(data?.tweet))
    .catch(() => undefined)
    .then((post) => {
      // Let a post that failed to load try again the next time it's shown.
      if (!post) requests.delete(id);
      return post;
    });
  requests.set(id, request);
  if (requests.size > 150) requests.delete(requests.keys().next().value!);
  return request;
}

function parsePost(data: unknown): XPost | undefined {
  if (!data || typeof data !== "object") return;
  const post = data as Record<string, any>;
  const author = post.author ?? {};
  if (typeof post.id !== "string" || typeof post.text !== "string" ||
      typeof author.screen_name !== "string")
    return;
  const article = parseArticle(post.article);
  let text: string = post.text;
  // Replies begin with the handles they reply to, which X itself hides.
  if (post.raw_text?.display_text_range?.[0] > 0)
    text = text.replace(/^(?:@\w{1,15}\s+)+/, "");
  // A post sharing an article is only a link to it; the article is shown instead.
  if (article)
    text = text.replace(/https?:\/\/(?:x|twitter)\.com\/i\/article\/\d+/g, "").trim();
  return {
    id: post.id,
    name: String(author.name ?? author.screen_name),
    handle: author.screen_name,
    avatar: safeUrl(author.avatar_url),
    verified: !!author.verification?.verified,
    text,
    created: Number(post.created_timestamp) || 0,
    replies: Number(post.replies) || 0,
    reposts: Number(post.retweets) || 0,
    likes: Number(post.likes) || 0,
    media: parseMedia(post.media),
    article,
    quote: parsePost(post.quote),
  };
}

function parseMedia(data: any): XMedia[] {
  const items = Array.isArray(data?.all) ? data.all : [];
  return items.flatMap((item: Record<string, unknown>) => {
    const video = item.type === "video" || item.type === "gif";
    const url = safeUrl(String((video ? item.thumbnail_url : item.url) ?? ""));
    if (!url) return [];
    return [{
      url,
      width: Number(item.width) || 1,
      height: Number(item.height) || 1,
      video,
    }];
  });
}

function parseArticle(data: any): XArticle | undefined {
  if (typeof data?.title !== "string") return;
  const content = Array.isArray(data.content?.blocks) ? data.content.blocks : [];
  const blocks: XArticle["blocks"] = content.flatMap((block: Record<string, unknown>) => {
    const text = typeof block.text === "string" ? block.text.trim() : "";
    // Atomic blocks hold embedded images and posts, which aren't shown.
    if (!text || block.type === "atomic") return [];
    const type = String(block.type).startsWith("header") ? "heading"
      : block.type === "unordered-list-item" ? "bullet"
      : block.type === "ordered-list-item" ? "number"
      : "paragraph";
    return [{ type, text }];
  });
  if (!blocks.length && typeof data.preview_text === "string")
    blocks.push({ type: "paragraph", text: data.preview_text });
  return {
    title: data.title,
    cover: safeUrl(data.cover_media?.media_info?.original_img_url),
    blocks,
  };
}
