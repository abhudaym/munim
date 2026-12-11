import Icon, { IconName } from "../components/Icon";

const ITEMS: { id: string; icon: IconName; title: string; sub: string }[] = [
  { id: "cards", icon: "card", title: "Cards", sub: "Statement dates and bills" },
  { id: "garage", icon: "car", title: "Garage", sub: "Cost per km, services" },
  { id: "dashboard", icon: "grid", title: "Dashboard", sub: "Your pinned answers" },
  { id: "import", icon: "import", title: "Import", sub: "Money Manager export" },
];

/** The phone's fifth tab: the pages that don't fit in the bottom bar. */
export default function More() {
  return (
    <>
      <h1>More</h1>
      <div className="card list">
        {ITEMS.map((i) => (
          <a key={i.id} className="list-row" href={`#${i.id}`}>
            <span className="muted">
              <Icon name={i.icon} />
            </span>
            <span className="list-text">
              <span className="list-title">{i.title}</span>
              <span className="muted">{i.sub}</span>
            </span>
            <span className="muted">
              <Icon name="chevron" size={18} />
            </span>
          </a>
        ))}
      </div>
    </>
  );
}
