import { Suspense, lazy, useEffect, useState } from "react";

const Car3D = lazy(() => import("../components/Car3D"));
import { GarageData, insights } from "../api";
import { TimeChart } from "../components/Chart";
import { fmtDay, inr, monthLabel, num } from "../format";
import { isHidden } from "../privacy";

const SHADES = ["var(--ramp-4)", "var(--ramp-3)", "var(--ramp-2)", "var(--ramp-1)", "var(--bar)", "var(--line)"];
const perKm = (v: number | null) => (v === null ? "–" : isHidden() ? "₹****" : `₹${v.toFixed(2)}`);

export type GarageView = "overview" | "service" | "costs";
const TITLES: Record<GarageView, string> = { overview: "Garage", service: "Fuel and service", costs: "Costs" };

export default function Garage({ view }: { view: GarageView }) {
  const [data, setData] = useState<GarageData | null>(null);
  const [error, setError] = useState("");
  const [trip, setTrip] = useState("20");
  const [fare, setFare] = useState("");

  useEffect(() => {
    insights.garage().then(setData).catch((e: Error) => setError(e.message));
  }, []);
  if (error) return <div className="banner error">Could not load the car: {error}</div>;
  if (!data) return <p className="muted">Loading…</p>;

  const km = Number(trip) || 0;
  const cab = fare === "" ? null : Number(fare);
  const petrol = data.petrol_per_km === null ? null : Math.round(km * data.petrol_per_km);
  const allIn = data.per_km === null ? null : Math.round(km * data.per_km);
  const latest = data.months[data.months.length - 1];

  return (
    <>
      <h1>
        {TITLES[view]} <span className="muted">/ from your {data.category} entries and odometer notes</span>
      </h1>

      {view === "overview" && (<>
      <section className="garage-top">
        <div className="card car-slot">
          <div className="tile-label">The car</div>
          <Suspense fallback={<div className="car3d" />}>
            <Car3D />
          </Suspense>
          <div className="tile-note car-credit">
            3D model: Hyundai Elantra N (2026) by{" "}
            <a href="https://sketchfab.com/3d-models/hyundai-elantra-n-2026-573fa6febfcf4c9284005441c220dc44" target="_blank" rel="noreferrer">
              geyges
            </a>
            , Sketchfab. Drag to turn it.
          </div>
          {data.odometer_km !== null ? (
            <>
              <div>
                odometer <b className="mono">{num(data.odometer_km)} km</b>
              </div>
              <div className="tile-note">
                last reading {fmtDay(data.odometer_on!)}
                {data.km_since_service !== null && ` · ${num(data.km_since_service)} km since the last service`}
              </div>
            </>
          ) : (
            <div className="tile-note">No odometer readings yet. Type the reading, like "15983 kms", in a petrol entry's description.</div>
          )}
        </div>
        <div className="tiles garage-tiles">
          <div className="card">
            <div className="tile-label">All-in cost / km</div>
            <div className="tile-value">{perKm(data.per_km)}</div>
            <div className="tile-note">everything in {data.category}, last 6 months. EMI not included</div>
          </div>
          <div className="card">
            <div className="tile-label">Petrol / km</div>
            <div className="tile-value">{perKm(data.petrol_per_km)}</div>
            <div className="tile-note">what one more trip costs</div>
          </div>
          <div className="card">
            <div className="tile-label">Km in {monthLabel(data.km_month_of ?? latest.month)}</div>
            <div className="tile-value">{data.km_month === null ? "–" : num(Math.round(data.km_month))}</div>
            <div className="tile-note">
              {data.km_avg === null ? "needs readings" : `average ${num(Math.round(data.km_avg))} a month`} · spent {inr(Math.round(data.spent_month))}
            </div>
          </div>
        </div>
      </section>

      <section className="grid">
        <div className="card">
          <h2>Km per month</h2>
          <TimeChart points={data.months.map((m) => ({ label: m.month, value: Math.round(m.km ?? 0) }))} column="km" line={false} />
        </div>
        <div className="card">
          <h2>All-in ₹ per km, by month</h2>
          <TimeChart points={data.months.map((m) => ({ label: m.month, value: m.per_km ?? 0 }))} column="cost_per_km" line={false} />
          <div className="tile-note">A month with a service or a big purchase stands out here.</div>
        </div>
      </section>
      </>)}

      {view === "costs" && (
      <section className="grid">
        <div className="card">
          <h2>Monthly cost</h2>
          <TimeChart points={data.months.map((m) => ({ label: m.month, value: Math.round(m.cost) }))} column="cost" line={false} />
          <div className="tile-note">Everything in {data.category}, each month.</div>
        </div>
        <div className="card">
          <h2>Where the money goes</h2>
          <div className="split" aria-hidden="true">
            {data.buckets.map((b, i) => (
              <span key={b.name} style={{ width: `${b.share * 100}%`, background: SHADES[i % SHADES.length] }} />
            ))}
          </div>
          {data.buckets.map((b, i) => (
            <div className="split-row" key={b.name}>
              <span className="swatch" style={{ background: SHADES[i % SHADES.length] }} />
              <span>{b.name}</span>
              <span className="muted right">{isHidden() ? "****" : `${Math.round(b.share * 100)}%`}</span>
              <span className="mono right">{inr(Math.round(b.monthly))}</span>
            </div>
          ))}
          <div className="tile-note">average a month, last 6 months</div>
        </div>

        <div className="card">
          <h2>Car or cab?</h2>
          <label className="field">
            <span className="muted">Trip distance, km</span>
            <input inputMode="decimal" value={trip} onChange={(e) => setTrip(e.target.value)} />
          </label>
          <label className="field">
            <span className="muted">Cab fare you were quoted, ₹ (optional)</span>
            <input inputMode="decimal" value={fare} onChange={(e) => setFare(e.target.value)} />
          </label>
          <div className="kv" style={{ gridTemplateColumns: "1fr auto", marginTop: 12 }}>
            <span>Car, petrol only</span>
            <b className="mono">{petrol === null ? "–" : inr(petrol)}</b>
            <span>Car, all-in</span>
            <b className="mono">{allIn === null ? "–" : inr(allIn)}</b>
            {cab !== null && (
              <>
                <span>Cab</span>
                <b className="mono">{inr(cab)}</b>
              </>
            )}
          </div>
          {cab !== null && petrol !== null && allIn !== null && (
            <p style={{ color: cab > allIn ? "var(--good)" : cab < petrol ? "var(--bad)" : undefined }}>
              {cab > allIn
                ? `The car is cheaper even counting everything, by ${inr(cab - allIn)}.`
                : cab < petrol
                  ? `The cab is cheaper even than the petrol, by ${inr(petrol - cab)}.`
                  : `The car is cheaper on petrol alone, but not once service and the rest are counted.`}
            </p>
          )}
          <div className="tile-note">Parking and tolls for this trip aren't included. Add them to the car side if you know them.</div>
        </div>
      </section>
      )}

      {view === "service" && (
      <section className="grid">
        <div className="card">
          <h2>Petrol per month</h2>
          <TimeChart points={data.months.map((m) => ({ label: m.month, value: Math.round(m.petrol) }))} column="petrol" line={false} />
          <div className="tile-note">Petrol alone costs {perKm(data.petrol_per_km)} a km. That is what one more trip adds.</div>
        </div>
        <div className="card">
          <h2>Service log</h2>
          {data.services.length === 0 && <div className="muted">No service, oil, tyre or insurance entries yet.</div>}
          {data.services.map((s) => (
            <div className="svc-row" key={`${s.day}${s.what}`}>
              <div>
                <div>{s.what}</div>
                <div className="muted">
                  {fmtDay(s.day)}
                  {s.odometer_km !== null && ` · ${num(s.odometer_km)} km`}
                </div>
              </div>
              <span className="mono right">{inr(s.amount)}</span>
            </div>
          ))}
          <div className="tile-note">Odometer at a service is estimated from the readings either side.</div>
        </div>

      </section>
      )}
      {data.readings < 2 && <div className="banner">Cost per km needs at least two odometer readings.</div>}
    </>
  );
}
