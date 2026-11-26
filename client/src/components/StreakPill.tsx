import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Flame } from "./Flame";
import { useStreak } from "../lib/streak";

/** Огонёк с числом дней в верхней панели ученика — виден на любой странице. */
export function StreakPill() {
  const s = useStreak();
  const [bump, setBump] = useState(false);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (!s) return;
    // Сравниваем с прошлым значением и сразу его запоминаем: если обновление придёт
    // раньше, чем отработает таймер, анимация не запустится второй раз.
    const grew = prev.current != null && s.current > prev.current;
    prev.current = s.current;
    if (!grew) return;
    setBump(true);
    const t = setTimeout(() => setBump(false), 700);
    return () => clearTimeout(t);
  }, [s]);
  if (!s) return null;
  return (
    <Link to="/s/streak" className={`streak-pill ${s.todayDone ? "" : "out"} ${bump ? "bump" : ""}`}
      title={s.todayDone ? `Стрик ${s.current} — сегодня выполнено` : "Огонёк потух — пройдите квиз дня"}
      aria-label={`Стрик: ${s.current} дней подряд${s.todayDone ? ", сегодня выполнено" : ", сегодня ещё не выполнено"}`}>
      <Flame lit={s.todayDone} size={24} label="" />
      {s.current}
    </Link>
  );
}
