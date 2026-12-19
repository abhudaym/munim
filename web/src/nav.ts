import type { IconName } from "./components/Icon";

export type PageId = "home" | "overview" | "networth" | "transactions" | "cards" | "garage" | "bowling" | "places" | "dashboard" | "ask" | "import" | "more";
export type ModuleId = "finances" | "garage" | "bowling" | "places";
export type NavItem = { path: string; label: string };
export type Module = { id: ModuleId; label: string; icon: IconName; pages: NavItem[]; first: string };

/** Each module is a group in the side bar and a switcher entry on the phone. Add one here to add a module. */
export const MODULES: Module[] = [
  {
    id: "finances", label: "Finances", icon: "worth", first: "overview",
    pages: [
      { path: "overview", label: "Overview" },
      { path: "networth", label: "Net worth" },
      { path: "transactions", label: "Transactions" },
      { path: "cards", label: "Cards" },
    ],
  },
  {
    id: "garage", label: "Garage", icon: "car", first: "garage",
    pages: [
      { path: "garage", label: "Overview" },
      { path: "garage/service", label: "Fuel and service" },
      { path: "garage/costs", label: "Costs" },
    ],
  },
  {
    id: "bowling", label: "Bowling", icon: "bowling", first: "bowling",
    pages: [
      { path: "bowling", label: "Overview" },
      { path: "bowling/stats", label: "Analytics" },
      { path: "bowling/games", label: "Games" },
    ],
  },
  {
    id: "places", label: "Places", icon: "pin", first: "places",
    pages: [
      { path: "places", label: "Map" },
      { path: "places/timeline", label: "Timeline" },
    ],
  },
];

const PAGE_IDS: PageId[] = ["home", "overview", "networth", "transactions", "cards", "garage", "bowling", "places", "dashboard", "ask", "import", "more"];

export type Route = { page: PageId; sub: string };
export const readRoute = (): Route => {
  const [id = "", sub = ""] = window.location.hash.slice(1).split("/"); // "#transactions/recurring", "#garage/costs"
  return { page: (PAGE_IDS as string[]).includes(id) ? (id as PageId) : "home", sub };
};

/** The side-bar path an open page belongs to: "garage/costs", "overview", ... */
export const routePath = (r: Route) => ((r.page === "garage" || r.page === "bowling" || r.page === "places") && r.sub ? `${r.page}/${r.sub}` : r.page);

export const moduleOf = (r: Route): Module | null =>
  MODULES.find((m) => m.pages.some((p) => p.path === routePath(r) || p.path === r.page)) ?? null;
