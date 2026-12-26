"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { VEHICLES, carDayState, isOffered, todayInRwanda, type CarDayState, type CarDays, type PricingConfig } from "@/lib/pricing";
import { Panel } from "./page-header";
import { rwf } from "./format";
import { LoadErrorRow, SessionEnded, apiError, cmsApi, jsonInit, useSessionEnded } from "./cms/kit";

/*
 * Which car types have one of our own cars free, day by day. Meant to be done
 * from a phone every morning: pick the day, then say for each type whether one is
 * free. Every choice saves by itself and is on the website at once.
 */

const URL = "/api/admin/car-days";
const STATES: readonly CarDayState[] = ["ours", "taken", "unmarked"];
const nextDay = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10);

export function CarDaysPanel({ cfg }: { cfg: PricingConfig }) {
  const t = useTranslations("Admin.pricing.carDays");
  const tv = useTranslations("BookingForm.vehicles");
  const format = useFormatter();
  const sessionEnded = useSessionEnded();
  const today = todayInRwanda();
  const [date, setDate] = useState(today);
  const [data, setData] = useState<CarDays | null>(null);
  const [failed, setFailed] = useState<"load" | "notConfigured" | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    cmsApi<{ item: CarDays }>(URL).then(
      ({ item }) => {
        if (!current) return;
        setData(item);
        setFailed(null);
      },
      (err) => {
        if (!current) return;
        if (err instanceof SessionEnded) sessionEnded();
        else setFailed(apiError(err).status === 503 ? "notConfigured" : "load");
      },
    );
    return () => {
      current = false;
    };
  }, [tries, sessionEnded]);

  const save = async (key: string, body: object) => {
    setSaving(key);
    try {
      const { item } = await cmsApi<{ item: CarDays }>(URL, jsonInit("PATCH", body));
      setData(item);
      toast.success(t("saved"));
      return true;
    } catch (err) {
      if (err instanceof SessionEnded) sessionEnded();
      else toast.error(t("error"));
      return false;
    } finally {
      setSaving(null);
    }
  };

  const cars = VEHICLES.filter((v) => isOffered(v.id, cfg));
  const day = (d: string) => format.dateTime(new Date(`${d}T00:00:00Z`), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const marked = [...new Set([...Object.keys(data?.taken ?? {}), ...Object.keys(data?.ours ?? {})])].sort();
  const names = (ids: string[] | undefined) => ids?.map((id) => tv(`${id}.name`)).join(", ");
  const extra = text === null ? data?.extra ?? 0 : Number(text.replace(/[\s,]/g, "") || NaN);
  const back = `${cfg.outOfTown.backByHour}:00`;
  const badExtra = !Number.isInteger(extra) || extra < 0 || extra > 1_000_000;

  return (
    <Panel title={t("title")} description={t("subtitle")}>
      {failed ? (
        <LoadErrorRow kind={failed} onRetry={() => setTries((n) => n + 1)} />
      ) : !data ? (
        <div className="h-40 animate-pulse rounded bg-muted" aria-hidden />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end gap-2">
            {[[today, t("today")], [nextDay(today), t("tomorrow")]].map(([d, name]) => (
              <Button key={d} type="button" variant={date === d ? "default" : "outline"} className="h-11" aria-pressed={date === d} onClick={() => setDate(d)}>
                {name}
              </Button>
            ))}
            <label className="grid gap-1 text-sm font-medium">
              {t("date")}
              <Input type="date" min={today} value={date} onChange={(e) => e.target.value >= today && setDate(e.target.value)} className="h-11 w-44" />
            </label>
          </div>

          <div>
            <p className="mb-2 text-base font-semibold">{day(date)}</p>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {cars.map(({ id }) => {
                const state = carDayState(id, date, data);
                const key = `${date} ${id}`;
                return (
                  <li key={id} className={cn("rounded-lg border p-3", state === "taken" && "border-destructive/50 bg-destructive/5", state === "ours" && "border-primary/50 bg-primary/5", saving === key && "opacity-50")}>
                    <p className="text-sm font-semibold">{tv(`${id}.name`)}</p>
                    <div role="radiogroup" aria-label={t("choose", { vehicle: tv(`${id}.name`), date: day(date) })} className="mt-2 grid grid-cols-3 gap-1">
                      {STATES.map((x) => (
                        <Button
                          key={x}
                          type="button"
                          role="radio"
                          aria-checked={state === x}
                          variant={state !== x ? "outline" : x === "taken" ? "destructive" : x === "ours" ? "default" : "secondary"}
                          disabled={saving !== null}
                          onClick={() => state !== x && void save(key, { date, vehicleId: id, state: x })}
                          className="h-11 px-1 text-sm"
                        >
                          {t(`states.${x}`)}
                        </Button>
                      ))}
                    </div>
                    <p className={cn("mt-2 text-sm", state === "taken" ? "font-medium text-destructive" : "text-muted-foreground")}>
                      {t(`effects.${state}`, { extra: rwf(format, data.extra), back })}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          <form
            className="flex flex-wrap items-end gap-2 border-t pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!badExtra) void save("extra", { extra }).then((ok) => ok && setText(null));
            }}
          >
            <label className="grid gap-1 text-sm font-medium">
              {t("extra")} (RWF)
              <Input inputMode="numeric" value={text ?? String(data.extra)} aria-invalid={badExtra} onChange={(e) => setText(e.target.value)} className="h-11 w-44" />
            </label>
            {text !== null && <Button type="submit" className="h-11" disabled={badExtra || saving !== null}>{t("save")}</Button>}
            {badExtra && <p role="alert" className="w-full text-sm text-destructive">{t("invalid")}</p>}
          </form>

          <div className="text-sm">
            {marked.length === 0 ? <p>{t("none")}</p> : (
              <>
                <p className="font-semibold">{t("next")}</p>
                <ul className="mt-1 space-y-1">
                  {marked.map((d) => (
                    <li key={d}>
                      {day(d)}: {[
                        data.ours?.[d] && `${t("states.ours")}: ${names(data.ours[d])}`,
                        data.taken[d] && `${t("states.taken")}: ${names(data.taken[d])}`,
                      ].filter(Boolean).join(" · ")}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-muted-foreground">{t("scope")}</p>
          </div>
        </div>
      )}
    </Panel>
  );
}
