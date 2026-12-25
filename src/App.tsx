import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CircleUserRound,
  Copy,
  EyeOff,
  Home,
  Layers,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  Search,
  Share,
  Sparkles,
  Trash2,
  Trophy,
} from "lucide-react";
import type { HNItem, Feed, UserSection, StoryOrder, TopPeriod, UserActivity } from "./types";
import { feeds, topPeriods, feedPath } from "./types";
import { peekItem, seedItems } from "./api";
import { reader, useReader } from "./store";
import { appPostUrl, appUserUrl, decode, isChristmasDay, itemUrl, number, userPath, userUrl } from "./utils";
import { Sheet, PopoverMenu } from "./components/Common";
import { FeedView, LibraryView } from "./components/FeedView";
import { SearchView } from "./components/SearchView";
import { SettingsView } from "./components/SettingsView";
import { PrivacyView } from "./components/PrivacyView";
import { ThreadView } from "./components/ThreadView";
import { PullToRefresh } from "./components/PullToRefresh";
import { UserProfile } from "./components/UserProfile";
import { OverlayScrollbar } from "./components/OverlayScrollbar";
import { ScrollSurface } from "./components/ScrollSurface";
import {
  navigate as nav, goBack, forwardPage, switchTab, useTabNavigation,
  rememberScrollPosition, savedScrollPosition,
} from "./navigation";
import { scrollPage } from "./pageScroll";
import { useEdgeSwipe } from "./edgeSwipe";
import type { TabId } from "./navigation";
import {
  TopSortIcon,
  HistoryIcon,
  PostsIcon,
  SavedIcon,
  SearchIcon,
  SettingsIcon,
} from "./components/Icons";

type Route =
  | { type: "feed"; feed: Feed; order: StoryOrder; period: TopPeriod }
  | { type: "item"; id: number; commentId?: number }
  | { type: "user"; name: string; section: UserSection }
  | { type: "feeds" | "saved" | "history" | "search" | "settings" | "privacy" };
export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, "").split("/");
  if (path[0] === "settings" && path[1] === "privacy")
    return { type: "privacy" };
  if (
    path[0] === "item" &&
    /^\d+$/.test(path[1] ?? "") &&
    Number.isSafeInteger(Number(path[1])) &&
    Number(path[1]) > 0
  )
    return {
      type: "item",
      id: Number(path[1]),
      commentId: path[2] === "comment" &&
        /^\d+$/.test(path[3] ?? "") &&
        Number.isSafeInteger(Number(path[3])) &&
        Number(path[3]) > 0
        ? Number(path[3]) : undefined,
    };
  if (path[0] === "user" && path[1]) {
    try {
      const name = decodeURIComponent(path[1]);
      if (name.length <= 80)
        return {
          type: "user",
          name,
          section: ["posts", "comments", "about"].includes(path[2])
            ? (path[2] as UserSection)
            : "overview",
        };
    } catch {
      /* Invalid encoded names fall back to Home. */
    }
  }
  if (["saved", "history", "search", "settings", "feeds"].includes(path[0]))
    return {
      type: path[0] as "saved" | "history" | "search" | "settings" | "feeds",
    };
  const feed = feeds.some((option) => option.id === path[1])
    ? (path[1] as Feed)
    : "top";
  const order =
    path[1] === "new"
      ? "new"
      : path[1] === "best"
        ? "top"
        : ["ranked", "top", "new"].includes(path[2])
          ? (path[2] as StoryOrder)
          : "ranked";
  const period =
    path[1] === "best"
      ? "all"
      : topPeriods.some((option) => option.id === path[3])
        ? (path[3] as TopPeriod)
        : "day";
  return { type: "feed", feed, order, period };
}
const feedIcons = {
  top: Home,
  ask: MessageCircle,
  show: Sparkles,
  job: Layers,
};
const feedColors = {
  top: "pink",
  ask: "green",
  show: "purple",
  job: "slate",
};

export default function App() {
  const { active, tabs } = useTabNavigation();
  const swipePage = useEdgeSwipe(tabs[active].stack, forwardPage(active));
  const destinations = Object.fromEntries(
    Object.entries(tabs).map(([id, state]) => [id, state.stack.at(-1)!]),
  ) as Record<TabId, string>;
  return (
    <>
      {(Object.keys(tabs) as TabId[]).map((tab) =>
        tabs[tab].visited && (
          <TabContent
            key={tab}
            tabId={tab}
            hash={tabs[tab].stack.at(-1)!}
            active={active === tab}
            destinations={destinations}
          />
        ),
      )}
      {swipePage && (
        <div
          className={`edge-swipe-page ${swipePage.direction}`}
          inert
          style={{
            "--preview-scroll": `${-savedScrollPosition(active, swipePage.hash)}px`,
          } as CSSProperties}
        >
          <TabContent
            key={swipePage.hash}
            tabId={active}
            hash={swipePage.hash}
            active={false}
            preview
            destinations={destinations}
          />
        </div>
      )}
    </>
  );
}

function TabContent({ hash, active, preview = false, tabId, destinations }: {
  hash: string;
  active: boolean;
  preview?: boolean;
  tabId: TabId;
  destinations: Record<TabId, string>;
}) {
  const route = parseRoute(hash);
  const state = useReader();
  const [sheet, setSheet] = useState<
    | "feeds"
    | "more"
    | "sort"
    | "feed-sort"
    | "top-period"
    | "clear"
    | "user"
    | "library"
    | null
  >(null);
  const currentLibraryLayout = tabId === "history"
    ? state.preferences.historyLayout
    : state.preferences.savedLayout ?? state.preferences.layout;
  const [actionItem, setActionItem] = useState<HNItem | null>(null);
  const [actionAnchor, setActionAnchor] = useState<HTMLElement | null>(null);
  const openActions = useCallback((item: HNItem, anchor?: HTMLElement) => {
    setActionAnchor(anchor ?? null);
    setActionItem(item);
  }, []);
  function openMenu(menu: Exclude<typeof sheet, null>, anchor: HTMLElement) {
    setActionItem(null);
    setActionAnchor(anchor);
    setSheet(menu);
  }
  const [toast, setToast] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshRequest = useRef<{
    promise: Promise<void>;
    resolve: () => void;
  } | null>(null);
  const finishRefresh = useCallback(() => {
    refreshRequest.current?.resolve();
    refreshRequest.current = null;
    setIsRefreshing(false);
  }, []);
  const triggerRefresh = useCallback((): Promise<void> => {
    if (refreshRequest.current) return refreshRequest.current.promise;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    refreshRequest.current = { promise, resolve };
    setIsRefreshing(true);
    setRefresh((value) => value + 1);
    return promise;
  }, []);
  const [hideRead, setHideRead] = useState(false);
  const [newest, setNewest] = useState(false);
  const [threadNew, setThreadNew] = useState(0);
  const [thread, setThread] = useState<HNItem | undefined>(() =>
    route.type === "item" ? peekItem(route.id) : undefined,
  );
  const contentRef = useRef<HTMLElement>(null);
  const scrollId = `scroll-view-${tabId}${preview ? "-preview" : ""}`;
  const surface = useMemo(
    () => ({ contentRef, active, preview }), [active, preview],
  );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const closeSheet = () => {
    setSheet(null);
    setActionItem(null);
    setActionAnchor(null);
  };
  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }, []);
  const onLoaded = useCallback((item: HNItem, newCount: number) => {
    setThread(item);
    setThreadNew(newCount);
  }, []);
  useEffect(() => {
    if (preview) return;
    seedItems([...state.history, ...state.saved]);
    // Seeding is only needed at startup; live items are already cached by the API.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setSheet(null);
    setActionItem(null);
    setActionAnchor(null);
    finishRefresh();
    setRefresh(0);
    setThreadNew(0);
    const nextRoute = parseRoute(hash);
    setThread(nextRoute.type === "item" ? peekItem(nextRoute.id) : undefined);
  }, [hash, finishRefresh]);
  useEffect(() => {
    if (!active) closeSheet();
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function apply() {
      const dark =
        state.preferences.theme === "dark" ||
        (state.preferences.theme === "system" && media.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", dark ? "#202127" : "#f8f8fa");
    }
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [active, state.preferences.theme]);
  useLayoutEffect(() => {
    if (!active) return;
    scrollPage(savedScrollPosition(tabId, hash));
  }, [active, hash, thread, tabId]);
  useEffect(() => {
    if (!active) return;
    const remember = () => rememberScrollPosition(tabId, hash);
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [active, hash, tabId]);
  useEffect(() => {
    if (!active) return;
    const name =
      route.type === "feed"
        ? feeds.find((feed) => feed.id === route.feed)?.name
        : route.type === "item"
          ? decode(thread?.title) || "Discussion"
          : route.type === "user"
            ? route.name
            : route.type === "feeds"
              ? "Hnollo"
              : route.type[0].toUpperCase() + route.type.slice(1);
    document.title = route.type === "feeds" ? "Hnollo" : `${name} · Hnollo`;
  }, [active, hash, thread?.title]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const activeTab = tabId;
  const feed =
    route.type === "feed"
      ? feeds.find((feed) => feed.id === route.feed)!
      : feeds[0];
  const title =
    route.type === "item"
      ? thread
        ? `${number(thread.descendants)} Comments`
        : "Comments"
      : route.type === "user"
        ? route.name
        : route.type === "feed"
          ? feed.name
          : route.type === "feeds"
            ? "Hnollo"
            : {
                saved: "Saved",
                history: "History",
                search: "Search",
                settings: "Settings",
                privacy: "Privacy",
              }[route.type];
  function refreshPage() {
    closeSheet();
    scrollPage(0);
    void triggerRefresh();
  }
  function shareUrl(item: UserActivity) {
    if (item.type !== "comment") return appPostUrl(item.id);
    const storyId = item.storyId ?? (route.type === "item" ? thread?.id : undefined);
    return appPostUrl(storyId ?? item.id, item.id);
  }
  async function shareLink(title: string, url: string) {
    closeSheet();
    try {
      if (navigator.share)
        await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        notify("Link copied");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        notify("Couldn't share this link. Try copying it instead.");
    }
  }
  function share(item: HNItem) {
    return shareLink(decode(item.title) || "Hacker News comment", shareUrl(item));
  }
  async function copyUrl(url: string) {
    closeSheet();
    try {
      await navigator.clipboard.writeText(url);
      notify("Link copied");
    } catch {
      notify("Couldn’t copy the link in this browser.");
    }
  }
  function copyLink(item: HNItem) {
    return copyUrl(shareUrl(item));
  }
  const content = (
    <div
      hidden={!active && !preview}
      onClickCapture={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const anchor = (event.target as Element).closest<HTMLAnchorElement>(
          "a[href]",
        );
        const href = anchor?.getAttribute("href");
        if (
          !href?.startsWith("#/") ||
          anchor?.target === "_blank" ||
          anchor?.closest(".tab-bar")
        ) return;
        event.preventDefault();
        nav(href);
      }}
      className={`app-shell text-${state.preferences.textSize} ${state.preferences.dimRead ? "dim-read" : ""} ${isChristmasDay() ? "christmas" : ""} ${route.type === "privacy" ? "privacy-screen" : ""}`}
    >
      {route.type !== "privacy" && (
        <header className="navigation-bar">
          <div className="nav-left">
            {route.type === "item" || route.type === "user" ? (
              <button
                className="back-button"
                onClick={goBack}
                aria-label={
                  route.type === "item" ? "Back to posts" : "Back"
                }
              >
                <ChevronLeft size={29} strokeWidth={1.8} />
                <span>Back</span>
              </button>
            ) : route.type === "feed" ? (
              <button
                className="back-button"
                aria-label="Back to feeds"
                onClick={() => nav("/feeds")}
              >
                <ChevronLeft size={29} strokeWidth={1.8} />
                <span>Feeds</span>
              </button>
            ) : null}
          </div>
          {route.type === "feed" ? (
            <button
              className="navigation-title"
              onClick={(event) => openMenu("feeds", event.currentTarget)}
              aria-label="Choose feed"
            >
              {title}
              <ChevronDown size={14} strokeWidth={2.3} />
            </button>
          ) : (
            <div className="navigation-heading">
              <div className="navigation-title">{title}</div>
              {route.type === "item" && threadNew > 0 && (
                <span className="navigation-subtitle">{threadNew} New</span>
              )}
            </div>
          )}
          <div className="nav-right">
            {route.type === "feed" && (
              <>
                <button
                  className="icon-button nav-icon"
                  onClick={(event) => openMenu("feed-sort", event.currentTarget)}
                  aria-label="Sort stories"
                  title={
                    route.order === "top"
                      ? `Top · ${topPeriods.find((option) => option.id === route.period)?.name}`
                      : route.order === "new"
                        ? "New"
                        : "Ranked"
                  }
                >
                  {route.order === "top" ? (
                    <TopSortIcon size={25} />
                  ) : route.order === "new" ? (
                    <Clock3 size={25} strokeWidth={1.4} />
                  ) : (
                    <Trophy size={25} strokeWidth={1.4} />
                  )}
                </button>
                <button
                  className="icon-button nav-icon"
                  onClick={(event) => openMenu("more", event.currentTarget)}
                  aria-label="Feed options"
                >
                  <MoreHorizontal size={25} />
                </button>
              </>
            )}
            {route.type === "item" && (
              <>
                <button
                  className="icon-button nav-icon"
                  onClick={(event) => openMenu("sort", event.currentTarget)}
                  aria-label="Sort comments"
                  title={newest ? "New" : "Ranked"}
                >
                  {newest ? (
                    <Clock3 size={25} strokeWidth={1.4} />
                  ) : (
                    <Trophy size={25} strokeWidth={1.4} />
                  )}
                </button>
                <button
                  className="icon-button nav-icon"
                  onClick={(event) => thread && openActions(thread, event.currentTarget)}
                  aria-label="Discussion options"
                  disabled={!thread}
                >
                  <MoreHorizontal size={25} />
                </button>
              </>
            )}
            {route.type === "user" && (
              <button
                className="icon-button nav-icon"
                onClick={(event) => openMenu("user", event.currentTarget)}
                aria-label="Profile options"
              >
                <MoreHorizontal size={25} />
              </button>
            )}
            {(route.type === "saved" || route.type === "history") && (
              <button
                className="icon-button nav-icon"
                onClick={(event) => openMenu("library", event.currentTarget)}
                aria-label={`${route.type === "history" ? "History" : "Saved"} options`}
              >
                <MoreHorizontal size={25} />
              </button>
            )}
          </div>
        </header>
      )}
      <main
        id={scrollId}
        className="scroll-view"
        tabIndex={0}
        ref={contentRef}
        key={hash}
      >
        <PullToRefresh
          contentRef={contentRef}
          routeKey={hash}
          disabled={!active || !["feed", "item", "user"].includes(route.type)}
          refreshing={isRefreshing}
          onRefresh={triggerRefresh}
        />
        {hideRead && route.type === "feed" && (
          <button className="filter-banner" onClick={() => setHideRead(false)}>
            <EyeOff size={13} /> Read posts hidden <span>Show all</span>
          </button>
        )}
        {route.type === "feed" && (
          <>
            <div className="feed-search">
              <button className="search-field" onClick={() => nav("/search")}>
                <Search size={18} />
                <span>Search</span>
              </button>
            </div>
            <FeedView
              key={`${route.feed}/${route.order}/${route.period}`}
              feed={route.feed}
              order={route.order}
              period={route.period}
              refresh={refresh}
              hideRead={hideRead}
              onActions={openActions}
              onRefreshComplete={finishRefresh}
            />
          </>
        )}
        {route.type === "item" && (
          <ThreadView
            key={`${route.id}-${route.commentId ?? "all"}-${refresh}`}
            id={route.id}
            commentId={route.commentId}
            newest={newest}
            refresh={refresh}
            onActions={openActions}
            onLoaded={onLoaded}
            onShare={share}
            onRefreshComplete={finishRefresh}
          />
        )}
        {route.type === "user" && (
          <UserProfile
            key={`${route.name}/${route.section}`}
            name={route.name}
            section={route.section}
            refresh={refresh}
            onActions={openActions}
            onRefreshComplete={finishRefresh}
          />
        )}
        {(route.type === "saved" || route.type === "history") && (
          <LibraryView mode={route.type} layout={currentLibraryLayout} onActions={openActions} />
        )}
        {route.type === "search" && <SearchView onActions={openActions} />}
        {route.type === "settings" && <SettingsView />}
        {route.type === "privacy" && <PrivacyView onDone={goBack} />}
        {route.type === "feeds" && (
          <div className="feeds-page">
            <div className="settings-group">
              {feeds.map((feed) => {
                const Icon = feedIcons[feed.id];
                return (
                  <a
                    href={`#/feed/${feed.id}`}
                    className="feed-row"
                    key={feed.id}
                  >
                    <span className={`feed-icon ${feedColors[feed.id]}`}>
                      <Icon size={24} strokeWidth={1.8} />
                    </span>
                    <div>
                      <span>{feed.name}</span>
                      <small>{feed.description}</small>
                    </div>
                    <ChevronRight size={17} />
                  </a>
                );
              })}
            </div>
          </div>
        )}
      </main>
      <OverlayScrollbar
        contentRef={contentRef}
        routeKey={hash}
        scrollId={scrollId}
        enabled={active}
      />
      {!reader.storageAvailable() && (
        <div className="storage-warning" role="alert">
          Storage is unavailable. Reading history will last for this session.
        </div>
      )}
      {route.type !== "privacy" && (
        <nav className="tab-bar" aria-label="Main navigation">
          {[
            {
              id: "posts",
              name: "Posts",
              icon: PostsIcon,
            },
            { id: "saved", name: "Saved", icon: SavedIcon },
            {
              id: "history",
              name: "History",
              icon: HistoryIcon,
            },
            { id: "search", name: "Search", icon: SearchIcon },
            {
              id: "settings",
              name: "Settings",
              icon: SettingsIcon,
            },
          ].map((tab) => (
            <a
              key={tab.id}
              href={destinations[tab.id as TabId]}
              className={`tab ${activeTab === tab.id ? "active" : ""}`}
              aria-current={activeTab === tab.id ? "page" : undefined}
              onClick={(event) => {
                if (
                  event.button !== 0 ||
                  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
                ) return;
                event.preventDefault();
                if (switchTab(tab.id as TabId) === "focus-search") {
                  scrollPage(0);
                  // Keep focus within the tap so iPhone Safari can open its keyboard.
                  contentRef.current?.querySelector<HTMLInputElement>(
                    'input[aria-label="Search Posts"]',
                  )?.focus({ preventScroll: true });
                }
              }}
            >
              <tab.icon size={27} />
              <span>{tab.name}</span>
            </a>
          ))}
        </nav>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
        </div>
      )}
      {sheet === "feeds" && (
        <PopoverMenu title="Choose a feed" anchor={actionAnchor} close={closeSheet}>
          {feeds.map((choice) => {
            const Icon = feedIcons[choice.id];
            return (
              <button
                key={choice.id}
                onClick={() => {
                  nav(`/feed/${choice.id}`);
                  closeSheet();
                }}
              >
                <Icon size={21} />
                <span>{choice.name}</span>
                {route.type === "feed" && route.feed === choice.id && (
                  <Check size={20} />
                )}
              </button>
            );
          })}
        </PopoverMenu>
      )}
      {sheet === "more" && (
        <PopoverMenu title={`${feed.name} options`} className="action-popover" hideTitle anchor={actionAnchor} close={closeSheet}>
          <button onClick={refreshPage}>
            <RefreshCw size={20} />
            <span>Refresh stories</span>
          </button>
          <button
            onClick={() => {
              setHideRead((value) => !value);
              closeSheet();
            }}
          >
            <EyeOff size={20} />
            <span>{hideRead ? "Show All Posts" : "Hide Read Posts"}</span>
            {hideRead && <Check size={19} />}
          </button>
          <button
            onClick={() => {
              reader.setPreferences({
                layout:
                  state.preferences.layout === "large" ? "compact" : "large",
              });
              closeSheet();
            }}
          >
            <Layers size={20} />
            <span>
              {state.preferences.layout === "large"
                ? "Use Compact Posts"
                : "Use Large Posts"}
            </span>
          </button>
        </PopoverMenu>
      )}
      {sheet === "library" && (route.type === "saved" || route.type === "history") && (
        <PopoverMenu title={`${route.type === "history" ? "History" : "Saved"} options`} className="action-popover" hideTitle anchor={actionAnchor} close={closeSheet}>
          <button
            onClick={() => {
              const layout = currentLibraryLayout === "large" ? "compact" : "large";
              reader.setPreferences(route.type === "history"
                ? { historyLayout: layout } : { savedLayout: layout });
              closeSheet();
            }}
          >
            <Layers size={20} />
            <span>{currentLibraryLayout === "large" ? "Use Compact Posts" : "Use Large Posts"}</span>
          </button>
          {route.type === "history" && (
            state.history.length > 0 ||
            state.searches.length > 0 ||
            Object.keys(state.posts).length > 0 ||
            Object.keys(state.comments).length > 0 ||
            Object.keys(state.discussions).length > 0
          ) && (
            <button className="destructive" onClick={() => setSheet("clear")}>
              <Trash2 size={20} strokeWidth={1.5} />
              <span>Clear reading history</span>
            </button>
          )}
        </PopoverMenu>
      )}
      {sheet === "feed-sort" && route.type === "feed" && (
        <PopoverMenu title="Sort by…" anchor={actionAnchor} close={closeSheet}>
          {(["ranked", "top", "new"] as const).map((order) => {
            const Icon =
              order === "ranked" ? Trophy : order === "top" ? TopSortIcon : Clock3;
            return (
              <button
                key={order}
                aria-pressed={route.order === order}
                onClick={() => {
                  if (order === "top") {
                    setSheet("top-period");
                    return;
                  }
                  nav(feedPath(route.feed, order));
                  closeSheet();
                }}
              >
                <Icon size={23} strokeWidth={1.4} />
                <span>
                  {order === "ranked" ? "Ranked" : order === "top" ? "Top" : "New"}
                </span>
              </button>
            );
          })}
        </PopoverMenu>
      )}
      {sheet === "top-period" && route.type === "feed" && (
        <PopoverMenu title="Sort by Top for…" anchor={actionAnchor} close={closeSheet}>
          {topPeriods.map((period) => (
            <button
              key={period.id}
              aria-pressed={route.order === "top" && route.period === period.id}
              onClick={() => {
                nav(feedPath(route.feed, "top", period.id));
                closeSheet();
              }}
            >
              <span className="period-calendar" aria-hidden="true">
                <Calendar size={23} strokeWidth={1.4} />
                <span>{period.calendar}</span>
              </span>
              <span>{period.name}</span>
            </button>
          ))}
        </PopoverMenu>
      )}
      {sheet === "sort" && (
        <PopoverMenu title="Sort comments" className="action-popover" anchor={actionAnchor} close={closeSheet}>
          <button
            aria-pressed={!newest}
            onClick={() => {
              setNewest(false);
              closeSheet();
            }}
          >
            <Trophy size={23} strokeWidth={1.4} />
            <span>Ranked</span>
            {!newest && <Check size={19} />}
          </button>
          <button
            aria-pressed={newest}
            onClick={() => {
              setNewest(true);
              closeSheet();
            }}
          >
            <Clock3 size={23} strokeWidth={1.4} />
            <span>New</span>
            {newest && <Check size={19} />}
          </button>
        </PopoverMenu>
      )}
      {sheet === "user" && route.type === "user" && (
        <PopoverMenu title={`${route.name} options`} className="action-popover" hideTitle anchor={actionAnchor} close={closeSheet}>
          <button onClick={() => shareLink(`${route.name} on Hnollo`, appUserUrl(route.name))}>
            <Share size={20} />
            <span>Share profile</span>
          </button>
          <button
            onClick={() => copyUrl(appUserUrl(route.name))}
          >
            <Copy size={20} />
            <span>Copy link</span>
          </button>
          <a
            href={userUrl(route.name)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={closeSheet}
          >
            <ArrowUpRight size={20} />
            <span>View on Hacker News</span>
          </a>
        </PopoverMenu>
      )}
      {sheet === "clear" && (
        <Sheet
          title="Clear all reading history on this device?"
          description="This clears read posts, comments, and search history. Saved posts are kept."
          close={closeSheet}
        >
          <button
            className="destructive"
            onClick={() => {
              reader.clearHistory();
              closeSheet();
              notify("Reading history cleared");
            }}
          >
            <Trash2 size={20} />
            <span>Clear all history</span>
          </button>
        </Sheet>
      )}
      {actionItem && (
        <PopoverMenu
          title={actionItem.type === "comment" ? "Comment options" : "Post options"}
          className="action-popover"
          hideTitle
          anchor={actionAnchor}
          close={closeSheet}
        >
          {actionItem.type !== "comment" && (
            <button
              onClick={() => {
                const saved = state.saved.some((item) => item.id === actionItem.id);
                reader.toggleSaved(actionItem);
                closeSheet();
                notify(saved ? "Removed from saved posts" : "Saved for later");
              }}
            >
              <Bookmark size={22} strokeWidth={1.5} />
              <span>{state.saved.some((item) => item.id === actionItem.id) ? "Unsave" : "Save"}</span>
            </button>
          )}
          {actionItem.by ? (
            <a href={userPath(actionItem.by)} onClick={closeSheet}>
              <CircleUserRound size={22} strokeWidth={1.5} />
              <span>{actionItem.by}</span>
            </a>
          ) : (
            <button disabled>
              <CircleUserRound size={22} strokeWidth={1.5} />
              <span>Username</span>
            </button>
          )}
          <button onClick={() => share(actionItem)}>
            <Share size={22} strokeWidth={1.5} />
            <span>{actionItem.type === "comment" ? "Share comment" : "Share post"}</span>
          </button>
          <button onClick={() => copyLink(actionItem)}>
            <Copy size={22} strokeWidth={1.5} />
            <span>Copy link</span>
          </button>
          <a
            href={itemUrl(actionItem.id)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={closeSheet}
          >
            <ArrowUpRight size={22} strokeWidth={1.5} />
            <span>View on Hacker News</span>
          </a>
        </PopoverMenu>
      )}
    </div>
  );
  return <ScrollSurface.Provider value={surface}>{content}</ScrollSurface.Provider>;
}
